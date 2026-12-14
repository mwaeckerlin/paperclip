// Unit tests of app/configuration.mjs: the settings and the helpers the server
// and the patched upstream modules use.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ConfigurationError,
  applyGroupAccess,
  authBaseUrl,
  basePathHead,
  boardKeySignInRefusal,
  checkOidc,
  checkPublicUrl,
  claimRefusal,
  clientAddress,
  durationText,
  fillBasePath,
  groupAccess,
  idTokenClaims,
  ipAddressOptions,
  isClaimRequest,
  memberCompany,
  oidcAuthConfig,
  oidcHead,
  oidcSettings,
  parseBasePath,
  prefixLocation,
  routeRequestUrl,
  secretFromFile,
  sessionMaxAge,
  signInMarker,
  trustedNetworks,
} from "./configuration.mjs";

// the lines console.warn writes during the test, for the refusals the log names
function warnings(t) {
  const lines = [];
  t.mock.method(console, "warn", (line) => lines.push(line));
  return lines;
}

test("the base path is a path, unset or / is the root", () => {
  assert.equal(parseBasePath(undefined), "");
  assert.equal(parseBasePath(""), "");
  assert.equal(parseBasePath("/"), "");
  assert.equal(parseBasePath("/paperclip"), "/paperclip");
  assert.equal(parseBasePath("/paperclip/"), "/paperclip");
  assert.equal(parseBasePath(" /tools/paper-clip_1.x~ "), "/tools/paper-clip_1.x~");
});

test("a base path that is no path stops the start and names the variable", () => {
  for (const value of ["paperclip", "/a b", "//evil.example", "/x/../y", "/x/./y", "/a<script>", "https://host/paperclip", "/%2e%2e"]) {
    assert.throws(() => parseBasePath(value), /PAPERCLIP_BASE_PATH is .* it must be a path such as \/paperclip/, value);
  }
});

test("the public URL ends in the base path", () => {
  checkPublicUrl("/paperclip", "https://swarm-01/paperclip");
  checkPublicUrl("/paperclip", "https://swarm-01/paperclip/");
  checkPublicUrl("/paperclip", "");
  checkPublicUrl("/paperclip", undefined);
  checkPublicUrl("", "https://swarm-01/anything");
  assert.throws(() => checkPublicUrl("/paperclip", "https://swarm-01"),
    /PAPERCLIP_PUBLIC_URL is https:\/\/swarm-01, its path "\/" differs from PAPERCLIP_BASE_PATH "\/paperclip"; set PAPERCLIP_PUBLIC_URL to https:\/\/swarm-01\/paperclip/);
  assert.throws(() => checkPublicUrl("/paperclip", "https://swarm-01/other"), /its path "\/other" differs/);
  assert.throws(() => checkPublicUrl("/paperclip", "swarm-01/paperclip"), /PAPERCLIP_PUBLIC_URL is "swarm-01\/paperclip", which is no URL/);
});

test("the secret comes from its file and leaves the file variable out of the environment", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-secret-"));
  const file = path.join(directory, "secret");
  fs.writeFileSync(file, "a-secret-of-the-unit-test\n");
  const env = { BETTER_AUTH_SECRET_FILE: file };
  secretFromFile(env, "BETTER_AUTH_SECRET");
  assert.deepEqual(env, { BETTER_AUTH_SECRET: "a-secret-of-the-unit-test" });

  const empty = path.join(directory, "empty");
  fs.writeFileSync(empty, "\n");
  assert.throws(() => secretFromFile({ BETTER_AUTH_SECRET_FILE: empty }, "BETTER_AUTH_SECRET"), /BETTER_AUTH_SECRET_FILE names .*empty, which is empty/);
  assert.throws(() => secretFromFile({ BETTER_AUTH_SECRET_FILE: path.join(directory, "missing") }, "BETTER_AUTH_SECRET"),
    /BETTER_AUTH_SECRET_FILE names .*missing, which cannot be read: ENOENT/);
  assert.throws(() => secretFromFile({ BETTER_AUTH_SECRET: "x", BETTER_AUTH_SECRET_FILE: file }, "BETTER_AUTH_SECRET"),
    /BETTER_AUTH_SECRET and BETTER_AUTH_SECRET_FILE are both set; set one of them/);

  const direct = { BETTER_AUTH_SECRET: "direct" };
  secretFromFile(direct, "BETTER_AUTH_SECRET");
  assert.deepEqual(direct, { BETTER_AUTH_SECRET: "direct" });
  const unset = { BETTER_AUTH_SECRET_FILE: "" };
  secretFromFile(unset, "BETTER_AUTH_SECRET");
  assert.deepEqual(unset, {});
  fs.rmSync(directory, { recursive: true });
});

test("a request below the base path loses the base path, the bare base path goes to its slash form", () => {
  assert.deepEqual(routeRequestUrl("/paperclip/api/health?x=1", "/paperclip"), { kind: "inside", url: "/api/health?x=1" });
  assert.deepEqual(routeRequestUrl("/paperclip/", "/paperclip"), { kind: "inside", url: "/" });
  assert.deepEqual(routeRequestUrl("/paperclip", "/paperclip"), { kind: "bare", url: "/paperclip/" });
  assert.deepEqual(routeRequestUrl("/paperclip?next=%2F", "/paperclip"), { kind: "bare", url: "/paperclip/?next=%2F" });
  assert.deepEqual(routeRequestUrl("/paperclipx/api", "/paperclip"), { kind: "outside", url: "/paperclipx/api" });
  assert.deepEqual(routeRequestUrl("/api/health", "/paperclip"), { kind: "outside", url: "/api/health" });
  assert.deepEqual(routeRequestUrl("/paperclip/api", ""), { kind: "outside", url: "/paperclip/api" });
  assert.deepEqual(routeRequestUrl("http://host/paperclip/api", "/paperclip"), { kind: "outside", url: "http://host/paperclip/api" });
});

test("a root-absolute redirect gets the base path, any other stays", () => {
  assert.equal(prefixLocation("/auth?next=%2F", "/paperclip"), "/paperclip/auth?next=%2F");
  assert.equal(prefixLocation("/", "/paperclip"), "/paperclip/");
  assert.equal(prefixLocation("https://github.com/login", "/paperclip"), "https://github.com/login");
  assert.equal(prefixLocation("//cdn.example.org/x", "/paperclip"), "//cdn.example.org/x");
  assert.equal(prefixLocation("/\\evil.example", "/paperclip"), "/\\evil.example");
  assert.equal(prefixLocation("relative", "/paperclip"), "relative");
  assert.equal(prefixLocation("/auth", ""), "/auth");
});

