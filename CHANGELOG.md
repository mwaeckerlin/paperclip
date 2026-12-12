# Changelog

- 2026-12-12 **1.0.16**
    - The rate limit of Better Auth counts each client by its own address behind Traefik or another proxy, so three sign-ins within 10 seconds of one user no longer lock out every user: `FORWARDED_TRUSTED_NETWORKS` names the proxies whose `X-Forwarded-For` counts, by default the private networks `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16`; any other address counts for itself whatever its header says, an empty value trusts no header, and an entry that is no address stops the start

- 2026-12-12 **1.0.15**
    - The end-to-end test of a wrong client secret counts the sign-ins that reach the provider by their PKCE code challenge, because the login form of dex carries a state of its own; the password sign-ins and the sign-up of the end-to-end tests click again after the wait that the rate limit of Better Auth names; 1.0.14 was not published because of it

- 2026-12-11 **1.0.14**
    - The end-to-end test of a wrong client secret counts the sign-ins that reach the provider by their state, so the forward of dex to its login form no longer counts as a second sign-in; 1.0.13 was not published because of it

- 2026-12-11 **1.0.13**
    - Sign-in through OpenID Connect, such as Authentik: with `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET_FILE` the sign-in page shows the button «Sign in with Authentik» above the email and password form; the provider returns to `<PAPERCLIP_PUBLIC_URL>/api/auth/callback/oidc`, which the start writes to the log
    - The first sign-in through the provider with the email of an existing account asks for its password once and then links the two, so the account keeps its companies and its roles
    - `OIDC_AUTO_REDIRECT=true` opens the provider at once from the sign-in page; `OIDC_PROVIDER_NAME` names it and `OIDC_SCOPES` sets its scopes
    - A wrong client secret or another error of the provider ends on the sign-in page with a message that names the cause, without a session; a missing or wrong OpenID Connect setting stops the start with a message that names the variable
    - Where Paperclip's own setting closes the sign-up, a provider account without a Paperclip account gets none either; too many sign-ins in a short time name the seconds to wait; an issuer without TLS starts with a warning
    - Without `OIDC_ISSUER_URL` the sign-in stays as before

- 2026-12-01 **1.0.12**
    - `npm test` no longer builds the image with `npm run build` before the image contract, which checks the image of the build; the extra build resolved the parent images again and could build the whole image a second time in the pipeline

- 2026-12-01 **1.0.11**
    - The end-to-end run builds the image under test itself: the build of the test stack gives it the tag of the run and the product tag `mwaeckerlin/paperclip` at once, and every service uses the tag of the run, so the image that runs is the image of that build and the pipeline publishes it; the retagging of the shared tag at the start of the run of 1.0.8 is gone

- 2026-12-01 **1.0.10**
    - A failed `compose down` fails the cleanup of the end-to-end run and its exit status: the images stay and no later command masks the failure; `npm run test:owned` covers a failed down, an unowned stack and an unreadable listing, and runs in `npm test`

- 2026-12-01 **1.0.9**
    - The ownership check of the end-to-end run lists every container with its id and owner label and requires this run's owner on every line, so a container without a label counts as foreign and the stack stays; `npm run test:owned` checks it against a fake docker: a failed listing, no container, own containers, an unlabelled container, and own containers before or after an unlabelled one

- 2026-12-01 **1.0.8**
    - The end-to-end run tags the built image `mwaeckerlin/paperclip` under a tag of its own before it starts, and the stack uses that tag, so a build of another checkout that moves the shared tag does not change the image under test

- 2026-12-01 **1.0.7**
    - A push never cancels a run that a person started by hand

- 2026-12-01 **1.0.6**
    - A push cancels the running pipeline of an earlier commit of the same branch

- 2026-12-01 **1.0.5**
    - The browser tests install `pytest-playwright[base-url]`, whose `base_url` fixture replaces the fallback that pytest 9.2 turns into an error under `-W error`, so the sign-in tests run again

- 2026-12-01 **1.0.4**
    - The end-to-end run keeps its stack when it cannot read the owner labels of the containers: a failed listing no longer counts as «no foreign container»
    - The browser image of the end-to-end test installs `libatomic1`, which Playwright's driver needs and `python:slim` no longer carries, so the image builds again on both architectures

- 2026-12-01 **1.0.3**
    - A redirect gets the base path in front exactly once: a response that already held a header and then wrote `Location` with `writeHead` had received `/paperclip/paperclip/login`, now it receives `/paperclip/login`
    - Each end-to-end run owns its compose project, its images of the proxy and the browser and an owner label, removes only containers that carry its owner, and labels its containers for the machine queue, so a second checkout or a concurrent run keeps its containers, volumes and images

- 2026-12-01 **1.0.2**
    - The README separates user access, installation, configuration and internals; the feature list distinguishes the secret file path from the value read by the application.

- 2026-10-27 **1.0.1**
    - The test of the websocket upgrade reads a chunked answer as well, which Paperclip sends on arm64, so the image is published for both architectures

- 2026-10-27 **1.0.0**
    - Paperclip, the work manager for AI agents, from the upstream image, at the root or below a path of its own such as `/paperclip`
    - Below a path, the page, its assets, every API call, the websockets, the server-sent events and the redirects stay below it, behind a reverse proxy that forwards the path unchanged
    - Sign-up, the claim of the first admin and sign-in work below the path, with a public address that carries the path
    - The session secret comes from a Docker secret file and never stands in the environment of the container
    - A wrong path, a public address with another path or a missing secret file stops the start with a message that names the setting
    - Reports its health to Docker and Swarm once Paperclip is ready
    - Published for `linux/amd64` and `linux/arm64`
