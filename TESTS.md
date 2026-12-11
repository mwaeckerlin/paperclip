# Tests

Register of all tests, grouped by kind and sorted by the [FEATURES.md](FEATURES.md) number each test covers. `npm test` runs every suite. The guard `tests/docs-contract.sh` fails when a feature has no test entry here or when any test carries a skip marker.

## End-to-end frontend

`npm run test:e2e` starts the built image in `tests/e2e/docker-compose.yml` on a network without internet access, once below `/paperclip` behind Traefik with ``PathPrefix(`/paperclip`)`` and without StripPrefix (`tests/e2e/proxy`) and with dex (`tests/e2e/dex`) as OpenID Connect provider, once at the root, and once at the root as `paperclip-sso` with `OIDC_AUTO_REDIRECT=true` and a client secret dex does not know; it runs `tests/e2e/browser` with Playwright and Chromium.

- **F1** `tests/e2e/browser/test_base_path.py` › test_assets_load_below_the_base_path — the rebuilt interface mounts, its bundle and stylesheet load, and every file of the page answers 200.
- **F2** `tests/e2e/browser/test_base_path.py` › test_bare_base_path_redirects_to_its_slash_form — `/paperclip` and `/paperclip?next=%2F` answer 308 to the slash form, with the query, from the image, as the proxy redirects nothing.
- **F2** `tests/e2e/browser/test_base_path.py` › test_the_page_names_its_assets_below_the_base_path — the page names its assets and icons below `/paperclip`, the base path and its script, and no placeholder.
- **F2** `tests/e2e/browser/test_base_path.py` › test_nothing_outside_the_base_path_is_routed — the proxy answers 404 outside `/paperclip`, so a request that leaves the path fails.
- **F2** `tests/e2e/browser/test_base_path.py` › test_assets_load_below_the_base_path — bundle and stylesheet load below `/paperclip/assets/`.
- **F2** `tests/e2e/browser/test_base_path.py` › test_deep_link_renders_below_the_base_path — `/paperclip/auth` renders the sign-in page with no request outside the path, and a deep link of the board is the page with its assets below the path.
- **F2** `tests/e2e/browser/test_base_path.py` › test_fetch_and_xhr_of_root_absolute_api_stay_below_the_base_path — `fetch` with a string, a `Request`, a `URL` and an absolute address, and `XMLHttpRequest`, reach `/paperclip/api/health`.
- **F2** `tests/e2e/browser/test_base_path.py` › test_websocket_upgrade_reaches_paperclip_only_below_the_base_path — an upgrade below the path reaches Paperclip, which refuses the live events without a session with its own 403, and the same upgrade outside the path gets the 404 of the proxy.
- **F2** `tests/e2e/browser/test_base_path.py` › test_event_source_stays_below_the_base_path — an `EventSource` of a root-absolute address requests below the path.
- **F2** `tests/e2e/browser/test_base_path.py` › test_redirect_of_paperclip_keeps_the_base_path — the redirect of upstream's static files from `/fonts` to `/fonts/` arrives as `/paperclip/fonts/`.
- **F2** `tests/e2e/browser/test_base_path.py` › test_links_history_and_windows_keep_the_base_path — a link by property and by attribute, an image, `history.pushState`, `history.replaceState` and `window.open` of root-absolute addresses go below the path.
- **F2** `tests/e2e/browser/test_base_path.py` › test_document_navigation_to_a_root_absolute_address_stays_below_the_base_path — `location.href = '/auth?next=%2F'` opens `/paperclip/auth`.
- **F2** `tests/e2e/browser/test_base_path.py` › test_foreign_relative_and_prefixed_urls_stay_unchanged — foreign, protocol-relative, prefixed, relative, data and fragment addresses stay as they are.
- **F2** `tests/e2e/browser/test_base_path.py` › test_service_worker_registers_below_the_base_path — on localhost, a secure context, the interface registers its service worker as `/paperclip/sw.js` with the scope `/paperclip/`.
- **F3** `tests/e2e/browser/test_base_path.py` › test_first_admin_signs_up_and_claims_below_the_base_path — the first user signs up on the sign-in page, claims the instance and reaches the board below the path, and no request of the page, websockets included, leaves `/paperclip`.
- **F3** `tests/e2e/browser/test_base_path.py` › test_sign_in_below_the_base_path — a new browser signs in with that account, the session names it, and no request leaves the path.
- **F3** `tests/e2e/browser/test_base_path.py` › test_document_names_no_url_outside_the_base_path — after the sign-in, no `src`, `href` or `action` of the rendered board names an address outside the path.
- **F3** `tests/e2e/browser/test_base_path.py` › test_websocket_opens_below_the_base_path — with the session of the admin, a websocket of the live events opens below the path.
- **F4** `tests/e2e/browser/test_root.py` › test_the_page_names_its_assets_at_the_root — without a base path the page names `/assets/` and `/favicon…`, no placeholder, no base path script and no OpenID Connect provider.
- **F4** `tests/e2e/browser/test_root.py` › test_first_admin_signs_up_and_claims_at_the_root — sign-up and claim at the root, assets at `/assets/` answer 200, no request carries `/paperclip`.
- **F4** `tests/e2e/browser/test_root.py` › test_sign_in_at_the_root — without `OIDC_ISSUER_URL` the sign-in page is upstream's, with its text for email and password and no provider button; sign-in at the root, the session names the account, the board names no placeholder and no `/paperclip`.
- **F4** `tests/e2e/browser/test_root.py` › test_redirect_at_the_root_stays_as_upstream_writes_it — `/fonts` redirects to `/fonts/`.
- **F5** `tests/e2e/browser/test_base_path.py` › test_first_admin_signs_up_and_claims_below_the_base_path — with `PAPERCLIP_PUBLIC_URL=http://proxy:8080/paperclip`, sign-up and claim work.
- **F5** `tests/e2e/browser/test_base_path.py` › test_sign_in_below_the_base_path — with that public address, sign-in works and the session holds.
- **F9** `tests/e2e/browser/test_restart.py` › test_account_signs_in_from_the_volume — `tests/run-e2e.sh` recreates the container on the same volume `/paperclip`, and the account of the first admin signs in again.
- **F12** `tests/e2e/browser/conftest.py` › services_ready — `/api/health` reports `ok` below the path, at the root, at `paperclip-sso` and through the local forward, and dex serves its discovery document.
- **F13** `tests/e2e/browser/test_oidc.py` › test_sign_in_page_offers_the_provider_beside_email_and_password — below `/paperclip` the sign-in page shows «Sign in with Authentik», the default name, with the email and password form.
- **F13** `tests/e2e/browser/test_oidc.py` › test_sign_in_through_the_provider_creates_an_account_and_a_session — the button opens dex, an account Paperclip does not know signs in there, dex returns to `http://proxy:8080/paperclip/api/auth/callback/oidc`, and the browser lands below the path with a session of a new account that gets 403 from the admin-only `/api/admin/users`.
- **F14** `tests/e2e/browser/test_oidc.py` › test_existing_account_is_linked_after_its_password_once_and_keeps_its_role — dex names the email of the first admin: no session and the message that asks for the password; the password signs in and dex links the account; a new browser then signs in through dex alone to the same user id, with the instance admin role (`/api/admin/users` answers 200); `test_restart.py` signs in with the password afterwards.
- **F14** `tests/e2e/browser/test_oidc.py` › test_link_to_an_account_of_another_email_links_nothing_and_keeps_the_password_session — a second account with a password; dex names its email, the password of the first admin signs in, dex names the second email again: the message says nothing was linked, «Continue to Paperclip» opens the board with the session of the first admin, and the second email still gets `account_not_linked`.
- **F15** `tests/e2e/browser/test_oidc.py` › test_automatic_redirect_opens_the_provider_from_the_sign_in_page — `/auth` of `paperclip-sso` opens the login form of dex; back on `/auth` in the same tab within 30 seconds, the page shows its form and «Sign in with Dex» and starts no second sign-in.
- **F15** `tests/e2e/browser/test_oidc.py` › test_wrong_client_secret_ends_in_a_clear_error_and_no_session — after the error the page shows its form, and once its requests are done it started the sign-in once and dex saw one PKCE `code_challenge`, so it opened dex only once.
- **F16** `tests/e2e/browser/test_oidc.py` › test_wrong_client_secret_ends_in_a_clear_error_and_no_session — a client secret dex does not know ends on `/auth` with the message «Dex did not confirm the sign-in to Paperclip», naming the client secret and `invalid_code`, and no session.
- **F16** `tests/e2e/browser/test_oidc.py` › test_callback_without_its_sign_in_returns_to_the_sign_in_page_with_the_code — a return to the redirect URI without the sign-in that started it ends on `/paperclip/auth` with «The sign-in through Authentik failed» and the code `state_not_found`, and no session.
- **F16** `tests/e2e/browser/test_oidc.py` › test_offline_browser_gets_a_clear_error_from_the_provider_button — offline, the button says that Paperclip could not start the sign-in through Authentik because the browser is offline.

