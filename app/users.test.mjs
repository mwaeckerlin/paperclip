// Unit tests of app/users.mjs, the command paperclip-users: the address of the
// database, the arguments, the lines of list, and link and unlink on a store
// that stands in for the database.
import assert from "node:assert/strict";
import test from "node:test";

import { UsersError, databaseUrl, link, parseArguments, postgresStore, run, unlink, userLines } from "./users.mjs";

// a file system of the unit test: the path and its content, or a missing file
const files = (entries) => (file) => {
  if (file in entries) {
    if (entries[file] instanceof Error) throw entries[file];
    return entries[file];
  }
  throw Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
};

const CONFIG = "/paperclip/instances/default/config.json";
const PID = "/paperclip/instances/default/db/postmaster.pid";
const ENV = { PAPERCLIP_HOME: "/paperclip", PAPERCLIP_CONFIG: CONFIG, HOME: "/paperclip" };

test("the database is the one of Paperclip: DATABASE_URL, the connection string in postgres mode, or the port of the running embedded PostgreSQL", () => {
  assert.equal(databaseUrl({ ...ENV, DATABASE_URL: " postgres://u:p@db:5432/paperclip " }, files({})), "postgres://u:p@db:5432/paperclip");
  assert.equal(databaseUrl(ENV, files({ [CONFIG]: JSON.stringify({ database: { mode: "postgres", connectionString: "postgres://u:p@db/x" } }) })), "postgres://u:p@db/x");
  // the embedded PostgreSQL: line 4 of postmaster.pid is the port it listens on
  const pid = "4242\n/paperclip/instances/default/db\n1765550000\n54331\n/tmp\n127.0.0.1\n";
  assert.equal(databaseUrl(ENV, files({ [CONFIG]: JSON.stringify({ database: { mode: "embedded-postgres", embeddedPostgresPort: 54329 } }), [PID]: pid })),
    "postgres://paperclip:paperclip@127.0.0.1:54331/paperclip");
  // not running: the configured port, else the default of upstream
  assert.equal(databaseUrl(ENV, files({ [CONFIG]: JSON.stringify({ database: { embeddedPostgresPort: 55000 } }) })), "postgres://paperclip:paperclip@127.0.0.1:55000/paperclip");
  assert.equal(databaseUrl(ENV, files({})), "postgres://paperclip:paperclip@127.0.0.1:54329/paperclip");
  // a data directory of the configuration, below the home directory
  assert.equal(databaseUrl(ENV, files({ [CONFIG]: JSON.stringify({ database: { embeddedPostgresDataDir: "~/pg" } }), "/paperclip/pg/postmaster.pid": "1\n/x\n2\n6000\n" })),
    "postgres://paperclip:paperclip@127.0.0.1:6000/paperclip");
  // without PAPERCLIP_CONFIG: config.json of the instance PAPERCLIP_INSTANCE_ID below PAPERCLIP_HOME
  const other = { PAPERCLIP_HOME: "/paperclip", PAPERCLIP_INSTANCE_ID: "second", HOME: "/paperclip" };
  assert.equal(databaseUrl(other, files({ "/paperclip/instances/second/config.json": JSON.stringify({ database: { mode: "postgres", connectionString: "postgres://u:p@db/second" } }) })),
    "postgres://u:p@db/second");
  assert.equal(databaseUrl({ PAPERCLIP_HOME: "/paperclip", HOME: "/paperclip" }, files({ [PID]: "1\n/x\n2\n6001\n" })), "postgres://paperclip:paperclip@127.0.0.1:6001/paperclip");
});

test("a configuration file that cannot be read or is no JSON names the file", () => {
  assert.throws(() => databaseUrl(ENV, files({ [CONFIG]: "{" })), (error) => error instanceof UsersError && /config\.json is no JSON/.test(error.message));
  assert.throws(() => databaseUrl(ENV, files({ [CONFIG]: Object.assign(new Error("denied"), { code: "EACCES" }) })), /config\.json cannot be read: EACCES/);
});