test("Better Auth gets the origin below a base path, upstream's URL at the root", () => {
  assert.equal(authBaseUrl("https://swarm-01/paperclip", { PAPERCLIP_BASE_PATH: "/paperclip" }), "https://swarm-01");
  assert.equal(authBaseUrl("http://proxy:8080/paperclip", { PAPERCLIP_BASE_PATH: "/paperclip" }), "http://proxy:8080");
  assert.equal(authBaseUrl("https://swarm-01/paperclip", {}), "https://swarm-01/paperclip");
  assert.equal(authBaseUrl(undefined, { PAPERCLIP_BASE_PATH: "/paperclip" }), undefined);
});

test("the page names the base path ahead of the bundle, and nothing at the root", () => {
  assert.equal(basePathHead({}), "");
  assert.equal(basePathHead({ PAPERCLIP_BASE_PATH: "/paperclip" }),
    '<script>globalThis.__paperclipBasePath = "/paperclip";</script>\n<script src="/paperclip/paperclip-base-path.js"></script>');
});

// a client secret file of the unit test, removed after the test
function secretFile(t, content) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-oidc-"));
  t.after(() => fs.rmSync(directory, { recursive: true }));
  const file = path.join(directory, "oidc_client_secret");
  fs.writeFileSync(file, content);
  return file;
}

const OIDC = {
  PAPERCLIP_PUBLIC_URL: "https://swarm-01/paperclip/",
  OIDC_ISSUER_URL: "https://swarm-01/auth/application/o/paperclip/",
  OIDC_CLIENT_ID: "paperclip",
  OIDC_CLIENT_SECRET_FILE: "/run/secrets/paperclip_oidc_client_secret",
};

// stands in for genericOAuth of Better Auth and returns the options it gets
const genericOAuth = (options) => ({ id: "generic-oauth", options });

// stands in for APIError of Better Auth
class APIError extends Error {
  constructor(status, body) {
    super(body.message);
    this.status = status;
    this.body = body;
  }
}

// stands in for the access service of upstream and records its calls
function accessService(memberships = {}) {
  const calls = [];
  const record = (name, result) => async (...args) => {
    calls.push([name, ...args]);
    return typeof result === "function" ? result(...args) : result;
  };
  return {
    calls,
    promoteInstanceAdmin: record("promoteInstanceAdmin"),
    demoteInstanceAdmin: record("demoteInstanceAdmin"),
    getMembership: record("getMembership", (companyId) => memberships[companyId] ?? null),
    ensureMembership: record("ensureMembership"),
    ensureRoleDefaultGrants: record("ensureRoleDefaultGrants"),
  };
}

const COMPANY = { id: "0b7c3a52-3f0e-4c1e-9d55-6a1d2b3c4d5e", name: "E2E Company", status: "active" };

// what oidcAuthConfig takes from upstream, with the companies listed, the
// access service given, and the valid markers of paperclip-users link as
// "<user id>:<user name at the provider>"; consumed records each marker looked
// up, removed or not; linked lists the users an account of the provider is
// linked to; signIns records each sign-in recorded for the board API keys,
// caps each end of the sessions from before the start, which shortens capped
// sessions
function upstreamOf({ companies = [COMPANY], access = accessService(), markers = [], linked = [], capped = 0 } = {}) {
  const consumed = [];
  const signIns = [];
  const caps = [];
  return {
    signIns,
    recordSignIn: async (userId, seconds) => {
      signIns.push([userId, seconds]);
    },
    caps,
    capSessions: async (seconds) => {
      caps.push(seconds);
      return capped;
    },
    genericOAuth,
    // createAuthMiddleware of Better Auth hands its function to the hook runner
    createAuthMiddleware: (handler) => handler,
    APIError,
    companies: async (value, byId) => companies.filter((company) => (byId ? company.id : company.name) === value),
    access: async () => access,
    consumed,
    consumeLinkMarker: async (userId, username) => {
      consumed.push(`${userId}:${username}`);
      const index = markers.indexOf(`${userId}:${username}`);
      if (index < 0) return false;
      markers.splice(index, 1);
      return true;
    },
    linkedToProvider: async (userId) => linked.includes(userId),
  };
}

