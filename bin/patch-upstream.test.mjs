// Unit tests of bin/patch-upstream.mjs on the files of the upstream release in
// bin/fixtures: Auth.tsx, CloudAccessGate.tsx, excerpts of InviteLanding.tsx,
// of the compiled access.js, board-auth.js, auth.js (the middleware),
// case-handoff-authority.js and oauth.js (the MCP gateway), the compiled
// better-auth.js, and excerpts of
// link-account.mjs and validate-user-info.mjs of Better Auth 1.7.16 of
// v2026.1207.0, the compiled agent-deletion.js and schema/cases.ts and
// schema/index.ts of the package db of v2026.1221.0, the others of
// v2026.1023.0; and of the checks of the built result on a built tree in a
// temporary directory.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { OIDC_MODULE_FILE, PATCHES, accessServiceFindings, patchApp, patchText, relativeManifest, verifyBuild } from "./patch-upstream.mjs";
import * as patchUpstream from "./patch-upstream.mjs";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const patchOf = (file) => PATCHES.find((patch) => patch.file === file);

test("the router of the interface takes the base path as basename", () => {
  const patched = patchText("ui/src/main.tsx", fixture("main.tsx"), patchOf("ui/src/main.tsx"));
  assert.match(patched, /<BrowserRouter basename=\{\(globalThis as \{ __paperclipBasePath\?: string \}\)\.__paperclipBasePath \|\| "\/"\}>/);
  assert.doesNotMatch(patched, /<BrowserRouter>/);
});