test("the arguments: list, link with an email address, the user name at the provider and the days of the marker, or unlink with an email address", () => {
  assert.deepEqual(parseArguments(["list"]), { command: "list" });
  assert.deepEqual(parseArguments(["link", "admin@e2e.example", "e2e-admin"]), { command: "link", email: "admin@e2e.example", username: "e2e-admin", days: 7 });
  assert.deepEqual(parseArguments(["link", "--days", "2", "admin@e2e.example", "e2e-admin"]), { command: "link", email: "admin@e2e.example", username: "e2e-admin", days: 2 });
  assert.deepEqual(parseArguments(["unlink", " admin@e2e.example "]), { command: "unlink", email: "admin@e2e.example" });
  for (const args of [[], ["lists"], ["list", "x"], ["link"], ["link", "a@x"], ["link", "a@x", "a", "b"], ["link", "a@x", " "], ["link", "-x", "a@x", "a"],
    ["unlink"], ["unlink", " "], ["unlink", "a@x", "a"], ["unlink", "--days"]]) {
    assert.throws(() => parseArguments(args), (error) => error instanceof UsersError &&
      error.message === "usage: paperclip-users list | paperclip-users link <email> <username> [--days <n>] | paperclip-users unlink <email>", JSON.stringify(args));
  }
  for (const days of ["0", "366", "2.5", "x"]) {
    assert.throws(() => parseArguments(["link", "a@x", "a", "--days", days]), /--days is .*; it must be a whole number of days from 1 to 365/, days);
  }
  assert.throws(() => parseArguments(["link", "a@x", "a", "--days"]), /--days is ""/);
});

test("list prints a header and one tab-separated line per user", () => {
  assert.deepEqual(userLines([
    { id: "u1", email: "admin@e2e.example", oidc: false, instanceAdmin: true, companies: 2 },
    { id: "u2", email: "member@e2e.example", oidc: true, instanceAdmin: false, companies: 0 },
  ]), [
    "id\temail\toidc\tinstance_admin\tcompanies",
    "u1\tadmin@e2e.example\tno\tyes\t2",
    "u2\tmember@e2e.example\tyes\tno\t0",
  ]);
  assert.deepEqual(userLines([]), ["id\temail\toidc\tinstance_admin\tcompanies"]);
});

// stands in for the database of link and unlink and records the markers it
// writes and the links it removes
function store(users) {
  const written = [];
  const removed = [];
  return {
    written,
    removed,
    usersByEmail: async (email) => users.filter((user) => user.email.toLowerCase() === email.toLowerCase()),
    writeLinkMarker: async (...args) => {
      written.push(args);
      return new Date("2026-12-19T10:00:00.000Z");
    },
    removeLink: async (userId) => {
      removed.push(userId);
    },
  };
}

test("link writes the marker of the user with the email address and the account of the provider, whose next sign-in links it to him", async () => {
  const users = store([{ id: "u1", email: "admin@e2e.example", oidc: false }]);
  assert.equal(await link(users, "Admin@E2E.example", "e2e-admin", 7, "Authentik"),
    "paperclip-users: the next sign-in through Authentik of the account e2e-admin with admin@e2e.example until 2026-12-19T10:00:00.000Z links that account to the Paperclip user u1");
  assert.deepEqual(users.written, [["u1", "admin@e2e.example", "e2e-admin", 7]]);
});

test("link changes nothing for a linked user and refuses an unknown or ambiguous email address", async () => {
  const linked = store([{ id: "u2", email: "member@e2e.example", oidc: true }]);
  assert.equal(await link(linked, "member@e2e.example", "member", 7, "Authentik"),
    "paperclip-users: member@e2e.example (u2) is linked to Authentik already; nothing changed; paperclip-users unlink member@e2e.example removes the link");
  assert.deepEqual(linked.written, []);
  await assert.rejects(link(store([]), "nobody@e2e.example", "nobody", 7, "Authentik"),
    (error) => error instanceof UsersError && error.message === "Paperclip has no user with the email address nobody@e2e.example");
  await assert.rejects(link(store([{ id: "a", email: "x@e2e.example" }, { id: "b", email: "X@e2e.example" }]), "x@e2e.example", "x", 7, "Authentik"),
    /2 users of Paperclip have the email address x@e2e\.example in different case: a, b/);
});

test("unlink removes the link of a linked user, so link can name a new account of the provider, and changes nothing for an unlinked user", async () => {
  const linked = store([{ id: "u2", email: "member@e2e.example", oidc: true }]);
  assert.equal(await unlink(linked, "Member@E2E.example", "Authentik"),
    "paperclip-users: member@e2e.example (u2) is linked to Authentik no more and signed out; paperclip-users link names the account of his next sign-in");
  assert.deepEqual(linked.removed, ["u2"]);
  const unlinked = store([{ id: "u1", email: "admin@e2e.example", oidc: false }]);
  assert.equal(await unlink(unlinked, "admin@e2e.example", "Authentik"), "paperclip-users: admin@e2e.example (u1) is linked to no account of Authentik; nothing changed");
  assert.deepEqual(unlinked.removed, []);
  await assert.rejects(unlink(store([]), "nobody@e2e.example", "Authentik"), /Paperclip has no user with the email address nobody@e2e\.example/);
});

