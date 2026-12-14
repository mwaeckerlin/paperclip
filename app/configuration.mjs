// Settings of the image, the helpers that serve Paperclip below a base path,
// the sign-in through OpenID Connect with the roles from its groups, and the
// client address the rate limit of Better Auth counts.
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

// OIDC_ADMIN_GROUP and OIDC_MEMBER_GROUP: group names separated by commas, as
// a name such as "Platform Admins" may carry spaces.
function groupList(value) {
  return (value ?? "").split(",").map((group) => group.trim()).filter(Boolean);
}

const GROUP_SETTINGS = ["OIDC_ADMIN_GROUP", "OIDC_MEMBER_GROUP", "OIDC_MEMBER_COMPANY"];

export const DEFAULT_OIDC_SESSION_MAX_AGE = "8h";
const DURATION_UNITS = { s: 1, m: 60, h: 3600, d: 86400 };

// OIDC_SESSION_MAX_AGE: a whole number with s, m, h or d, or seconds without a
// unit, from one minute to 30 days; the seconds.
export function sessionMaxAge(value) {
  const raw = (value ?? "").trim() || DEFAULT_OIDC_SESSION_MAX_AGE;
  const match = /^(\d+)\s*([smhd]?)$/i.exec(raw);
  const seconds = match ? Number(match[1]) * DURATION_UNITS[(match[2] || "s").toLowerCase()] : NaN;
  if (!(seconds >= 60 && seconds <= 30 * 86400)) {
    throw new ConfigurationError(
      `OIDC_SESSION_MAX_AGE is ${JSON.stringify(value)}; set a duration from 1m to 30d, such as 8h, 30m or 3600 for seconds`,
    );
  }
  return seconds;
}

// Seconds as the duration OIDC_SESSION_MAX_AGE takes, in the largest unit that
// divides them: 28800 gives 8h.
export function durationText(seconds) {
  const [unit, size] = Object.entries(DURATION_UNITS).reverse().find(([, size]) => seconds % size === 0);
  return `${seconds / size}${unit}`;
}

// The settings of the sign-in through OpenID Connect, null without
// OIDC_ISSUER_URL. The client secret stays in its file until oidcAuthConfig
// reads it.
export function oidcSettings(env = process.env) {
  const issuer = (env.OIDC_ISSUER_URL ?? "").trim();
  if (!issuer) {
    const set = GROUP_SETTINGS.find((name) => (env[name] ?? "").trim());
    if (set) throw new ConfigurationError(`${set} is set and OIDC_ISSUER_URL is not; the groups come from the ID token of the identity provider`);
    if ((env.OIDC_SESSION_MAX_AGE ?? "").trim()) {
      throw new ConfigurationError("OIDC_SESSION_MAX_AGE is set and OIDC_ISSUER_URL is not; it limits the sessions of the sign-in through the identity provider");
    }
    return null;
  }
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
  const memberGroups = groupList(env.OIDC_MEMBER_GROUP);
  const memberCompany = (env.OIDC_MEMBER_COMPANY ?? "").trim() || null;
  if (memberGroups.length && !memberCompany) {
    throw new ConfigurationError("OIDC_MEMBER_GROUP is set and OIDC_MEMBER_COMPANY is not; set the name or the id of the company its members join");
  }
  if (memberCompany && !memberGroups.length) {
    throw new ConfigurationError("OIDC_MEMBER_COMPANY is set and OIDC_MEMBER_GROUP is not; set the group whose members join the company");
  }
  const adminGroups = groupList(env.OIDC_ADMIN_GROUP);
  // without instance admins from the provider nobody could sign in to create
  // the company, as a member is refused while it does not exist
  if (memberGroups.length && !adminGroups.length) {
    throw new ConfigurationError("OIDC_MEMBER_GROUP is set and OIDC_ADMIN_GROUP is not; set the group whose members are instance admins and create the company of the members");
  }
  return {
    issuer,
    discoveryUrl: `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`,
    clientId,
    clientSecretFile,
    scopes: scopes.length ? scopes : ["openid", "profile", "email"],
    providerName: (env.OIDC_PROVIDER_NAME ?? "").trim() || "Authentik",
    autoRedirect: autoRedirect !== "false",
    redirectUri: `${publicUrl}/api/auth/callback/${OIDC_PROVIDER_ID}`,
    adminGroups,
    memberGroups,
    memberCompany,
    sessionMaxAge: sessionMaxAge(env.OIDC_SESSION_MAX_AGE),
  };
}