// an ID token with these claims; Better Auth has verified the signature before
const idToken = (claims) => ["eyJhbGciOiJSUzI1NiJ9", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2lnbmF0dXJl"].join(".");

// the data Better Auth hands to validateUserInfo for a sign-in through a provider
const signIn = (groups, providerId = "oidc") => ({
  user: { email: "x@e2e.example" },
  source: { method: "oauth", action: "create-user", oauth: { providerId, accountId: "a1b2", profile: { sub: "a1b2", groups } } },
});

test("without OIDC_ISSUER_URL there is no sign-in through OpenID Connect and the options of upstream stay", () => {
  assert.equal(oidcSettings({}), null);
  assert.equal(oidcSettings({ OIDC_ISSUER_URL: "  ", OIDC_CLIENT_ID: "x" }), null);
  assert.equal(checkOidc({}), null);
  assert.equal(oidcHead({}), "");
  const upstream = { emailAndPassword: { enabled: true }, account: { additionalFields: { issuer: {} } } };
  assert.deepEqual(oidcAuthConfig(structuredClone(upstream), upstreamOf(), {}), upstream);
});

test("the OpenID Connect settings: discovery below the issuer, the redirect URI below the public address, the defaults", () => {
  assert.deepEqual(oidcSettings(OIDC), {
    issuer: "https://swarm-01/auth/application/o/paperclip/",
    discoveryUrl: "https://swarm-01/auth/application/o/paperclip/.well-known/openid-configuration",
    clientId: "paperclip",
    clientSecretFile: "/run/secrets/paperclip_oidc_client_secret",
    scopes: ["openid", "profile", "email"],
    providerName: "Authentik",
    autoRedirect: true,
    redirectUri: "https://swarm-01/paperclip/api/auth/callback/oidc",
    adminGroups: [],
    memberGroups: [],
    memberCompany: null,
    sessionMaxAge: 8 * 3600,
  });
  const set = oidcSettings({ ...OIDC, PAPERCLIP_PUBLIC_URL: "http://paperclip:3100", OIDC_SCOPES: "openid email, groups", OIDC_PROVIDER_NAME: " Keycloak ", OIDC_AUTO_REDIRECT: "TRUE" });
  assert.deepEqual([set.scopes, set.providerName, set.autoRedirect, set.redirectUri], [["openid", "email", "groups"], "Keycloak", true, "http://paperclip:3100/api/auth/callback/oidc"]);
  assert.equal(oidcSettings({ ...OIDC, OIDC_AUTO_REDIRECT: "false" }).autoRedirect, false);
  assert.equal(oidcSettings({ ...OIDC, OIDC_AUTO_REDIRECT: " False " }).autoRedirect, false);
});

test("the groups: names separated by commas, spaces inside a name kept, the company by its name or id", () => {
  const set = oidcSettings({ ...OIDC, OIDC_ADMIN_GROUP: " Platform Admins , Operations,", OIDC_MEMBER_GROUP: "Engineering", OIDC_MEMBER_COMPANY: " E2E Company " });
  assert.deepEqual([set.adminGroups, set.memberGroups, set.memberCompany], [["Platform Admins", "Operations"], ["Engineering"], "E2E Company"]);
  const admins = oidcSettings({ ...OIDC, OIDC_ADMIN_GROUP: "Paperclip Admins" });
  assert.deepEqual([admins.adminGroups, admins.memberGroups, admins.memberCompany], [["Paperclip Admins"], [], null]);
});

test("the session of a sign-in through the provider lasts OIDC_SESSION_MAX_AGE, 8 hours by default, from one minute to 30 days", () => {
  for (const [value, seconds] of [[undefined, 28800], ["", 28800], [" 8h ", 28800], ["30m", 1800], ["90", 90], ["60s", 60], ["1D", 86400], ["30d", 2592000]]) {
    assert.equal(sessionMaxAge(value), seconds, String(value));
    assert.equal(oidcSettings({ ...OIDC, OIDC_SESSION_MAX_AGE: value }).sessionMaxAge, seconds, String(value));
  }
  for (const value of ["59", "0", "31d", "8 hours", "-1h", "1.5h", "h"]) {
    assert.throws(() => oidcSettings({ ...OIDC, OIDC_SESSION_MAX_AGE: value }),
      (error) => error instanceof ConfigurationError && error.message.startsWith(`OIDC_SESSION_MAX_AGE is ${JSON.stringify(value)}; set a duration from 1m to 30d`), value);
  }
  assert.throws(() => oidcSettings({ OIDC_SESSION_MAX_AGE: "8h" }), /OIDC_SESSION_MAX_AGE is set and OIDC_ISSUER_URL is not/);
});

test("a wrong OpenID Connect setting stops the start and names the variable", () => {
  for (const [change, message] of [
    [{ OIDC_ISSUER_URL: "swarm-01/auth" }, /OIDC_ISSUER_URL is "swarm-01\/auth", which is no URL/],
    [{ OIDC_ISSUER_URL: "ftp://swarm-01/auth" }, /OIDC_ISSUER_URL is "ftp:\/\/swarm-01\/auth"; it must be an http or https address/],
    [{ OIDC_CLIENT_ID: "" }, /OIDC_ISSUER_URL is set and OIDC_CLIENT_ID is not/],
    [{ OIDC_CLIENT_SECRET_FILE: undefined }, /OIDC_ISSUER_URL is set and OIDC_CLIENT_SECRET_FILE is not; set it to the file of the client secret/],
    [{ PAPERCLIP_PUBLIC_URL: "" }, /OIDC_ISSUER_URL is set and PAPERCLIP_PUBLIC_URL is not; the identity provider returns to <PAPERCLIP_PUBLIC_URL>\/api\/auth\/callback\/oidc/],
    [{ PAPERCLIP_PUBLIC_URL: "swarm-01/paperclip" }, /PAPERCLIP_PUBLIC_URL is "swarm-01\/paperclip", which is no URL/],
    [{ OIDC_AUTO_REDIRECT: "yes" }, /OIDC_AUTO_REDIRECT is "yes"; set true or false/],
    [{ OIDC_MEMBER_GROUP: "Engineering" }, /OIDC_MEMBER_GROUP is set and OIDC_MEMBER_COMPANY is not; set the name or the id of the company its members join/],
    [{ OIDC_MEMBER_COMPANY: "E2E Company" }, /OIDC_MEMBER_COMPANY is set and OIDC_MEMBER_GROUP is not; set the group whose members join the company/],
    [{ OIDC_MEMBER_GROUP: " , ", OIDC_MEMBER_COMPANY: "E2E Company" }, /OIDC_MEMBER_COMPANY is set and OIDC_MEMBER_GROUP is not/],
    [{ OIDC_MEMBER_GROUP: "Engineering", OIDC_MEMBER_COMPANY: "E2E Company" },
      /OIDC_MEMBER_GROUP is set and OIDC_ADMIN_GROUP is not; set the group whose members are instance admins and create the company of the members/],
  ]) {
    assert.throws(() => oidcSettings({ ...OIDC, ...change }), message, JSON.stringify(change));
  }
  for (const name of ["OIDC_ADMIN_GROUP", "OIDC_MEMBER_GROUP", "OIDC_MEMBER_COMPANY"]) {
    assert.throws(() => oidcSettings({ [name]: "Admins" }), new RegExp(`${name} is set and OIDC_ISSUER_URL is not; the groups come from the ID token of the identity provider`), name);
  }
});

test("the client secret of OpenID Connect comes from its file, and the start stops without it", (t) => {
  const file = secretFile(t, "client-secret-of-the-unit-test\n");
  assert.equal(checkOidc({ ...OIDC, OIDC_CLIENT_SECRET_FILE: file }).clientSecretFile, file);
  assert.throws(() => checkOidc({ ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "\n") }), /OIDC_CLIENT_SECRET_FILE names .*oidc_client_secret, which is empty/);
  assert.throws(() => checkOidc({ ...OIDC, OIDC_CLIENT_SECRET_FILE: "/nonexistent/oidc_client_secret" }),
    /OIDC_CLIENT_SECRET_FILE names \/nonexistent\/oidc_client_secret, which cannot be read: ENOENT/);
});

