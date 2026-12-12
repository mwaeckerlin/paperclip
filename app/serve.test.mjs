// Tests of app/serve.mjs on a real HTTP server of node, loaded the way the
// image loads it (node --import): requests and websocket upgrades below the
// base path, the bare base path, redirects, the root, and the start checks.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SERVE = fileURLToPath(new URL("./serve.mjs", import.meta.url));

// The server answers with the path it sees; /redirect answers like a static
// directory, /redirect-head like a redirect written with writeHead, and an
// upgrade answers with the path it sees.
const SERVER = `
import http from "node:http";
const server = http.createServer((request, response) => {
  if (request.url === "/redirect") { response.statusCode = 301; response.setHeader("Location", "/fonts/"); response.end(); return; }
  if (request.url === "/redirect-head") { response.writeHead(302, { Location: "/auth?next=%2F" }); response.end(); return; }
  if (request.url === "/redirect-after-header") { response.setHeader("Content-Type", "text/plain"); response.writeHead(302, { Location: "/login" }); response.end(); return; }
  if (request.url === "/redirect-away") { response.writeHead(302, "Found", ["Location", "https://github.com/login"]); response.end(); return; }
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ url: request.url, secret: process.env.BETTER_AUTH_SECRET ?? null, file: process.env.BETTER_AUTH_SECRET_FILE ?? null, client: request.headers["x-paperclip-client-address"] ?? null }));
});
server.on("upgrade", (request, socket) => socket.end("HTTP/1.1 403 Forbidden\\r\\nX-Path: " + request.url + "\\r\\nX-Client: " + request.headers["x-paperclip-client-address"] + "\\r\\nContent-Length: 0\\r\\n\\r\\n"));
server.listen(0, "127.0.0.1", () => console.log("port " + server.address().port));
`;