// The start check: the settings, and the client secret in its file.
export function checkOidc(env = process.env) {
  const settings = oidcSettings(env);
  if (settings) readSecretFile("OIDC_CLIENT_SECRET_FILE", settings.clientSecretFile);
  return settings;
}

// The claims of an ID token, null for a token that is no JWS. In the callback
// of a sign-in, Better Auth has verified the token against the jwks_uri of the
// provider before getUserInfo and the hooks below see it.
export function idTokenClaims(idToken) {
  const payload = typeof idToken === "string" ? idToken.split(".")[1] : undefined;
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return claims && typeof claims === "object" && !Array.isArray(claims) ? claims : null;
  } catch {
    return null;
  }
}

// What the groups claim gives with OIDC_ADMIN_GROUP and OIDC_MEMBER_GROUP: null
// without OIDC_ADMIN_GROUP, as the groups then decide nothing (OIDC_MEMBER_GROUP
// requires it); otherwise whether the user may sign in, whether he is instance
// admin and whether he joins the company of OIDC_MEMBER_COMPANY. With
// OIDC_ADMIN_GROUP alone everybody the provider lets through signs in, as the
// invitations of Paperclip bring the other users; with OIDC_MEMBER_GROUP an
// account in none of the groups is refused.
export function groupAccess(groups, settings) {
  if (!settings.adminGroups.length) return null;
  const names = (Array.isArray(groups) ? groups : [groups]).filter((group) => typeof group === "string");
  const admin = settings.adminGroups.some((group) => names.includes(group));
  const member = settings.memberGroups.some((group) => names.includes(group));
  return { allowed: admin || member || !settings.memberGroups.length, admin, member };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The company OIDC_MEMBER_COMPANY names by its id or its name; null when no
// company or more than one carries that name. An archived company counts as
// missing.
export async function memberCompany(upstream, value) {
  const companies = (await upstream.companies(value, UUID.test(value))).filter((company) => company.status !== "archived");
  return companies.find((company) => company.id === value) ?? (companies.length === 1 ? companies[0] : null);
}

// The instance admin role and the company membership of a user from his
// groups, through the access service of upstream. An active membership keeps
// its role; a missing or inactive one becomes active with its earlier role, or
// with operator, the role upstream gives an invited person.
export async function applyGroupAccess(upstream, settings, userId, access) {
  const service = await upstream.access();
  if (access.admin) await service.promoteInstanceAdmin(userId);
  else await service.demoteInstanceAdmin(userId);
  if (!access.member) return;
  const company = await memberCompany(upstream, settings.memberCompany);
  if (!company) return;
  const membership = await service.getMembership(company.id, "user", userId);
  if (membership?.status === "active") return;
  const role = membership?.membershipRole ?? "operator";
  await service.ensureMembership(company.id, "user", userId, role, "active");
  await service.ensureRoleDefaultGrants(company.id, userId, role, null);
}

function groupNames(groups) {
  return groups.map((group) => `«${group}»`).join(", ");
}

// The email address and the user name of the provider account of a sign-in,
// as JSON strings for a line of the log, which they cannot break.
function signInNames(data) {
  const profile = data.source?.oauth?.profile ?? {};
  return { email: JSON.stringify(data.user?.email ?? profile.email ?? ""), username: JSON.stringify(profile.preferred_username ?? "") };
}

// Refuses a sign-in through the provider in none of the groups, and a member
// whose company does not exist; Better Auth returns the code and the
// description to the sign-in page, whose address any caller sees, so they name
// no group and no company: the log of the server names them. Other sign-ins
// pass.
async function refuseByGroups(data, settings, upstream) {
  if (data.source?.method !== "oauth" || data.source.oauth?.providerId !== OIDC_PROVIDER_ID) return undefined;
  const access = groupAccess(data.source.oauth.profile?.groups, settings);
  if (!access) return undefined;
  const { email, username } = signInNames(data);
  if (!access.allowed) {
    console.warn(
      `paperclip: refused the sign-in of ${email}, account ${username} of ${settings.providerName}: in none of the groups ${groupNames([...settings.adminGroups, ...settings.memberGroups])}`,
    );
    return { error: "not_in_group", errorDescription: "the account is in no group that may use this Paperclip" };
  }
  if (access.member && !access.admin && !(await memberCompany(upstream, settings.memberCompany))) {
    console.warn(
      `paperclip: refused the sign-in of ${email}, account ${username} of ${settings.providerName}: Paperclip has no single active company with the name or id «${settings.memberCompany}» that the members of ${groupNames(settings.memberGroups)} join`,
    );
    return { error: "company_not_found", errorDescription: "the company the members join does not exist yet" };
  }
  return undefined;
}

// The command of the administrator that links an account of Paperclip to the
// account of the provider with its email address (app/users.mjs).
export const LINK_COMMAND = "paperclip-users link";
// The command that removes the link of a user to his account of the provider.
export const UNLINK_COMMAND = "paperclip-users unlink";

// The identifier of the row in the verification table of Better Auth that
// LINK_COMMAND writes for a user and the user name of one account of the
// provider: the next sign-in of that account with his email address links it
// to him, once, until the row expires. linkMarkerPrefix(userId) begins every
// marker of the user.
export function linkMarkerPrefix(userId) {
  return `paperclip-oidc-link:${userId}:`;
}

export function linkMarker(userId, username) {
  return `${linkMarkerPrefix(userId)}${username}`;
}

// The identifier of the row in the verification table of Better Auth that
// every sign-in of a user through the provider writes anew; it expires
// OIDC_SESSION_MAX_AGE after that sign-in, as his session does.
export function signInMarker(userId) {
  return `paperclip-oidc-signin:${userId}`;
}

// A board API key of upstream, which the command line and the scripts of a
// user send, works only while the last sign-in of its user through the
// provider is younger than OIDC_SESSION_MAX_AGE, so a role or a company the
// provider took away ends for the key as it ends for the session; the same
// holds for a personal connection of an assistant to the MCP gateway, which
// the gateway refuses with invalid_grant instead of this answer. The agent API
// keys and the tokens of the agent runs stay as upstream has them. The answer
// to a key whose user has no such sign-in, null without OIDC_ISSUER_URL.
export function boardKeySignInRefusal(env = process.env) {
  const settings = oidcSettings(env);
  if (!settings) return null;
  return (
    `Paperclip accepts a board API key for ${durationText(settings.sessionMaxAge)} after the last sign-in of its user through ${settings.providerName}; ` +
    `sign in to Paperclip through ${settings.providerName} in the browser, then the key works again`
  );
}

// Better Auth links a provider account to the existing user with the same
// email address only after LINK_COMMAND named that user and the user name of
// the account (the claim preferred_username): the provider vouches for no
// email address (Authentik sends email_verified false) and lets several
// accounts carry one address, so the email alone would hand the user to any
// account that enters his address at the provider. The marker is used up by
// the link; the sign-in of another account leaves it. Better Auth asks the
// same for a user whom another account of the provider is linked to, such as
// one the provider created again, and that user needs UNLINK_COMMAND first, as
// LINK_COMMAND changes nothing for a linked user. The refusal names no email
// address and no user name, as the address of the sign-in page carries it;
// the log of the server names the commands with both.
async function refuseUnnamedLink(data, upstream, settings) {
  const oauth = data.source?.method === "oauth" ? data.source.oauth : null;
  if (data.source?.action !== "link-account" || oauth?.providerId !== OIDC_PROVIDER_ID) return undefined;
  const username = typeof oauth.profile?.preferred_username === "string" ? oauth.profile.preferred_username : "";
  if (username && (await upstream.consumeLinkMarker(data.user?.id, username))) return undefined;
  const names = signInNames(data);
  const refused = `paperclip: refused the sign-in of ${names.email}, account ${names.username} of ${settings.providerName}: the email address belongs to the Paperclip user ${JSON.stringify(data.user?.id ?? "")}`;
  if (await upstream.linkedToProvider(data.user?.id)) {
    console.warn(
      `${refused}, whom another account of ${settings.providerName} is linked to; to link this account to him, the administrator runs: ${UNLINK_COMMAND} <email>, then ${LINK_COMMAND} <email> <user name>`,
    );
    return { error: "other_account_linked", errorDescription: `the administrator links the account in the container with ${UNLINK_COMMAND}, then ${LINK_COMMAND}` };
  }
  console.warn(`${refused}, whom no provider account is linked to; the administrator links him with: ${LINK_COMMAND} <email> <user name>`);
  return { error: "account_not_linked", errorDescription: `the administrator links the account in the container with ${LINK_COMMAND}` };
}

function chain(first, second) {
  if (!first) return second;
  return async (...args) => {
    await first(...args);
    return second(...args);
  };
}

// The endpoints of Better Auth that sign in or link with an ID token the client
// posts. Better Auth accepts such a token without a nonce of the sign-in, so
// an old token of a user who left the admin group would give him the role
// back until it expires. The interface of Paperclip never posts one: it signs
// in through the callback of the provider alone.
const ID_TOKEN_ENDPOINTS = ["/sign-in/social", "/link-social"];

function idTokenRefusal(upstream) {
  return {
    id: "paperclip-oidc-id-token-refusal",
    hooks: {
      before: [
        {
          matcher: (ctx) => ID_TOKEN_ENDPOINTS.includes(ctx?.path),
          handler: upstream.createAuthMiddleware(async (ctx) => {
            if (!ctx.body?.idToken) return;
            throw new upstream.APIError("FORBIDDEN", {
              code: "id_token_sign_in_refused",
              message: "Paperclip signs in through the sign-in page of the provider alone and takes no ID token from the client",
            });
          }),
        },
      ],
    },
  };
}

// Adds the sign-in through OpenID Connect to the Better Auth options of
// upstream: the generic OAuth plugin of Better Auth with discovery, PKCE and a
// verified ID token, which alone names the user and his groups. Email and
// password sign in and sign up no more, and no client signs in with an ID
// token of its own. A provider account whose email belongs to an unlinked
// account gets no session until the administrator names that account with
// LINK_COMMAND. A session lasts OIDC_SESSION_MAX_AGE from its sign-in and is
// not extended by its use, the sessions from before this start included. With
// OIDC_ADMIN_GROUP the groups decide who signs in, and every sign-in through
// the provider sets the instance admin role and the company membership from
// the groups of its ID token. Every sign-in through the provider records the
// sign-in for the board API keys and the personal connections to the MCP
// gateway of its user (boardKeySignInRefusal). Errors
// of the provider's callback return to the sign-in page. Without
// OIDC_ISSUER_URL the options stay as upstream sets them.
//
// upstream: genericOAuth, createAuthMiddleware and APIError of Better Auth,
// companies(value, byId) that lists the companies with that name or id,
// access() that resolves to the access service of upstream,
// consumeLinkMarker(userId, username) that removes the marker of LINK_COMMAND
// for that user and that account of the provider and tells whether it was
// valid, linkedToProvider(userId) that tells whether an account of the
// provider is linked to that user, recordSignIn(userId, seconds) that replaces
// the row of signInMarker(userId) by one that expires in that many seconds, and
// capSessions(seconds) that ends every session and every row of signInMarker
// that many seconds after its creation at the latest and resolves to the
// number of sessions it shortened.
export function oidcAuthConfig(authConfig, upstream, env = process.env) {
  const settings = oidcSettings(env);
  if (!settings) return authConfig;
  const provider = upstream.genericOAuth({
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
        // Better Auth calls it after it verified the ID token
        getUserInfo: async (tokens) => {
          const claims = idTokenClaims(tokens.idToken);
          return claims?.sub ? { ...claims, id: claims.sub, emailVerified: claims.email_verified, image: claims.picture } : null;
        },
        // upstream's switch that closes the sign-up closes it for the provider too
        disableSignUp: Boolean(authConfig.emailAndPassword?.disableSignUp),
      },
    ],
  });
  authConfig.plugins = [...(authConfig.plugins ?? []), provider, idTokenRefusal(upstream)];
  authConfig.emailAndPassword = { ...authConfig.emailAndPassword, enabled: false };
  // Better Auth would link a provider account to the user with its email only
  // for a user whose own email is verified, which the accounts created with
  // email and password are not; refuseUnnamedLink decides in its place
  authConfig.account = {
    ...authConfig.account,
    accountLinking: {
      ...authConfig.account?.accountLinking,
      enabled: true,
      disableImplicitLinking: false,
      requireLocalEmailVerified: false,
      trustedProviders: [OIDC_PROVIDER_ID],
    },
  };
  authConfig.onAPIError = { ...authConfig.onAPIError, errorURL: "/auth" };
  // the groups count at a sign-in alone, so a session ends after
  // OIDC_SESSION_MAX_AGE however often it is used, and the next sign-in reads
  // the groups again; with OIDC_AUTO_REDIRECT and a session at the provider it
  // needs no action of the user
  authConfig.session = { ...authConfig.session, expiresIn: settings.sessionMaxAge, disableSessionRefresh: true };

  const upstreamValidate = authConfig.user?.validateUserInfo;
  authConfig.user = {
    ...authConfig.user,
    validateUserInfo: async (data, ctx) => {
      const refused = upstreamValidate ? await upstreamValidate(data, ctx) : undefined;
      if (refused?.error) return refused;
      // the groups first, so a marker of LINK_COMMAND stays for an account they refuse
      return (await refuseByGroups(data, settings, upstream)) ?? refuseUnnamedLink(data, upstream, settings);
    },
  };
  // the sessions from before this start, which upstream gave 7 days and
  // extended on use, end OIDC_SESSION_MAX_AGE after their sign-in as well, and
  // so do the sign-ins recorded under a longer OIDC_SESSION_MAX_AGE; the start
  // stops when that fails, as such a session would keep its role longer
  upstream.capSessions(settings.sessionMaxAge).then(
    (count) => {
      if (count) console.log(`paperclip: ${count} sessions from before this start end ${durationText(settings.sessionMaxAge)} after their sign-in (OIDC_SESSION_MAX_AGE)`);
    },
    (error) => {
      console.error("paperclip: could not limit the sessions from before this start to OIDC_SESSION_MAX_AGE:", error);
      process.exit(1);
    },
  );

  // Only the callback of the provider writes an ID token that Better Auth
  // verified. The refresh of a token stores the ID token of the token endpoint
  // unverified, so its groups count for nothing and it records no sign-in; the
  // sign-in with an ID token of the client is refused (idTokenRefusal). The
  // groups set the roles first, then the sign-in is recorded for the board API
  // keys of the user (boardKeySignInRefusal).
  const applyFromAccount = async (account, context) => {
    if (!String(context?.path ?? "").startsWith("/callback/")) return;
    const claims = account?.providerId === OIDC_PROVIDER_ID && account.userId ? idTokenClaims(account.idToken) : null;
    if (!claims) return;
    const access = groupAccess(claims.groups, settings);
    if (access) {
      try {
        await applyGroupAccess(upstream, settings, account.userId, access);
      } catch (error) {
        console.error(`paperclip: could not set the instance admin role and the company of user ${account.userId} from the groups of the provider:`, error);
        throw new upstream.APIError("INTERNAL_SERVER_ERROR", {
          code: "group_sync_failed",
          message: "Paperclip could not set the instance admin role and the company from the groups of the provider; the log of the server names the cause",
        });
      }
    }
    try {
      await upstream.recordSignIn(account.userId, settings.sessionMaxAge);
    } catch (error) {
      console.error(`paperclip: could not record the sign-in of user ${account.userId} through the provider for his board API keys:`, error);
      throw new upstream.APIError("INTERNAL_SERVER_ERROR", {
        code: "sign_in_record_failed",
        message: "Paperclip could not record the sign-in through the provider; the log of the server names the cause",
      });
    }
  };
  const hooks = authConfig.databaseHooks ?? {};
  authConfig.databaseHooks = {
    ...hooks,
    account: {
      ...hooks.account,
      create: { ...hooks.account?.create, after: chain(hooks.account?.create?.after, applyFromAccount) },
      update: { ...hooks.account?.update, after: chain(hooks.account?.update?.after, applyFromAccount) },
    },
  };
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