test("Better Auth gets the provider with discovery, PKCE and a verified ID token, signs in by email and password no more, links by email under the check of Paperclip, keeps a closed sign-up closed, and returns errors to the sign-in page", (t) => {
  const env = { ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n"), OIDC_PROVIDER_NAME: "Authentik" };
  const handoff = { id: "workspace-login-handoff" };
  const before = async (account) => ({ data: account });
  const upstreamHooks = { account: { create: { before } } };
  const upstream = upstreamOf();
  const config = oidcAuthConfig({
    plugins: [handoff],
    emailAndPassword: { enabled: true, requireEmailVerification: false, disableSignUp: false },
    account: { additionalFields: { issuer: {} } },
    session: { freshAge: 600 },
    databaseHooks: upstreamHooks,
  }, upstream, env);
  assert.equal(config.plugins.length, 3);
  assert.equal(config.plugins[0], handoff);
  assert.equal(config.plugins[2].id, "paperclip-oidc-id-token-refusal");
  const { getUserInfo, ...provider } = config.plugins[1].options.config[0];
  assert.deepEqual(provider, {
    providerId: "oidc",
    name: "Authentik",
    discoveryUrl: "https://swarm-01/auth/application/o/paperclip/.well-known/openid-configuration",
    clientId: "paperclip",
    clientSecret: "client-secret-of-the-unit-test",
    scopes: ["openid", "profile", "email"],
    redirectURI: "https://swarm-01/paperclip/api/auth/callback/oidc",
    pkce: true,
    requireIdTokenVerification: true,
    disableSignUp: false,
  });
  assert.equal(typeof getUserInfo, "function");
  // email and password sign in and sign up no more
  assert.deepEqual(config.emailAndPassword, { enabled: false, requireEmailVerification: false, disableSignUp: false });
  // an instance whose sign-up upstream closed creates no account for a new provider account
  const closed = oidcAuthConfig({ emailAndPassword: { enabled: true, disableSignUp: true } }, upstreamOf(), env);
  assert.equal(closed.plugins[0].options.config[0].disableSignUp, true);
  // Better Auth links by email, for an account whose own email is unverified too,
  // and the check of the user info refuses every link paperclip-users link did not name
  assert.deepEqual(config.account, {
    additionalFields: { issuer: {} },
    accountLinking: { enabled: true, disableImplicitLinking: false, requireLocalEmailVerified: false, trustedProviders: ["oidc"] },
  });
  assert.deepEqual(config.onAPIError, { errorURL: "/auth" });
  // a session ends OIDC_SESSION_MAX_AGE after its sign-in, however often it is used
  assert.deepEqual(config.session, { freshAge: 600, expiresIn: 8 * 3600, disableSessionRefresh: true });
  assert.deepEqual(oidcAuthConfig({}, upstreamOf(), { ...env, OIDC_SESSION_MAX_AGE: "30m" }).session, { expiresIn: 1800, disableSessionRefresh: true });
  // the sessions from before the start end OIDC_SESSION_MAX_AGE after their sign-in too
  assert.deepEqual(upstream.caps, [8 * 3600]);
  assert.equal(typeof config.user.validateUserInfo, "function");
  // without a group setting the hooks of the account record the sign-in alone, after those of upstream
  assert.equal(config.databaseHooks.account.create.before, before);
  assert.equal(typeof config.databaseHooks.account.create.after, "function");
  assert.equal(typeof config.databaseHooks.account.update.after, "function");
  assert.equal(oidcAuthConfig({}, upstreamOf(), env).plugins.length, 2);
});

test("the sessions from before the start end OIDC_SESSION_MAX_AGE after their sign-in, the log names how many, and a failure stops the start", async (t) => {
  const env = { ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n"), OIDC_SESSION_MAX_AGE: "30d" };
  const logged = t.mock.method(console, "log", () => {});
  const upstream = upstreamOf({ capped: 3 });
  oidcAuthConfig({}, upstream, env);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(upstream.caps, [30 * 86400]);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments[0]), ["paperclip: 3 sessions from before this start end 30d after their sign-in (OIDC_SESSION_MAX_AGE)"]);
  // no session to shorten, no line
  oidcAuthConfig({}, upstreamOf(), env);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(logged.mock.callCount(), 1);
  // the start stops on a failure, as a session from before would keep its role up to 7 days
  const failed = t.mock.method(console, "error", () => {});
  const exit = t.mock.method(process, "exit", () => {});
  oidcAuthConfig({}, { ...upstreamOf(), capSessions: async () => { throw new Error("connection refused"); } }, env);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(exit.mock.calls.map((call) => call.arguments), [[1]]);
  assert.match(failed.mock.calls[0].arguments[0], /could not limit the sessions from before this start to OIDC_SESSION_MAX_AGE/);
  assert.equal(failed.mock.calls[0].arguments[1].message, "connection refused");
});

test("a board API key works only within OIDC_SESSION_MAX_AGE after the last sign-in of its user through the provider, and without OIDC_ISSUER_URL as upstream has it", () => {
  assert.equal(boardKeySignInRefusal({}), null);
  assert.equal(boardKeySignInRefusal(OIDC),
    "Paperclip accepts a board API key for 8h after the last sign-in of its user through Authentik; sign in to Paperclip through Authentik in the browser, then the key works again");
  assert.match(boardKeySignInRefusal({ ...OIDC, OIDC_SESSION_MAX_AGE: "90", OIDC_PROVIDER_NAME: "Keycloak" }), /^Paperclip accepts a board API key for 90s after the last sign-in of its user through Keycloak; sign in to Paperclip through Keycloak/);
  assert.equal(signInMarker("user-1"), "paperclip-oidc-signin:user-1");
  for (const [seconds, text] of [[28800, "8h"], [1800, "30m"], [90, "90s"], [86400, "1d"], [2592000, "30d"], [5400, "90m"]]) {
    assert.equal(durationText(seconds), text, String(seconds));
  }
});

// the context the hook runner of Better Auth hands to a before hook
const endpoint = (path, body) => ({ path, body });

