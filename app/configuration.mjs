// Settings of the image, the helpers that serve Paperclip below a base path,
// the sign-in through OpenID Connect, and the client address the rate limit of
// Better Auth counts.
//
// serve.mjs, which node loads before Paperclip (--import), checks the settings
// once and installs the request handling; the upstream modules the build
// patches (bin/patch-upstream.mjs) import the helpers for the page and for
// Better Auth. Without PAPERCLIP_BASE_PATH and OIDC_ISSUER_URL every helper
// returns what upstream has, so Paperclip serves at the root as before.
import { readFileSync } from "node:fs";
import net from "node:net";

// The placeholder the UI build writes in front of every URL of index.html;
// the server replaces it with the base path when it sends the page.
export const BASE_PATH_PLACEHOLDER = "/__PAPERCLIP_BASE_PATH__";

const SEGMENT = /^[A-Za-z0-9._~-]+$/;

export class ConfigurationError extends Error {}

// PAPERCLIP_BASE_PATH: "" for the root, otherwise "/segment[/segment...]"
// without a trailing slash.
export function parseBasePath(value) {
  const raw = (value ?? "").trim();
  if (raw === "" || raw === "/") return "";
  const trimmed = raw.replace(/\/+$/, "");
  const segments = trimmed.split("/");
  const valid =
    segments.length >= 2 &&
    segments[0] === "" &&
    segments.slice(1).every((segment) => SEGMENT.test(segment) && segment !== "." && segment !== "..");
  if (!valid) {
    throw new ConfigurationError(
      `PAPERCLIP_BASE_PATH is ${JSON.stringify(value)}; it must be a path such as /paperclip: ` +
        "a leading slash, then segments of letters, digits, '.', '_', '~' and '-'",
    );
  }
  return trimmed;
}

// With a base path, PAPERCLIP_PUBLIC_URL, when set, ends in exactly that path:
// Paperclip builds the links it hands out and the API address of its agents
// from it.
export function checkPublicUrl(basePath, publicUrl) {
  const value = (publicUrl ?? "").trim();
  if (!basePath || !value) return;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigurationError(`PAPERCLIP_PUBLIC_URL is ${JSON.stringify(publicUrl)}, which is no URL`);
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (path !== basePath) {
    throw new ConfigurationError(
      `PAPERCLIP_PUBLIC_URL is ${value}, its path ${JSON.stringify(path || "/")} differs from ` +
        `PAPERCLIP_BASE_PATH ${JSON.stringify(basePath)}; set PAPERCLIP_PUBLIC_URL to ${url.origin}${basePath}`,
    );
  }
}

// The content of the secret file that the variable fileVariable names.
function readSecretFile(fileVariable, file) {
  let value;
  try {
    value = readFileSync(file, "utf8").trim();
  } catch (error) {
    throw new ConfigurationError(`${fileVariable} names ${file}, which cannot be read: ${error.code ?? error.message}`);
  }
  if (!value) throw new ConfigurationError(`${fileVariable} names ${file}, which is empty`);
  return value;
}

// NAME_FILE names a file whose content becomes NAME, as a Docker secret is
// handed over; NAME_FILE is removed from the environment.
export function secretFromFile(env, name) {
  const fileVariable = `${name}_FILE`;
  if (!(fileVariable in env)) return;
  const file = env[fileVariable];
  delete env[fileVariable];
  if (!file) return;
  if (env[name]) throw new ConfigurationError(`${name} and ${fileVariable} are both set; set one of them`);
  env[name] = readSecretFile(fileVariable, file);
}

// The provider id of the sign-in through OpenID Connect: Better Auth routes it
// at /api/auth/sign-in/social and /api/auth/callback/<id>, and the sign-in
// page reads it from the head of the page.
export const OIDC_PROVIDER_ID = "oidc";