## End-to-end stack

- **F2** `tests/run-e2e.sh` › serves_below_the_base_path — the start reports the base path it serves below.
- **F6** `tests/run-e2e.sh` › served_inside_the_container_at_/api/health, served_inside_the_container_at_/paperclip/api/health — inside the container below the base path, `localhost:3100` answers `/api/health` with `ok` at the root, where the health check and the agents of the container address it, and below the path.
- **F9** `tests/run-e2e.sh` › served_inside_the_container_at_/api/health — the container answers on port 3100.
- **F7** `tests/run-e2e.sh` › paperclip_secret_not_in_environment, paperclip-root_secret_not_in_environment, paperclip-sso_secret_not_in_environment — the Better Auth secret and the OpenID Connect client secrets reach the containers as files under `/run/secrets` and stand in no environment, while sign-in works with them.
- **F12** `tests/run-e2e.sh` › paperclip_becomes_healthy_without_internet, paperclip-root_becomes_healthy_without_internet, paperclip-sso_becomes_healthy_without_internet — the containers reach `healthy` through the image's own health check.
- **F13** `tests/run-e2e.sh` › names_the_redirect_uri_of_openid_connect — the start below `/paperclip` logs the issuer and the redirect URI `http://proxy:8080/paperclip/api/auth/callback/oidc`.