function start(env) {
  const child = spawn(process.execPath, ["--import", SERVE, "--input-type=module", "-e", SERVER], {
    env: { PATH: process.env.PATH, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no server within 10s: ${output}`)), 10000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/port (\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`exit ${code}: ${output}`));
    });
  });
  return { child, ready, output: () => output };
}

function exited(env) {
  const child = spawn(process.execPath, ["--import", SERVE, "--input-type=module", "-e", SERVER], {
    env: { PATH: process.env.PATH, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill(), 10000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

function upgrade(port, requestPath, headers = "") {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(`GET ${requestPath} HTTP/1.1\r\nHost: 127.0.0.1\r\n${headers}Connection: Upgrade\r\nUpgrade: websocket\r\n` +
        "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
    });
    let answer = "";
    socket.on("data", (chunk) => (answer += chunk));
    socket.on("end", () => resolve(answer));
    socket.on("error", reject);
  });
}

test("below the base path the server sees the path of its own routes", async (t) => {
  const server = start({ PAPERCLIP_BASE_PATH: "/paperclip" });
  t.after(() => server.child.kill());
  const port = await server.ready;
  const base = `http://127.0.0.1:${port}`;
  assert.equal((await (await fetch(`${base}/paperclip/api/health?x=1`)).json()).url, "/api/health?x=1");
  assert.equal((await (await fetch(`${base}/paperclip/`)).json()).url, "/");
  // the root stays served, for the health check and the agents in the container
  assert.equal((await (await fetch(`${base}/api/health`)).json()).url, "/api/health");
  assert.equal((await (await fetch(`${base}/paperclipx`)).json()).url, "/paperclipx");
  assert.match(server.output(), /paperclip: serving below \/paperclip\//);
});

test("the bare base path redirects to its slash form, with the query", async (t) => {
  const server = start({ PAPERCLIP_BASE_PATH: "/paperclip" });
  t.after(() => server.child.kill());
  const port = await server.ready;
  for (const [request, location] of [["/paperclip", "/paperclip/"], ["/paperclip?next=%2Fauth", "/paperclip/?next=%2Fauth"]]) {
    const response = await fetch(`http://127.0.0.1:${port}${request}`, { redirect: "manual" });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get("location"), location);
  }
  const post = await fetch(`http://127.0.0.1:${port}/paperclip`, { method: "POST", body: "x", redirect: "manual" });
  assert.equal(post.status, 308);
});

test("a root-absolute redirect below the base path keeps the base path, a foreign one stays", async (t) => {
  const server = start({ PAPERCLIP_BASE_PATH: "/paperclip" });
  t.after(() => server.child.kill());
  const port = await server.ready;
  const location = async (request) => (await fetch(`http://127.0.0.1:${port}${request}`, { redirect: "manual" })).headers.get("location");
  assert.equal(await location("/paperclip/redirect"), "/paperclip/fonts/");
  assert.equal(await location("/paperclip/redirect-head"), "/paperclip/auth?next=%2F");
  assert.equal(await location("/paperclip/redirect-away"), "https://github.com/login");
  // a header set before writeHead makes node pass the given headers through setHeader
  assert.equal(await location("/paperclip/redirect-after-header"), "/paperclip/login");
  // a request at the root gets upstream's redirect unchanged
  assert.equal(await location("/redirect"), "/fonts/");
});

test("a websocket upgrade below the base path reaches the server with the path of its routes", async (t) => {
  const server = start({ PAPERCLIP_BASE_PATH: "/paperclip" });
  t.after(() => server.child.kill());
  const port = await server.ready;
  assert.match(await upgrade(port, "/paperclip/api/companies/x/events/ws?token=1"), /^HTTP\/1\.1 403 Forbidden\r\nX-Path: \/api\/companies\/x\/events\/ws\?token=1\r\n/);
  assert.match(await upgrade(port, "/api/companies/x/events/ws"), /X-Path: \/api\/companies\/x\/events\/ws\r\n/);
  assert.match(await upgrade(port, "/paperclip"), /^HTTP\/1\.1 404 Not Found\r\n/);
});

test("without a base path every request reaches the server as it is", async (t) => {
  const server = start({});
  t.after(() => server.child.kill());
  const port = await server.ready;
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/paperclip/api`)).json()).url, "/paperclip/api");
  assert.equal((await fetch(`http://127.0.0.1:${port}/redirect`, { redirect: "manual" })).headers.get("location"), "/fonts/");
  assert.doesNotMatch(server.output(), /serving below/);
});

test("the Better Auth secret comes from its file, and the file variable is gone", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-serve-"));
  t.after(() => fs.rmSync(directory, { recursive: true }));
  const file = path.join(directory, "better_auth_secret");
  fs.writeFileSync(file, "secret-of-the-unit-test\n");
  const server = start({ BETTER_AUTH_SECRET_FILE: file });
  t.after(() => server.child.kill());
  const port = await server.ready;
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/x`)).json(), { url: "/x", secret: "secret-of-the-unit-test", file: null, client: "127.0.0.1" });
});

test("every request and upgrade carries the client address: X-Forwarded-For counts only from a trusted proxy", async (t) => {
  const client = async (port, headers) => (await (await fetch(`http://127.0.0.1:${port}/x`, { headers })).json()).client;
  const forged = { "X-Forwarded-For": "203.0.113.5", "X-Paperclip-Client-Address": "198.51.100.7" };

  // by default the private networks: the container itself is no proxy, and its forged headers count for nothing
  const defaults = start({});
  t.after(() => defaults.child.kill());
  const defaultPort = await defaults.ready;
  assert.equal(await client(defaultPort, forged), "127.0.0.1");
  assert.match(await upgrade(defaultPort, "/ws", "X-Forwarded-For: 203.0.113.5\r\n"), /X-Client: 127\.0\.0\.1\r\n/);

  // from a trusted proxy: the last address of the header in no trusted network
  const trusted = start({ PAPERCLIP_BASE_PATH: "/paperclip", FORWARDED_TRUSTED_NETWORKS: "127.0.0.0/8 10.0.0.0/8" });
  t.after(() => trusted.child.kill());
  const trustedPort = await trusted.ready;
  assert.equal(await client(trustedPort, { "X-Forwarded-For": "198.51.100.7, 203.0.113.5, 10.1.2.3" }), "203.0.113.5");
  assert.equal(await client(trustedPort, forged), "203.0.113.5");
  assert.equal(await client(trustedPort, {}), "127.0.0.1");
  assert.match(await upgrade(trustedPort, "/paperclip/ws", "X-Forwarded-For: 203.0.113.5\r\n"), /X-Client: 203\.0\.113\.5\r\n/);

  // empty: no header counts
  const none = start({ FORWARDED_TRUSTED_NETWORKS: "" });
  t.after(() => none.child.kill());
  assert.equal(await client(await none.ready, forged), "127.0.0.1");
});

test("with OpenID Connect the start names the issuer and the redirect URI to register at the provider", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-serve-"));
  t.after(() => fs.rmSync(directory, { recursive: true }));
  const file = path.join(directory, "oidc_client_secret");
  fs.writeFileSync(file, "client-secret-of-the-unit-test\n");
  const server = start({
    PAPERCLIP_BASE_PATH: "/paperclip",
    PAPERCLIP_PUBLIC_URL: "https://swarm-01/paperclip",
    OIDC_ISSUER_URL: "https://swarm-01/auth/application/o/paperclip/",
    OIDC_CLIENT_ID: "paperclip",
    OIDC_CLIENT_SECRET_FILE: file,
  });
  t.after(() => server.child.kill());
  await server.ready;
  assert.match(server.output(),
    /paperclip: sign-in through OpenID Connect at https:\/\/swarm-01\/auth\/application\/o\/paperclip\/, redirect URI https:\/\/swarm-01\/paperclip\/api\/auth\/callback\/oidc\n/);
  assert.doesNotMatch(server.output(), /without TLS/);

  // an issuer without TLS starts, with a warning
  const insecure = start({ PAPERCLIP_PUBLIC_URL: "http://paperclip:3100", OIDC_ISSUER_URL: "http://dex:5556/dex", OIDC_CLIENT_ID: "paperclip", OIDC_CLIENT_SECRET_FILE: file });
  t.after(() => insecure.child.kill());
  await insecure.ready;
  assert.match(insecure.output(), /paperclip: warning: OIDC_ISSUER_URL is http; the discovery document and the signing keys of the provider travel without TLS/);
});