function absoluteHttpUrl(variable, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigurationError(`${variable} is ${JSON.stringify(value)}, which is no URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigurationError(`${variable} is ${JSON.stringify(value)}; it must be an http or https address`);
  }
  return url;
}

// The settings of the sign-in through OpenID Connect, null without
// OIDC_ISSUER_URL. The client secret stays in its file until oidcAuthConfig
// reads it.
export function oidcSettings(env = process.env) {
  const issuer = (env.OIDC_ISSUER_URL ?? "").trim();
  if (!issuer) return null;
  absoluteHttpUrl("OIDC_ISSUER_URL", issuer);
  const clientId = (env.OIDC_CLIENT_ID ?? "").trim();
  if (!clientId) throw new ConfigurationError("OIDC_ISSUER_URL is set and OIDC_CLIENT_ID is not; set the client ID of Paperclip at the identity provider");
  const clientSecretFile = (env.OIDC_CLIENT_SECRET_FILE ?? "").trim();
  if (!clientSecretFile) {
    throw new ConfigurationError(
      "OIDC_ISSUER_URL is set and OIDC_CLIENT_SECRET_FILE is not; set it to the file of the client secret, such as /run/secrets/paperclip_oidc_client_secret",
    );
  }
  const publicUrl = (env.PAPERCLIP_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  if (!publicUrl) {
    throw new ConfigurationError(
      `OIDC_ISSUER_URL is set and PAPERCLIP_PUBLIC_URL is not; the identity provider returns to <PAPERCLIP_PUBLIC_URL>/api/auth/callback/${OIDC_PROVIDER_ID}`,
    );
  }
  absoluteHttpUrl("PAPERCLIP_PUBLIC_URL", publicUrl);
  const scopes = (env.OIDC_SCOPES ?? "").split(/[\s,]+/).filter(Boolean);
  const autoRedirect = (env.OIDC_AUTO_REDIRECT ?? "").trim().toLowerCase();
  if (!["", "true", "false"].includes(autoRedirect)) {
    throw new ConfigurationError(`OIDC_AUTO_REDIRECT is ${JSON.stringify(env.OIDC_AUTO_REDIRECT)}; set true or false`);
  }
  return {
    issuer,
    discoveryUrl: `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`,
    clientId,
    clientSecretFile,
    scopes: scopes.length ? scopes : ["openid", "profile", "email"],
    providerName: (env.OIDC_PROVIDER_NAME ?? "").trim() || "Authentik",
    autoRedirect: autoRedirect === "true",
    redirectUri: `${publicUrl}/api/auth/callback/${OIDC_PROVIDER_ID}`,
  };
}

// The start check: the settings, and the client secret in its file.
export function checkOidc(env = process.env) {
  const settings = oidcSettings(env);
  if (settings) readSecretFile("OIDC_CLIENT_SECRET_FILE", settings.clientSecretFile);
  return settings;
}

// Adds the sign-in through OpenID Connect to the Better Auth options of
// upstream: the generic OAuth plugin of Better Auth with discovery, PKCE and a
// verified ID token. A sign-in whose email belongs to an existing account
// links nothing by itself: the account signs in with its password once, and
// the sign-in page then links it from that session (link-social). Errors of
// the provider's callback return to the sign-in page. Without
// OIDC_ISSUER_URL the options stay as upstream sets them.
export function oidcAuthConfig(authConfig, genericOAuth, env = process.env) {
  const settings = oidcSettings(env);
  if (!settings) return authConfig;
  const provider = genericOAuth({
    config: [
      {
        providerId: OIDC_PROVIDER_ID,
        name: settings.providerName,
        discoveryUrl: settings.discoveryUrl,
        clientId: settings.clientId,
        clientSecret: readSecretFile("OIDC_CLIENT_SECRET_FILE", settings.clientSecretFile),
        scopes: settings.scopes,
        redirectURI: settings.redirectUri,
        pkce: true,
        requireIdTokenVerification: true,
        // upstream's switch that closes the sign-up closes it for the provider too
        disableSignUp: Boolean(authConfig.emailAndPassword?.disableSignUp),
      },
    ],
  });
  authConfig.plugins = [...(authConfig.plugins ?? []), provider];
  authConfig.account = {
    ...authConfig.account,
    accountLinking: {
      ...authConfig.account?.accountLinking,
      enabled: true,
      disableImplicitLinking: true,
      trustedProviders: [OIDC_PROVIDER_ID],
    },
  };
  authConfig.onAPIError = { ...authConfig.onAPIError, errorURL: "/auth" };
  return authConfig;
}

// The client address of a request, which the rate limit of Better Auth counts.
// Better Auth sees only the headers of a request, never the address of its
// connection, so serve.mjs writes the client address into this header of every
// request, over any value the request brings, and Better Auth reads it alone.
export const CLIENT_ADDRESS_HEADER = "x-paperclip-client-address";

// The private networks, where the proxies of a swarm run. 127.0.0.1 and ::1 are
// not among them, so a process inside the container cannot name another client.
export const DEFAULT_FORWARDED_TRUSTED_NETWORKS = "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";

// FORWARDED_TRUSTED_NETWORKS: the addresses and networks of the proxies whose
// X-Forwarded-For counts, IPv4 or IPv6 with an optional prefix length,
// separated by commas or spaces; unset gives the private networks, empty none.
// Returns a BlockList, or null without an entry.
export function trustedNetworks(env = process.env) {
  const value = env.FORWARDED_TRUSTED_NETWORKS ?? DEFAULT_FORWARDED_TRUSTED_NETWORKS;
  const entries = value.split(/[\s,]+/).filter(Boolean);
  const list = new net.BlockList();
  for (const entry of entries) {
    const [address, prefix, ...rest] = entry.split("/");
    const type = net.isIPv4(address) ? "ipv4" : net.isIPv6(address) ? "ipv6" : null;
    const bits = type === "ipv4" ? 32 : 128;
    const valid = type && rest.length === 0 && (prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= bits));
    if (!valid) {
      throw new ConfigurationError(
        `invalid FORWARDED_TRUSTED_NETWORKS entry '${entry}': it must be an IPv4 or IPv6 address with an optional prefix length`,
      );
    }
    list.addSubnet(address, prefix === undefined ? bits : Number(prefix), type);
  }
  return entries.length ? list : null;
}

// An IPv4 address that node writes as IPv6 (::ffff:10.0.0.5) is the IPv4 address.
function plainAddress(value) {
  const address = String(value ?? "").trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  return mapped && net.isIPv4(mapped[1]) ? mapped[1] : address;
}

function inNetworks(networks, address) {
  const type = net.isIPv4(address) ? "ipv4" : net.isIPv6(address) ? "ipv6" : null;
  return Boolean(type) && networks.check(address, type);
}

// The client of a request from the address peer with the X-Forwarded-For
// header forwardedFor. From a trusted proxy: the last address of the header
// that lies in no trusted network, or the first when all of them do; the
// search stops at an entry that is no address and takes the hop after it. From
// any other address: that address, whatever the header says.
export function clientAddress(peer, forwardedFor, networks) {
  let client = plainAddress(peer);
  if (!networks || !inNetworks(networks, client)) return client;
  const chain = [forwardedFor ?? ""].flat().join(",").split(",").map(plainAddress).filter(Boolean);
  for (let index = chain.length - 1; index >= 0; index--) {
    if (!net.isIP(chain[index])) return client;
    client = chain[index];
    if (!inNetworks(networks, client)) return client;
  }
  return client;
}

// The client address options of Better Auth: its rate limit reads the header
// serve.mjs writes, and nothing the client sends.
export function ipAddressOptions() {
  return { ipAddressHeaders: [CLIENT_ADDRESS_HEADER] };
}

function escapeAttribute(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Head of the page with OpenID Connect: the provider the sign-in page offers.
export function oidcHead(env = process.env) {
  const settings = oidcSettings(env);
  if (!settings) return "";
  return [
    `<meta name="paperclip-oidc-provider-id" content="${OIDC_PROVIDER_ID}" />`,
    `<meta name="paperclip-oidc-provider" content="${escapeAttribute(settings.providerName)}" />`,
    `<meta name="paperclip-oidc-auto-redirect" content="${settings.autoRedirect}" />`,
  ].join("\n");
}

// Where a request path lies relative to the base path:
// "inside" with the path below it, "bare" with the address of its slash form,
// "outside" unchanged. Requests outside the base path are served as at the
// root, for the clients inside the container: the health check and the
// agents Paperclip starts.
export function routeRequestUrl(url, basePath) {
  if (!basePath || typeof url !== "string" || url[0] !== "/") return { kind: "outside", url };
  const end = url.search(/[?#]/);
  const path = end < 0 ? url : url.slice(0, end);
  const rest = end < 0 ? "" : url.slice(end);
  if (path === basePath) return { kind: "bare", url: `${basePath}/${rest}` };
  if (path.startsWith(`${basePath}/`)) return { kind: "inside", url: url.slice(basePath.length) };
  return { kind: "outside", url };
}

// Upstream redirects to root-absolute addresses of its own; below the base
// path they get the base path in front. Other addresses stay as they are.
export function prefixLocation(value, basePath) {
  if (!basePath || typeof value !== "string") return value;
  if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return value;
  return basePath + value;
}

export function currentBasePath(env = process.env) {
  return parseBasePath(env.PAPERCLIP_BASE_PATH);
}

// Better Auth takes a path in its base URL as the path of its own routes,
// which upstream mounts at /api/auth below the base path; it gets the origin.
export function authBaseUrl(url, env = process.env) {
  if (!url || !currentBasePath(env)) return url;
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

// Head of the page below a base path, ahead of every URL of the page: the
// base path for the bundle and the script that puts it in front of the
// root-absolute URLs the bundle requests (paperclip-base-path.js).
export function basePathHead(env = process.env) {
  const basePath = currentBasePath(env);
  if (!basePath) return "";
  return [
    `<script>globalThis.__paperclipBasePath = ${JSON.stringify(basePath)};</script>`,
    `<script src="${basePath}/paperclip-base-path.js"></script>`,
  ].join("\n");
}

// The page as the server sends it: the placeholder of the UI build replaced
// by the base path, which is empty at the root.
export function fillBasePath(html, env = process.env) {
  return html.split(BASE_PATH_PLACEHOLDER).join(currentBasePath(env));
}