## Image contract

`tests/image-contract.sh` on the built image.

- **F1** `tests/image-contract.sh` › patches_hold_in_the_image — `bin/patch-upstream.mjs verify` passes in the image: the page loads its assets through the placeholder, no URL of the page, the stylesheets or the manifest is root-absolute, the scripts read the base path and the OpenID Connect provider of the page, both server modules are patched, and no `server/ui-dist` replaces the rebuilt interface.
- **F13** `tests/image-contract.sh` › refuses_openid_connect_without_public_url — with `OIDC_ISSUER_URL` and without `PAPERCLIP_PUBLIC_URL` the start stops and names the missing address of the redirect URI.
- **F2** `tests/image-contract.sh` › start_loads_serve_ahead_of_paperclip — tini, upstream's entrypoint, `app/serve.mjs` ahead of the tsx loader and `server/dist/index.js`.
- **F7** `tests/image-contract.sh` › refuses_missing_secret_file, refuses_secret_set_twice — the start stops and names `BETTER_AUTH_SECRET_FILE`.
- **F5** `tests/image-contract.sh` › refuses_public_url_without_base_path — the start stops and names the public address to set.
- **F8** `tests/image-contract.sh` › refuses_base_path_without_slash, refuses_base_path_with_space, refuses_base_path_with_dots — the start stops and names `PAPERCLIP_BASE_PATH`.
- **F9** `tests/image-contract.sh` › declares_volume_paperclip — the image declares `/paperclip` as volume.
- **F10** `tests/image-contract.sh` › runs_as_node, uid_is_not_root — the configured user is `node` and its uid is not 0.
- **F12** `tests/image-contract.sh` › declares_health_check — the health check runs `app/health.mjs`.

## Unit

`npm run test:unit` runs the Node.js test runner on the files beside the code.

