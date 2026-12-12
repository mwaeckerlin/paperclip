// Unit tests of app/configuration.mjs: the settings and the helpers the server
// and the patched upstream modules use.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  authBaseUrl,
  basePathHead,
  checkOidc,
  checkPublicUrl,
  clientAddress,
  fillBasePath,
  ipAddressOptions,
  oidcAuthConfig,
  oidcHead,
  oidcSettings,
  parseBasePath,
  prefixLocation,
  routeRequestUrl,
  secretFromFile,
  trustedNetworks,
} from "./configuration.mjs";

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

test("without OIDC_ISSUER_URL there is no sign-in through OpenID Connect and the options of upstream stay", () => {
  assert.equal(oidcSettings({}), null);
  assert.equal(oidcSettings({ OIDC_ISSUER_URL: "  ", OIDC_CLIENT_ID: "x" }), null);
  assert.equal(checkOidc({}), null);
  assert.equal(oidcHead({}), "");
  const upstream = { emailAndPassword: { enabled: true }, account: { additionalFields: { issuer: {} } } };
  assert.deepEqual(oidcAuthConfig(structuredClone(upstream), genericOAuth, {}), upstream);
});

test("the OpenID Connect settings: discovery below the issuer, the redirect URI below the public address, the defaults", () => {
  assert.deepEqual(oidcSettings(OIDC), {
    issuer: "https://swarm-01/auth/application/o/paperclip/",
    discoveryUrl: "https://swarm-01/auth/application/o/paperclip/.well-known/openid-configuration",
    clientId: "paperclip",
    clientSecretFile: "/run/secrets/paperclip_oidc_client_secret",
    scopes: ["openid", "profile", "email"],
    providerName: "Authentik",
    autoRedirect: false,
    redirectUri: "https://swarm-01/paperclip/api/auth/callback/oidc",
  });
  const set = oidcSettings({ ...OIDC, PAPERCLIP_PUBLIC_URL: "http://paperclip:3100", OIDC_SCOPES: "openid email, groups", OIDC_PROVIDER_NAME: " Keycloak ", OIDC_AUTO_REDIRECT: "TRUE" });
  assert.deepEqual([set.scopes, set.providerName, set.autoRedirect, set.redirectUri], [["openid", "email", "groups"], "Keycloak", true, "http://paperclip:3100/api/auth/callback/oidc"]);
  assert.equal(oidcSettings({ ...OIDC, OIDC_AUTO_REDIRECT: "false" }).autoRedirect, false);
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
  ]) {
    assert.throws(() => oidcSettings({ ...OIDC, ...change }), message, JSON.stringify(change));
  }
});

test("the client secret of OpenID Connect comes from its file, and the start stops without it", (t) => {
  const file = secretFile(t, "client-secret-of-the-unit-test\n");
  assert.equal(checkOidc({ ...OIDC, OIDC_CLIENT_SECRET_FILE: file }).clientSecretFile, file);
  assert.throws(() => checkOidc({ ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "\n") }), /OIDC_CLIENT_SECRET_FILE names .*oidc_client_secret, which is empty/);
  assert.throws(() => checkOidc({ ...OIDC, OIDC_CLIENT_SECRET_FILE: "/nonexistent/oidc_client_secret" }),
    /OIDC_CLIENT_SECRET_FILE names \/nonexistent\/oidc_client_secret, which cannot be read: ENOENT/);
});

test("Better Auth gets the provider with discovery, PKCE and a verified ID token, links only from a session, keeps a closed sign-up closed, and returns errors to the sign-in page", (t) => {
  const env = { ...OIDC, OIDC_CLIENT_SECRET_FILE: secretFile(t, "client-secret-of-the-unit-test\n"), OIDC_PROVIDER_NAME: "Authentik" };
  const handoff = { id: "workspace-login-handoff" };
  const config = oidcAuthConfig({ plugins: [handoff], emailAndPassword: { enabled: true, disableSignUp: false }, account: { additionalFields: { issuer: {} } } }, genericOAuth, env);
  assert.deepEqual(config.plugins, [handoff, {
    id: "generic-oauth",
    options: {
      config: [{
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
      }],
    },
  }]);
  // an instance whose sign-up upstream closed creates no account for a new provider account
  const closed = oidcAuthConfig({ emailAndPassword: { enabled: true, disableSignUp: true } }, genericOAuth, env);
  assert.equal(closed.plugins[0].options.config[0].disableSignUp, true);
  assert.deepEqual(config.account, {
    additionalFields: { issuer: {} },
    accountLinking: { enabled: true, disableImplicitLinking: true, trustedProviders: ["oidc"] },
  });
  assert.deepEqual(config.onAPIError, { errorURL: "/auth" });
  assert.equal(oidcAuthConfig({}, genericOAuth, env).plugins.length, 1);
});

test("the page names the provider of OpenID Connect in its head, escaped", () => {
  assert.equal(oidcHead({ ...OIDC, OIDC_PROVIDER_NAME: 'Auth "<b>" & co', OIDC_AUTO_REDIRECT: "true" }), [
    '<meta name="paperclip-oidc-provider-id" content="oidc" />',
    '<meta name="paperclip-oidc-provider" content="Auth &quot;&lt;b&gt;&quot; &amp; co" />',
    '<meta name="paperclip-oidc-auto-redirect" content="true" />',
  ].join("\n"));
  assert.match(oidcHead(OIDC), /content="Authentik" \/>\n<meta name="paperclip-oidc-auto-redirect" content="false" \/>$/);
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
