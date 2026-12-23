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
// patches add the generic OAuth plugin of Better Auth to its options, with the
// companies and the access service of upstream for the roles from the groups
// (app/configuration.mjs, oidcAuthConfig). The interface reads the provider
// from the head of the page (oidcHead): the sign-in page offers only the
// provider, and every page without a session, the page of the first admin and
// the invitation included, sends the visitor to it. The rate limit of Better
// Auth reads the client address that app/serve.mjs writes (ipAddressOptions).
// A board API key of upstream and a personal connection to its MCP gateway work
// only while the last sign-in of their user through the provider is younger
// than OIDC_SESSION_MAX_AGE (boardKeySignInRefusal), and the verify step checks
// that Better Auth still asks the link check of app/configuration.mjs before
// it links an account.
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
import { randomUUID as paperclipRandomUUID } from "node:crypto";
import { authBaseUrl, ipAddressOptions as paperclipIpAddressOptions, linkMarker as paperclipLinkMarker, OIDC_PROVIDER_ID as paperclipOidcProviderId, oidcAuthConfig as paperclipOidcAuthConfig, signInMarker as paperclipSignInMarker } from "${CONFIGURATION}";
import { APIError as PaperclipAPIError, createAuthMiddleware as paperclipCreateAuthMiddleware } from "better-auth/api";
import { genericOAuth as paperclipGenericOAuth } from "better-auth/plugins/generic-oauth";
import { and as paperclipAnd, eq as paperclipEq, gt as paperclipGt, sql as paperclipSql } from "drizzle-orm";
import { authAccounts as paperclipAccounts, authSessions as paperclipSessions, authVerifications as paperclipVerifications, companies as paperclipCompanies } from "@paperclipai/db";
// what oidcAuthConfig takes from upstream: the companies with a name or an id,
// the access service, which upstream loads after this module, the marker of
// paperclip-users link, which a link uses up, whether an account of the
// provider is linked to a user, the record of a sign-in through the provider
// for the board API keys of its user, and the end of the sessions and the
// sign-ins from before the start
function paperclipOidcUpstream(db) {
  return {
    genericOAuth: paperclipGenericOAuth,
    createAuthMiddleware: paperclipCreateAuthMiddleware,
    APIError: PaperclipAPIError,
    companies: (value, byId) =>
      db
        .select({ id: paperclipCompanies.id, name: paperclipCompanies.name, status: paperclipCompanies.status })
        .from(paperclipCompanies)
        .where(paperclipEq(byId ? paperclipCompanies.id : paperclipCompanies.name, value)),
    access: () => import("../services/access.js").then((module) => module.accessService(db)),
    consumeLinkMarker: async (userId, username) => {
      if (!userId || !username) return false;
      const removed = await db
        .delete(paperclipVerifications)
        .where(paperclipEq(paperclipVerifications.identifier, paperclipLinkMarker(userId, username)))
        .returning({ expiresAt: paperclipVerifications.expiresAt });
      return removed.some((marker) => marker.expiresAt > new Date());
    },
    linkedToProvider: async (userId) => {
      if (!userId) return false;
      const accounts = await db
        .select({ id: paperclipAccounts.id })
        .from(paperclipAccounts)
        .where(paperclipAnd(paperclipEq(paperclipAccounts.userId, userId), paperclipEq(paperclipAccounts.providerId, paperclipOidcProviderId)))
        .limit(1);
      return accounts.length > 0;
    },
    // one row per user: a sign-in replaces the row of the last one
    recordSignIn: (userId, seconds) =>
      db.transaction(async (tx) => {
        const identifier = paperclipSignInMarker(userId);
        const now = new Date();
        await tx.delete(paperclipVerifications).where(paperclipEq(paperclipVerifications.identifier, identifier));
        await tx
          .insert(paperclipVerifications)
          .values({ id: paperclipRandomUUID(), identifier, value: userId, expiresAt: new Date(now.getTime() + seconds * 1000), createdAt: now, updatedAt: now });
      }),
    // the sessions and the sign-ins from before the start end that many seconds
    // after their creation, where they would end later; the number of sessions
    capSessions: (seconds) =>
      db.transaction(async (tx) => {
        const sessionLimit = paperclipSql\`\${paperclipSessions.createdAt} + make_interval(secs => \${seconds})\`;
        const capped = await tx
          .update(paperclipSessions)
          .set({ expiresAt: sessionLimit })
          .where(paperclipGt(paperclipSessions.expiresAt, sessionLimit))
          .returning({ id: paperclipSessions.id });
        const signInLimit = paperclipSql\`\${paperclipVerifications.createdAt} + make_interval(secs => \${seconds})\`;
        await tx
          .update(paperclipVerifications)
          .set({ expiresAt: signInLimit })
          .where(paperclipAnd(paperclipSql\`starts_with(\${paperclipVerifications.identifier}, \${paperclipSignInMarker("")})\`, paperclipGt(paperclipVerifications.expiresAt, signInLimit)));
        return capped.length;
      }),
  };
}
`;

// The board API keys and the personal connections of an assistant to the MCP
// gateway of upstream: they work only while the last sign-in of their user
// through the provider is younger than OIDC_SESSION_MAX_AGE
// (boardKeySignInRefusal of app/configuration.mjs), in the authentication of
// every request and in every token the gateway issues for a connection.
const BOARD_AUTH_APPEND = `
${MARK} a board API key works only while the last sign-in of its user through the provider is younger than OIDC_SESSION_MAX_AGE
import { boardKeySignInRefusal as paperclipBoardKeySignInRefusal, signInMarker as paperclipSignInMarker } from "${CONFIGURATION}";
import { and as paperclipAnd, eq as paperclipEq, gt as paperclipGt } from "drizzle-orm";
import { authVerifications as paperclipVerifications } from "@paperclipai/db";
// the answer to a board API key of this user, null while the key works
export async function paperclipBoardKeyRefusal(db, userId) {
  const refusal = paperclipBoardKeySignInRefusal();
  if (!refusal) return null;
  const signIns = await db
    .select({ id: paperclipVerifications.id })
    .from(paperclipVerifications)
    .where(paperclipAnd(paperclipEq(paperclipVerifications.identifier, paperclipSignInMarker(userId)), paperclipGt(paperclipVerifications.expiresAt, new Date())))
    .limit(1);
  return signIns.length ? null : refusal;
}
`;

const BOARD_KEY_IMPORT = (from) => `
${MARK} the board API key and the personal connection to the MCP gateway of a user without a recent sign-in through the provider
import { paperclipBoardKeyRefusal } from "${from}";
`;

const MIDDLEWARE_BOARD_KEY = `        if (boardKey) {
            ${MARK} the board API key of a user without a recent sign-in through the provider
            const paperclipRefusal = await paperclipBoardKeyRefusal(db, boardKey.userId);
            if (paperclipRefusal) {
                next(unauthorized(paperclipRefusal));
                return;
            }
            const access = await boardAuth.resolveBoardAccess(boardKey.userId);
`;

// actorForGrant of upstream, which the authentication of an access token, the
// refresh, the device flow and the authorization code all pass
const MCP_PERSONAL_GRANT = `        if (grant.purpose !== "personal")
            throw invalidGrant();
        ${MARK} the personal connection of a user without a recent sign-in through the provider
        if (await paperclipBoardKeyRefusal(queryDb, grant.userId))
            throw invalidGrant();
`;

// The provider the server names in the head of the page (oidcHead of
// app/configuration.mjs), for the sign-in page, the access check of the board
// and the invitation page.
export const OIDC_MODULE_FILE = "ui/src/lib/paperclip-oidc.ts";
const OIDC_MODULE = `${MARK} the sign-in through OpenID Connect the server names in the head of the page
export type PaperclipOidc = { id: string; name: string; autoRedirect: boolean; adminGroup: boolean };

export function paperclipOidc(): PaperclipOidc | null {
  const meta = (name: string) => document.querySelector('meta[name="' + name + '"]')?.getAttribute("content") || null;
  const id = meta("paperclip-oidc-provider-id");
  const name = meta("paperclip-oidc-provider");
  if (!id || !name) return null;
  return {
    id,
    name,
    autoRedirect: meta("paperclip-oidc-auto-redirect") === "true",
    adminGroup: meta("paperclip-oidc-admin-group") === "true",
  };
}
`;

// The sign-in page (upstream ui/src/pages/Auth.tsx) with OpenID Connect: the
// page offers only the provider, opens it at once with OIDC_AUTO_REDIRECT, and
// shows the error the provider's callback returns.
const AUTH_PAGE_MODULE = `${MARK} the sign-in through OpenID Connect the server names in the head of the page
import { paperclipOidc, type PaperclipOidc } from "@/lib/paperclip-oidc";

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
  if (code === "not_in_group") {
    return "Your " + name + " account is in none of the groups that may use this Paperclip. Ask the administrator to add it to one of them. (" + detail + ")";
  }
  if (code === "company_not_found") {
    return "Your " + name + " account may use this Paperclip, and the company its members join does not exist yet. Ask the administrator to create it. (" + detail + ")";
  }
  if (code === "group_sync_failed") {
    return "Paperclip could not take your role and your company from your " + name + " groups. Try again; if it fails again, ask the administrator. (" + detail + ")";
  }
  if (code === "account_not_linked") {
    return "A Paperclip account with the email address of your " + name + " account exists already and is not linked to this " + name + " account, so " + name + " does not sign you in to it. Ask the administrator to link it with the command paperclip-users link in the Paperclip container, and tell him your email address and your " + name + " user name, then sign in again. (" + detail + ")";
  }
  if (code === "other_account_linked") {
    return "A Paperclip account with the email address of your " + name + " account exists already and is linked to another " + name + " account, so " + name + " does not sign you in to it. Ask the administrator to remove that link with the command paperclip-users unlink and then to link your account with the command paperclip-users link in the Paperclip container, and tell him your email address and your " + name + " user name, then sign in again. (" + detail + ")";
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
async function paperclipStartOidc(oidc: PaperclipOidc, nextPath: string): Promise<void> {
  const failed = (detail: string) =>
    new Error("Paperclip could not start the sign-in through " + oidc.name + ". Try again in a few minutes. (" + detail + ")");
  let response: Response;
  try {
    response = await fetch("/api/auth/sign-in/social", {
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
    throw new Error("Too many sign-ins from this address in a short time. Try again in " + seconds + " seconds. (HTTP 429)");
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
  const [oidcRedirecting, setOidcRedirecting] = useState(false);
`;

const AUTH_PAGE_START = `  const beginOidc = () => {
    if (!oidc) return;
    setError(null);
    setOidcRedirecting(true);
    paperclipStartOidc(oidc, nextPath).catch((err: unknown) => {
      setOidcRedirecting(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };

  useEffect(() => {
    if (!oidc?.autoRedirect || oidcError) return;
    if (healthQuery.isLoading || isSessionLoading || session || bootError || healthQuery.data?.cloud) return;
    if (paperclipOidcAutoAllowed()) beginOidc();
  });

  const mutation = useMutation({`;

const AUTH_PAGE_SUBTITLE = `            {oidc
              ? "Sign in with your " + oidc.name + " account."
              : mode === "sign_in"
              ? "Use your email and password to access this instance."`;

// with the provider, its button replaces the email and password form and the
// switch to the creation of an account
const AUTH_PAGE_BUTTON = `          {oidc && (
            <div className="mt-6 space-y-3">
              {(error || oidcError) && (
                <p id={errorId} role="alert" className="text-xs text-destructive">
                  {error ?? paperclipOidcErrorMessage(oidcError ?? "", searchParams.get("error_description"), oidc.name)}
                </p>
              )}
              <Button type="button" className="w-full" onClick={() => beginOidc()}>
                Sign in with {oidc.name}
              </Button>
            </div>
          )}
          {!oidc && (
          <>
          <form
            className="mt-6 space-y-4"`;

const AUTH_PAGE_FORM_END = `              {mode === "sign_in" ? "Create one" : "Sign in"}
            </button>
          </div>
          </>
          )}
`;

// The access check of the board (upstream ui/src/components/CloudAccessGate.tsx):
// with the provider, a visitor without a session goes to the sign-in page from
// every page, the page of the first admin included; with OIDC_ADMIN_GROUP the
// group names the instance admins, so the board shows no page of the first
// admin and does not poll for its claim.
const GATE_IMPORT = `import { clearCloudSignInAttempt } from "@/lib/cloud-sign-in";
${MARK} the sign-in through OpenID Connect
import { paperclipOidc } from "@/lib/paperclip-oidc";
`;

const GATE_SIGN_IN = `  if (isAuthenticatedMode && !sessionQuery.data && paperclipOidc()) {
    const next = encodeURIComponent(\`\${location.pathname}\${location.search}\`);
    return <Navigate to={\`/auth?next=\${next}\`} replace />;
  }

  if (isBootstrapPending) {
`;

// The invitation page (upstream ui/src/pages/InviteLanding.tsx): with the
// provider, a visitor without a session signs in through it and returns to
// the invitation, in place of the email and password form of the page.
const INVITE_IMPORT = `import { Link, Navigate, useNavigate, useParams } from "@/lib/router";
${MARK} the sign-in through OpenID Connect
import { paperclipOidc } from "@/lib/paperclip-oidc";
`;

const INVITE_SIGN_IN = `  if (requiresHumanAccount && paperclipOidc()) {
    return <Navigate to={"/auth?next=" + encodeURIComponent("/invite/" + token)} replace />;
  }

  if (inviteJoinRequestStatus === "pending_approval" && !canCompleteAcceptedHumanInvite) {`;

// file, text upstream carries, its replacement, the counts allowed, and code
// appended to the file once the replacements are made; or a file the patches
// create, with its content
export const PATCHES = [
  { file: OIDC_MODULE_FILE, create: OIDC_MODULE },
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
      ["  const mutation = useMutation({", AUTH_PAGE_START, [1]],
      [
        "  if (healthQuery.isLoading || isSessionLoading || session) {",
        "  if (healthQuery.isLoading || isSessionLoading || session || oidcRedirecting) {",
        [1],
      ],
      ['            {mode === "sign_in"\n              ? "Use your email and password to access this instance."', AUTH_PAGE_SUBTITLE, [1]],
      ['          <form\n            className="mt-6 space-y-4"', AUTH_PAGE_BUTTON, [1]],
      ['              {mode === "sign_in" ? "Create one" : "Sign in"}\n            </button>\n          </div>\n', AUTH_PAGE_FORM_END, [1]],
    ],
  },
  {
    file: "ui/src/components/CloudAccessGate.tsx",
    replacements: [
      ['import { clearCloudSignInAttempt } from "@/lib/cloud-sign-in";\n', GATE_IMPORT, [1]],
      [
        '&& data.bootstrapStatus === "bootstrap_pending"\n',
        '&& data.bootstrapStatus === "bootstrap_pending" && !paperclipOidc()?.adminGroup\n',
        [1],
      ],
      [
        'const isBootstrapPending = isAuthenticatedMode && healthQuery.data?.bootstrapStatus === "bootstrap_pending";',
        'const isBootstrapPending = isAuthenticatedMode && healthQuery.data?.bootstrapStatus === "bootstrap_pending" && !paperclipOidc()?.adminGroup;',
        [1],
      ],
      ["  if (isBootstrapPending) {\n", GATE_SIGN_IN, [1]],
    ],
  },
  {
    file: "ui/src/pages/InviteLanding.tsx",
    replacements: [
      ['import { Link, useNavigate, useParams } from "@/lib/router";\n', INVITE_IMPORT, [1]],
      ['  if (inviteJoinRequestStatus === "pending_approval" && !canCompleteAcceptedHumanInvite) {', INVITE_SIGN_IN, [1]],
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
      ["const defaultAuth = betterAuth(authConfig);", "paperclipOidcAuthConfig(authConfig, paperclipOidcUpstream(db));\n    const defaultAuth = betterAuth(authConfig);", [1]],
    ],
    append: BETTER_AUTH_APPEND,
  },
  { file: "server/dist/services/board-auth.js", replacements: [], append: BOARD_AUTH_APPEND },
  {
    file: "server/dist/middleware/auth.js",
    replacements: [["        if (boardKey) {\n            const access = await boardAuth.resolveBoardAccess(boardKey.userId);\n", MIDDLEWARE_BOARD_KEY, [1]]],
    append: BOARD_KEY_IMPORT("../services/board-auth.js"),
  },
  {
    file: "server/dist/services/public-mcp/oauth.js",
    replacements: [['        if (grant.purpose !== "personal")\n            throw invalidGrant();\n', MCP_PERSONAL_GRANT, [1]]],
    append: BOARD_KEY_IMPORT("../board-auth.js"),
  },
];

const MANIFEST = "ui/public/site.webmanifest";

// No patch covers the handoff of a task, so the code the server loads uses its table only in HANDOFF_TABLE_USES, each statement once while its file exists.
export const HANDOFF_ACTOR = "restoreCaseHandoffActor";
// SQL ignores the case of a name without quotes; only the definition of the table may name its constraints case_handoffs_…
const HANDOFF_DEFINITION = "packages/db/src/schema/cases.ts";
const handoffUses = (file, text) =>
  (text.match(/\bcaseHandoffs\b/g) ?? []).length + (text.match(file === HANDOFF_DEFINITION ? /\bcase_handoffs\b/gi : /\bcase_handoffs\w*/gi) ?? []).length;
export const HANDOFF_TABLE_USES = {
  "server/dist/services/agent-deletion.js": [
    'issueComments, caseHandoffs, principalPermissionGrants } from "@paperclipai/db";',
    "// Dormant case_handoffs rows have ON DELETE RESTRICT on from_agent_id / to_agent_id.",
    "await tx.delete(caseHandoffs).where(and(eq(caseHandoffs.companyId, companyId), or(eq(caseHandoffs.fromAgentId, id), eq(caseHandoffs.toAgentId, id))));",
  ],
  "packages/db/src/schema/cases.ts": ['export const caseHandoffs = pgTable("case_handoffs", {'],
  "packages/db/src/schema/index.ts": ["  cases,\n  caseHandoffs,\n  caseAccessSources,\n"],
};
// the code the server loads: its compiled modules, and every code file of the
// workspace packages below packages outside node_modules, which the tsx loader
// also runs as TypeScript
const CODE = /\.(?:[cm]?js|[cm]?ts)$/;
const HANDOFF_RISK = "which uses the board API key or the personal connection to the MCP gateway of its user without the check of his last sign-in through the provider";

export function handoffFindings(app) {
  const findings = [];
  // the entries of a directory, a symlink resolved to what it names; one that
  // names nothing is a finding
  const entries = (directory) =>
    fs.readdirSync(path.join(app, directory)).sort().flatMap((name) => {
      const file = path.posix.join(directory, name);
      try {
        return [{ file, name, directory: fs.statSync(path.join(app, file)).isDirectory() }];
      } catch (error) {
        findings.push(`${file} cannot be read (${error.code}): the build cannot check that it runs no handoff of a task`);
        return [];
      }
    });
  // every directory once, also where symlinks lead to it twice or in a circle
  const visited = (seen, directory) => {
    const real = fs.realpathSync(path.join(app, directory));
    if (seen.has(real)) return true;
    seen.add(real);
    return false;
  };
  const check = (file, text) => {
    if (text.includes(HANDOFF_ACTOR)) {
      findings.push(`${file} carries ${HANDOFF_ACTOR}: upstream runs the handoff of a task again, ${HANDOFF_RISK}; patch it before the build`);
    }
    let known = 0;
    for (const statement of HANDOFF_TABLE_USES[file] ?? []) {
      const found = count(text, statement);
      if (found !== 1) {
        findings.push(
          `${file} carries ${JSON.stringify(statement.trim())} ${found} times instead of 1: upstream changed its use of the table of the handoffs of tasks; ` +
            "check that it runs no handoff and adapt HANDOFF_TABLE_USES",
        );
      }
      known += found * handoffUses(file, statement);
    }
    const uses = handoffUses(file, text);
    if (uses > known) {
      findings.push(
        `${file} uses the table of the handoffs of tasks (caseHandoffs, case_handoffs) ${uses - known} times beyond the statements the patches allow: ` +
          `upstream may run the handoff of a task again, ${HANDOFF_RISK}; patch it before the build`,
      );
    }
  };
  const scanned = new Set();
  const scan = (directory) => {
    if (visited(scanned, directory)) return;
    for (const entry of entries(directory)) {
      if (entry.directory) {
        if (entry.name !== "node_modules") scan(entry.file);
      } else if (CODE.test(entry.name)) check(entry.file, fs.readFileSync(path.join(app, entry.file), "utf8"));
    }
  };
  scan("server/dist");
  if (fs.existsSync(path.join(app, "packages"))) scan("packages");
  return findings;
}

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

// The access service of upstream, which the sign-in through the provider
// calls for the roles from the groups (oidcAuthConfig, applyGroupAccess);
// without it every sign-in with OIDC_ADMIN_GROUP ends in group_sync_failed.
export const ACCESS_SERVICE = "server/dist/services/access.js";
export const ACCESS_METHODS = ["promoteInstanceAdmin", "demoteInstanceAdmin", "getMembership", "ensureMembership", "ensureRoleDefaultGrants"];
// paperclip-users, beside the configuration in the image, names the postgres
// client of upstream it reads the database with (POSTGRES_CLIENT of app/users.mjs)
const USERS = path.join(path.dirname(CONFIGURATION), "users.mjs");

async function usersPostgresClient() {
  try {
    return (await import(pathToFileURL(USERS).href)).POSTGRES_CLIENT ?? null;
  } catch (error) {
    return error;
  }
}

// The findings on the compiled access service: the exported function
// accessService, and every method the sign-in calls in the object it returns.
export function accessServiceFindings(text) {
  const unusable = "the sign-in cannot set the roles from the groups of the provider";
  if (text === null) return [`${ACCESS_SERVICE} is missing: ${unusable}`];
  const start = text.search(/^export function accessService\(/m);
  if (start < 0) return [`${ACCESS_SERVICE} exports no function accessService: ${unusable}`];
  // the end of accessService, and the last return statement at the indentation of its body
  const end = text.indexOf("\n    };\n}", start);
  const open = end < 0 ? -1 : text.lastIndexOf("\n    return {\n", end);
  const body = open < start ? "" : text.slice(open + "\n    return {\n".length, end);
  const keys = new Set(body.split("\n").map((line) => line.trim().match(/^([A-Za-z_$][\w$]*)\s*[,:]?$|^([A-Za-z_$][\w$]*)\s*:/)).filter(Boolean).map((match) => match[1] ?? match[2]));
  const missing = ACCESS_METHODS.filter((name) => !keys.has(name));
  return missing.length ? [`the accessService of ${ACCESS_SERVICE} returns no ${missing.join(", ")}: ${unusable}`] : [];
}

// The check of Better Auth that refuses the link of a provider account to the
// user with its email address unless paperclip-users link named the account
// (refuseUnnamedLink of app/configuration.mjs): oidcAuthConfig switches
// implicit linking on and requireLocalEmailVerified off, so a Better Auth that
// no longer calls user.validateUserInfo, or calls it under another name or
// action, would hand an existing account to any account of the provider with
// its email address. File, pattern, and what it checks.
export const BETTER_AUTH_DIST = "server/node_modules/better-auth/dist";
export const LINK_CHECKS = [
  [
    `${BETTER_AUTH_DIST}/utils/validate-user-info.mjs`,
    /const validate = ctx\.context\.options\.user\?\.validateUserInfo;[\s\S]*?if \(result\?\.error\) throw new APIError\("FORBIDDEN"/,
    "assertValidUserInfo calls user.validateUserInfo and refuses on its error",
  ],
  [
    `${BETTER_AUTH_DIST}/oauth2/link-account.mjs`,
    /await assertValidUserInfo\(c, \{[^;]*?action: "link-account"\s*\}\s*\}\);\s*const createdAccount = await c\.context\.internalAdapter\.linkAccount\(/,
    'the implicit link calls assertValidUserInfo with the action "link-account" before it links the account',
  ],
  [
    `${BETTER_AUTH_DIST}/oauth2/link-account.mjs`,
    /await assertValidUserInfo\(c, \{[^;]*?action: "sign-in"\s*\}\s*\}\);/,
    'the sign-in of a linked account calls assertValidUserInfo with the action "sign-in"',
  ],
];

// The checks of the built result; every finding names its file. postgresClient
// is the client paperclip-users names, null when it names none, or the error
// that stopped its import.
export function verifyBuild(app, postgresClient) {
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
  if (!scripts.some((name) => read(`${dist}/assets/${name}`).includes("paperclip-oidc-admin-group"))) {
    findings.push(`no script in ${dist}/assets reads paperclip-oidc-admin-group: the board offers the claim of the first admin despite OIDC_ADMIN_GROUP`);
  }

  const manifest = JSON.parse(read(`${dist}/site.webmanifest`));
  const manifestUrls = [manifest.id, manifest.start_url, manifest.scope, ...(manifest.icons ?? []).map((icon) => icon.src)];
  const manifestOutside = manifestUrls.filter((url) => typeof url === "string" && url.startsWith("/"));
  if (manifestOutside.length) findings.push(`${dist}/site.webmanifest names root-absolute URLs: ${manifestOutside.join(", ")}`);
  if (!exists(`${dist}/paperclip-base-path.js`)) findings.push(`${dist}/paperclip-base-path.js is missing`);

  for (const patch of PATCHES.filter((entry) => entry.file.startsWith("server/"))) {
    if (!read(patch.file).includes(MARK)) findings.push(`${patch.file} is not patched`);
  }
  findings.push(...handoffFindings(app));
  for (const [file, pattern, what] of LINK_CHECKS) {
    if (!exists(file)) findings.push(`${file} is missing: Better Auth cannot be checked to refuse an unnamed link of an existing account`);
    else if (!pattern.test(read(file))) findings.push(`${file} no longer shows that ${what}: an account of the provider could take over the existing account with its email address`);
  }
  findings.push(...accessServiceFindings(exists(ACCESS_SERVICE) ? read(ACCESS_SERVICE) : null));
  if (postgresClient instanceof Error) findings.push(`${USERS} cannot be loaded (${postgresClient.message}): paperclip-users cannot read the database`);
  else if (!postgresClient) findings.push(`${USERS} names no postgres client: paperclip-users cannot read the database`);
  else if (!fs.existsSync(postgresClient)) findings.push(`${postgresClient} is missing: paperclip-users cannot read the database`);
  if (!fs.existsSync(CONFIGURATION)) findings.push(`${CONFIGURATION} is missing`);
  return findings;
}

// The bundle upstream's own image starts; the patches leave it as it is, and the
// CMD of this image starts server/dist/index.js instead.
export const UNPATCHED_RUNTIME = "server/dist-runtime";

// what verify reports beside its findings
export function verifyNotes(app) {
  return fs.existsSync(path.join(app, UNPATCHED_RUNTIME))
    ? [`${UNPATCHED_RUNTIME} is the unpatched bundle of upstream; the CMD of the image starts server/dist/index.js and does not run it`]
    : [];
}

export function patchApp(app) {
  const handoff = handoffFindings(app);
  if (handoff.length) throw new PatchError(handoff.join("\n"));
  for (const patch of PATCHES) {
    const file = path.join(app, patch.file);
    if (patch.create !== undefined) {
      if (fs.existsSync(file)) throw new PatchError(`${patch.file} exists already; upstream added a file of that name, check whether the patch still applies`);
      fs.writeFileSync(file, patch.create);
      continue;
    }
    fs.writeFileSync(file, patchText(patch.file, fs.readFileSync(file, "utf8"), patch));
  }
  const manifest = path.join(app, MANIFEST);
  fs.writeFileSync(manifest, relativeManifest(fs.readFileSync(manifest, "utf8")));
}

async function main() {
  const [command, app] = process.argv.slice(2);
  try {
    if (command === "patch" && app) {
      patchApp(app);
      console.log(`patch-upstream: ${PATCHES.length} files and ${MANIFEST} patched`);
    } else if (command === "verify" && app) {
      const findings = verifyBuild(app, await usersPostgresClient());
      if (findings.length) throw new PatchError(findings.join("\n"));
      for (const note of verifyNotes(app)) console.log(`patch-upstream: ${note}`);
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
