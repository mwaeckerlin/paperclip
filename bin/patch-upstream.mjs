#!/usr/bin/env node
// Patches the Paperclip release of the upstream image so that it serves below
// PAPERCLIP_BASE_PATH and signs in through OpenID Connect
// (app/configuration.mjs), and verifies the result.
//
// Upstream has no setting for a base path: its interface builds every URL
// root-absolute, its router has no basename, and Better Auth takes a path in
// the public URL as its own route prefix. The patches give the interface
// build a placeholder the server fills in when it sends the page, give the
// router the base path as basename, and give Better Auth the origin.
//
// Upstream signs in with email and password only. With OIDC_ISSUER_URL the
// patches add the generic OAuth plugin of Better Auth to its options and a
// provider button to the sign-in page (app/configuration.mjs, oidcAuthConfig
// and oidcHead). The rate limit of Better Auth reads the client address that
// app/serve.mjs writes (ipAddressOptions).
//
// Every patch names the exact text it replaces and how often upstream carries
// it; when upstream changes that text, the build stops and names file and text.
//
//   patch-upstream.mjs patch  <app directory>   before the interface build
//   patch-upstream.mjs verify <app directory>   after it, and in the image test
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CONFIGURATION = "/opt/paperclip-base-path/configuration.mjs";
const PLACEHOLDER = "/__PAPERCLIP_BASE_PATH__";
const MARK = "// mwaeckerlin/paperclip:";

export class PatchError extends Error {}

const RENDER_BUILT_URL = `  ${MARK} every built URL below the base path the server fills in
  experimental: {
    renderBuiltUrl(filename, { hostType }) {
      if (hostType === "js") return { runtime: \`(globalThis.__paperclipBasePath || "") + \${JSON.stringify("/" + filename)}\` };
      if (hostType === "css") return { relative: true };
      return "${PLACEHOLDER}/" + filename;
    },
  },
`;

const UI_BRANDING_APPEND = `
${MARK} the base path ahead of every URL of the page, and the provider of the sign-in through OpenID Connect
import { basePathHead as paperclipBasePathHead, fillBasePath as paperclipFillBasePath, oidcHead as paperclipOidcHead } from "${CONFIGURATION}";
export function renderRuntimeBrandingMeta(branding) {
  return [paperclipBasePathHead(), paperclipOidcHead(), upstreamRenderRuntimeBrandingMeta(branding)].filter(Boolean).join("\\n");
}
export function applyUiBranding(html, env = process.env) {
  return paperclipFillBasePath(upstreamApplyUiBranding(html, env), env);
}
`;

const BETTER_AUTH_APPEND = `
${MARK} Better Auth routes at /api/auth below the base path, signs in through OpenID Connect with OIDC_ISSUER_URL, and counts each client by its address
import { authBaseUrl, ipAddressOptions as paperclipIpAddressOptions, oidcAuthConfig as paperclipOidcAuthConfig } from "${CONFIGURATION}";
import { genericOAuth as paperclipGenericOAuth } from "better-auth/plugins/generic-oauth";
`;