- **F1** `bin/patch-upstream.test.mjs` › code upstream changed stops the build and names file and text — a changed anchor of the router, the page, the sign-in page and Better Auth, and a second patch run, stop with file, text and count.
- **F2** `bin/patch-upstream.test.mjs` › the router of the interface takes the base path as basename; the interface build writes the placeholder into the page, a runtime base path into scripts, relative URLs into stylesheets; the modulepreload link of later releases gets the placeholder; the page of the server gets the base path ahead of its URLs and the placeholder filled in; the manifest addresses its icons and its start page relative to itself — on the upstream files of release v2026.1023.0.
- **F2** `bin/patch-upstream.test.mjs` › a build below the base path passes the checks; every URL outside the base path in the built result is a finding that names its file.
- **F2** `app/configuration.test.mjs` › the base path is a path, unset or / is the root; a request below the base path loses the base path, the bare base path goes to its slash form; a root-absolute redirect gets the base path, any other stays; the page names the base path ahead of the bundle, and nothing at the root; the placeholder of the build becomes the base path, and nothing at the root.
- **F2** `app/serve.test.mjs` › below the base path the server sees the path of its own routes; the bare base path redirects to its slash form, with the query; a root-absolute redirect below the base path keeps the base path, a foreign one stays; a websocket upgrade below the base path reaches the server with the path of its routes — on a real HTTP server of node, loaded with `node --import` as the image loads it.
- **F4** `app/serve.test.mjs` › without a base path every request reaches the server as it is.
- **F5** `bin/patch-upstream.test.mjs` › Better Auth gets its base URL through authBaseUrl.
- **F5** `app/configuration.test.mjs` › the public URL ends in the base path; Better Auth gets the origin below a base path, upstream's URL at the root.
- **F6** `app/serve.test.mjs` › below the base path the server sees the path of its own routes — the root stays served next to the base path.
- **F7** `app/configuration.test.mjs` › the secret comes from its file and leaves the file variable out of the environment — a file, an empty file, a missing file, both set, the value alone, an empty file variable.
- **F7** `app/serve.test.mjs` › the Better Auth secret comes from its file, and the file variable is gone.
- **F8** `app/configuration.test.mjs` › a base path that is no path stops the start and names the variable.
- **F8** `app/serve.test.mjs` › a wrong setting stops the start with a message that names it.
- **F13** `app/configuration.test.mjs` › without OIDC_ISSUER_URL there is no sign-in through OpenID Connect and the options of upstream stay; the OpenID Connect settings: discovery below the issuer, the redirect URI below the public address, the defaults; a wrong OpenID Connect setting stops the start and names the variable; the client secret of OpenID Connect comes from its file, and the start stops without it; Better Auth gets the provider with discovery, PKCE and a verified ID token, links only from a session, keeps a closed sign-up closed, and returns errors to the sign-in page; the page names the provider of OpenID Connect in its head, escaped.
- **F13** `app/serve.test.mjs` › with OpenID Connect the start names the issuer and the redirect URI to register at the provider, and warns about an `http` issuer; a wrong setting stops the start with a message that names it — a missing public address and a missing client secret file.
- **F13** `bin/patch-upstream.test.mjs` › Better Auth gets the OpenID Connect provider before upstream creates its instance; the sign-in page offers the provider, starts it at once when told, shows its errors and links after the password — on the compiled `better-auth.js` and `Auth.tsx` of release v2026.1207.0.
- **F13** `bin/patch-upstream.test.mjs` › a build below the base path passes the checks; every URL outside the base path in the built result is a finding that names its file — a bundle without the OpenID Connect provider of the page is a finding.
- **F14** `app/configuration.test.mjs` › Better Auth gets the provider with discovery, PKCE and a verified ID token, links only from a session, keeps a closed sign-up closed, and returns errors to the sign-in page — implicit linking by email is off, the provider is trusted for the link from a session.
- **F15** `app/configuration.test.mjs` › the page names the provider of OpenID Connect in its head, escaped — the automatic redirect reaches the page as `true` or `false`.
- **F15** `bin/patch-upstream.test.mjs` › the sign-in page offers the provider, starts it at once when told, shows its errors and links after the password — the automatic start is guarded per page load and for 30 seconds in the tab.
- **F16** `bin/patch-upstream.test.mjs` › the sign-in page offers the provider, starts it at once when told, shows its errors and links after the password — the page has a message for `account_not_linked`, `email_does_not_match`, `signup_disabled` and `invalid_code`, and one for the rate limit of Better Auth (HTTP 429) with its wait.
- **F16** `tests/e2e/browser/test_oidc.py` › start_sign_in — the sign-ins of the suite exceed the rate limit of Better Auth (three per address and route within 10 seconds, for every client together in the test network); the page then shows «Too many sign-ins from this address», and the test clicks again after the wait the server names. `conftest.py` › click_past_rate_limit does the same for the password sign-in and the sign-up.
- **F13** `app/configuration.test.mjs` › Better Auth gets the provider with discovery, PKCE and a verified ID token, links only from a session, keeps a closed sign-up closed, and returns errors to the sign-in page — upstream's closed sign-up closes the sign-up through the provider.
- **F16** `app/configuration.test.mjs` › Better Auth gets the provider with discovery, PKCE and a verified ID token, links only from a session, keeps a closed sign-up closed, and returns errors to the sign-in page — the errors of the provider's return go to `/auth`.

## Workflow contract

- **F11** `tests/pipeline-contract.sh` › test_reads_built_image — no npm script named `test` or `test:*`, no pre or post script and no script they call with `npm run` builds an image, so the test step of the pipeline tests the image of its build step (regression: `npm run build` inside `test:image` built the image a second time and resolved its parent images again).
- **F11** `tests/workflow-contract.sh` of `mwaeckerlin/scratch` — the reusable workflow builds and publishes the images a repository names for `amd64` and `arm64`; this repository calls it from `.github/workflows/docker.yml`.
