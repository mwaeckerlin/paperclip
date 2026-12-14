// paperclip-users: the users of Paperclip and their link to the provider of
// the sign-in through OpenID Connect, for the administrator inside the
// container (docker exec <container> paperclip-users ...).
//
//   paperclip-users list
//       every user, tab-separated: id, email, whether an account of the
//       provider is linked, whether he is instance admin, and the number of
//       companies he is an active member of; reads only
//   paperclip-users link <email> <username> [--days <n>]
//       the next sign-in through the provider of the account with this user
//       name (the claim preferred_username) and this email address links that
//       account to the user with this email address, who keeps his companies
//       and his data; valid for n days, 7 by default
//   paperclip-users unlink <email>
//       removes the link of the user with this email address to his account
//       of the provider, such as after the provider created that account anew
//       with a new subject, and ends his sessions and the sign-in his board
//       API keys need; link then names the new account
//
// A user who signed up with email and password before OIDC_ISSUER_URL was set
// has no account of the provider, and the sign-in through the provider refuses
// him with account_not_linked until the administrator names him with link
// (refuseUnnamedLink in app/configuration.mjs).
//
// The database is the one Paperclip uses: DATABASE_URL, else the connection
// string of the configuration file in postgres mode, else the embedded
// PostgreSQL on the port its postmaster.pid names. The configuration file is
// PAPERCLIP_CONFIG, else config.json of the instance PAPERCLIP_INSTANCE_ID
// below PAPERCLIP_HOME, as upstream resolves it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { OIDC_PROVIDER_ID, linkMarker, linkMarkerPrefix, signInMarker } from "./configuration.mjs";

// the postgres client of the upstream image; bin/patch-upstream.mjs verify
// checks at build time that it exists
export const POSTGRES_CLIENT = "/app/packages/db/node_modules/postgres/src/index.js";
const DEFAULT_LINK_DAYS = 7;
const USAGE = "usage: paperclip-users list | paperclip-users link <email> <username> [--days <n>] | paperclip-users unlink <email>";

export class UsersError extends Error {}