test("a wrong setting stops the start with a message that names it", async () => {
  for (const [env, message] of [
    [{ PAPERCLIP_BASE_PATH: "paperclip" }, /paperclip: configuration error: PAPERCLIP_BASE_PATH is "paperclip"/],
    [{ PAPERCLIP_BASE_PATH: "/paperclip", PAPERCLIP_PUBLIC_URL: "https://swarm-01/other" }, /PAPERCLIP_PUBLIC_URL is https:\/\/swarm-01\/other, its path "\/other" differs/],
    [{ BETTER_AUTH_SECRET_FILE: "/nonexistent/better_auth_secret" }, /BETTER_AUTH_SECRET_FILE names \/nonexistent\/better_auth_secret, which cannot be read: ENOENT/],
    [{ OIDC_ISSUER_URL: "https://swarm-01/auth/application/o/paperclip/", OIDC_CLIENT_ID: "paperclip", OIDC_CLIENT_SECRET_FILE: "/nonexistent/oidc_client_secret" },
      /OIDC_ISSUER_URL is set and PAPERCLIP_PUBLIC_URL is not/],
    [{ PAPERCLIP_PUBLIC_URL: "https://swarm-01", OIDC_ISSUER_URL: "https://swarm-01/auth/application/o/paperclip/", OIDC_CLIENT_ID: "paperclip", OIDC_CLIENT_SECRET_FILE: "/nonexistent/oidc_client_secret" },
      /paperclip: configuration error: OIDC_CLIENT_SECRET_FILE names \/nonexistent\/oidc_client_secret, which cannot be read: ENOENT/],
    [{ FORWARDED_TRUSTED_NETWORKS: "10.0.0.0/8, proxy" },
      /paperclip: configuration error: invalid FORWARDED_TRUSTED_NETWORKS entry 'proxy': it must be an IPv4 or IPv6 address with an optional prefix length/],
  ]) {
    const { code, output } = await exited(env);
    assert.equal(code, 1, output);
    assert.match(output, message);
    assert.doesNotMatch(output, /port \d+/);
  }
});