test("unlink removes the provider account of the user, his markers, the sign-in of his board API keys and his sessions in one transaction", async () => {
  const { sql, statements } = postgresClient();
  await postgresStore(sql).removeLink("u2");
  assert.deepEqual(statements, [
    { begin: "read write" },
    { text: "delete from account where user_id = ? and provider_id = ?", values: ["u2", "oidc"] },
    { text: "delete from verification where starts_with(identifier, ?) or identifier = ?", values: ["paperclip-oidc-link:u2:", "paperclip-oidc-signin:u2"] },
    { text: "delete from session where user_id = ?", values: ["u2"] },
  ]);
});

// stands in for the postgres client of upstream: records each statement and its values
function postgresClient(results = []) {
  const statements = [];
  const sql = async (strings, ...values) => {
    statements.push({ text: strings.join("?").replace(/\s+/g, " ").trim(), values });
    return results.shift() ?? [];
  };
  sql.begin = async (mode, callback) => {
    statements.push({ begin: typeof mode === "string" ? mode : "read write" });
    return (typeof mode === "string" ? callback : mode)(sql);
  };
  sql.ended = 0;
  sql.end = async () => {
    sql.ended++;
  };
  return { sql, statements };
}

test("list reads in a read-only transaction", async () => {
  const { sql, statements } = postgresClient([[{ id: "u1", email: "a@x", oidc: true, instanceAdmin: false, companies: 1 }]]);
  assert.deepEqual(await postgresStore(sql).users(), [{ id: "u1", email: "a@x", oidc: true, instanceAdmin: false, companies: 1 }]);
  assert.deepEqual(statements[0], { begin: "read only" });
  assert.match(statements[1].text, /^select u\.id, u\.email, exists\(select 1 from account a where a\.user_id = u\.id and a\.provider_id = \?\) as oidc,/);
  assert.match(statements[1].text, /from "user" u order by u\.email, u\.id$/);
  assert.deepEqual(statements[1].values, ["oidc"]);
});

test("the marker of link names the user and the account of the provider, replaces every earlier marker of the user and expires after its days", async () => {
  const expiresAt = new Date("2026-12-19T10:00:00.000Z");
  const { sql, statements } = postgresClient([[], [{ expiresAt }]]);
  assert.equal(await postgresStore(sql).writeLinkMarker("u1", "admin@e2e.example", "e2e-admin", 3), expiresAt);
  assert.deepEqual(statements[0], { begin: "read write" });
  assert.deepEqual(statements[1], { text: "delete from verification where starts_with(identifier, ?)", values: ["paperclip-oidc-link:u1:"] });
  assert.match(statements[2].text, /^insert into verification \(id, identifier, value, expires_at, created_at, updated_at\) values \(\?, \?, \?, now\(\) \+ make_interval\(days => \?\), now\(\), now\(\)\)/);
  assert.match(statements[2].values[0], /^[0-9a-f-]{36}$/);
  assert.deepEqual(statements[2].values.slice(1), ["paperclip-oidc-link:u1:e2e-admin", "admin@e2e.example", 3]);
});

test("the command prints its lines, names the provider and closes the connection, also after an error", async () => {
  const lines = [];
  const list = postgresClient([[{ id: "u1", email: "a@x", oidc: false, instanceAdmin: true, companies: 0 }]]);
  await run(["list"], { env: { DATABASE_URL: "postgres://db/x" }, out: (line) => lines.push(line), connect: async (url) => (assert.equal(url, "postgres://db/x"), list.sql) });
  assert.deepEqual(lines, ["id\temail\toidc\tinstance_admin\tcompanies", "u1\ta@x\tno\tyes\t0"]);
  assert.equal(list.sql.ended, 1);

  const linking = postgresClient([[{ id: "u1", email: "a@x", oidc: false }], [], [{ expiresAt: new Date("2026-12-19T10:00:00.000Z") }]]);
  await run(["link", "a@x", "a"], { env: { DATABASE_URL: "postgres://db/x", OIDC_PROVIDER_NAME: " Company SSO " }, out: (line) => lines.push(line), connect: async () => linking.sql });
  assert.match(lines.at(-1), /^paperclip-users: the next sign-in through Company SSO of the account a with a@x until/);

  const unlinking = postgresClient([[{ id: "u1", email: "a@x", oidc: true }]]);
  await run(["unlink", "a@x"], { env: { DATABASE_URL: "postgres://db/x" }, out: (line) => lines.push(line), connect: async () => unlinking.sql });
  assert.equal(lines.at(-1), "paperclip-users: a@x (u1) is linked to Authentik no more and signed out; paperclip-users link names the account of his next sign-in");
  assert.equal(unlinking.sql.ended, 1);

  const missing = postgresClient([[]]);
  await assert.rejects(run(["link", "b@x", "b"], { env: { DATABASE_URL: "postgres://db/x" }, connect: async () => missing.sql }), /no user with the email address b@x/);
  assert.equal(missing.sql.ended, 1);
});