test("no client signs in or links with an ID token of its own, the sign-in through the provider passes", async (t) => {
  const env = { ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n") };
  const [hook] = oidcAuthConfig({}, upstreamOf(), env).plugins[1].hooks.before;
  assert.equal(hook.matcher(endpoint("/sign-in/social")), true);
  assert.equal(hook.matcher(endpoint("/link-social")), true);
  assert.equal(hook.matcher(endpoint("/callback/:id")), false);
  assert.equal(hook.matcher(endpoint("/sign-in/email")), false);
  for (const path of ["/sign-in/social", "/link-social"]) {
    await assert.rejects(hook.handler(endpoint(path, { provider: "oidc", idToken: { token: idToken({ sub: "a1b2", groups: ["Paperclip Admins"] }) } })),
      (error) => error instanceof APIError && error.status === "FORBIDDEN" && error.body.code === "id_token_sign_in_refused" &&
        error.message === "Paperclip signs in through the sign-in page of the provider alone and takes no ID token from the client", path);
  }
  // the sign-in page starts the sign-in through the provider without an ID token
  assert.equal(await hook.handler(endpoint("/sign-in/social", { provider: "oidc", callbackURL: "/", disableRedirect: true })), undefined);
  assert.equal(await hook.handler(endpoint("/sign-in/social")), undefined);
});

// the data Better Auth hands to validateUserInfo before it links the provider
// account to the user with the same email address
const linkAccount = (groups, userId = "user-1", username = "e2e-admin") => ({
  user: { id: userId, email: "admin@e2e.example" },
  source: { method: "oauth", action: "link-account", oauth: { providerId: "oidc", accountId: "a1b2", profile: { sub: "a1b2", preferred_username: username, groups } } },
});

test("a provider account links to the user with its email only once paperclip-users link named him and that account, and uses up the marker", async (t) => {
  const file = secretFile(t, "client-secret-of-the-unit-test\n");
  const logged = warnings(t);
  const upstream = upstreamOf({ markers: ["user-1:e2e-admin"], linked: ["user-3"] });
  const validate = oidcAuthConfig({}, upstream, { ...OIDC, OIDC_CLIENT_SECRET_FILE: file }).user.validateUserInfo;
  // no marker: refused; the description, which the address of the sign-in page
  // carries, names the command, and the log names the email and the account
  const refused = { error: "account_not_linked", errorDescription: "the administrator links the account in the container with paperclip-users link" };
  assert.deepEqual(await validate(linkAccount([], "user-2")), refused);
  assert.deepEqual(logged, [
    'paperclip: refused the sign-in of "admin@e2e.example", account "e2e-admin" of Authentik: the email address belongs to the Paperclip user "user-2", whom no provider account is linked to; the administrator links him with: paperclip-users link <email> <user name>',
  ]);
  // another account of the provider with the same email: refused, and the marker stays
  assert.deepEqual(await validate(linkAccount([], "user-1", "intruder")), refused);
  assert.match(logged[1], /^paperclip: refused the sign-in of "admin@e2e\.example", account "intruder" of Authentik:/);
  // an account without a user name never links; a user name cannot break the line of the log
  const unnamed = linkAccount([]);
  delete unnamed.source.oauth.profile.preferred_username;
  assert.deepEqual(await validate(unnamed), refused);
  assert.deepEqual(await validate(linkAccount([], "user-1", "x\nforged line")), refused);
  assert.match(logged[3], /account "x\\nforged line" of Authentik/);
  // a user whom another account of the provider is linked to, such as one the
  // provider created again, needs paperclip-users unlink before link
  assert.deepEqual(await validate(linkAccount([], "user-3")), {
    error: "other_account_linked",
    errorDescription: "the administrator links the account in the container with paperclip-users unlink, then paperclip-users link",
  });
  assert.equal(logged[4],
    'paperclip: refused the sign-in of "admin@e2e.example", account "e2e-admin" of Authentik: the email address belongs to the Paperclip user "user-3", whom another account of Authentik is linked to; to link this account to him, the administrator runs: paperclip-users unlink <email>, then paperclip-users link <email> <user name>');
  // the marker links the account it names, once
  assert.equal(await validate(linkAccount([])), undefined);
  assert.equal((await validate(linkAccount([]))).error, "account_not_linked");
  assert.deepEqual(upstream.consumed, ["user-2:e2e-admin", "user-1:intruder", "user-1:x\nforged line", "user-3:e2e-admin", "user-1:e2e-admin", "user-1:e2e-admin"]);
  // a sign-in or a new account of the provider and the link of another provider need no marker
  assert.equal(await validate(signIn([])), undefined);
  assert.equal(await validate({ ...signIn([]), source: { ...signIn([]).source, action: "sign-in" } }), undefined);
  assert.equal(await validate({ ...linkAccount([]), source: { ...linkAccount([]).source, oauth: { providerId: "github" } } }), undefined);
  assert.equal(upstream.consumed.length, 6);
  // the groups decide first: an account they refuse keeps its marker
  const grouped = upstreamOf({ markers: ["user-1:e2e-admin"] });
  const env = { ...OIDC, OIDC_CLIENT_SECRET_FILE: file, OIDC_ADMIN_GROUP: "Paperclip Admins", OIDC_MEMBER_GROUP: "Paperclip Members", OIDC_MEMBER_COMPANY: "E2E Company" };
  const validateGroups = oidcAuthConfig({}, grouped, env).user.validateUserInfo;
  assert.equal((await validateGroups(linkAccount(["Other Team"]))).error, "not_in_group");
  assert.deepEqual(grouped.consumed, []);
  assert.equal(await validateGroups(linkAccount(["Paperclip Admins"])), undefined);
  assert.deepEqual(grouped.consumed, ["user-1:e2e-admin"]);
});

test("the profile of the user comes from the verified ID token alone", async (t) => {
  const env = { ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n") };
  const { getUserInfo } = oidcAuthConfig({}, upstreamOf(), env).plugins[0].options.config[0];
  const claims = { sub: "a1b2", email: "member@e2e.example", email_verified: true, name: "Member", picture: "https://idp/p.png", groups: ["Paperclip Members"] };
  assert.deepEqual(await getUserInfo({ idToken: idToken(claims), accessToken: "opaque" }), {
    ...claims,
    id: "a1b2",
    emailVerified: true,
    image: "https://idp/p.png",
  });
  // without an ID token, or one without a subject, there is no user
  assert.equal(await getUserInfo({ accessToken: "opaque" }), null);
  assert.equal(await getUserInfo({ idToken: idToken({ email: "member@e2e.example" }) }), null);
});

test("the claims of an ID token, and nothing from a token that is no JWS", () => {
  assert.deepEqual(idTokenClaims(idToken({ sub: "a1b2", groups: ["x"] })), { sub: "a1b2", groups: ["x"] });
  for (const token of [undefined, null, "", "abc", "a..c", "a.bm90LWpzb24.c", `a.${Buffer.from("[1]").toString("base64url")}.c`, `a.${Buffer.from("null").toString("base64url")}.c`]) {
    assert.equal(idTokenClaims(token), null, String(token));
  }
});

test("the groups claim: who signs in, who is instance admin, who joins the company", () => {
  const settings = oidcSettings({ ...OIDC, OIDC_ADMIN_GROUP: "Paperclip Admins", OIDC_MEMBER_GROUP: "Paperclip Members, Engineering", OIDC_MEMBER_COMPANY: "E2E Company" });
  assert.deepEqual(groupAccess(["Paperclip Admins"], settings), { allowed: true, admin: true, member: false });
  assert.deepEqual(groupAccess(["Engineering", "Other"], settings), { allowed: true, admin: false, member: true });
  assert.deepEqual(groupAccess(["Paperclip Admins", "Paperclip Members"], settings), { allowed: true, admin: true, member: true });
  assert.deepEqual(groupAccess(["Other Team"], settings), { allowed: false, admin: false, member: false });
  // a missing claim, a single name, names that only differ in case
  assert.deepEqual(groupAccess(undefined, settings), { allowed: false, admin: false, member: false });
  assert.deepEqual(groupAccess("Paperclip Admins", settings), { allowed: true, admin: true, member: false });
  assert.deepEqual(groupAccess(["paperclip admins", 7, null], settings), { allowed: false, admin: false, member: false });
  // with OIDC_ADMIN_GROUP alone everybody signs in, and only its members are instance admins
  const admins = oidcSettings({ ...OIDC, OIDC_ADMIN_GROUP: "Paperclip Admins" });
  assert.deepEqual(groupAccess(["Paperclip Admins"], admins), { allowed: true, admin: true, member: false });
  assert.deepEqual(groupAccess(["Other Team"], admins), { allowed: true, admin: false, member: false });
  assert.deepEqual(groupAccess(undefined, admins), { allowed: true, admin: false, member: false });
  // without a group setting the groups decide nothing
  assert.equal(groupAccess(["Paperclip Admins"], oidcSettings(OIDC)), null);
});

test("the company of the members by its id or its name; an archived company and a name of two companies count as missing", async () => {
  const archived = { id: "1c7c3a52-3f0e-4c1e-9d55-6a1d2b3c4d5e", name: "Old Company", status: "archived" };
  const twin = { id: "2c7c3a52-3f0e-4c1e-9d55-6a1d2b3c4d5e", name: "Twin", status: "active" };
  const twin2 = { id: "3c7c3a52-3f0e-4c1e-9d55-6a1d2b3c4d5e", name: "Twin", status: "paused" };
  const upstream = upstreamOf({ companies: [COMPANY, archived, twin, twin2] });
  assert.deepEqual(await memberCompany(upstream, "E2E Company"), COMPANY);
  assert.deepEqual(await memberCompany(upstream, COMPANY.id), COMPANY);
  assert.equal(await memberCompany(upstream, "Old Company"), null);
  assert.equal(await memberCompany(upstream, archived.id), null);
  assert.equal(await memberCompany(upstream, "Twin"), null);
  assert.deepEqual(await memberCompany(upstream, twin2.id), twin2);
  assert.equal(await memberCompany(upstream, "Missing"), null);
});

test("the groups set the instance admin role and an active membership, and keep an active membership as it is", async () => {
  const settings = oidcSettings({ ...OIDC, OIDC_ADMIN_GROUP: "Paperclip Admins", OIDC_MEMBER_GROUP: "Paperclip Members", OIDC_MEMBER_COMPANY: "E2E Company" });
  const run = async (access, memberships, companies) => {
    const service = accessService(memberships);
    await applyGroupAccess(upstreamOf({ access: service, companies }), settings, "user-1", access);
    return service.calls;
  };
  // an admin in both groups: the role and the membership as operator, the role upstream gives an invited person
  assert.deepEqual(await run({ allowed: true, admin: true, member: true }), [
    ["promoteInstanceAdmin", "user-1"],
    ["getMembership", COMPANY.id, "user", "user-1"],
    ["ensureMembership", COMPANY.id, "user", "user-1", "operator", "active"],
    ["ensureRoleDefaultGrants", COMPANY.id, "user-1", "operator", null],
  ]);
  // a member who left the admin group loses the role; his active membership keeps its role
  assert.deepEqual(await run({ allowed: true, admin: false, member: true }, { [COMPANY.id]: { status: "active", membershipRole: "owner" } }), [
    ["demoteInstanceAdmin", "user-1"],
    ["getMembership", COMPANY.id, "user", "user-1"],
  ]);
  // a suspended membership becomes active again with its role
  assert.deepEqual(await run({ allowed: true, admin: false, member: true }, { [COMPANY.id]: { status: "suspended", membershipRole: "viewer" } }), [
    ["demoteInstanceAdmin", "user-1"],
    ["getMembership", COMPANY.id, "user", "user-1"],
    ["ensureMembership", COMPANY.id, "user", "user-1", "viewer", "active"],
    ["ensureRoleDefaultGrants", COMPANY.id, "user-1", "viewer", null],
  ]);
  // an admin only: no membership; an admin whose company does not exist yet: the role alone
  assert.deepEqual(await run({ allowed: true, admin: true, member: false }), [["promoteInstanceAdmin", "user-1"]]);
  assert.deepEqual(await run({ allowed: true, admin: true, member: true }, {}, []), [["promoteInstanceAdmin", "user-1"]]);
  // with OIDC_ADMIN_GROUP alone, an account in no group is no instance admin
  assert.deepEqual(await run({ allowed: true, admin: false, member: false }), [["demoteInstanceAdmin", "user-1"]]);
});

test("the groups refuse a sign-in through the provider in none of them, and a member whose company does not exist", async (t) => {
  const env = {
    ...OIDC,
    OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n"),
    OIDC_ADMIN_GROUP: "Paperclip Admins",
    OIDC_MEMBER_GROUP: "Paperclip Members",
    OIDC_MEMBER_COMPANY: "E2E Company",
  };
  const logged = warnings(t);
  const validate = oidcAuthConfig({}, upstreamOf(), env).user.validateUserInfo;
  // the address of the sign-in page names no group and no company; the log names them
  assert.deepEqual(await validate(signIn(["Other Team"])), {
    error: "not_in_group",
    errorDescription: "the account is in no group that may use this Paperclip",
  });
  assert.deepEqual(logged, ['paperclip: refused the sign-in of "x@e2e.example", account "" of Authentik: in none of the groups «Paperclip Admins», «Paperclip Members»']);
  assert.deepEqual(await validate(signIn(undefined)), await validate(signIn([])));
  assert.equal(await validate(signIn(["Paperclip Admins"])), undefined);
  assert.equal(await validate(signIn(["Paperclip Members"])), undefined);
  // the company of the members does not exist yet: a member is refused, an admin signs in to create it
  const empty = oidcAuthConfig({}, upstreamOf({ companies: [] }), env).user.validateUserInfo;
  assert.deepEqual(await empty(signIn(["Paperclip Members"])), {
    error: "company_not_found",
    errorDescription: "the company the members join does not exist yet",
  });
  assert.equal(logged.at(-1),
    'paperclip: refused the sign-in of "x@e2e.example", account "" of Authentik: Paperclip has no single active company with the name or id «E2E Company» that the members of «Paperclip Members» join');
  assert.equal(await empty(signIn(["Paperclip Admins", "Paperclip Members"])), undefined);
  // with OIDC_ADMIN_GROUP alone an account in no group signs in, an invited person for example
  const adminsOnly = oidcAuthConfig({}, upstreamOf({ companies: [] }), { ...OIDC, OIDC_CLIENT_SECRET_FILE: env.OIDC_CLIENT_SECRET_FILE, OIDC_ADMIN_GROUP: "Paperclip Admins" }).user.validateUserInfo;
  assert.equal(await adminsOnly(signIn(["Other Team"])), undefined);
  assert.equal(await adminsOnly(signIn(undefined)), undefined);
  // another provider and another way to sign in pass to upstream
  assert.equal(await validate(signIn(["Other Team"], "github")), undefined);
  assert.equal(await validate({ user: {}, source: { method: "email" } }), undefined);
  // a refusal of upstream comes first
  const upstreamRefusal = { error: "banned", errorDescription: "banned by upstream" };
  const chained = oidcAuthConfig({ user: { validateUserInfo: async () => upstreamRefusal } }, upstreamOf(), env).user.validateUserInfo;
  assert.equal(await chained(signIn(["Paperclip Admins"])), upstreamRefusal);
  const passed = oidcAuthConfig({ user: { validateUserInfo: async () => undefined } }, upstreamOf(), env).user.validateUserInfo;
  assert.equal((await passed(signIn(["Other Team"]))).error, "not_in_group");
});

test("every sign-in through the provider sets the role and the membership from the groups of its ID token, after the hooks of upstream", async (t) => {
  const env = {
    ...OIDC,
    OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n"),
    OIDC_ADMIN_GROUP: "Paperclip Admins",
    OIDC_MEMBER_GROUP: "Paperclip Members",
    OIDC_MEMBER_COMPANY: "E2E Company",
  };
  const order = [];
  const service = accessService();
  service.promoteInstanceAdmin = async (userId) => order.push(["promoteInstanceAdmin", userId]);
  service.demoteInstanceAdmin = async (userId) => order.push(["demoteInstanceAdmin", userId]);
  const before = async (account) => ({ data: account });
  const upstream = upstreamOf({ access: service });
  const config = oidcAuthConfig({
    databaseHooks: { account: { create: { before, after: async () => order.push(["upstream"]) } }, user: { create: {} } },
  }, upstream, env);
  assert.equal(config.databaseHooks.account.create.before, before);
  assert.deepEqual(config.databaseHooks.user, { create: {} });
  // the endpoint the hooks of Better Auth get: the callback of a sign-in through the provider
  const callback = { path: "/callback/:id", params: { id: "oidc" } };
  // the first sign-in creates the account
  await config.databaseHooks.account.create.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ sub: "a1b2", groups: ["Paperclip Admins"] }) }, callback);
  // a later sign-in writes the fresh ID token into the account: the admin group is gone
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ sub: "a1b2", groups: ["Paperclip Members"] }) }, callback);
  assert.deepEqual(order, [["upstream"], ["promoteInstanceAdmin", "user-1"], ["demoteInstanceAdmin", "user-1"]]);
  assert.deepEqual(service.calls.map(([name]) => name), ["getMembership", "ensureMembership", "ensureRoleDefaultGrants"]);
  // each of the two sign-ins is recorded for the board API keys of the user, OIDC_SESSION_MAX_AGE long
  assert.deepEqual(upstream.signIns, [["user-1", 8 * 3600], ["user-1", 8 * 3600]]);
  upstream.signIns.length = 0;
  // the account of another provider, an update without user or ID token, a token without claims: nothing
  order.length = 0;
  await config.databaseHooks.account.update.after({ providerId: "credential", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, callback);
  await config.databaseHooks.account.update.after({ providerId: "oidc", idToken: idToken({ groups: ["Paperclip Admins"] }) }, callback);
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1" }, callback);
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: "not-a-token" }, callback);
  // the refresh of a token stores an ID token Better Auth did not verify, the
  // sign-in with an ID token of the client is refused before it writes one,
  // and a write outside an endpoint has none
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, { path: "/refresh-token" });
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, { path: "/sign-in/social" });
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, { path: "/get-access-token" });
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, null);
  assert.deepEqual(order, []);
  // and none of them is a sign-in a board API key may count on
  assert.deepEqual(upstream.signIns, []);
  // a failure of upstream stops the sign-in: the log of the server names the cause, the sign-in page gets the code
  const logged = t.mock.method(console, "error", () => {});
  service.promoteInstanceAdmin = async () => {
    throw new Error("connection refused");
  };
  await assert.rejects(
    config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, callback),
    (error) => error instanceof APIError && error.status === "INTERNAL_SERVER_ERROR" && error.body.code === "group_sync_failed" &&
      error.message === "Paperclip could not set the instance admin role and the company from the groups of the provider; the log of the server names the cause",
  );
  assert.equal(logged.mock.callCount(), 1);
  assert.match(logged.mock.calls[0].arguments[0], /could not set the instance admin role and the company of user user-1 from the groups of the provider/);
  assert.equal(logged.mock.calls[0].arguments[1].message, "connection refused");
  // a sign-in whose roles failed records nothing for the board API keys
  assert.deepEqual(upstream.signIns, []);
  // a failed record stops the sign-in as well
  service.promoteInstanceAdmin = async () => {};
  upstream.recordSignIn = async () => {
    throw new Error("disk full");
  };
  await assert.rejects(
    config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ groups: ["Paperclip Admins"] }) }, callback),
    (error) => error instanceof APIError && error.status === "INTERNAL_SERVER_ERROR" && error.body.code === "sign_in_record_failed" &&
      error.message === "Paperclip could not record the sign-in through the provider; the log of the server names the cause",
  );
  assert.match(logged.mock.calls[1].arguments[0], /could not record the sign-in of user user-1 through the provider for his board API keys/);
  assert.equal(logged.mock.calls[1].arguments[1].message, "disk full");
});