// The sign-in page (upstream ui/src/pages/Auth.tsx) with the sign-in through
// OpenID Connect: the server names the provider in the head of the page
// (oidcHead of app/configuration.mjs). The page offers a button for it, opens
// the provider at once with OIDC_AUTO_REDIRECT, shows the error the provider's
// callback returns, and links an existing account after its password.
const AUTH_PAGE_MODULE = `${MARK} the sign-in through OpenID Connect the server names in the head of the page
type PaperclipOidc = { id: string; name: string; autoRedirect: boolean };
type PaperclipOidcPath = "/sign-in/social" | "/link-social";

function paperclipOidc(): PaperclipOidc | null {
  const meta = (name: string) => document.querySelector('meta[name="' + name + '"]')?.getAttribute("content") || null;
  const id = meta("paperclip-oidc-provider-id");
  const name = meta("paperclip-oidc-provider");
  return id && name ? { id, name, autoRedirect: meta("paperclip-oidc-auto-redirect") === "true" } : null;
}

class PaperclipOidcError extends Error {}

// the automatic redirect starts once per page load, never after an error, and
// not again within 30 seconds in this tab, so a session cookie the browser
// does not keep ends on the sign-in page and not in a loop through the provider
let paperclipOidcAutoStarted = false;
const PAPERCLIP_OIDC_AUTO_KEY = "paperclip-oidc-auto-redirect";

function paperclipOidcAutoAllowed(): boolean {
  if (paperclipOidcAutoStarted) return false;
  paperclipOidcAutoStarted = true;
  try {
    if (Date.now() - Number(window.sessionStorage.getItem(PAPERCLIP_OIDC_AUTO_KEY) || 0) < 30000) return false;
    window.sessionStorage.setItem(PAPERCLIP_OIDC_AUTO_KEY, String(Date.now()));
  } catch {
    // without sessionStorage, such as a blocked storage, only the flag of the page load guards
  }
  return true;
}

// the error codes Better Auth returns to the sign-in page
function paperclipOidcErrorMessage(code: string, description: string | null, name: string): string {
  const detail = description ? code + ": " + description : code;
  if (code === "account_not_linked") {
    return "A Paperclip account with the email address of your " + name + " account exists already. Sign in with its email and password once; Paperclip then links it to " + name + ", and afterwards " + name + " signs you in.";
  }
  if (code === "email_does_not_match") {
    return "Your " + name + " account has another email address than the Paperclip account you signed in with, so Paperclip linked nothing. Sign in to " + name + " with the account of the same email address. (" + detail + ")";
  }
  if (code === "signup_disabled") {
    return "Paperclip has no account with the email address of your " + name + " account, and this instance creates no new accounts. Ask the administrator for an invitation. (" + detail + ")";
  }
  if (code === "invalid_code") {
    return name + " did not confirm the sign-in to Paperclip: the client ID or the client secret Paperclip uses at " + name + " is wrong, or the sign-in took too long. Try again; if it fails again, ask the administrator to check the OpenID Connect settings of Paperclip. (" + detail + ")";
  }
  return "The sign-in through " + name + " failed. Try again; if it fails again, ask the administrator. (" + detail + ")";
}

// Better Auth answers with the address of the provider, which returns to
// nextPath, or with an error to the sign-in page.
async function paperclipStartOidc(oidc: PaperclipOidc, path: PaperclipOidcPath, nextPath: string): Promise<void> {
  const failed = (detail: string) =>
    new PaperclipOidcError("Paperclip could not start the sign-in through " + oidc.name + ". Try again in a few minutes, or sign in with your email and password. (" + detail + ")");
  let response: Response;
  try {
    response = await fetch("/api/auth" + path, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: oidc.id,
        callbackURL: nextPath,
        errorCallbackURL: "/auth?" + new URLSearchParams({ next: nextPath }).toString(),
        disableRedirect: true,
      }),
    });
  } catch (error) {
    throw failed((navigator.onLine ? "the server did not answer: " : "this browser is offline: ") + (error instanceof Error ? error.message : String(error)));
  }
  const payload = (await response.json().catch(() => null)) as { url?: unknown; code?: unknown; message?: unknown } | null;
  if (response.status === 429) {
    const seconds = Number(response.headers.get("X-Retry-After")) || 10;
    throw new PaperclipOidcError("Too many sign-ins from this address in a short time. Try again in " + seconds + " seconds. (HTTP 429)");
  }
  if (!response.ok || typeof payload?.url !== "string" || !payload.url) {
    throw failed("HTTP " + response.status + (payload?.code ? " " + String(payload.code) : "") + (payload?.message ? ": " + String(payload.message) : ""));
  }
  window.location.assign(payload.url);
}

`;

const AUTH_PAGE_STATE = `const errorId = "auth-error";
  const oidc = useMemo(paperclipOidc, []);
  const oidcError = oidc ? searchParams.get("error") : null;
  const oidcLink = oidcError === "account_not_linked";
  const [oidcRedirecting, setOidcRedirecting] = useState(false);
`;

const AUTH_PAGE_START = `  const beginOidc = (path: PaperclipOidcPath) => {
    if (!oidc) return;
    setError(null);
    setOidcRedirecting(true);
    paperclipStartOidc(oidc, path, nextPath).catch((err: unknown) => {
      setOidcRedirecting(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };

  useEffect(() => {
    if (!oidc?.autoRedirect || oidcError) return;
    if (healthQuery.isLoading || isSessionLoading || session || bootError || healthQuery.data?.cloud) return;
    if (paperclipOidcAutoAllowed()) beginOidc("/sign-in/social");
  });

  const mutation = useMutation({`;

const AUTH_PAGE_BUTTON = `          {oidc && (
            <div className="mt-6 space-y-3">
              {oidcError && (
                <p role="alert" className="text-xs text-destructive">
                  {paperclipOidcErrorMessage(oidcError, searchParams.get("error_description"), oidc.name)}
                </p>
              )}
              {session ? (
                <Button type="button" className="w-full" onClick={() => navigate(nextPath, { replace: true })}>
                  Continue to Paperclip
                </Button>
              ) : (
                !oidcLink && (
                  <Button type="button" variant="outline" className="w-full" onClick={() => beginOidc("/sign-in/social")}>
                    Sign in with {oidc.name}
                  </Button>
                )
              )}
            </div>
          )}
          <form
            className="mt-6 space-y-4"`;