// Head of the page with OpenID Connect: the provider the sign-in page offers,
// and whether a group names the instance admins, which takes the claim of the
// first admin off the page.
export function oidcHead(env = process.env) {
  const settings = oidcSettings(env);
  if (!settings) return "";
  return [
    `<meta name="paperclip-oidc-provider-id" content="${OIDC_PROVIDER_ID}" />`,
    `<meta name="paperclip-oidc-provider" content="${escapeAttribute(settings.providerName)}" />`,
    `<meta name="paperclip-oidc-auto-redirect" content="${settings.autoRedirect}" />`,
    `<meta name="paperclip-oidc-admin-group" content="${settings.adminGroups.length > 0}" />`,
  ].join("\n");
}

// The claim of the first admin in the browser, POST /api/bootstrap/claim of
// upstream, which serve.mjs refuses while a group names the instance admins.
// Express matches the path without regard to case and to a trailing slash.
export function isClaimRequest(method, url) {
  if (method !== "POST") return false;
  // a request target in absolute form, such as http://paperclip:3100/api/bootstrap/claim,
  // reaches the route of its path as well
  let target = String(url ?? "");
  if (target[0] !== "/") {
    try {
      target = new URL(target).pathname;
    } catch {
      return false;
    }
  }
  return target.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase() === "/api/bootstrap/claim";
}

export function claimRefusal(settings) {
  if (!settings?.adminGroups.length) return null;
  // any caller reaches the claim, so the answer names no group
  return `Paperclip takes its instance admins from ${settings.providerName}: a member of its admin group becomes instance admin when he signs in`;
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