test("without OIDC_ADMIN_GROUP every sign-in through the provider is recorded for the board API keys and leaves the roles as they are", async (t) => {
  const service = accessService();
  const upstream = upstreamOf({ access: service });
  const config = oidcAuthConfig({}, upstream, { ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n"), OIDC_SESSION_MAX_AGE: "30m" });
  const callback = { path: "/callback/:id", params: { id: "oidc" } };
  await config.databaseHooks.account.create.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ sub: "a1b2", groups: ["Paperclip Admins"] }) }, callback);
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ sub: "a1b2" }) }, callback);
  await config.databaseHooks.account.update.after({ providerId: "oidc", userId: "user-1", idToken: idToken({ sub: "a1b2" }) }, { path: "/refresh-token" });
  assert.deepEqual(upstream.signIns, [["user-1", 1800], ["user-1", 1800]]);
  assert.deepEqual(service.calls, []);
});

test("the page names the provider of OpenID Connect and whether a group names the instance admins in its head, escaped", () => {
  assert.equal(oidcHead({ ...OIDC, OIDC_PROVIDER_NAME: 'Auth "<b>" & co', OIDC_AUTO_REDIRECT: "false", OIDC_ADMIN_GROUP: "Paperclip Admins" }), [
    '<meta name="paperclip-oidc-provider-id" content="oidc" />',
    '<meta name="paperclip-oidc-provider" content="Auth &quot;&lt;b&gt;&quot; &amp; co" />',
    '<meta name="paperclip-oidc-auto-redirect" content="false" />',
    '<meta name="paperclip-oidc-admin-group" content="true" />',
  ].join("\n"));
  assert.match(oidcHead(OIDC), /content="Authentik" \/>\n<meta name="paperclip-oidc-auto-redirect" content="true" \/>\n<meta name="paperclip-oidc-admin-group" content="false" \/>$/);
});