test("the interface build writes the placeholder into the page, a runtime base path into scripts, relative URLs into stylesheets", () => {
  const patched = patchText("ui/vite.config.ts", fixture("vite.config.ts"), patchOf("ui/vite.config.ts"));
  assert.match(patched, /\n {2}experimental: \{\n {4}renderBuiltUrl\(filename, \{ hostType \}\) \{\n/);
  assert.match(patched, /if \(hostType === "js"\) return \{ runtime: `\(globalThis\.__paperclipBasePath \|\| ""\) \+ \$\{JSON\.stringify\("\/" \+ filename\)\}` \};/);
  assert.match(patched, /if \(hostType === "css"\) return \{ relative: true \};/);
  assert.match(patched, /return "\/__PAPERCLIP_BASE_PATH__\/" \+ filename;/);
  assert.equal(patched.split("\n  build: {\n").length - 1, 1);
});

test("the modulepreload link of later releases gets the placeholder", () => {
  // the plugin line of upstream master after v2026.1023.0
  const later = fixture("vite.config.ts").replace(
    "export default",
    'const tag = { tag: "link", attrs: { rel: "modulepreload", href: `/${issueDetail.fileName}`, crossorigin: "" }, injectTo: "head" };\nexport default',
  );
  const patched = patchText("ui/vite.config.ts", later, patchOf("ui/vite.config.ts"));
  assert.match(patched, /href: `\/__PAPERCLIP_BASE_PATH__\/\$\{issueDetail\.fileName\}`/);
});

test("the page of the server gets the base path ahead of its URLs and the placeholder filled in", () => {
  const patched = patchText("server/dist/ui-branding.js", fixture("ui-branding.ts"), patchOf("server/dist/ui-branding.js"));
  assert.equal(patched.split('href="/__PAPERCLIP_BASE_PATH__/favicon').length - 1, 4);
  assert.doesNotMatch(patched, /href="\/favicon/);
  assert.match(patched, /\nfunction upstreamRenderRuntimeBrandingMeta\(branding: WorktreeUiBranding\)/);
  assert.match(patched, /\nfunction upstreamApplyUiBranding\(html: string/);
  assert.match(patched, /import \{ basePathHead as paperclipBasePathHead, fillBasePath as paperclipFillBasePath, oidcHead as paperclipOidcHead \} from "\/opt\/paperclip-base-path\/configuration\.mjs";/);
  assert.match(patched, /export function renderRuntimeBrandingMeta\(branding\) \{\n {2}return \[paperclipBasePathHead\(\), paperclipOidcHead\(\), upstreamRenderRuntimeBrandingMeta\(branding\)\]\.filter\(Boolean\)\.join\("\\n"\);\n\}/);
  assert.match(patched, /export function applyUiBranding\(html, env = process\.env\) \{\n {2}return paperclipFillBasePath\(upstreamApplyUiBranding\(html, env\), env\);\n\}/);
});

test("Better Auth gets its base URL through authBaseUrl", () => {
  const patched = patchText("server/dist/auth/better-auth.js", fixture("better-auth.js"), patchOf("server/dist/auth/better-auth.js"));
  assert.match(patched, /baseURL: authBaseUrl\(baseUrl\),/);
  assert.match(patched, /import \{ authBaseUrl, ipAddressOptions as paperclipIpAddressOptions, linkMarker as paperclipLinkMarker, OIDC_PROVIDER_ID as paperclipOidcProviderId, oidcAuthConfig as paperclipOidcAuthConfig, signInMarker as paperclipSignInMarker \} from "\/opt\/paperclip-base-path\/configuration\.mjs";/);
});

test("both Better Auth instances count each client by the address serve.mjs writes", () => {
  const patched = patchText("server/dist/auth/better-auth.js", fixture("better-auth.js"), patchOf("server/dist/auth/better-auth.js"));
  // the advanced options of upstream, which the default and the loopback instance both build
  assert.match(patched, /export function buildBetterAuthAdvancedOptions\(input\) \{\n {4}return \{\n {8}cookiePrefix: deriveAuthCookiePrefix\(\),\n {8}ipAddress: paperclipIpAddressOptions\(\),\n/);
  assert.equal(patched.split("advanced: buildBetterAuthAdvancedOptions(").length - 1, 2);
});

test("Better Auth gets the OpenID Connect provider, the companies and the access service of upstream before upstream creates its instance", () => {
  const patched = patchText("server/dist/auth/better-auth.js", fixture("better-auth.js"), patchOf("server/dist/auth/better-auth.js"));
  assert.match(patched, /\n {4}paperclipOidcAuthConfig\(authConfig, paperclipOidcUpstream\(db\)\);\n {4}const defaultAuth = betterAuth\(authConfig\);\n/);
  assert.match(patched, /import \{ genericOAuth as paperclipGenericOAuth \} from "better-auth\/plugins\/generic-oauth";/);
  assert.match(patched, /\nfunction paperclipOidcUpstream\(db\) \{\n/);
  assert.match(patched, /\.where\(paperclipEq\(byId \? paperclipCompanies\.id : paperclipCompanies\.name, value\)\)/);
  assert.match(patched, /access: \(\) => import\("\.\.\/services\/access\.js"\)\.then\(\(module\) => module\.accessService\(db\)\),/);
  // the refusal of an ID token the client posts, and the marker of paperclip-users link
  assert.match(patched, /import \{ APIError as PaperclipAPIError, createAuthMiddleware as paperclipCreateAuthMiddleware \} from "better-auth\/api";/);
  assert.match(patched, /createAuthMiddleware: paperclipCreateAuthMiddleware,/);
  assert.match(patched, /import \{ authAccounts as paperclipAccounts, authSessions as paperclipSessions, authVerifications as paperclipVerifications, companies as paperclipCompanies \} from "@paperclipai\/db";/);
  assert.match(patched, /import \{ and as paperclipAnd, eq as paperclipEq, gt as paperclipGt, sql as paperclipSql \} from "drizzle-orm";/);
  assert.match(patched, /import \{ randomUUID as paperclipRandomUUID \} from "node:crypto";/);
  assert.match(patched, /linkMarker as paperclipLinkMarker, OIDC_PROVIDER_ID as paperclipOidcProviderId,/);
  assert.match(patched, /consumeLinkMarker: async \(userId, username\) => \{\n {6}if \(!userId \|\| !username\) return false;/);
  assert.match(patched, /\.delete\(paperclipVerifications\)\n {8}\.where\(paperclipEq\(paperclipVerifications\.identifier, paperclipLinkMarker\(userId, username\)\)\)\n {8}\.returning\(\{ expiresAt: paperclipVerifications\.expiresAt \}\);\n {6}return removed\.some\(\(marker\) => marker\.expiresAt > new Date\(\)\);/);
  // whether an account of the provider is linked to the user, which a refused link names
  assert.match(patched, /linkedToProvider: async \(userId\) => \{\n {6}if \(!userId\) return false;/);
  assert.match(patched, /\.from\(paperclipAccounts\)\n {8}\.where\(paperclipAnd\(paperclipEq\(paperclipAccounts\.userId, userId\), paperclipEq\(paperclipAccounts\.providerId, paperclipOidcProviderId\)\)\)\n {8}\.limit\(1\);\n {6}return accounts\.length > 0;/);
  // the sign-in for the board API keys: the row of the last sign-in replaced in one transaction
  assert.match(patched, /recordSignIn: \(userId, seconds\) =>\n {6}db\.transaction\(async \(tx\) => \{\n {8}const identifier = paperclipSignInMarker\(userId\);\n {8}const now = new Date\(\);\n {8}await tx\.delete\(paperclipVerifications\)\.where\(paperclipEq\(paperclipVerifications\.identifier, identifier\)\);\n {8}await tx\n {10}\.insert\(paperclipVerifications\)\n {10}\.values\(\{ id: paperclipRandomUUID\(\), identifier, value: userId, expiresAt: new Date\(now\.getTime\(\) \+ seconds \* 1000\), createdAt: now, updatedAt: now \}\);\n {6}\}\),/);
  // the sessions and the sign-ins from before the start end that many seconds
  // after their creation, in one transaction
  assert.match(patched, /capSessions: \(seconds\) =>\n {6}db\.transaction\(async \(tx\) => \{\n {8}const sessionLimit = paperclipSql`\$\{paperclipSessions\.createdAt\} \+ make_interval\(secs => \$\{seconds\}\)`;\n {8}const capped = await tx\n {10}\.update\(paperclipSessions\)\n {10}\.set\(\{ expiresAt: sessionLimit \}\)\n {10}\.where\(paperclipGt\(paperclipSessions\.expiresAt, sessionLimit\)\)\n {10}\.returning\(\{ id: paperclipSessions\.id \}\);\n/);
  assert.match(patched, /\n {8}const signInLimit = paperclipSql`\$\{paperclipVerifications\.createdAt\} \+ make_interval\(secs => \$\{seconds\}\)`;\n {8}await tx\n {10}\.update\(paperclipVerifications\)\n {10}\.set\(\{ expiresAt: signInLimit \}\)\n {10}\.where\(paperclipAnd\(paperclipSql`starts_with\(\$\{paperclipVerifications\.identifier\}, \$\{paperclipSignInMarker\(""\)\}\)`, paperclipGt\(paperclipVerifications\.expiresAt, signInLimit\)\)\);\n {8}return capped\.length;\n {6}\}\),/);
  // createBetterAuthInstance(db, ...) of upstream hands its database to the call
  assert.match(patched, /export function createBetterAuthInstance\(db, config, trustedOrigins\) \{/);
  // the loopback instance of upstream copies the options, the provider included
  assert.ok(patched.indexOf("paperclipOidcAuthConfig(authConfig") < patched.indexOf("const loopbackAuth = betterAuth({\n        ...authConfig,"));
});

test("a board API key and a personal connection to the MCP gateway work only while the last sign-in of their user through the provider is younger than OIDC_SESSION_MAX_AGE, and an agent API key as upstream has it", () => {
  const boardAuth = patchText("server/dist/services/board-auth.js", fixture("board-auth.js"), patchOf("server/dist/services/board-auth.js"));
  assert.match(boardAuth, /import \{ boardKeySignInRefusal as paperclipBoardKeySignInRefusal, signInMarker as paperclipSignInMarker \} from "\/opt\/paperclip-base-path\/configuration\.mjs";/);
  assert.match(boardAuth, /import \{ authVerifications as paperclipVerifications \} from "@paperclipai\/db";/);
  assert.match(boardAuth, /\nexport async function paperclipBoardKeyRefusal\(db, userId\) \{\n {2}const refusal = paperclipBoardKeySignInRefusal\(\);\n {2}if \(!refusal\) return null;\n/);
  assert.match(boardAuth, /\.where\(paperclipAnd\(paperclipEq\(paperclipVerifications\.identifier, paperclipSignInMarker\(userId\)\), paperclipGt\(paperclipVerifications\.expiresAt, new Date\(\)\)\)\)\n {4}\.limit\(1\);\n {2}return signIns\.length \? null : refusal;/);
  // every request with a board API key, before upstream reads the role of its user
  const middleware = patchText("server/dist/middleware/auth.js", fixture("auth.js"), patchOf("server/dist/middleware/auth.js"));
  assert.match(middleware, /\n {8}if \(boardKey\) \{\n.*\n {12}const paperclipRefusal = await paperclipBoardKeyRefusal\(db, boardKey\.userId\);\n {12}if \(paperclipRefusal\) \{\n {16}next\(unauthorized\(paperclipRefusal\)\);\n {16}return;\n {12}\}\n {12}const access = await boardAuth\.resolveBoardAccess\(boardKey\.userId\);\n/);
  assert.match(middleware, /\nimport \{ paperclipBoardKeyRefusal \} from "\.\.\/services\/board-auth\.js";\n/);
  // the agent API keys stay as upstream checks them
  const agentKeys = 'const key = verifiedClaims ? null : await db\n            .select()\n            .from(agentApiKeys)';
  assert.equal(middleware.split(agentKeys).length - 1, 1);
  assert.equal(middleware.split("paperclipBoardKeyRefusal(").length - 1, 1);
  assert.ok(middleware.indexOf("paperclipBoardKeyRefusal(db, boardKey.userId)") < middleware.indexOf(agentKeys));
  // every token of a personal connection to the MCP gateway: its access token,
  // its refresh, the device flow and the authorization code all ask actorForGrant
  const gateway = patchText("server/dist/services/public-mcp/oauth.js", fixture("oauth.js"), patchOf("server/dist/services/public-mcp/oauth.js"));
  assert.match(gateway, /\n {8}if \(grant\.purpose !== "personal"\)\n {12}throw invalidGrant\(\);\n.*\n {8}if \(await paperclipBoardKeyRefusal\(queryDb, grant\.userId\)\)\n {12}throw invalidGrant\(\);\n {8}return \{\n {12}type: "board", source: "mcp_oauth", userId: grant\.userId,\n/);
  assert.match(gateway, /\nimport \{ paperclipBoardKeyRefusal \} from "\.\.\/board-auth\.js";\n/);
  // the connections of agents stay as upstream checks them
  assert.equal(gateway.split("paperclipBoardKeyRefusal(").length - 1, 1);
  assert.ok(gateway.indexOf('return { type: "agent", source: "mcp_oauth"') < gateway.indexOf("paperclipBoardKeyRefusal(queryDb"));
  // code upstream changed stops the build
  assert.throws(() => patchText("server/dist/middleware/auth.js", fixture("auth.js").replace("const access = await boardAuth.resolveBoardAccess(boardKey.userId);", "const access = await boardAuth.resolveAccess(boardKey);"), patchOf("server/dist/middleware/auth.js")),
    /server\/dist\/middleware\/auth\.js carries "if \(boardKey\) \{\\n {12}const access = await boardAuth\.resolveBoardAccess\(boardKey\.userId\);" 0 times instead of 1/);
  assert.throws(() => patchText("server/dist/services/public-mcp/oauth.js", fixture("oauth.js").replace('if (grant.purpose !== "personal")', 'if (!["personal", "team"].includes(grant.purpose))'), patchOf("server/dist/services/public-mcp/oauth.js")),
    /public-mcp\/oauth\.js carries "if \(grant\.purpose !== \\"personal\\"\)\\n {12}throw invalidGrant\(\);" 0 times instead of 1/);
});

// The files of the upstream image the patches read, at their place in it, and
// the files of v2026.1221.0 that name the table of the retired handoffs of
// tasks: agent-deletion.js, which deletes their rows, and the schema of the
// package db, which defines and exports the table.
const HANDOFF_TABLE_FILES = {
  "server/dist/services/agent-deletion.js": "agent-deletion.js",
  "packages/db/src/schema/cases.ts": "schema-cases.ts",
  "packages/db/src/schema/index.ts": "schema-index.ts",
  "packages/db/package.json": null,
};
const RELEASE_FILES = {
  "ui/src/main.tsx": "main.tsx",
  "ui/vite.config.ts": "vite.config.ts",
  "ui/src/pages/Auth.tsx": "Auth.tsx",
  "ui/src/components/CloudAccessGate.tsx": "CloudAccessGate.tsx",
  "ui/src/pages/InviteLanding.tsx": "InviteLanding.tsx",
  "ui/public/site.webmanifest": "site.webmanifest",
  "server/dist/ui-branding.js": "ui-branding.ts",
  "server/dist/auth/better-auth.js": "better-auth.js",
  "server/dist/services/board-auth.js": "board-auth.js",
  "server/dist/middleware/auth.js": "auth.js",
  "server/dist/services/public-mcp/oauth.js": "oauth.js",
  ...HANDOFF_TABLE_FILES,
};

// a file of the tree: a fixture, or for null the package.json of a workspace package
function writeInto(app, file, source) {
  fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
  fs.writeFileSync(path.join(app, file), source === null ? `{"name":"@paperclipai/${path.basename(path.dirname(file))}"}\n` : fixture(source));
}

function upstreamTree(t) {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-patch-"));
  t.after(() => fs.rmSync(app, { recursive: true }));
  for (const [file, source] of Object.entries(RELEASE_FILES)) writeInto(app, file, source);
  fs.mkdirSync(path.join(app, "ui/src/lib"), { recursive: true });
  return app;
}

test("the patches create the module that reads the provider from the head of the page", (t) => {
  const app = upstreamTree(t);
  patchApp(app);
  const module = fs.readFileSync(path.join(app, OIDC_MODULE_FILE), "utf8");
  assert.match(module, /\nexport function paperclipOidc\(\): PaperclipOidc \| null \{\n/);
  for (const name of ["paperclip-oidc-provider-id", "paperclip-oidc-provider", "paperclip-oidc-auto-redirect", "paperclip-oidc-admin-group"]) {
    assert.match(module, new RegExp(`meta\\("${name}"\\)`), name);
  }
  assert.match(module, /adminGroup: meta\("paperclip-oidc-admin-group"\) === "true",/);
  // a file of that name from upstream stops the build
  assert.throws(() => patchApp(app), /ui\/src\/lib\/paperclip-oidc\.ts exists already/);
});

test("a release without the handoff of a task is patched, and a module that runs a handoff with the board API key of its user stops the build", (t) => {
  // v2026.1221.0 retired the handoff: no case-handoff-authority.js, and
  // agent-deletion.js only deletes the rows of the handoffs
  const app = upstreamTree(t);
  assert.doesNotThrow(() => patchApp(app));
  for (const patch of PATCHES.filter((entry) => entry.file.startsWith("server/"))) {
    assert.match(fs.readFileSync(path.join(app, patch.file), "utf8"), /\/\/ mwaeckerlin\/paperclip:/, patch.file);
  }
  assert.equal(fs.readFileSync(path.join(app, "server/dist/services/agent-deletion.js"), "utf8"), fixture("agent-deletion.js"));
  // restoreCaseHandoffActor of v2026.1207.0, at its place or moved, stops the
  // build before any file is patched
  for (const file of ["server/dist/services/case-handoff-authority.js", "server/dist/services/handoffs/authority.js"]) {
    const release = upstreamTree(t);
    fs.mkdirSync(path.dirname(path.join(release, file)), { recursive: true });
    fs.writeFileSync(path.join(release, file), fixture("case-handoff-authority.js"));
    assert.throws(() => patchApp(release), (error) => error.message ===
      `${file} carries restoreCaseHandoffActor: upstream runs the handoff of a task again, which uses the board API key or the personal connection to the MCP gateway ` +
        "of its user without the check of his last sign-in through the provider; patch it before the build");
    assert.equal(fs.readFileSync(path.join(release, "ui/src/main.tsx"), "utf8"), fixture("main.tsx"), file);
    assert.ok(!fs.existsSync(path.join(release, OIDC_MODULE_FILE)), file);
  }
});

test("any use of the table of the handoffs beyond the deletion of the rows of an agent, its definition and its export stops the build", (t) => {
  const risk = "which uses the board API key or the personal connection to the MCP gateway of its user without the check of his last sign-in through the provider";
  const beyond = (file, times) =>
    `${file} uses the table of the handoffs of tasks (caseHandoffs, case_handoffs) ${times} times beyond the statements the patches allow: ` +
    `upstream may run the handoff of a task again, ${risk}; patch it before the build`;
  const stops = (release, findings) => {
    assert.throws(() => patchApp(release), (error) => error.message === findings.join("\n"));
    assert.equal(fs.readFileSync(path.join(release, "ui/src/main.tsx"), "utf8"), fixture("main.tsx"));
  };
  // the handoff authority of v2026.1207.0 under another function name, reading the table
  const renamed = fixture("case-handoff-authority.js")
    .replace("restoreCaseHandoffActor", "resumeCaseTransfer")
    .replace("import { agentApiKeys,", "import { caseHandoffs, agentApiKeys,")
    .replace("    const parsed = actorContextSchema", "    const [current] = await db.select().from(caseHandoffs).where(eq(caseHandoffs.id, row.id));\n    const parsed = actorContextSchema");
  // in a compiled module, in an .mjs file, as .mts and .cts in the src and
  // dist of a workspace package, also of one below a directory without
  // package.json, and in a code file of a package outside src and dist
  for (const file of [
    "server/dist/services/case-dispatch.js",
    "server/dist/services/case-dispatch.mjs",
    "packages/db/src/case-dispatch.mts",
    "packages/adapters/hermes/dist/case-dispatch.cts",
    "packages/adapters/hermes/lib/case-dispatch.cjs",
    "packages/db/scripts/case-dispatch.ts",
  ]) {
    const release = upstreamTree(t);
    if (file.startsWith("packages/adapters/")) writeInto(release, "packages/adapters/hermes/package.json", null);
    fs.mkdirSync(path.dirname(path.join(release, file)), { recursive: true });
    fs.writeFileSync(path.join(release, file), renamed);
    stops(release, [beyond(file, 3)]);
  }
  // the function name in an .mjs file
  const mjs = upstreamTree(t);
  fs.writeFileSync(path.join(mjs, "server/dist/services/case-handoff-authority.mjs"), fixture("case-handoff-authority.js"));
  stops(mjs, [`server/dist/services/case-handoff-authority.mjs carries restoreCaseHandoffActor: upstream runs the handoff of a task again, ${risk}; patch it before the build`]);
  // raw SQL on the table in a file that may name it, beside the statements it may carry
  const sql = upstreamTree(t);
  fs.appendFileSync(path.join(sql, "server/dist/services/agent-deletion.js"), "export const pendingTransfers = (db) => db.execute(sql`select * from case_handoffs where state = 'pending_dispatch'`);\n");
  stops(sql, [beyond("server/dist/services/agent-deletion.js", 1)]);
  // SQL ignores the case of a name without quotes, and a name that starts
  // with the one of the table is a use outside the definition of the table
  const upper = upstreamTree(t);
  fs.appendFileSync(path.join(upper, "server/dist/services/agent-deletion.js"), "export const pendingTransfers = (db) => db.execute(sql`SELECT * FROM CASE_HANDOFFS WHERE state = 'pending_dispatch'`);\n");
  stops(upper, [beyond("server/dist/services/agent-deletion.js", 1)]);
  const longer = upstreamTree(t);
  fs.writeFileSync(path.join(longer, "server/dist/services/case-dispatch.js"), "export const pendingTransfers = (db) => db.execute(sql`select * from case_handoffs_v2 join Case_Handoffs_Queue using (id)`);\n");
  stops(longer, [beyond("server/dist/services/case-dispatch.js", 2)]);
  // the name of the table in TypeScript keeps its case, and the constraints
  // case_handoffs_… in the definition of the table are no use
  const named = upstreamTree(t);
  fs.writeFileSync(path.join(named, "server/dist/services/case-retirement.js"), "export const CaseHandoffsRetired = true;\nexport const retiredCaseHandoffSuperseded = true;\n");
  assert.doesNotThrow(() => patchApp(named));
  assert.match(fixture("schema-cases.ts"), /"case_handoffs_[a-z_]+"/);
  // an allowed statement twice, or changed, is no longer the one the patches know
  const deletion = "await tx.delete(caseHandoffs).where(and(eq(caseHandoffs.companyId, companyId), or(eq(caseHandoffs.fromAgentId, id), eq(caseHandoffs.toAgentId, id))));";
  const twice = upstreamTree(t);
  fs.writeFileSync(path.join(twice, "server/dist/services/agent-deletion.js"), fixture("agent-deletion.js").replace(deletion, `${deletion}\n    ${deletion}`));
  stops(twice, [`server/dist/services/agent-deletion.js carries ${JSON.stringify(deletion)} 2 times instead of 1: upstream changed its use of the table of the handoffs of tasks; check that it runs no handoff and adapt HANDOFF_TABLE_USES`]);
  const changed = upstreamTree(t);
  fs.writeFileSync(path.join(changed, "server/dist/services/agent-deletion.js"), fixture("agent-deletion.js").replace("await tx.delete(caseHandoffs)", "await tx.update(caseHandoffs).set({ state: \"pending_dispatch\" })"));
  stops(changed, [
    `server/dist/services/agent-deletion.js carries ${JSON.stringify(deletion)} 0 times instead of 1: upstream changed its use of the table of the handoffs of tasks; check that it runs no handoff and adapt HANDOFF_TABLE_USES`,
    beyond("server/dist/services/agent-deletion.js", 4),
  ]);
  // a symlinked directory is followed, and a symlink that names nothing is a finding
  const linked = upstreamTree(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-linked-"));
  t.after(() => fs.rmSync(outside, { recursive: true }));
  fs.writeFileSync(path.join(outside, "case-dispatch.ts"), renamed);
  fs.symlinkSync(outside, path.join(linked, "packages/db/src/linked"));
  fs.symlinkSync(path.join(outside, "missing"), path.join(linked, "server/dist/missing"));
  stops(linked, [
    "server/dist/missing cannot be read (ENOENT): the build cannot check that it runs no handoff of a task",
    beyond("packages/db/src/linked/case-dispatch.ts", 3),
  ]);
});

test("the sign-in page offers only the provider, starts it at once when told and shows its errors", () => {
  const patched = patchText("ui/src/pages/Auth.tsx", fixture("Auth.tsx"), patchOf("ui/src/pages/Auth.tsx"));
  assert.match(patched, /\nimport \{ paperclipOidc, type PaperclipOidc \} from "@\/lib\/paperclip-oidc";\n/);
  assert.match(patched, /\nasync function paperclipStartOidc\(oidc: PaperclipOidc, nextPath: string\)/);
  assert.match(patched, /fetch\("\/api\/auth\/sign-in\/social", \{/);
  assert.match(patched, /errorCallbackURL: "\/auth\?" \+ new URLSearchParams\(\{ next: nextPath \}\)\.toString\(\),/);
  assert.match(patched, /\n {2}const oidc = useMemo\(paperclipOidc, \[\]\);\n {2}const oidcError = oidc \? searchParams\.get\("error"\) : null;\n/);
  assert.match(patched, /if \(!oidc\?\.autoRedirect \|\| oidcError\) return;/);
  assert.match(patched, /if \(paperclipOidcAutoAllowed\(\)\) beginOidc\(\);/);
  for (const code of ["not_in_group", "company_not_found", "group_sync_failed", "account_not_linked", "other_account_linked", "signup_disabled", "invalid_code"]) {
    assert.match(patched, new RegExp(`if \\(code === "${code}"\\) \\{\\n {4}return [^\\n]+\\n {2}\\}`), code);
  }
  // the account without a link names the command of the administrator
  assert.match(patched, /exists already and is not linked to this " \+ name \+ " account, so /);
  assert.match(patched, /Ask the administrator to link it with the command paperclip-users link in the Paperclip container, and tell him your email address and your " \+ name \+ " user name, then sign in again\./);
  // the account another account of the provider is linked to names unlink, then link
  assert.match(patched, /exists already and is linked to another " \+ name \+ " account, so /);
  assert.match(patched, /Ask the administrator to remove that link with the command paperclip-users unlink and then to link your account with the command paperclip-users link in the Paperclip container, and tell him your email address and your " \+ name \+ " user name, then sign in again\./);
  assert.match(patched, /sessionStorage/);
  // the rate limit of Better Auth names its wait
  assert.match(patched, /if \(response\.status === 429\) \{\n {4}const seconds = Number\(response\.headers\.get\("X-Retry-After"\)\) \|\| 10;/);
  assert.match(patched, /if \(healthQuery\.isLoading \|\| isSessionLoading \|\| session \|\| oidcRedirecting\) \{/);
  assert.match(patched, /\{oidc\n {14}\? "Sign in with your " \+ oidc\.name \+ " account\."\n {14}: mode === "sign_in"\n/);
  // the email and password form and the switch to the creation of an account
  // stand only without the provider
  assert.match(patched, /Sign in with \{oidc\.name\}\n {14}<\/Button>\n {12}<\/div>\n {10}\)\}\n {10}\{!oidc && \(\n {10}<>\n {10}<form\n {12}className="mt-6 space-y-4"/);
  assert.match(patched, /\{mode === "sign_in" \? "Create one" : "Sign in"\}\n {12}<\/button>\n {10}<\/div>\n {10}<\/>\n {10}\)\}\n/);
  assert.match(patched, /action=\{mode === "sign_up" \? "\/api\/auth\/sign-up\/email" : "\/api\/auth\/sign-in\/email"\}/);
  assert.doesNotMatch(patched, /link-social|PaperclipOidcError|oidcLink/);
});

test("the board sends a visitor without a session to the sign-in, and with an admin group shows no claim of the first admin", () => {
  const patched = patchText("ui/src/components/CloudAccessGate.tsx", fixture("CloudAccessGate.tsx"), patchOf("ui/src/components/CloudAccessGate.tsx"));
  assert.match(patched, /\nimport \{ paperclipOidc \} from "@\/lib\/paperclip-oidc";\n/);
  assert.match(patched, /const isBootstrapPending = isAuthenticatedMode && healthQuery\.data\?\.bootstrapStatus === "bootstrap_pending" && !paperclipOidc\(\)\?\.adminGroup;/);
  assert.match(patched, /&& data\.bootstrapStatus === "bootstrap_pending" && !paperclipOidc\(\)\?\.adminGroup\n {8}\? 2000/);
  // the sign-in comes before the page of the first admin
  assert.match(patched, /\n {2}if \(isAuthenticatedMode && !sessionQuery\.data && paperclipOidc\(\)\) \{\n {4}const next = encodeURIComponent\(`\$\{location\.pathname\}\$\{location\.search\}`\);\n {4}return <Navigate to=\{`\/auth\?next=\$\{next\}`\} replace \/>;\n {2}\}\n\n {2}if \(isBootstrapPending\) \{\n/);
});

test("the invitation page sends a visitor without a session to the sign-in and back to the invitation", () => {
  const patched = patchText("ui/src/pages/InviteLanding.tsx", fixture("InviteLanding.tsx"), patchOf("ui/src/pages/InviteLanding.tsx"));
  assert.match(patched, /\nimport \{ Link, Navigate, useNavigate, useParams \} from "@\/lib\/router";\n/);
  assert.match(patched, /\nimport \{ paperclipOidc \} from "@\/lib\/paperclip-oidc";\n/);
  assert.match(patched, /\n {2}if \(requiresHumanAccount && paperclipOidc\(\)\) \{\n {4}return <Navigate to=\{"\/auth\?next=" \+ encodeURIComponent\("\/invite\/" \+ token\)\} replace \/>;\n {2}\}\n/);
  // after the invitation was loaded, before the email and password form
  assert.ok(patched.indexOf("if (requiresHumanAccount && paperclipOidc())") > patched.indexOf("if (inviteQuery.error || !invite) {"));
});

test("code upstream changed stops the build and names file and text", () => {
  assert.throws(() => patchText("ui/src/main.tsx", fixture("main.tsx").replace("<BrowserRouter>", "<BrowserRouter future={{}}>"), patchOf("ui/src/main.tsx")),
    /ui\/src\/main\.tsx carries "<BrowserRouter>" 0 times instead of 1; upstream changed this code/);
  assert.throws(() => patchText("server/dist/ui-branding.js", fixture("ui-branding.ts").replace('href="/favicon.ico"', 'href="/icon.ico"'), patchOf("server/dist/ui-branding.js")),
    /carries "href=\\"\/favicon" 3 times instead of 4/);
  const ui = patchOf("server/dist/ui-branding.js");
  assert.throws(() => patchText("server/dist/ui-branding.js", patchText("server/dist/ui-branding.js", fixture("ui-branding.ts"), ui), ui), /is patched already/);
  assert.throws(() => patchText("ui/src/pages/Auth.tsx", fixture("Auth.tsx").replace("  if (healthQuery.isLoading || isSessionLoading || session) {", "  if (isSessionLoading || session) {"), patchOf("ui/src/pages/Auth.tsx")),
    /ui\/src\/pages\/Auth\.tsx carries "if \(healthQuery\.isLoading \|\| isSessionLoading \|\| session\) \{" 0 times instead of 1/);
  assert.throws(() => patchText("ui/src/components/CloudAccessGate.tsx", fixture("CloudAccessGate.tsx").replace("  if (isBootstrapPending) {\n", "  if (isBootstrapPending && health) {\n"), patchOf("ui/src/components/CloudAccessGate.tsx")),
    /ui\/src\/components\/CloudAccessGate\.tsx carries "if \(isBootstrapPending\) \{" 0 times instead of 1/);
  assert.throws(() => patchText("server/dist/auth/better-auth.js", fixture("better-auth.js").replace("const defaultAuth = betterAuth(authConfig);", "const defaultAuth = createAuth(authConfig);"), patchOf("server/dist/auth/better-auth.js")),
    /carries "const defaultAuth = betterAuth\(authConfig\);" 0 times instead of 1/);
  assert.throws(() => patchText("server/dist/auth/better-auth.js", fixture("better-auth.js").replace("cookiePrefix: deriveAuthCookiePrefix(),", "cookiePrefix: authCookiePrefix(),"), patchOf("server/dist/auth/better-auth.js")),
    /carries "cookiePrefix: deriveAuthCookiePrefix\(\)," 0 times instead of 1/);
});

test("the manifest addresses its icons and its start page relative to itself", () => {
  const manifest = JSON.parse(relativeManifest(fixture("site.webmanifest")));
  assert.equal(manifest.id, "./");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.deepEqual(manifest.icons.map((icon) => icon.src), ["./android-chrome-192x192.png", "./android-chrome-512x512.png", "./android-chrome-512x512.png"]);
  assert.equal(manifest.name, "Paperclip");
});

function builtTree(t, change = () => {}) {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-build-"));
  t.after(() => fs.rmSync(app, { recursive: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.writeFileSync(path.join(app, file), text);
  };
  write("ui/dist/index.html", [
    "<head>",
    "<!-- PAPERCLIP_RUNTIME_BRANDING_START --><!-- PAPERCLIP_RUNTIME_BRANDING_END -->",
    '<!-- PAPERCLIP_FAVICON_START --><link rel="icon" href="/__PAPERCLIP_BASE_PATH__/favicon.ico" /><!-- PAPERCLIP_FAVICON_END -->',
    '<link rel="manifest" href="/__PAPERCLIP_BASE_PATH__/site.webmanifest" crossorigin="use-credentials" />',
    '<script type="module" crossorigin src="/__PAPERCLIP_BASE_PATH__/assets/index-abc.js"></script>',
    "</head>",
  ].join("\n"));
  write("ui/dist/assets/index-abc.js", 'const u=(globalThis.__paperclipBasePath||"")+"/assets/logo-abc.svg";');
  write("ui/dist/assets/Auth-abc.js", 'const p=e("paperclip-oidc-provider-id"),a=e("paperclip-oidc-admin-group");');
  write("ui/dist/assets/index-abc.css", '@font-face{src:url(../fonts/InterVariable.woff2)}');
  write("ui/dist/site.webmanifest", relativeManifest(fixture("site.webmanifest")));
  write("ui/dist/paperclip-base-path.js", "");
  write("server/dist/ui-branding.js", "// mwaeckerlin/paperclip: patched");
  write("server/dist/auth/better-auth.js", "// mwaeckerlin/paperclip: patched");
  write("server/dist/services/board-auth.js", "// mwaeckerlin/paperclip: patched");
  write("server/dist/middleware/auth.js", "// mwaeckerlin/paperclip: patched");
  write("server/dist/services/public-mcp/oauth.js", "// mwaeckerlin/paperclip: patched");
  for (const [file, source] of Object.entries(HANDOFF_TABLE_FILES)) writeInto(app, file, source);
  write("server/node_modules/better-auth/dist/oauth2/link-account.mjs", fixture("link-account.mjs"));
  write("server/node_modules/better-auth/dist/utils/validate-user-info.mjs", fixture("validate-user-info.mjs"));
  write("server/dist/services/access.js", fixture("access.js"));
  write("packages/db/node_modules/postgres/src/index.js", "export default function postgres() {}");
  change(write, app);
  return app;
}

// verifyBuild also checks /opt/paperclip-base-path/configuration.mjs, which
// exists in the image only
const inTree = (findings) => findings.filter((finding) => !finding.startsWith("/opt/paperclip-base-path/"));
// the postgres client paperclip-users names, in the built tree
const clientIn = (app) => path.join(app, "packages/db/node_modules/postgres/src/index.js");

test("a build below the base path passes the checks", (t) => {
  const app = builtTree(t);
  assert.deepEqual(inTree(verifyBuild(app, clientIn(app))), []);
  assert.deepEqual(patchUpstream.verifyNotes(app), []);
});

test("verify names the unpatched bundle server/dist-runtime of upstream, which the CMD of the image does not run", (t) => {
  const app = builtTree(t, (write) => write("server/dist-runtime/index.mjs", "export {};\n"));
  assert.deepEqual(inTree(verifyBuild(app, clientIn(app))), []);
  assert.deepEqual(patchUpstream.verifyNotes(app), ["server/dist-runtime is the unpatched bundle of upstream; the CMD of the image starts server/dist/index.js and does not run it"]);
  const dockerfile = fs.readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  const cmd = dockerfile.match(/^CMD (\[.*\])$/m);
  assert.ok(cmd, "the Dockerfile has a CMD in exec form");
  assert.equal(JSON.parse(cmd[1]).at(-1), "server/dist/index.js");
  assert.doesNotMatch(cmd[1], /dist-runtime/);
});

test("a built server that runs the handoff of a task again is a finding that names its file", (t) => {
  const file = "server/dist/services/case-handoff-authority.js";
  const app = builtTree(t, (write) => write(file, fixture("case-handoff-authority.js")));
  assert.deepEqual(inTree(verifyBuild(app, clientIn(app))), [
    `${file} carries restoreCaseHandoffActor: upstream runs the handoff of a task again, which uses the board API key or the personal connection to the MCP gateway ` +
      "of its user without the check of his last sign-in through the provider; patch it before the build",
  ]);
});

test("every URL outside the base path in the built result is a finding that names its file", (t) => {
  const app = builtTree(t, (write) => {
    write("ui/dist/index.html", '<head><link rel="modulepreload" href="/assets/IssueDetail-abc.js"><script type="module" src="/__PAPERCLIP_BASE_PATH__/assets/index-abc.js"></script></head>');
    write("ui/dist/assets/index-abc.css", '@font-face{src:url("/fonts/InterVariable.woff2")}');
    write("ui/dist/assets/chunk-abc.js", 'fetch("/__PAPERCLIP_BASE_PATH__/x")');
    write("ui/dist/assets/Auth-abc.js", "const p=1;");
    write("ui/dist/site.webmanifest", fixture("site.webmanifest"));
    write("server/ui-dist/index.html", "");
    write("server/dist/auth/better-auth.js", "");
    write("server/dist/middleware/auth.js", "");
    write("server/dist/services/public-mcp/oauth.js", "");
  });
  const findings = inTree(verifyBuild(app, clientIn(app))).join("\n");
  assert.match(findings, /server\/ui-dist\/index\.html exists and would be served instead of ui\/dist/);
  assert.match(findings, /ui\/dist\/index\.html names root-absolute URLs: href="\/assets\/IssueDetail-abc\.js"/);
  assert.match(findings, /ui\/dist\/index\.html lacks <!-- PAPERCLIP_RUNTIME_BRANDING_START -->/);
  assert.match(findings, /ui\/dist\/assets\/index-abc\.css names root-absolute URLs: url\("\/fonts\/InterVariable\.woff2/);
  assert.match(findings, /a script in ui\/dist\/assets carries \/__PAPERCLIP_BASE_PATH__/);
  assert.match(findings, /ui\/dist\/site\.webmanifest names root-absolute URLs: \/, \/, \/, \/android-chrome-192x192\.png/);
  assert.match(findings, /server\/dist\/auth\/better-auth\.js is not patched/);
  assert.match(findings, /server\/dist\/middleware\/auth\.js is not patched/);
  assert.match(findings, /server\/dist\/services\/public-mcp\/oauth\.js is not patched/);
  assert.match(findings, /no script in ui\/dist\/assets reads paperclip-oidc-provider-id: the sign-in page offers no OpenID Connect/);
  assert.match(findings, /no script in ui\/dist\/assets reads paperclip-oidc-admin-group: the board offers the claim of the first admin despite OIDC_ADMIN_GROUP/);
});

test("a Better Auth that no longer asks the link check of Paperclip before it links an account stops the build", (t) => {
  const linkAccount = "server/node_modules/better-auth/dist/oauth2/link-account.mjs";
  const validate = "server/node_modules/better-auth/dist/utils/validate-user-info.mjs";
  const takeover = "an account of the provider could take over the existing account with its email address";
  for (const [file, change, finding] of [
    // the hook renamed: Better Auth would skip the check and link
    [validate, (text) => text.replace("options.user?.validateUserInfo", "options.user?.validateUser"),
      `${validate} no longer shows that assertValidUserInfo calls user.validateUserInfo and refuses on its error: ${takeover}`],
    // an error of the hook no longer refuses
    [validate, (text) => text.replace("if (result?.error) throw", "if (result?.error) return; throw"),
      `${validate} no longer shows that assertValidUserInfo calls user.validateUserInfo and refuses on its error: ${takeover}`],
    // the implicit link asks with another action, or after it linked
    [linkAccount, (text) => text.replace('action: "link-account"', 'action: "link-oauth"'),
      `${linkAccount} no longer shows that the implicit link calls assertValidUserInfo with the action "link-account" before it links the account: ${takeover}`],
    [linkAccount, (text) => text.replace("const createdAccount = await c.context.internalAdapter.linkAccount(", "const createdAccount = await linkFirst(c);\n\t\t\t\tawait c.context.internalAdapter.linkAccount("),
      `${linkAccount} no longer shows that the implicit link calls assertValidUserInfo with the action "link-account" before it links the account: ${takeover}`],
    [linkAccount, (text) => text.replace('action: "sign-in"', 'action: "login"'),
      `${linkAccount} no longer shows that the sign-in of a linked account calls assertValidUserInfo with the action "sign-in": ${takeover}`],
  ]) {
    const app = builtTree(t, (write) => write(file, change(fixture(path.basename(file)))));
    assert.deepEqual(inTree(verifyBuild(app, clientIn(app))), [finding], finding);
  }
  const missing = builtTree(t, (write, root) => fs.rmSync(path.join(root, validate)));
  assert.deepEqual(inTree(verifyBuild(missing, clientIn(missing))),
    [`${validate} is missing: Better Auth cannot be checked to refuse an unnamed link of an existing account`]);
});

test("the access service of upstream with every method the sign-in calls passes the checks", () => {
  assert.deepEqual(accessServiceFindings(fixture("access.js")), []);
});

test("an access service upstream renamed, moved or cut down is a finding, and so is a missing database client", (t) => {
  const unusable = "the sign-in cannot set the roles from the groups of the provider";
  assert.deepEqual(accessServiceFindings(null), [`server/dist/services/access.js is missing: ${unusable}`]);
  assert.deepEqual(accessServiceFindings(fixture("access.js").replace("export function accessService(", "export function createAccessService(")),
    [`server/dist/services/access.js exports no function accessService: ${unusable}`]);
  assert.deepEqual(accessServiceFindings(fixture("access.js").replace("        promoteInstanceAdmin,\n", "        promoteAdmin,\n").replace("        ensureRoleDefaultGrants,\n", "")),
    [`the accessService of server/dist/services/access.js returns no promoteInstanceAdmin, ensureRoleDefaultGrants: ${unusable}`]);
  // a name elsewhere in the file is no method of the returned object
  assert.deepEqual(accessServiceFindings(fixture("access.js").replace("        demoteInstanceAdmin,\n", "").replace("const authorization", "const demoteInstanceAdmin = 1, authorization")),
    [`the accessService of server/dist/services/access.js returns no demoteInstanceAdmin: ${unusable}`]);
  const app = builtTree(t, (write, root) => {
    fs.rmSync(path.join(root, "server/dist/services/access.js"));
    fs.rmSync(path.join(root, "packages/db/node_modules/postgres/src/index.js"));
  });
  const findings = inTree(verifyBuild(app, clientIn(app))).join("\n");
  assert.match(findings, /server\/dist\/services\/access\.js is missing/);
  assert.match(findings, /packages\/db\/node_modules\/postgres\/src\/index\.js is missing: paperclip-users cannot read the database/);
  // paperclip-users that names no client
  assert.ok(verifyBuild(builtTree(t), null).includes("/opt/paperclip-base-path/users.mjs names no postgres client: paperclip-users cannot read the database"));
  // paperclip-users that does not load names its error
  assert.ok(verifyBuild(builtTree(t), new SyntaxError("Unexpected token")).includes("/opt/paperclip-base-path/users.mjs cannot be loaded (Unexpected token): paperclip-users cannot read the database"));
});
