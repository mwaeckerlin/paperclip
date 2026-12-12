# Paperclip

[mwaeckerlin/paperclip] runs [Paperclip], the open-source work manager for AI agents, at the root of a website or below a shared path such as `https://swarm-01/paperclip/`.

Host the application behind an existing reverse proxy with `PAPERCLIP_BASE_PATH`. Pages, assets, API calls, WebSockets, server-sent events and redirects use that path. The proxy forwards requests unchanged, without StripPrefix or response rewriting.

With `OIDC_ISSUER_URL`, users sign in with the account of an OpenID Connect provider such as Authentik, beside the email and password of Paperclip.

All features are listed in [FEATURES.md](FEATURES.md), all tests in [TESTS.md](TESTS.md).

The production image uses `ghcr.io/paperclipai/paperclip` and keeps its Debian base, shell and command-line tools because the agents run those tools.

## Use

Open the URL provided by the administrator and sign in to Paperclip. The application works at the root and below its configured base path. The first administrator creates and claims the instance during [installation](#installation).

Where the administrator set up [sign-in through OpenID Connect](#sign-in-through-openid-connect), the sign-in page shows the button «Sign in with Authentik» above the email and password form. The first sign-in through the provider with the email of an existing Paperclip account asks for the password of that account once; Paperclip then links the two, and from then on the provider signs in to that account with its companies and roles. The password keeps working.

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

On the first visit Paperclip asks for the first admin: create an account on the sign-in page and claim the instance with it. In `public` exposure the claim in the browser is switched off by upstream; the first admin then comes from the invite that `npx paperclipai auth bootstrap-ceo` prints inside the container.

Without `PAPERCLIP_BASE_PATH`, Paperclip serves at the root as upstream does. [docker-compose.yml](docker-compose.yml) starts it that way on `http://localhost:3100`, with the secret from the environment variable `PAPERCLIP_BETTER_AUTH_SECRET`: `npm start`.

### Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PAPERCLIP_BASE_PATH` | *(empty)* | Path below which Paperclip serves, such as `/paperclip`; empty or `/` serves at the root |
| `PAPERCLIP_PUBLIC_URL` | *(empty)* | Address users open, with the base path, such as `https://swarm-01/paperclip`; Paperclip builds the links it hands out and the API address of its agents from it |
| `BETTER_AUTH_SECRET_FILE` | *(empty)* | File with the secret that signs the sessions, a Docker secret such as `/run/secrets/paperclip_better_auth_secret` |
| `BETTER_AUTH_SECRET` | *(empty)* | The same secret as a value, for a deployment without Docker secrets; set one of the two |
| `OIDC_ISSUER_URL` | *(empty)* | Issuer of the OpenID Connect provider, such as `https://auth.example.com/application/o/paperclip/`; set, it switches the sign-in through OpenID Connect on, and Paperclip reads the endpoints from `<issuer>/.well-known/openid-configuration` |
| `OIDC_CLIENT_ID` | *(empty)* | Client ID of Paperclip at the provider; required with `OIDC_ISSUER_URL` |
| `OIDC_CLIENT_SECRET_FILE` | *(empty)* | File with the client secret, a Docker secret such as `/run/secrets/paperclip_oidc_client_secret`; required with `OIDC_ISSUER_URL` |
| `OIDC_SCOPES` | `openid profile email` | Scopes Paperclip requests, separated by spaces or commas |
| `OIDC_PROVIDER_NAME` | `Authentik` | Name on the button «Sign in with …» and in the error messages |
| `OIDC_AUTO_REDIRECT` | `false` | `true` opens the provider at once when the sign-in page opens |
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

Paperclip uses the authorization code flow with PKCE and accepts only an ID token signed with a key of the provider's `jwks_uri`. A provider email that no Paperclip account has creates a new account without companies and without the instance admin role, unless Paperclip's own setting closes the sign-up, which then holds for the provider too. A provider email that an existing account has links nothing by itself: the sign-in page asks for the password of that account once, then links the provider account to it. Paperclip never takes the email claim of the provider as proof of an existing account, and it trusts no header of the proxy, such as `X-authentik-email`.

With `OIDC_AUTO_REDIRECT=true` the sign-in page opens the provider without showing its form. After a sign-out the browser lands on the sign-in page and goes to the provider again, which signs the user in at once while its own session lasts. When the provider returns with an error, the page shows the error and its form and does not open the provider again. Within 30 seconds after an automatic redirect, the same browser tab gets the form and the button instead of a second redirect, so a session cookie the browser does not keep ends on the sign-in page and not in a loop.

`OIDC_ISSUER_URL` accepts `http` for a closed test network, and the start then logs a warning: discovery and the signing keys of the provider travel without TLS, so anybody on the path could hand Paperclip keys of his own. Use `https` everywhere else.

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

`npm test` runs, and fails on any single error:

1. **Docs contract** (`tests/docs-contract.sh`): every feature has a test, no test is skipped.
2. **Pipeline contract** (`tests/pipeline-contract.sh`): no npm script of the tests builds an image.
3. **Unit tests** (`npm run test:unit`, the Node.js test runner): the settings and helpers of `app/configuration.mjs`, the request handling of `app/serve.mjs` on a real HTTP server of node, and the patches of `bin/patch-upstream.mjs` on the files of the upstream release, the sign-in page and Better Auth included.
4. **Image contract** (`tests/image-contract.sh`): the user, the start, the health check, the volume, the patches checked in the built image, and the start stopping on every wrong setting.
5. **End to end** (`tests/run-e2e.sh`): the image below `/paperclip` behind Traefik with ``PathPrefix(`/paperclip`)`` and without StripPrefix, and the image at the root, on a network without internet access, with [dex] as OpenID Connect provider (`tests/e2e/dex`, its configuration copied into its image); Chromium signs up, claims the instance, signs in, and every request of the page stays below `/paperclip`; it signs in through dex, links the first admin after its password, opens dex at once from a third container with `OIDC_AUTO_REDIRECT=true` whose client secret dex does not know, and the account signs in again from a new container on the same volume; password sign-ins through Traefik and from an untrusted address show that the rate limit counts each client by the address of `FORWARDED_TRUSTED_NETWORKS`.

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

- **Server** (`server/dist/auth/better-auth.js`, `app/configuration.mjs`): with `OIDC_ISSUER_URL`, the patch adds the `genericOAuth` plugin of Better Auth with the provider ID `oidc` before upstream creates its instance. The plugin reads the discovery document, verifies the ID token against the `jwks_uri` and checks state, nonce and PKCE. Its redirect URI is set from `PAPERCLIP_PUBLIC_URL`, because Better Auth gets only the origin as its base URL. Account linking is on with implicit linking off, so a provider email of an existing account ends in `account_not_linked`; the provider is trusted for an explicit link from a session through `/api/auth/link-social`. Errors of the return go to `/auth` with `error` and `error_description`; this error address of Better Auth holds for every redirect of Better Auth that fails, and in Paperclip those are the sign-in and the link through the provider. The provider gets upstream's setting that closes the sign-up.
- **Sign-in page** (`ui/src/pages/Auth.tsx`, `server/dist/ui-branding.js`): the page head carries the provider ID, its name and the automatic redirect as `meta` tags. The patched page starts the sign-in through `/api/auth/sign-in/social`, shows the button and the error messages, and after `account_not_linked` signs in with the password and then starts `/api/auth/link-social`.

### Limitations

- The service worker of upstream caches the hashed assets for an offline start only when they lie at `/assets/`; below a base path it passes every request to the network.
- Code of the interface that reads `location.pathname` directly sees the base path in front, where upstream compares it with a route of its own, such as the public page `/dot-connect/…`.
- A plugin interface that upstream loads with a dynamic `import()` of a root-absolute URL reaches the root, which the script cannot rebase.

## Licence

The MIT licence in [LICENSE](LICENSE) covers the files of this repository. Paperclip itself is MIT licensed; the command line tools of the upstream image keep their own licences.

[mwaeckerlin/paperclip]: https://hub.docker.com/r/mwaeckerlin/paperclip "get the image from docker hub"
[Paperclip]: https://github.com/paperclipai/paperclip
[environment variables]: https://docs.paperclip.ing/deploy/environment-variables
[mwaeckerlin/scratch]: https://github.com/mwaeckerlin/scratch
[dex]: https://dexidp.io