test("the claim of the first admin is refused while a group names the instance admins", () => {
  assert.equal(isClaimRequest("POST", "/api/bootstrap/claim"), true);
  assert.equal(isClaimRequest("POST", "/API/Bootstrap/Claim/?x=1"), true);
  assert.equal(isClaimRequest("POST", "/api/bootstrap/claim#x"), true);
  assert.equal(isClaimRequest("GET", "/api/bootstrap/claim"), false);
  assert.equal(isClaimRequest("POST", "/api/bootstrap/claims"), false);
  assert.equal(isClaimRequest("POST", undefined), false);
  // a request target in absolute form reaches the route of its path
  assert.equal(isClaimRequest("POST", "http://paperclip:3100/api/bootstrap/claim"), true);
  assert.equal(isClaimRequest("POST", "HTTP://paperclip:3100/API/bootstrap/claim/?x=1"), true);
  assert.equal(isClaimRequest("POST", "http://paperclip:3100/api/bootstrap/claims"), false);
  assert.equal(isClaimRequest("POST", "not a url"), false);
  assert.equal(claimRefusal(null), null);
  assert.equal(claimRefusal(oidcSettings(OIDC)), null);
  assert.equal(claimRefusal(oidcSettings({ ...OIDC, OIDC_ADMIN_GROUP: "Platform Admins, Operations" })),
    "Paperclip takes its instance admins from Authentik: a member of its admin group becomes instance admin when he signs in");
});

