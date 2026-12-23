# Paperclip

[mwaeckerlin/paperclip] runs [Paperclip], the open-source work manager for AI agents, at the root of a website or below a shared path such as `https://swarm-01/paperclip/`.

Host the application behind an existing reverse proxy with `PAPERCLIP_BASE_PATH`. Pages, assets, API calls, WebSockets, server-sent events and redirects use that path. The proxy forwards requests unchanged, without StripPrefix or response rewriting.

With `OIDC_ISSUER_URL`, users sign in only with the account of an OpenID Connect provider such as Authentik. The groups of the provider name the instance admins and the members of a company.

All features are listed in [FEATURES.md](FEATURES.md), all tests in [TESTS.md](TESTS.md).

The production image uses `ghcr.io/paperclipai/paperclip` and keeps its Debian base, shell and command-line tools because the agents run those tools.

## Use

Open the URL provided by the administrator and sign in to Paperclip. The application works at the root and below its configured base path. The first administrator takes over the instance during [installation](#installation).

Where the administrator set up [sign-in through OpenID Connect](#sign-in-through-openid-connect), Paperclip signs in only through the provider. Every page opened without a session, the invitation and the page of the first admin included, goes straight to the provider. Paperclip offers no email and password form and no account creation of its own. Back from the provider, a sign-in page that shows an error offers only the button «Sign in with Authentik». An account created with email and password before gets the message that it is not linked to the provider; the administrator [links it](#accounts-from-before-openid-connect), and the next sign-in reaches the account with its companies and data.

Where the administrator named [groups](#groups), the groups of the provider account decide at every sign-in:

- A member of the admin group is instance admin. An account that left the group loses the role at its next sign-in.
- A session lasts 8 hours from the sign-in, or the time the administrator set, however often it is used. Then Paperclip sends the user to the provider again, which signs him in without a form while his session at the provider lasts, and that sign-in reads his groups again.
- A member of the member group joins the configured company. While that company does not exist, the sign-in ends with the message that the company does not exist yet.
- Where a member group is configured, an account in neither group gets the message that it is in none of the groups that may use this Paperclip, and no session. Without a member group, every account the provider lets through signs in, and an invitation brings it into a company.

## Administration

### Installation

```bash
printf '%s' "$(openssl rand -hex 32)" | docker secret create paperclip_better_auth_secret -
```

A Swarm service or a Compose stack below the path `/paperclip`:

```yaml
services:
  paperclip:
    image: mwaeckerlin/paperclip
    environment:
      PAPERCLIP_BASE_PATH: /paperclip
      PAPERCLIP_PUBLIC_URL: https://swarm-01/paperclip
      BETTER_AUTH_SECRET_FILE: /run/secrets/paperclip_better_auth_secret
    secrets:
      - paperclip_better_auth_secret
    volumes:
      - data:/paperclip
    pids_limit: 2048
    stop_grace_period: 90s
    deploy:
      labels:
        traefik.enable: "true"
        traefik.http.routers.paperclip.rule: PathPrefix(`/paperclip`)
        traefik.http.services.paperclip.loadbalancer.server.port: "3100"
secrets:
  paperclip_better_auth_secret:
    external: true
volumes:
  data:
```

The proxy routes the path and nothing else: no `stripprefix` middleware, no redirect of its own. The image answers the bare path `/paperclip` with a redirect to `/paperclip/`.

On the first visit Paperclip asks for the first admin: create an account on the sign-in page, or sign in through the provider where [OpenID Connect](#sign-in-through-openid-connect) is set up, and claim the instance with it. In `public` exposure the claim in the browser is switched off by upstream; the first admin then comes from the invite that the command line of upstream prints inside the container:

```bash
docker exec -w /app <container> node cli/node_modules/tsx/dist/cli.mjs cli/src/index.ts auth bootstrap-ceo
```

With `OIDC_ADMIN_GROUP` the claim in the browser is off: the first member of that group who signs in is instance admin. Two ways of upstream make an instance admin outside the group: the `bootstrap_ceo` invite of the command above, which gives the role to the account that accepts it while the instance has no instance admin, and `POST /api/board-claim/<token>/claim` with the token the server prints to its log, which works while the local board (`local-board`) is the only instance admin. Both need access to the container or its log, and the next sign-in of that account through the provider takes the role again unless the account is in the admin group.

Without `PAPERCLIP_BASE_PATH`, Paperclip serves at the root as upstream does. [docker-compose.yml](docker-compose.yml) starts it that way on `http://localhost:3100`, with the secret from the environment variable `PAPERCLIP_BETTER_AUTH_SECRET`: `npm start`.

### Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PAPERCLIP_BASE_PATH` | *(empty)* | Path below which Paperclip serves, such as `/paperclip`; empty or `/` serves at the root |
| `PAPERCLIP_PUBLIC_URL` | *(empty)* | Address users open, with the base path, such as `https://swarm-01/paperclip`; Paperclip builds the links it hands out and the API address of its agents from it |
| `BETTER_AUTH_SECRET_FILE` | *(empty)* | File with the secret that signs the sessions, a Docker secret such as `/run/secrets/paperclip_better_auth_secret` |
| `BETTER_AUTH_SECRET` | *(empty)* | The same secret as a value, for a deployment without Docker secrets; set one of the two |
| `OIDC_ISSUER_URL` | *(empty)* | Issuer of the OpenID Connect provider, such as `https://auth.example.com/application/o/paperclip/`; set, Paperclip signs in only through this provider and switches the email and password sign-in and sign-up off, and it reads the endpoints from `<issuer>/.well-known/openid-configuration` |
| `OIDC_CLIENT_ID` | *(empty)* | Client ID of Paperclip at the provider; required with `OIDC_ISSUER_URL` |
| `OIDC_CLIENT_SECRET_FILE` | *(empty)* | File with the client secret, a Docker secret such as `/run/secrets/paperclip_oidc_client_secret`; required with `OIDC_ISSUER_URL` |
| `OIDC_SCOPES` | `openid profile email` | Scopes Paperclip requests, separated by spaces or commas; the `profile` scope of Authentik carries the groups, other providers such as dex need `groups` as well |
| `OIDC_PROVIDER_NAME` | `Authentik` | Name on the button «Sign in with …» and in the error messages |
| `OIDC_AUTO_REDIRECT` | `true` | `true` opens the provider at once from every page without a session; `false` shows the sign-in page with the provider button first |
| `OIDC_SESSION_MAX_AGE` | `8h` | How long a session lasts from its sign-in through the provider, use does not extend it, and how long a board API key and a personal connection to the MCP gateway work after the last sign-in of their user: a whole number with `s`, `m`, `h` or `d`, or seconds without a unit, from `1m` to `30d`; requires `OIDC_ISSUER_URL`; described [below](#sessions) |
| `OIDC_ADMIN_GROUP` | *(empty)* | Groups of the provider whose members are instance admins, separated by commas, such as `Platform Admins, Operations`; requires `OIDC_ISSUER_URL`; described [below](#groups) |
| `OIDC_MEMBER_GROUP` | *(empty)* | Groups of the provider whose members join the company of `OIDC_MEMBER_COMPANY`, separated by commas; requires `OIDC_ISSUER_URL`, `OIDC_ADMIN_GROUP` and `OIDC_MEMBER_COMPANY` |
| `OIDC_MEMBER_COMPANY` | *(empty)* | Name or ID of the company the members of `OIDC_MEMBER_GROUP` join; requires `OIDC_MEMBER_GROUP` |
| `FORWARDED_TRUSTED_NETWORKS` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16` | Addresses and networks of the proxies in front, IPv4 or IPv6 with an optional prefix length, separated by commas or spaces; a request from one of them gets its client address from `X-Forwarded-For`, described [below](#client-address); empty trusts no header |

Every other setting of Paperclip is an environment variable of upstream ([environment variables]). The upstream image presets `PAPERCLIP_DEPLOYMENT_MODE=authenticated`, `PAPERCLIP_DEPLOYMENT_EXPOSURE=private` and `PAPERCLIP_HOME=/paperclip`. Paperclip accepts requests for the host name of `PAPERCLIP_PUBLIC_URL` and for `localhost`; further host names go into `PAPERCLIP_ALLOWED_HOSTNAMES`, comma-separated.

The server listens on port 3100; another port outside is the port mapping of the deployment.

### Sign-in through OpenID Connect

The provider returns to the redirect URI `<PAPERCLIP_PUBLIC_URL>/api/auth/callback/oidc`, such as `https://swarm-01/paperclip/api/auth/callback/oidc`; the start writes it to the log. `PAPERCLIP_PUBLIC_URL` is required with `OIDC_ISSUER_URL`.

In Authentik, create an OAuth2/OpenID provider of client type confidential with that redirect URI and a signing key, and an application for it; the issuer is `https://<authentik host>/application/o/<application slug>/`, and the client secret goes into a Docker secret:

```bash
printf '%s' 'the client secret from Authentik' | docker secret create paperclip_oidc_client_secret -
```

The service of the [installation](#installation) then gets:

```yaml
    environment:
      OIDC_ISSUER_URL: https://auth.example.com/application/o/paperclip/
      OIDC_CLIENT_ID: the client ID from Authentik
      OIDC_CLIENT_SECRET_FILE: /run/secrets/paperclip_oidc_client_secret
    secrets:
      - paperclip_better_auth_secret
      - paperclip_oidc_client_secret
```

and the stack declares the secret `paperclip_oidc_client_secret` as `external: true`.

Paperclip uses the authorization code flow with PKCE and accepts only an ID token signed with a key of the provider's `jwks_uri`. It reads the name, the email and the groups of the user from that verified ID token alone; with a provider that sends the email only in its userinfo answer and not in the ID token, the sign-in ends with the error `email_not_found`. With `OIDC_ISSUER_URL` Paperclip answers the email and password sign-in and sign-up of Better Auth with HTTP 400. A provider email that no Paperclip account has creates a new account, unless Paperclip's own setting closes the sign-up, which then holds for the provider too. A provider email that an existing account without a link to the provider has gets no session and the message to ask the administrator, who [links the account](#accounts-from-before-openid-connect): Paperclip never takes the email claim of the provider alone as proof of an existing account, and it trusts no header of the proxy, such as `X-authentik-email`. Paperclip refuses a sign-in with an ID token the client posts to `/api/auth/sign-in/social` or `/api/auth/link-social` with HTTP 403 and `id_token_sign_in_refused`: Better Auth would accept an old token there, which would give an instance admin who left the admin group the role back until the token expires.

With `OIDC_AUTO_REDIRECT=true`, the default, every page without a session opens the provider without showing a form of its own. After a sign-out the browser lands on the sign-in page and goes to the provider again, which signs the user in at once while its own session lasts. When the provider returns with an error, the page shows the error and the provider button and does not open the provider again. Within 30 seconds after an automatic redirect, the same browser tab gets the button instead of a second redirect, so a session cookie the browser does not keep ends on the sign-in page and not in a loop.

`OIDC_ISSUER_URL` accepts `http` for a closed test network, and the start then logs a warning: discovery and the signing keys of the provider travel without TLS, so anybody on the path could hand Paperclip keys of his own. Use `https` everywhere else.

#### Accounts from before OpenID Connect

An account created with email and password before `OIDC_ISSUER_URL` was set has no link to the provider, and its password no longer signs in. Its owner signs in through the provider and gets the message that the account exists already and is not linked, which names the command for the administrator and asks for the email address and the user name at the provider. The provider does not vouch for the email address it sends (Authentik sends `email_verified` false), so Paperclip links such an account only after the administrator named it and the account of the provider, inside the container:

```bash
docker exec <container> paperclip-users list
docker exec <container> paperclip-users link user@example.com username-at-the-provider
docker exec <container> paperclip-users unlink user@example.com
```

- `paperclip-users list` changes nothing and prints every user, separated by tabs: the ID, the email address, `yes` in the column `oidc` when an account of the provider is linked, `yes` in the column `instance_admin` for an instance admin, and the number of companies the user is an active member of.
- `paperclip-users link <email> <username>` lets the next sign-in of the provider account with that user name (the claim `preferred_username`, the user name in Authentik) and that email address link the account to the user with that address, within 7 days or the days of `--days <n>`. The user keeps his ID, his role, his companies and his data. That sign-in uses the link up. The sign-in of another account with the same email address leaves the link and gets no session. A second `link` of the same user replaces the first, and `link` of a linked user changes nothing. For every sign-in that ends in the message that the account is not linked, the log of the server names the email address, the user name at the provider and the ID of the Paperclip user.
- `paperclip-users unlink <email>` removes the link of a linked user to his account of the provider and every `link` of the user not used yet, and signs him out: his sessions end at once, and his [board API keys and the personal connections of his assistants to the MCP gateway](#sessions) work again only after his next sign-in through the provider. His next sign-in gets the message again, and a `link` names the account it links. This links a user to a new account of the provider, such as after the account at the provider was deleted and created again: the sign-in of the new account gets the message that the Paperclip account is linked to another account of the provider and to ask the administrator to run `paperclip-users unlink` and then `paperclip-users link`, and the log of the server names both.

The link trusts the account of the provider that the administrator names:

- Check before the link that the account of the provider with that user name belongs to the owner of the Paperclip account.
- The provider must not let a user change his user name: in Authentik the setting «Allow users to change username» (System, Settings) stays off, its default. Otherwise a user who gives his account the user name of a link not used yet, with the same email address, gets the Paperclip account.
- With `OIDC_ADMIN_GROUP` the groups decide that sign-in as any other, and an account they refuse keeps the link for its next sign-in.
- The check uses the link up before Better Auth writes the account of the provider, so a sign-in that fails after the check, such as on a database error, needs `link` once more.

The command reads the database of Paperclip: `DATABASE_URL`, the connection string of the instance configuration in postgres mode (`PAPERCLIP_CONFIG`, or the configuration of `PAPERCLIP_INSTANCE_ID` below `PAPERCLIP_HOME`), or the embedded PostgreSQL of the running container. It answers an email address no user has with an error and exit status 1.

The command comes with the image that brings the sign-in through OpenID Connect, and an embedded PostgreSQL answers only inside its running container. An upgrade of an instance with accounts from before therefore starts the new image with `OIDC_ISSUER_URL`, lists the users with `paperclip-users list` and links each account without `yes` in the column `oidc`; until its link, such an account gets no session.

#### Groups

`OIDC_ADMIN_GROUP` and `OIDC_MEMBER_GROUP` take the `groups` claim of the verified ID token at every sign-in through the provider, compared by exact name:

- A member of a group of `OIDC_ADMIN_GROUP` becomes instance admin. A sign-in without such a group takes the role away, so an account that left the group loses it at its next sign-in. While `OIDC_ADMIN_GROUP` is set, the page of the first admin and its claim are off, and `POST /api/bootstrap/claim` answers HTTP 403.
- With `OIDC_ADMIN_GROUP` alone, every account the provider lets through signs in, and the invitations of Paperclip bring it into a company; the applications and bindings of Authentik decide who reaches Paperclip at all.
- A member of a group of `OIDC_MEMBER_GROUP` joins the company of `OIDC_MEMBER_COMPANY`, named by its ID or by its name, with the role `operator` that upstream gives an invited person. An active membership keeps its role; any other membership, a suspended one or one an admin removed in Paperclip, becomes active again with its role at the next sign-in. To take a member out of the company, remove him from the member group as well. Paperclip removes no membership: an account that left the member group keeps its membership, and its sign-in is refused when it is in no group either.
- While no single active company carries that name or ID, a member who is no instance admin gets no session and the message that the company does not exist yet. An instance admin signs in, creates the company with that name, and the members join at their next sign-in. An archived company counts as missing, and so does a name that two companies carry. `OIDC_MEMBER_GROUP` requires `OIDC_ADMIN_GROUP`, as without instance admins from the provider nobody signs in to create the company.
- With `OIDC_MEMBER_GROUP`, an account in none of the groups gets no session and the message that it is in none of the groups that may use this Paperclip.
- The groups take effect when the account signs in through the provider. A session keeps the role and the companies of its sign-in until it ends, at the latest `OIDC_SESSION_MAX_AGE` after the sign-in, described [below](#sessions).

The start writes the groups to the log: `paperclip: instance admins are the members of …` and `paperclip: the members of … join the company …`. The messages of a refused sign-in name no group, no company, no email address and no user name, as the address of the sign-in page carries them into the access log of the proxy, and `POST /api/bootstrap/claim` answers every caller; the log of the server names them in a line `paperclip: refused the sign-in of …`.

In Authentik, the provider of Paperclip needs these three scope mappings among its property mappings, the managed ones of Authentik: `authentik default OAuth Mapping: OpenID 'openid'`, `… 'email'` and `… 'profile'`. The `profile` mapping puts the names of the user's groups into the claim `groups`. It lists only the groups the user is a direct member of, without their parent groups, so a member of a subgroup of the admin group is no instance admin. «Include claims in id_token» stays on, the default, as Paperclip reads the groups from the ID token only, and the provider needs a signing key. In a blueprint of the provider (`authentik_providers_oauth2.oauth2provider`):

```yaml
      property_mappings:
        - !Find [authentik_providers_oauth2.scopemapping, [managed, goauthentik.io/providers/oauth2/scope-openid]]
        - !Find [authentik_providers_oauth2.scopemapping, [managed, goauthentik.io/providers/oauth2/scope-email]]
        - !Find [authentik_providers_oauth2.scopemapping, [managed, goauthentik.io/providers/oauth2/scope-profile]]
      include_claims_in_id_token: true
      signing_key: !Find [authentik_crypto.certificatekeypair, [name, authentik Self-signed Certificate]]
```

The service of the [installation](#installation) then names the groups and the company:

```yaml
    environment:
      OIDC_ADMIN_GROUP: Platform Admins
      OIDC_MEMBER_GROUP: Operations, Engineering
      OIDC_MEMBER_COMPANY: the name of the company
```

#### Sessions

With `OIDC_ISSUER_URL`, a session lasts `OIDC_SESSION_MAX_AGE` from its sign-in through the provider, 8 hours by default, and use does not extend it. Its end sends the next page to the sign-in page, which opens the provider at once with `OIDC_AUTO_REDIRECT=true` and shows the provider button with `false`. With a session at the provider that still runs, the provider signs the user in again without a form, and that sign-in reads his groups again: an account taken out of the admin group loses the role, and an account taken out of every group gets no session. A session from before the first start with `OIDC_ISSUER_URL`, which upstream gave 7 days and extended on use, ends `OIDC_SESSION_MAX_AGE` after its creation as well, at once when that time has passed; the start writes how many sessions it shortened, and it stops when it cannot shorten them. Without `OIDC_ISSUER_URL` the session of upstream applies: Better Auth gives it 7 days and extends it by 7 days when it is used one day or more after its last extension.

`OIDC_SESSION_MAX_AGE` sets how long an account keeps a role or an access that the provider took away. A shorter value takes it away sooner and sends the browser to the provider more often; the user types his password only when his session at the provider ended too, which Authentik sets in the stage «User login» of its authentication flow («Session duration»). A longer value, up to 30 days, keeps an admin taken out of the admin group the role that long.

With `OIDC_ISSUER_URL`, a board API key works only while the last sign-in of its user through the provider is younger than `OIDC_SESSION_MAX_AGE`. The rule covers every board API key of upstream, the key its command line gets through the CLI sign-in in the browser and every key a user creates for scripts, whatever expiry the key carries. A request with the key of a user whose last sign-in is older gets HTTP 401 and the message to sign in to Paperclip through the provider in the browser; that sign-in reads his groups again, and the key then works with the role and the companies of that sign-in. So an admin taken out of the admin group keeps the role for the requests of his key at most `OIDC_SESSION_MAX_AGE` after his last sign-in, as for his session, and so does a user the provider no longer lets in for his companies. Upstream runs no handoff of a task with the key of the user who started it, and an upstream release whose code carries the handoff function or uses the table of the handoffs beyond the statements the patches allow stops the build of the image.

The same rule covers the personal connection of an assistant to the MCP gateway of upstream, which a user approves for one of his companies; upstream offers the gateway when `PAPERCLIP_PUBLIC_URL` is an https address without a path. While the last sign-in of the user is older than `OIDC_SESSION_MAX_AGE`, the gateway answers the access token of the connection with HTTP 401 and `invalid_token`, and refuses its refresh and the tokens of the device flow and of an authorization code with `invalid_grant`. After his next sign-in through the provider in the browser the refresh works again, so the connection keeps the companies the provider still lets him into. The day the image first starts with `OIDC_ISSUER_URL`, no user has a recorded sign-in yet: every board API key and every personal connection is refused until its user signs in through the provider once.

The rule covers the board API keys and the personal connections to the MCP gateway, which a person uses for his own scripts and assistants. The work of the agents in the name of a user stays as upstream has it, so the agents keep working while the user is away, also for months: upstream checks it against the role and the companies the database holds for the user, never against his last sign-in through the provider. That role and those companies change at his next sign-in through the provider (F18) or by an admin, and leaving a member group removes no membership (F19). This holds for:

- a Retry of a task that upstream saves and starts later, once the run, the recovery or the chat it waits for clears, and the Retry upstream starts by itself in the name of a user after a provider limit resets, up to 8 days later, after a restart and after a budget stop (`taskRetryMutationAllowed` in `server/dist/services/task-retry.js`);
- a Retry an agent presses with the grant of a user: upstream checks the key and the access of the agent and the role of that user, and `retryScheduledRetryNow` then starts at once only a run upstream had scheduled already (`retryScheduledRetryNow` in `server/dist/services/heartbeat/retries.js`, called from `server/dist/routes/issues.js`);
- a message of a chat or an email to an agent, handled in the name of the user responsible for the task or the sponsor of the endpoint (`server/dist/services/chat-channels.js`, `server/dist/services/email-channels.js`), and the wake of an agent by an inbound chat message (`server/dist/services/chat-channels/inbound/wakeup-authorization.js`);
- a voice call in the name of its caller, which ends at the latest 30 minutes after its start, an inbound call and a callback after 10 minutes (`server/dist/services/voice/voice-session-store.js` for the 30 minutes, `server/dist/services/voice/voice-inbound-service.js` and `server/dist/services/voice/voice-session-service.js` for the 10 minutes);
- the connection an agent asks a user to set up (`server/dist/services/connection-intents.js`).

The rule leaves out the agent API keys, with which the agents of Paperclip call its API, the tokens of the agent runs and the connections of the gateway that authorize an agent: they belong to an agent and stay as upstream has them. Without `OIDC_ISSUER_URL` the board API keys and the connections stay as upstream has them too. Another instance admin takes the role away at once with «Remove instance admin» on the page «Instance Access»; a later sign-in through the provider gives it back only while the account is in the admin group.

### Client address

Better Auth allows three sign-ins and three sign-ups per client address within 10 seconds, and answers more with HTTP 429. Behind a proxy, every request comes from the address of the proxy. `FORWARDED_TRUSTED_NETWORKS` names the proxies whose `X-Forwarded-For` header Paperclip believes. A request from one of them gets the last address of its `X-Forwarded-For` header that lies in no listed network, or the first address when all of them lie in listed networks. An entry that is no address, such as one with a port, ends the search, and the request counts for the address after that entry. A request from any other address keeps its own, whatever its header says.

The default lists the private networks, where Traefik and the other proxies of a swarm run, so each user gets the rate limit of his own address without a setting. `127.0.0.1` and `::1` are not in the default, so a process inside the container, such as an agent, cannot name another address. A client inside a listed network can set any address in the header; list only the networks of your proxies where the users sit in a private network as well. An empty value trusts no header, and every request then counts for the address it comes from. An entry that is no address stops the start with `invalid FORWARDED_TRUSTED_NETWORKS entry '<entry>'`.

### Startup checks

The start stops with a message that names the variable when:

- `PAPERCLIP_BASE_PATH` is no path of letters, digits and `. _ ~ -` segments with a leading slash, such as `paperclip`, `/a b` or `/x/../y`;
- `PAPERCLIP_PUBLIC_URL` is set and its path differs from `PAPERCLIP_BASE_PATH`; the message names the address to set;
- `BETTER_AUTH_SECRET_FILE` names a file that is missing or empty, or `BETTER_AUTH_SECRET` is set as well;
- `OIDC_ISSUER_URL` is set and `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET_FILE` or `PAPERCLIP_PUBLIC_URL` is not, or the file of `OIDC_CLIENT_SECRET_FILE` is missing or empty;
- `OIDC_ISSUER_URL` or `PAPERCLIP_PUBLIC_URL` is no http or https address while `OIDC_ISSUER_URL` is set;
- `OIDC_AUTO_REDIRECT` is neither `true` nor `false`;
- `OIDC_SESSION_MAX_AGE` is set and `OIDC_ISSUER_URL` is not, or it is no duration from `1m` to `30d`, such as `8 hours` or `1.5h`;
- the start cannot shorten the sessions from before it to `OIDC_SESSION_MAX_AGE`, such as when the database refuses the change; the log line `paperclip: could not limit the sessions from before this start to OIDC_SESSION_MAX_AGE` names the cause;
- `OIDC_ADMIN_GROUP`, `OIDC_MEMBER_GROUP` or `OIDC_MEMBER_COMPANY` is set and `OIDC_ISSUER_URL` is not, or one of `OIDC_MEMBER_GROUP` and `OIDC_MEMBER_COMPANY` is set without the other, or `OIDC_MEMBER_GROUP` is set without `OIDC_ADMIN_GROUP`;
- an entry of `FORWARDED_TRUSTED_NETWORKS` is no IPv4 or IPv6 address with an optional prefix length, such as a host name or `10.0.0.0/33`.

### Volume

- `/paperclip` holds the embedded PostgreSQL, the uploads, the agent workspaces and the instance configuration. Persist it; it is the whole state of the service.

The container runs as `node` of the upstream image, uid 1000, gid 1000; the volume must be writable for it. A named volume takes the owner of the image's directory.

### Health

The image declares a `HEALTHCHECK`: healthy once `/api/health` reports `ok`, which Paperclip does when its start, its migrations and its recovery are done. The first start creates the database, so the start period is 10 minutes.

### Migration

A stack that ran upstream's image with a `command` that rewrote `index.html` and the bundles with `sed`, and a proxy with StripPrefix, drops all three: the stack sets `PAPERCLIP_BASE_PATH`, `PAPERCLIP_PUBLIC_URL` with the path and `BETTER_AUTH_SECRET_FILE`, leaves `command` and `entrypoint` to the image, and the proxy forwards the path unchanged. A `command` of the stack replaces the start of the image, and Paperclip then serves at the root only.

### Architectures

The image is built for `linux/amd64` and `linux/arm64`, on the upstream image of the same architecture, which upstream publishes for both.

## Development

```bash
npm run build
npm test
```

The image contract does not build the image; it checks the image of the last `npm run build`.

`npm test` runs `npm run test:contracts`, items 1 to 4, and `npm run test:e2e`, item 5, and fails on any single error:

1. **Docs contract** (`tests/docs-contract.sh`): every feature has a test, no test is skipped.
2. **Pipeline contract** (`tests/pipeline-contract.sh`): no npm script of the tests builds an image.
3. **Unit tests** (`npm run test:unit`, the Node.js test runner): the settings and helpers of `app/configuration.mjs`, the roles from the groups, the link of an existing account and the refused ID token included, the request handling of `app/serve.mjs` on a real HTTP server of node, the command `paperclip-users` of `app/users.mjs`, and the patches of `bin/patch-upstream.mjs` on the files of the upstream release, the sign-in page, the access check of the board, the invitation page, Better Auth, the board API keys, the personal connections of the MCP gateway and the access service included, and the check of `bin/patch-upstream.mjs verify` that Better Auth still asks the link check before it links an account.
4. **Image contract** (`tests/image-contract.sh`): the user, the start, the health check, the volume, the patches checked in the built image, the command `paperclip-users`, and the start stopping on every wrong setting.
5. **End to end** (`tests/run-e2e.sh`): the image below `/paperclip` and below `/sso` behind Traefik with ``PathPrefix(`/paperclip`)`` and ``PathPrefix(`/sso`)`` and without StripPrefix, and the image at the root, on a network without internet access, with Authentik as OpenID Connect provider (`tests/e2e/authentik`: server, worker and PostgreSQL, and a blueprint with the provider, its groups and its accounts). The run reads the newest release of Authentik from GitHub and builds its image, as the image of Authentik carries no tag `latest`; the run needs access to GitHub and `ghcr.io`, and `GITHUB_TOKEN` in its environment, where set, goes with the request to GitHub. The provider has the three managed scope mappings and Paperclip the default scopes `openid profile email`, as in production. Below `/paperclip` Chromium signs up with email and password, claims the instance, signs in, and every request of the page stays below `/paperclip`. Below `/sso` every page goes straight to Authentik, the groups in its ID token make the first admin instance admin and a member join the company, an account in neither group and a member before the company exists are refused, an ID token the client posts is refused, and after the administrator of Authentik takes the first admin out of the admin group through its API, his session and his board API key without expiry keep the role until they end, the key gets HTTP 401 once his last sign-in is older than `OIDC_SESSION_MAX_AGE` while the API key of his agent works, the next page then signs him in again through Authentik without a form and takes the role, the key then works without it, and an account taken out of every group is refused. A container at the root opens Authentik at once with a client secret Authentik does not know. Another container at the root offers the MCP gateway of upstream at its public address `http://localhost:3100`, which the browser container forwards to it: the first admin signs in, creates a company and connects an assistant through the device flow, approving its code on the page «Connect … to Paperclip» of upstream, the gateway refuses its access token and its refresh once his last sign-in is older than `OIDC_SESSION_MAX_AGE`, and after his next sign-in the refresh works again; a restart then ends his sessions and his sign-in, moved to 30 days in the database, 8 hours after their creation. The account of `/paperclip` signs in again from a new container on the same volume. Once `/paperclip` starts with the sign-in through Authentik and `OIDC_SESSION_MAX_AGE=30d`, the sessions of that account from before end 30 days after their creation, the account gets no session until `paperclip-users link` names it, nor after its link expired, and another Authentik account with the same email address gets no session and leaves the link; after the link it signs in to the same user with its role and companies, as `paperclip-users list` shows, a page load two days after the sign-in leaves the expiry of its session as it is, and `paperclip-users unlink` removes the link again and ends the session of its browser. The run ends a session, a link or a sign-in before its time by moving its expiry in the database into the past, and moves sessions back in time or the expiry of sessions and sign-ins later (`tests/e2e/expire.mjs`). Password sign-ins through Traefik and from an untrusted address show that the rate limit counts each client by the address of `FORWARDED_TRUSTED_NETWORKS`. `npm run test:e2e` runs three ranges one after the other, each on a stack of its own, and the pipeline runs each in a job of its own: `npm run test:e2e:password` (the base path, the root, the restart and the rate limit), `npm run test:e2e:oidc` (`/sso`, the root with Authentik and the MCP gateway) and `npm run test:e2e:link` (the account from before OpenID Connect). The pipeline jobs run them as `npm run test:e2e:image:password`, `npm run test:e2e:image:oidc` and `npm run test:e2e:image:link`, which test the image `mwaeckerlin/paperclip` of the build step instead of building it.

GitHub Actions builds the image and publishes it on Docker Hub on every push to the default branch and when the upstream image changed ([.github/workflows/docker.yml](.github/workflows/docker.yml), the reusable workflow of [mwaeckerlin/scratch]), natively for `linux/amd64` and `linux/arm64`, with the tags `latest`, `<version>`, `<YYYYMMDD>` and `<version>-<YYYYMMDD>`.

## Internals

### Base path mechanism

The upstream interface uses root-absolute URLs and has no base path setting. This image rebuilds that release with support for `PAPERCLIP_BASE_PATH`.

The build patches the release in the upstream image and builds its interface again; `bin/patch-upstream.mjs patch` names every text it replaces and how often upstream carries it, so a changed upstream stops the build with the file and the text, and `bin/patch-upstream.mjs verify` checks the result in the build and in the image test.

- **Interface build** (`ui/vite.config.ts`): Vite's `experimental.renderBuiltUrl` writes the placeholder `/__PAPERCLIP_BASE_PATH__` in front of every URL of `index.html`, gives every URL a script computes the base path at runtime (`globalThis.__paperclipBasePath`), and writes the URLs of the stylesheets relative to them. The web manifest addresses its icons relative to itself.
- **Router** (`ui/src/main.tsx`): `BrowserRouter` gets the base path as `basename`, so every route, link and navigation of the interface lies below it.
- **Page** (`server/dist/ui-branding.js`): upstream already renders `index.html` at every request through `applyUiBranding`, which fills its marked blocks. The patch fills the placeholder with the base path, empty at the root, and writes the base path and `paperclip-base-path.js` into the block of the head.
- **Requests of the bundle** (`app/paperclip-base-path.js`): the bundle requests `/api/…`, `/sw.js` and `/brands/…` root-absolute in many places. The script, loaded before the bundle, puts the base path in front of every root-absolute URL of the own origin in `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, workers, the service worker, `window.open`, `sendBeacon`, the history, the `src`, `href` and `action` of elements, and, with the Navigation API, a document navigation.
- **Server** (`app/serve.mjs`, loaded with `node --import` ahead of Paperclip): Paperclip runs one HTTP server for the page, the API, the events and the websockets. The module takes the base path off every request and websocket upgrade below it before Paperclip's routes see it, puts it in front of every root-absolute `Location` of the answer, and answers the bare path with a redirect to its slash form. Requests outside the base path reach Paperclip unchanged, for the health check and for the agents in the container that address it at the root.
- **Sign-in** (`server/dist/auth/better-auth.js`): Better Auth takes a path in its base URL as the path of its own routes. Below a base path it gets the origin of `PAPERCLIP_PUBLIC_URL`, and its routes stay `/api/auth/…` below the base path, where Paperclip mounts them.
- **Client address** (`app/serve.mjs`, `server/dist/auth/better-auth.js`): Better Auth sees the headers of a request and never the address of its connection; without a setting it believes a single `X-Forwarded-For` address from anybody, and with two or more it finds no address and counts every client in one rate limit. `app/serve.mjs` writes the client address from the connection and `FORWARDED_TRUSTED_NETWORKS` into the header `X-Paperclip-Client-Address` of every request, over any value the request brings, and the patch sets that header as the only address header of Better Auth.

### OpenID Connect

- **Server** (`server/dist/auth/better-auth.js`, `app/configuration.mjs`): with `OIDC_ISSUER_URL`, the patch adds the `genericOAuth` plugin of Better Auth with the provider ID `oidc` before upstream creates its instance, and switches `emailAndPassword` off. The plugin reads the discovery document, verifies the ID token against the `jwks_uri` and checks state, nonce and PKCE; its `getUserInfo` takes the profile from the claims of that ID token. Its redirect URI is set from `PAPERCLIP_PUBLIC_URL`, because Better Auth gets only the origin as its base URL. Errors of the return go to `/auth` with `error` and `error_description`. The session of Better Auth gets `expiresIn` from `OIDC_SESSION_MAX_AGE` and `disableSessionRefresh`, so use does not extend it, and the start sets the `expires_at` of every session in the table `session` and of every row `paperclip-oidc-signin:…` in the table `verification` to its `created_at` plus `OIDC_SESSION_MAX_AGE` where it lies later, in one transaction, so a lower value applies to both at once. The provider gets upstream's setting that closes the sign-up. A plugin of its own refuses, in a `before` hook, every request to `/api/auth/sign-in/social` and `/api/auth/link-social` that carries an `idToken`; `app/serve.mjs` sees only the raw body of a request, and the hook sees the body as Better Auth parsed it.
- **Link of an existing account** (`app/configuration.mjs`, `app/users.mjs`): account linking is on, implicit linking too, and `requireLocalEmailVerified` is off, as the accounts created with a password have no verified email. Better Auth then asks `user.validateUserInfo` with the action `link-account` before it links a provider account to the user with the same email, and the check answers `account_not_linked` unless `paperclip-users link` wrote a row with the identifier `paperclip-oidc-link:<user ID>:<user name>` into the table `verification` of Better Auth that has not expired, with the user name of the claim `preferred_username` of the signed ID token. The check removes the row, so it links once. Better Auth asks the same check for a user whom another account of the provider is linked to, and its refusal then answers `other_account_linked` and names `paperclip-users unlink` before `link`, as the table `account` of Better Auth shows. `paperclip-users unlink` removes the row of the provider `oidc` from the table `account`, the rows `paperclip-oidc-link:<user ID>:…` and `paperclip-oidc-signin:<user ID>` from `verification` and the rows of the user from `session`, in one transaction. `paperclip-users` reads the database with the postgres client of upstream, whose path `app/users.mjs` names; `list` runs in a read-only transaction. `bin/patch-upstream.mjs verify` checks that the client exists, and that `oauth2/link-account.mjs` of Better Auth still calls `assertValidUserInfo` with the action `link-account` before the implicit link and with `sign-in` for a linked account, and `utils/validate-user-info.mjs` still calls `user.validateUserInfo` and refuses on its error: Better Auth skips the check when the hook is missing, and with implicit linking on and `requireLocalEmailVerified` off, a renamed hook would let any account of the provider with the email address of an existing account take it over, so the build stops.
- **Board API keys and the MCP gateway** (`app/configuration.mjs`, `server/dist/services/board-auth.js`, `server/dist/middleware/auth.js`, `server/dist/services/public-mcp/oauth.js`): with `OIDC_ISSUER_URL`, the hooks `databaseHooks.account.create.after` and `update.after` record every sign-in through the callback of the provider in a row `paperclip-oidc-signin:<user ID>` of the table `verification` that expires `OIDC_SESSION_MAX_AGE` later, and replace the row of the last sign-in in the same transaction; a failure ends the sign-in with `sign_in_record_failed`. The patch appends `paperclipBoardKeyRefusal` to `board-auth.js`, and the authentication of a request calls it for a board API key before upstream reads the role and the companies of its user: without a row that has not expired, the request gets HTTP 401. In the gateway, `actorForGrant` calls it for a personal connection and throws `invalid_grant`; every access token, every refresh, the device flow and the authorization code pass `actorForGrant`, and the gateway answers an access token it refuses with `invalid_token`. The `updated_at` of the table `account` does not serve, as `/api/auth/refresh-token` changes it with a token Better Auth does not verify. The authentication of the agent API keys and of the tokens of the agent runs follows the board API key in the middleware, and the connections of the gateway that authorize an agent return before the check in `actorForGrant`; both stay as upstream has them, and so does the work of the agents in the name of a user ([sessions](#sessions)). No patch covers the handoff of a task (`restoreCaseHandoffActor` of upstream on the table of the handoffs), so `bin/patch-upstream.mjs` reads the code the server loads, its compiled modules and every code file of the workspace packages below `packages` outside `node_modules`, symlinked directories followed, and stops the build when a module carries `restoreCaseHandoffActor` or uses the table other than in the statements of `HANDOFF_TABLE_USES`: the definition of the table, its export, and the deletion of the rows of a deleted agent. A use is the name `caseHandoffs`, and `case_handoffs` in any case, as SQL ignores the case of a name without quotes; outside the definition of the table a longer name that starts with `case_handoffs` is a use as well. Each statement must stand exactly once in its file while that file exists; when upstream removes a file such as `agent-deletion.js`, its statements are no longer checked. `verify` also names `server/dist-runtime`, the bundle upstream's own image starts, as unpatched; the CMD of this image starts `server/dist/index.js` and does not run it.
- **Groups** (`app/configuration.mjs`, `app/serve.mjs`): with `OIDC_ADMIN_GROUP`, `user.validateUserInfo` of Better Auth refuses a sign-in through the provider with `not_in_group` or `company_not_found` before an account or a session exists, ahead of the check of the link. The hooks `databaseHooks.account.create.after` and `update.after` run when the callback of the provider writes the provider account, which Better Auth does at the first sign-in and at every later one with the fresh, verified ID token; with `OIDC_ADMIN_GROUP` they set the instance admin role and the membership through the access service of upstream (`getMembership`, `promoteInstanceAdmin`, `demoteInstanceAdmin`, `ensureMembership`, `ensureRoleDefaultGrants`), and `bin/patch-upstream.mjs verify` checks that `server/dist/services/access.js` exports `accessService` with these five methods. A refresh of the tokens stores an ID token that Better Auth does not verify, so the hooks leave it out. A failure there ends the sign-in with `group_sync_failed`, and the log of the server names its cause. `app/serve.mjs` answers `POST /api/bootstrap/claim` with HTTP 403 while `OIDC_ADMIN_GROUP` is set, for a request target in absolute form as well.
- **Interface** (`ui/src/lib/paperclip-oidc.ts`, `ui/src/pages/Auth.tsx`, `ui/src/components/CloudAccessGate.tsx`, `ui/src/pages/InviteLanding.tsx`, `server/dist/ui-branding.js`): the page head carries the provider ID, its name, the automatic redirect and whether `OIDC_ADMIN_GROUP` is set as `meta` tags. The sign-in page starts the sign-in through `/api/auth/sign-in/social` and shows the button and the error messages in place of the email and password form. The access check of the board sends a visitor without a session to the sign-in page before the page of the first admin, which it leaves out while a group names the instance admins. The invitation page sends a visitor without a session to the sign-in page, which returns to the invitation.

### Limitations

- The service worker of upstream caches the hashed assets for an offline start only when they lie at `/assets/`; below a base path it passes every request to the network.
- Code of the interface that reads `location.pathname` directly sees the base path in front, where upstream compares it with a route of its own, such as the public page `/dot-connect/…`.
- A plugin interface that upstream loads with a dynamic `import()` of a root-absolute URL reaches the root, which the script cannot rebase.
- An account that signed up with email and password before `OIDC_ISSUER_URL` was set has no link to the provider, and its password no longer signs in; the provider account of the same email ends in `account_not_linked` until the administrator runs `paperclip-users link` in the container.
- The groups take effect at a sign-in through the provider. A session that runs keeps its role and its companies until it ends, at the latest `OIDC_SESSION_MAX_AGE` after its sign-in, and a board API key of upstream and a personal connection to its MCP gateway keep the role and the companies of their user as long, as they work only within `OIDC_SESSION_MAX_AGE` after his last sign-in ([sessions](#sessions)).

## Licence

The MIT licence in [LICENSE](LICENSE) covers the files of this repository. Paperclip itself is MIT licensed; the command line tools of the upstream image keep their own licences.

[mwaeckerlin/paperclip]: https://hub.docker.com/r/mwaeckerlin/paperclip "get the image from docker hub"
[Paperclip]: https://github.com/paperclipai/paperclip
[environment variables]: https://docs.paperclip.ing/deploy/environment-variables
[mwaeckerlin/scratch]: https://github.com/mwaeckerlin/scratch