// file, text upstream carries, its replacement, the counts allowed, and code
// appended to the file once the replacements are made
export const PATCHES = [
  {
    file: "ui/src/main.tsx",
    replacements: [
      [
        "<BrowserRouter>",
        '<BrowserRouter basename={(globalThis as { __paperclipBasePath?: string }).__paperclipBasePath || "/"}>',
        [1],
      ],
    ],
  },
  {
    file: "ui/vite.config.ts",
    replacements: [
      ["\n  build: {\n", `\n${RENDER_BUILT_URL}  build: {\n`, [1]],
      // the modulepreload link the release after 2026.1023 adds to index.html
      ["href: `/${issueDetail.fileName}`", `href: \`${PLACEHOLDER}/\${issueDetail.fileName}\``, [0, 1]],
    ],
  },
  {
    file: "ui/src/pages/Auth.tsx",
    replacements: [
      ["export function AuthPage() {", `${AUTH_PAGE_MODULE}export function AuthPage() {`, [1]],
      ['const errorId = "auth-error";\n', AUTH_PAGE_STATE, [1]],
      ["    if (session) {\n      clearCloudSignInAttempt();", "    if (session && !oidcError) {\n      clearCloudSignInAttempt();", [1]],
      ["  const mutation = useMutation({", AUTH_PAGE_START, [1]],
      [
        "        await authApi.signInEmail({ email: email.trim(), password });\n        return;",
        '        await authApi.signInEmail({ email: email.trim(), password });\n        if (oidc && oidcLink) {\n          setOidcRedirecting(true);\n          await paperclipStartOidc(oidc, "/link-social", nextPath);\n          return "redirect";\n        }\n        return;',
        [1],
      ],
      ["    onSuccess: async () => {\n", '    onSuccess: async (result) => {\n      if (result === "redirect") return;\n', [1]],
      [
        "      setError(describeError(err).body);",
        "      setOidcRedirecting(false);\n      setError(err instanceof PaperclipOidcError ? err.message : describeError(err).body);",
        [1],
      ],
      [
        "  if (healthQuery.isLoading || isSessionLoading || session) {",
        "  if (healthQuery.isLoading || isSessionLoading || (session && !oidcError) || oidcRedirecting) {",
        [1],
      ],
      ['          <form\n            className="mt-6 space-y-4"', AUTH_PAGE_BUTTON, [1]],
    ],
  },
  {
    file: "server/dist/ui-branding.js",
    replacements: [
      ['href="/favicon', `href="${PLACEHOLDER}/favicon`, [4]],
      ["export function renderRuntimeBrandingMeta(", "function upstreamRenderRuntimeBrandingMeta(", [1]],
      ["export function applyUiBranding(", "function upstreamApplyUiBranding(", [1]],
    ],
    append: UI_BRANDING_APPEND,
  },
  {
    file: "server/dist/auth/better-auth.js",
    replacements: [
      ["baseURL: baseUrl,", "baseURL: authBaseUrl(baseUrl),", [1]],
      // both instances of upstream, the loopback one included, take these options
      ["cookiePrefix: deriveAuthCookiePrefix(),", "cookiePrefix: deriveAuthCookiePrefix(),\n        ipAddress: paperclipIpAddressOptions(),", [1]],
      ["const defaultAuth = betterAuth(authConfig);", "paperclipOidcAuthConfig(authConfig, paperclipGenericOAuth);\n    const defaultAuth = betterAuth(authConfig);", [1]],
    ],
    append: BETTER_AUTH_APPEND,
  },
];

const MANIFEST = "ui/public/site.webmanifest";

function count(text, original) {
  return text.split(original).length - 1;
}

export function patchText(file, text, patch) {
  if (text.includes(MARK)) throw new PatchError(`${file} is patched already`);
  for (const [original, replacement, allowed] of patch.replacements) {
    const found = count(text, original);
    if (!allowed.includes(found)) {
      throw new PatchError(
        `${file} carries ${JSON.stringify(original.trim())} ${found} times instead of ${allowed.join(" or ")}; ` +
          "upstream changed this code, check whether the patch still applies",
      );
    }
    text = text.split(original).join(replacement);
  }
  return patch.append ? text + patch.append : text;
}

// The manifest addresses its icons and its start page relative to itself, so
// they lie below the base path wherever the manifest is served.
export function relativeManifest(text) {
  const manifest = JSON.parse(text);
  const relative = (value) => (typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? `.${value}` : value);
  for (const key of ["id", "start_url", "scope"]) {
    if (key in manifest) manifest[key] = relative(manifest[key]);
  }
  for (const icon of manifest.icons ?? []) icon.src = relative(icon.src);
  for (const shortcut of manifest.shortcuts ?? []) shortcut.url = relative(shortcut.url);
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function rootAbsolute(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => match[0]).filter((url) => !url.includes(PLACEHOLDER));
}