test("the placeholder of the build becomes the base path, and nothing at the root", () => {
  const html = '<script type="module" src="/__PAPERCLIP_BASE_PATH__/assets/index.js"></script><link href="/__PAPERCLIP_BASE_PATH__/favicon.ico">';
  assert.equal(fillBasePath(html, { PAPERCLIP_BASE_PATH: "/paperclip" }),
    '<script type="module" src="/paperclip/assets/index.js"></script><link href="/paperclip/favicon.ico">');
  assert.equal(fillBasePath(html, {}), '<script type="module" src="/assets/index.js"></script><link href="/favicon.ico">');
});

test("the trusted proxy networks: the private networks by default, none when empty, an entry that is no address stops the start", () => {
  const defaults = trustedNetworks({});
  for (const address of ["10.0.1.2", "172.16.0.1", "172.31.255.254", "192.168.1.5"]) assert.ok(defaults.check(address, "ipv4"), address);
  for (const address of ["127.0.0.1", "172.32.0.1", "203.0.113.5"]) assert.ok(!defaults.check(address, "ipv4"), address);
  assert.ok(!defaults.check("::1", "ipv6"));
  assert.equal(trustedNetworks({ FORWARDED_TRUSTED_NETWORKS: "" }), null);
  assert.equal(trustedNetworks({ FORWARDED_TRUSTED_NETWORKS: " , " }), null);
  const listed = trustedNetworks({ FORWARDED_TRUSTED_NETWORKS: "10.0.0.0/8, 2001:db8::/32 192.0.2.1" });
  assert.ok(listed.check("10.9.8.7", "ipv4"));
  assert.ok(listed.check("2001:db8::5", "ipv6"));
  assert.ok(listed.check("192.0.2.1", "ipv4"));
  assert.ok(!listed.check("192.0.2.2", "ipv4"));
  for (const entry of ["proxy", "10.0.0.0/33", "2001:db8::/129", "10.0.0.0/8/1", "10.0.0.0/", "10.0.0.0/x", "10.0.0.0/8;evil"]) {
    assert.throws(() => trustedNetworks({ FORWARDED_TRUSTED_NETWORKS: `192.0.2.0/24,${entry}` }),
      new RegExp(`^Error: invalid FORWARDED_TRUSTED_NETWORKS entry '${entry.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}': it must be an IPv4 or IPv6 address with an optional prefix length$`));
  }
});

test("the client address: from a trusted proxy the last untrusted address of X-Forwarded-For, from any other address that address", () => {
  const networks = trustedNetworks({});
  // a trusted proxy names the client
  assert.equal(clientAddress("10.0.0.5", "203.0.113.5", networks), "203.0.113.5");
  assert.equal(clientAddress("::ffff:10.0.0.5", "203.0.113.5", networks), "203.0.113.5");
  // a chain of proxies: the last address in no trusted network, a forged first one stays out
  assert.equal(clientAddress("10.0.0.5", "198.51.100.7, 203.0.113.5, 172.18.0.3", networks), "203.0.113.5");
  assert.equal(clientAddress("10.0.0.5", ["198.51.100.7", "203.0.113.5"], networks), "203.0.113.5");
  // every address trusted: the first one, such as a user in the private network
  assert.equal(clientAddress("10.0.0.5", "192.168.1.20, 172.18.0.3", networks), "192.168.1.20");
  // no header: the proxy itself
  assert.equal(clientAddress("10.0.0.5", undefined, networks), "10.0.0.5");
  // an entry that is no address ends the search at the hop after it
  assert.equal(clientAddress("10.0.0.5", "203.0.113.5, unknown, 172.18.0.3", networks), "172.18.0.3");
  // any other address keeps its own, whatever its header says: the container itself included
  assert.equal(clientAddress("203.0.113.9", "198.51.100.7", networks), "203.0.113.9");
  assert.equal(clientAddress("127.0.0.1", "198.51.100.7", networks), "127.0.0.1");
  assert.equal(clientAddress("::1", "198.51.100.7", networks), "::1");
  // no trusted network: the header never counts
  assert.equal(clientAddress("10.0.0.5", "203.0.113.5", null), "10.0.0.5");
});

test("Better Auth reads the client address from the header serve.mjs writes, and from no other", () => {
  assert.deepEqual(ipAddressOptions(), { ipAddressHeaders: ["x-paperclip-client-address"] });
});
