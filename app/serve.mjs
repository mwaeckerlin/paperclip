// Loaded by node before Paperclip (node --import): reads the Better Auth
// secret from its Docker secret file, checks the settings, names the redirect
// URI of the sign-in through OpenID Connect, writes the client address of
// every request for the rate limit of Better Auth, serves every request below
// PAPERCLIP_BASE_PATH with the path Paperclip's routes expect, and refuses the
// claim of the first admin while OIDC_ADMIN_GROUP names the instance admins.
//
// Paperclip runs one HTTP server for its pages, its API, its server-sent
// events and its websockets. Every request reaches that server through its
// "request" or "upgrade" event, so this is where the client address is
// written, the base path is taken off the request and put in front of a
// root-absolute redirect.
import http from "node:http";
import {
  CLIENT_ADDRESS_HEADER,
  ConfigurationError,
  checkOidc,
  checkPublicUrl,
  claimRefusal,
  clientAddress,
  isClaimRequest,
  parseBasePath,
  prefixLocation,
  routeRequestUrl,
  secretFromFile,
  trustedNetworks,
} from "./configuration.mjs";

let basePath;
let oidc;
let networks;
try {
  secretFromFile(process.env, "BETTER_AUTH_SECRET");
  basePath = parseBasePath(process.env.PAPERCLIP_BASE_PATH);
  checkPublicUrl(basePath, process.env.PAPERCLIP_PUBLIC_URL);
  oidc = checkOidc(process.env);
  networks = trustedNetworks(process.env);
} catch (error) {
  if (!(error instanceof ConfigurationError)) throw error;
  console.error(`paperclip: configuration error: ${error.message}`);
  process.exit(1);
}
const claimRefused = claimRefusal(oidc);
if (oidc) console.log(`paperclip: sign-in through OpenID Connect at ${oidc.issuer}, redirect URI ${oidc.redirectUri}`);
if (oidc && new URL(oidc.issuer).protocol === "http:") {
  console.log("paperclip: warning: OIDC_ISSUER_URL is http; the discovery document and the signing keys of the provider travel without TLS, so use https outside a closed test network");
}
if (oidc?.adminGroups.length) console.log(`paperclip: instance admins are the members of ${oidc.adminGroups.join(", ")}`);
if (oidc?.memberGroups.length) console.log(`paperclip: the members of ${oidc.memberGroups.join(", ")} join the company ${oidc.memberCompany}`);

function prefixHeaders(headers) {
  if (Array.isArray(headers)) {
    if (Array.isArray(headers[0])) {
      return headers.map(([name, value]) => [name, String(name).toLowerCase() === "location" ? prefixLocation(value, basePath) : value]);
    }
    return headers.map((value, index) =>
      index % 2 === 1 && String(headers[index - 1]).toLowerCase() === "location" ? prefixLocation(value, basePath) : value,
    );
  }
  if (headers && typeof headers === "object") {
    const copy = { ...headers };
    for (const name of Object.keys(copy)) {
      if (name.toLowerCase() === "location") copy[name] = prefixLocation(copy[name], basePath);
    }
    return copy;
  }
  return headers;
}

// Location gets the base path exactly once. Node's writeHead calls setHeader for
// each header it is given when the response already holds headers, so writeHead
// prefixes the headers it is given, and setHeader stays out while writeHead runs.
function prefixRedirects(response) {
  let inWriteHead = false;
  const setHeader = response.setHeader;
  response.setHeader = function (name, value) {
    if (!inWriteHead && String(name).toLowerCase() === "location") {
      value = Array.isArray(value) ? value.map((entry) => prefixLocation(entry, basePath)) : prefixLocation(value, basePath);
    }
    return setHeader.call(this, name, value);
  };
  const writeHead = response.writeHead;
  response.writeHead = function (statusCode, ...rest) {
    const index = typeof rest[0] === "string" ? 1 : 0;
    if (rest.length > index) rest[index] = prefixHeaders(rest[index]);
    inWriteHead = true;
    try {
      return writeHead.call(this, statusCode, ...rest);
    } finally {
      inWriteHead = false;
    }
  };
}

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, ...args) {
  if (event === "request" || event === "checkContinue" || event === "checkExpectation" || event === "upgrade") {
    const [request] = args;
    request.headers[CLIENT_ADDRESS_HEADER] = clientAddress(request.socket?.remoteAddress, request.headers["x-forwarded-for"], networks);
  }
  if (basePath) {
    if (event === "request" || event === "checkContinue" || event === "checkExpectation") {
      const [request, response] = args;
      const route = routeRequestUrl(request.url, basePath);
      if (route.kind === "bare") {
        response.writeHead(308, { Location: route.url, "Content-Length": "0" });
        response.end();
        return true;
      }
      if (route.kind === "inside") {
        request.url = route.url;
        prefixRedirects(response);
      }
    } else if (event === "upgrade") {
      const [request, socket] = args;
      const route = routeRequestUrl(request.url, basePath);
      if (route.kind === "bare") {
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return true;
      }
      if (route.kind === "inside") request.url = route.url;
    }
  }
  if (claimRefused && (event === "request" || event === "checkContinue" || event === "checkExpectation")) {
    const [request, response] = args;
    if (isClaimRequest(request.method, request.url)) {
      const body = JSON.stringify({ error: claimRefused });
      response.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) });
      response.end(body);
      return true;
    }
  }
  return emit.call(this, event, ...args);
};
if (basePath) console.log(`paperclip: serving below ${basePath}/`);