function readJson(file, read) {
  let text;
  try {
    text = read(file);
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new UsersError(`${file} cannot be read: ${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsersError(`${file} is no JSON: ${error.message}`);
  }
}

function homePath(value, env) {
  return value.startsWith("~/") ? path.join(env.HOME || os.homedir(), value.slice(2)) : value;
}

// The address of the database Paperclip uses, the way its server resolves it.
export function databaseUrl(env = process.env, read = (file) => readFileSync(file, "utf8")) {
  const fromEnv = (env.DATABASE_URL ?? "").trim();
  if (fromEnv) return fromEnv;
  const home = (env.PAPERCLIP_HOME ?? "").trim() || path.join(os.homedir(), ".paperclip");
  const instance = (env.PAPERCLIP_INSTANCE_ID ?? "").trim() || "default";
  const configFile = env.PAPERCLIP_CONFIG || path.join(homePath(home, env), "instances", instance, "config.json");
  const database = readJson(configFile, read).database ?? {};
  if (database.mode === "postgres" && database.connectionString) return database.connectionString;
  const dataDir = database.embeddedPostgresDataDir ? homePath(database.embeddedPostgresDataDir, env) : path.join(path.dirname(configFile), "db");
  let port = Number(database.embeddedPostgresPort) || 54329;
  try {
    // line 4 of postmaster.pid is the port the running server listens on
    const line = read(path.join(dataDir, "postmaster.pid")).split("\n")[3]?.trim();
    if (/^\d+$/.test(line ?? "")) port = Number(line);
  } catch (error) {
    if (error.code !== "ENOENT") throw new UsersError(`${path.join(dataDir, "postmaster.pid")} cannot be read: ${error.code ?? error.message}`);
  }
  return `postgres://paperclip:paperclip@127.0.0.1:${port}/paperclip`;
}

// The arguments: { command: "list" }, { command: "link", email, username, days }
// or { command: "unlink", email }.
export function parseArguments(args) {
  const [command, ...rest] = args;
  if (command === "list" && rest.length === 0) return { command };
  if (command === "unlink" && rest.length === 1 && rest[0].trim() && !rest[0].startsWith("-")) return { command, email: rest[0].trim() };
  if (command !== "link") throw new UsersError(USAGE);
  const names = [];
  let days = DEFAULT_LINK_DAYS;
  for (let index = 0; index < rest.length; index++) {
    if (rest[index] === "--days") {
      const value = rest[++index];
      if (!/^\d+$/.test(value ?? "") || Number(value) < 1 || Number(value) > 365) {
        throw new UsersError(`--days is ${JSON.stringify(value ?? "")}; it must be a whole number of days from 1 to 365`);
      }
      days = Number(value);
    } else if (names.length < 2 && !rest[index].startsWith("-") && rest[index].trim()) {
      names.push(rest[index].trim());
    } else {
      throw new UsersError(USAGE);
    }
  }
  if (names.length !== 2) throw new UsersError(USAGE);
  const [email, username] = names;
  return { command, email, username, days };
}

const yesNo = (value) => (value ? "yes" : "no");

// The lines of list: a header, then one line per user.
export function userLines(users) {
  return [
    ["id", "email", OIDC_PROVIDER_ID, "instance_admin", "companies"].join("\t"),
    ...users.map((user) => [user.id, user.email, yesNo(user.oidc), yesNo(user.instanceAdmin), user.companies].join("\t")),
  ];
}

// The one user with this email address, in any case.
async function userByEmail(store, email) {
  const users = await store.usersByEmail(email);
  if (users.length === 0) throw new UsersError(`Paperclip has no user with the email address ${email}`);
  if (users.length > 1) {
    throw new UsersError(`${users.length} users of Paperclip have the email address ${email} in different case: ${users.map((user) => user.id).join(", ")}`);
  }
  return users[0];
}

// link: the store finds the user, tells whether a provider account is linked,
// and writes the marker; returns the line the command prints.
export async function link(store, email, username, days, providerName) {
  const user = await userByEmail(store, email);
  if (user.oidc) {
    return `paperclip-users: ${user.email} (${user.id}) is linked to ${providerName} already; nothing changed; paperclip-users unlink ${user.email} removes the link`;
  }
  const expiresAt = await store.writeLinkMarker(user.id, user.email, username, days);
  return `paperclip-users: the next sign-in through ${providerName} of the account ${username} with ${user.email} until ${expiresAt.toISOString()} links that account to the Paperclip user ${user.id}`;
}

// unlink: the store finds the user and removes his provider account, his
// marker, his sessions and the sign-in his board API keys need; the user keeps
// his companies and his data.
export async function unlink(store, email, providerName) {
  const user = await userByEmail(store, email);
  if (!user.oidc) return `paperclip-users: ${user.email} (${user.id}) is linked to no account of ${providerName}; nothing changed`;
  await store.removeLink(user.id);
  return `paperclip-users: ${user.email} (${user.id}) is linked to ${providerName} no more and signed out; paperclip-users link names the account of his next sign-in`;
}

// The store of list and link on the postgres client of upstream.
export function postgresStore(sql) {
  return {
    // in a read-only transaction, so list changes nothing
    users: () =>
      sql.begin("read only", (tx) => tx`
        select u.id, u.email,
          exists(select 1 from account a where a.user_id = u.id and a.provider_id = ${OIDC_PROVIDER_ID}) as oidc,
          exists(select 1 from instance_user_roles r where r.user_id = u.id and r.role = 'instance_admin') as "instanceAdmin",
          (select count(distinct m.company_id) from company_memberships m
            where m.principal_type = 'user' and m.principal_id = u.id and m.status = 'active')::int as companies
        from "user" u
        order by u.email, u.id`),
    usersByEmail: (email) =>
      sql`
        select u.id, u.email,
          exists(select 1 from account a where a.user_id = u.id and a.provider_id = ${OIDC_PROVIDER_ID}) as oidc
        from "user" u
        where lower(u.email) = lower(${email})`,
    // one marker per user: a new one replaces an earlier one, whatever account
    // of the provider it named
    writeLinkMarker: (userId, email, username, days) =>
      sql.begin(async (tx) => {
        await tx`delete from verification where starts_with(identifier, ${linkMarkerPrefix(userId)})`;
        const [marker] = await tx`
          insert into verification (id, identifier, value, expires_at, created_at, updated_at)
          values (${randomUUID()}, ${linkMarker(userId, username)}, ${email}, now() + make_interval(days => ${days}), now(), now())
          returning expires_at as "expiresAt"`;
        return marker.expiresAt;
      }),
    // the sessions and the sign-in of the board API keys end with the link, so
    // a browser or a key of the account that was linked keeps no access
    removeLink: (userId) =>
      sql.begin(async (tx) => {
        await tx`delete from account where user_id = ${userId} and provider_id = ${OIDC_PROVIDER_ID}`;
        await tx`delete from verification where starts_with(identifier, ${linkMarkerPrefix(userId)}) or identifier = ${signInMarker(userId)}`;
        await tx`delete from session where user_id = ${userId}`;
      }),
  };
}

export async function run(args, { env = process.env, out = console.log, connect } = {}) {
  const options = parseArguments(args);
  const url = databaseUrl(env);
  const sql = await connect(url);
  try {
    const store = postgresStore(sql);
    const providerName = (env.OIDC_PROVIDER_NAME ?? "").trim() || "Authentik";
    if (options.command === "list") {
      for (const line of userLines(await store.users())) out(line);
    } else if (options.command === "unlink") {
      out(await unlink(store, options.email, providerName));
    } else {
      out(await link(store, options.email, options.username, options.days, providerName));
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function connectPostgres(url) {
  const { default: postgres } = await import(POSTGRES_CLIENT);
  return postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
}

async function main() {
  try {
    await run(process.argv.slice(2), { connect: connectPostgres });
  } catch (error) {
    if (error instanceof UsersError) {
      console.error(`paperclip-users: ${error.message}`);
      process.exit(error.message === USAGE ? 2 : 1);
    }
    const reason = error.code === "ECONNREFUSED" ? "the database does not answer; is Paperclip running in this container?" : error.message;
    console.error(`paperclip-users: ${reason}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