// The checks of the built result; every finding names its file.
export function verifyBuild(app) {
  const findings = [];
  const read = (file) => fs.readFileSync(path.join(app, file), "utf8");
  const exists = (file) => fs.existsSync(path.join(app, file));
  const dist = "ui/dist";

  // upstream serves server/ui-dist before ui/dist; this build replaces ui/dist
  if (exists("server/ui-dist/index.html")) findings.push("server/ui-dist/index.html exists and would be served instead of ui/dist");
  if (!exists(`${dist}/index.html`)) return [...findings, `${dist}/index.html is missing`];

  const html = read(`${dist}/index.html`);
  if (!html.includes(`${PLACEHOLDER}/assets/`)) findings.push(`${dist}/index.html loads no asset through ${PLACEHOLDER}`);
  const htmlOutside = rootAbsolute(html, /\b(?:src|href)="\/(?!\/)[^"]*"/g);
  if (htmlOutside.length) findings.push(`${dist}/index.html names root-absolute URLs: ${htmlOutside.join(", ")}`);
  for (const marker of ["<!-- PAPERCLIP_RUNTIME_BRANDING_START -->", "<!-- PAPERCLIP_FAVICON_START -->"]) {
    if (!html.includes(marker)) findings.push(`${dist}/index.html lacks ${marker}, where the server writes the head`);
  }

  const assets = fs.readdirSync(path.join(app, dist, "assets"));
  for (const name of assets.filter((entry) => entry.endsWith(".css"))) {
    const outside = rootAbsolute(read(`${dist}/assets/${name}`), /url\(\s*["']?\/(?!\/)[^)"']*/g);
    if (outside.length) findings.push(`${dist}/assets/${name} names root-absolute URLs: ${outside.join(", ")}`);
  }
  const scripts = assets.filter((entry) => entry.endsWith(".js"));
  if (scripts.some((name) => read(`${dist}/assets/${name}`).includes(PLACEHOLDER))) {
    findings.push(`a script in ${dist}/assets carries ${PLACEHOLDER}, which the server never fills in`);
  }
  if (!scripts.some((name) => read(`${dist}/assets/${name}`).includes("__paperclipBasePath"))) {
    findings.push(`no script in ${dist}/assets reads __paperclipBasePath: the router and the asset URLs have no base path`);
  }
  if (!scripts.some((name) => read(`${dist}/assets/${name}`).includes("paperclip-oidc-provider-id"))) {
    findings.push(`no script in ${dist}/assets reads paperclip-oidc-provider-id: the sign-in page offers no OpenID Connect`);
  }

  const manifest = JSON.parse(read(`${dist}/site.webmanifest`));
  const manifestUrls = [manifest.id, manifest.start_url, manifest.scope, ...(manifest.icons ?? []).map((icon) => icon.src)];
  const manifestOutside = manifestUrls.filter((url) => typeof url === "string" && url.startsWith("/"));
  if (manifestOutside.length) findings.push(`${dist}/site.webmanifest names root-absolute URLs: ${manifestOutside.join(", ")}`);
  if (!exists(`${dist}/paperclip-base-path.js`)) findings.push(`${dist}/paperclip-base-path.js is missing`);

  for (const patch of PATCHES.filter((entry) => entry.file.startsWith("server/"))) {
    if (!read(patch.file).includes(MARK)) findings.push(`${patch.file} is not patched`);
  }
  if (!fs.existsSync(CONFIGURATION)) findings.push(`${CONFIGURATION} is missing`);
  return findings;
}

export function patchApp(app) {
  for (const patch of PATCHES) {
    const file = path.join(app, patch.file);
    fs.writeFileSync(file, patchText(patch.file, fs.readFileSync(file, "utf8"), patch));
  }
  const manifest = path.join(app, MANIFEST);
  fs.writeFileSync(manifest, relativeManifest(fs.readFileSync(manifest, "utf8")));
}

function main() {
  const [command, app] = process.argv.slice(2);
  try {
    if (command === "patch" && app) {
      patchApp(app);
      console.log(`patch-upstream: ${PATCHES.length} files and ${MANIFEST} patched`);
    } else if (command === "verify" && app) {
      const findings = verifyBuild(app);
      if (findings.length) throw new PatchError(findings.join("\n"));
      console.log("patch-upstream: the build serves below a base path");
    } else {
      throw new PatchError("usage: patch-upstream.mjs patch|verify <app directory>");
    }
  } catch (error) {
    if (!(error instanceof PatchError) && error.code !== "ENOENT") throw error;
    console.error(`patch-upstream: ${error.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
