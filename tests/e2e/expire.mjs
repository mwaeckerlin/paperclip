// For the end-to-end test: ends at once what a time limit ends in production,
// by an expiry in the past, moves sessions back in time or their expiry later,
// and shows sessions and sign-ins. For the user with the email address
// E2E_EMAIL:
//
//   E2E_EXPIRE=sessions  ends his sessions, as OIDC_SESSION_MAX_AGE ends them
//   E2E_EXPIRE=markers   lets his markers of paperclip-users link expire, as
//                        their days do
//   E2E_EXPIRE=signin    lets the sign-in his board API keys and his
//                        connections to the MCP gateway need expire, as
//                        OIDC_SESSION_MAX_AGE does
//   E2E_EXPIRE=created   moves the creation of his sessions E2E_DAYS days back,
//                        as for sessions upstream created that long ago
//   E2E_EXPIRE=aged      moves the creation, the last change and the expiry of
//                        his sessions that run E2E_DAYS days back, as for a
//                        session used that long after its sign-in, and shows
//                        them as show does
//   E2E_EXPIRE=longer    moves the expiry of his sessions and of the sign-in his
//                        board API keys need to E2E_DAYS days after their
//                        creation, as a longer OIDC_SESSION_MAX_AGE set it
//   E2E_EXPIRE=show      one line per session of his that runs:
//                        "expires <time> lasts <seconds from creation to expiry>"
//   E2E_EXPIRE=signins   one line per sign-in of his that runs:
//                        "signin lasts <seconds from creation to expiry>"
//
// The first four print the number of rows: "<what> expired: <n>", for created
// "sessions moved back: <n>", for longer "sessions and signin moved: <n>/<n>".
// Runs in a Paperclip container of the stack, on the database and the postgres
// client paperclip-users uses:
//
//   docker compose exec -T -e E2E_EXPIRE=sessions -e E2E_EMAIL=<email> <service> node --input-type=module < expire.mjs
import { linkMarkerPrefix, signInMarker } from "/opt/paperclip-base-path/configuration.mjs";
import { POSTGRES_CLIENT, databaseUrl } from "/opt/paperclip-base-path/users.mjs";

const { default: postgres } = await import(POSTGRES_CLIENT);
const what = process.env.E2E_EXPIRE;
const email = process.env.E2E_EMAIL ?? "";
const days = Number(process.env.E2E_DAYS ?? "");
const sql = postgres(databaseUrl(), { max: 1, connect_timeout: 10, onnotice: () => {} });

async function show(userId) {
  const sessions = await sql`
    select expires_at as "expiresAt", extract(epoch from expires_at - created_at)::int as seconds
    from session where user_id = ${userId} and expires_at > now() order by created_at, id`;
  for (const session of sessions) console.log(`expires ${session.expiresAt.toISOString()} lasts ${session.seconds}`);
}

try {
  const [user] = await sql`select id from "user" where lower(email) = lower(${email})`;
  if (!user) throw new Error(`Paperclip has no user with the email address ${email}`);
  if (["created", "aged", "longer"].includes(what) && !(days > 0)) throw new Error(`E2E_DAYS is ${JSON.stringify(process.env.E2E_DAYS)}; set the days`);
  let rows;
  if (what === "sessions") {
    rows = await sql`update session set expires_at = now() - interval '1 minute' where user_id = ${user.id} returning id`;
  } else if (what === "markers") {
    rows = await sql`update verification set expires_at = now() - interval '1 minute' where starts_with(identifier, ${linkMarkerPrefix(user.id)}) returning id`;
  } else if (what === "signin") {
    rows = await sql`update verification set expires_at = now() - interval '1 minute' where identifier = ${signInMarker(user.id)} returning id`;
  } else if (what === "created") {
    rows = await sql`
      update session set created_at = created_at - make_interval(days => ${days}), updated_at = updated_at - make_interval(days => ${days})
      where user_id = ${user.id} returning id`;
  } else if (what === "aged") {
    await sql`
      update session set created_at = created_at - make_interval(days => ${days}), updated_at = updated_at - make_interval(days => ${days}),
        expires_at = expires_at - make_interval(days => ${days})
      where user_id = ${user.id} and expires_at > now()`;
    await show(user.id);
  } else if (what === "longer") {
    const sessions = await sql`
      update session set expires_at = created_at + make_interval(days => ${days}) where user_id = ${user.id} returning id`;
    const signIns = await sql`
      update verification set expires_at = created_at + make_interval(days => ${days}) where identifier = ${signInMarker(user.id)} returning id`;
    console.log(`sessions and signin moved: ${sessions.length}/${signIns.length}`);
  } else if (what === "show") {
    await show(user.id);
  } else if (what === "signins") {
    const signIns = await sql`
      select extract(epoch from expires_at - created_at)::int as seconds
      from verification where identifier = ${signInMarker(user.id)} and expires_at > now() order by created_at, id`;
    for (const signIn of signIns) console.log(`signin lasts ${signIn.seconds}`);
  } else {
    throw new Error(`E2E_EXPIRE is ${JSON.stringify(what)}; set sessions, markers, signin, created, aged, longer, show or signins`);
  }
  if (rows) console.log(what === "created" ? `sessions moved back: ${rows.length}` : `${what} expired: ${rows.length}`);
} finally {
  await sql.end({ timeout: 5 });
}
