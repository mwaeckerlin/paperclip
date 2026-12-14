"""Shared settings of the browser suite: addresses, readiness, the first admin,
the accounts of Authentik, the sign-in through it and its API.

The proxy and the containers are reached by their service names, which
Chromium treats as insecure origins, so the service worker API does not exist
there. Every address on localhost counts as a secure context, so the suite
forwards LOCAL_URL (localhost:8080) to the proxy and loads the page from there
where it needs the service worker. It forwards MCP_URL (localhost:3100) to
paperclip-mcp, whose public address that is.
"""
import os
import socket
import socketserver
import threading
import time
from urllib.parse import urlparse

import pytest
import requests
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

PROXY_URL = os.environ.get("PROXY_URL", "http://proxy:8080").rstrip("/")
PREFIX = os.environ.get("PREFIX", "/paperclip")
OIDC_PREFIX = os.environ.get("OIDC_PREFIX", "/sso")
ROOT_URL = os.environ.get("ROOT_URL", "http://paperclip-root:3100").rstrip("/")
SSO_URL = os.environ.get("SSO_URL", "http://paperclip-sso:3100").rstrip("/")
AUTHENTIK_URL = os.environ.get("AUTHENTIK_URL", "http://authentik:9000").rstrip("/")
# the issuer of the provider paperclip (tests/e2e/authentik/blueprints/paperclip.yaml)
ISSUER = AUTHENTIK_URL + "/application/o/paperclip/"
LOCAL_PORT = 8080
LOCAL_URL = f"http://localhost:{LOCAL_PORT}"
# paperclip-mcp, whose public address http://localhost:3100 the suite forwards
# to MCP_TARGET, as upstream offers its MCP gateway only at an https address or
# one on localhost
MCP_PORT = 3100
MCP_URL = f"http://localhost:{MCP_PORT}"
MCP_TARGET = os.environ.get("MCP_TARGET", "http://paperclip-mcp:3100").rstrip("/")
APP = PROXY_URL + PREFIX + "/"
# the instance that signs in through Authentik alone, with the roles from its groups
OIDC_APP = PROXY_URL + OIDC_PREFIX + "/"

NAME = "E2E Admin"
EMAIL = "admin@e2e.example"
PASSWORD = "e2e-password-of-the-test-stack"

# the accounts of Authentik (tests/e2e/authentik/blueprints/paperclip.yaml): one
# without groups, the first instance admin of /sso, a member of its company,
# and one in neither group; EMAIL is an account there as well, with the user
# name EMAIL_USERNAME, and a second account IMPOSTOR_USERNAME carries EMAIL too,
# so these two sign in by their user names
EMAIL_USERNAME = "e2e-admin"
IMPOSTOR_USERNAME = "impostor"
OIDC_EMAIL = "oidc-user@e2e.example"
FIRST_ADMIN_EMAIL = "first-admin@e2e.example"
FIRST_ADMIN_USERNAME = "first-admin"
MEMBER_EMAIL = "member@e2e.example"
OUTSIDER_EMAIL = "outsider@e2e.example"
AUTHENTIK_PASSWORD = os.environ["PAPERCLIP_E2E_USER_PASSWORD"]
# the API token of akadmin (AUTHENTIK_BOOTSTRAP_TOKEN of the stack)
AUTHENTIK_TOKEN = os.environ["PAPERCLIP_E2E_AUTHENTIK_TOKEN"]
# OIDC_ADMIN_GROUP and OIDC_MEMBER_GROUP of paperclip-oidc
ADMIN_GROUP = "Paperclip Admins"
MEMBER_GROUP = "Paperclip Members"
# OIDC_MEMBER_COMPANY of paperclip-oidc, which its first admin creates
COMPANY = "E2E Company"
# Authentik migrates its database at the first start and the worker applies
# the blueprints after it
STARTUP_BOUND = 900

# every root-absolute URL the rendered document names, in any element
ROOT_ABSOLUTE_URLS = """() => [...document.querySelectorAll('[src],[href],[action]')]
    .flatMap(element => ['src', 'href', 'action'].map(name => element.getAttribute(name)))
    .filter(value => value && value.startsWith('/') && !value.startsWith('//'))"""


def wait_for(url, timeout=300):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            response = requests.get(url, timeout=5)
            if response.status_code == 200 and response.json().get("status") == "ok":
                return
            last = f"status {response.status_code}: {response.text[:200]}"
        except (requests.RequestException, ValueError) as error:
            last = error
        time.sleep(2)
    raise TimeoutError(f"{url} did not report ok within {timeout}s: {last}")


def authentik_api(method, path, **arguments):
    """A call of the API of Authentik with the token of akadmin; the JSON of the
    answer, None for an answer without content."""
    response = requests.request(method, f"{AUTHENTIK_URL}/api/v3/{path}", timeout=30,
                                headers={"Authorization": f"Bearer {AUTHENTIK_TOKEN}"}, **arguments)
    assert response.ok, f"{method} {path} answered {response.status_code}: {response.text[:300]}"
    return response.json() if response.content else None


def wait_for_authentik(timeout=STARTUP_BOUND):
    """Until the issuer of the provider names itself and the flow of the
    sign-in exists: the worker applies the blueprints one after the other."""
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            discovery = requests.get(ISSUER + ".well-known/openid-configuration", timeout=10)
            flows = requests.get(f"{AUTHENTIK_URL}/api/v3/flows/instances/", params={"slug": "default-authentication-flow"},
                                 headers={"Authorization": f"Bearer {AUTHENTIK_TOKEN}"}, timeout=10)
            if discovery.status_code == 200 and discovery.json().get("issuer") == ISSUER and flows.ok and flows.json().get("results"):
                return
            last = f"discovery {discovery.status_code}, flows {flows.status_code}: {flows.text[:200]}"
        except (requests.RequestException, ValueError) as error:
            last = error
        time.sleep(2)
    raise TimeoutError(f"Authentik was not ready within {timeout}s: {last}")


def leave_group(username, group):
    """Authentik takes the user out of the group, as its administrator does."""
    [user] = authentik_api("GET", "core/users/", params={"username": username})["results"]
    [found] = authentik_api("GET", "core/groups/", params={"name": group})["results"]
    authentik_api("POST", f"core/groups/{found['pk']}/remove_user/", json={"pk": user["pk"]})
    groups = authentik_api("GET", f"core/users/{user['pk']}/")["groups"]
    assert found["pk"] not in groups, groups


def below(url, prefix=PREFIX):
    path = urlparse(url).path
    return path == prefix or path.startswith(prefix + "/")


def own(urls, origin):
    netloc = urlparse(origin).netloc
    return [url for url in urls if urlparse(url).scheme in ("http", "https", "ws", "wss") and urlparse(url).netloc == netloc]


def record(page):
    """Every request, response and websocket of the page, from now on."""
    requested, responses = [], {}
    page.on("request", lambda request: requested.append(request.url))
    page.on("response", lambda response: responses.__setitem__(response.url, response.status))
    page.on("websocket", lambda websocket: requested.append(websocket.url))
    return requested, responses


def mounted(page):
    page.wait_for_function("document.getElementById('root') && document.getElementById('root').children.length > 0", timeout=30000)


def sign_up_and_claim(page, origin, prefix):
    """On a new instance: create the first account through the page and claim
    the instance with it, as its first admin does."""
    page.goto(origin + prefix + "/")
    page.get_by_role("link", name="Sign in / Create account").click()
    page.wait_for_url(lambda url: urlparse(url).path == prefix + "/auth")
    page.get_by_role("button", name="Create one").click()
    page.fill("#name", NAME)
    page.fill("#email", EMAIL)
    page.fill("#password", PASSWORD)
    page.get_by_role("button", name="Create Account").click()
    page.get_by_role("button", name="Claim this instance").wait_for(timeout=30000)
    page.get_by_role("button", name="Claim this instance").click()
    # the admin leaves the claim page for the start of the board
    page.wait_for_url(lambda url: urlparse(url).path not in (prefix + "/", prefix + "/auth"), timeout=30000)


def click_past_rate_limit(page, button, route, on_429=None):
    """Click button and return the answer of the Better Auth route it calls.
    Better Auth allows three sign-ins per route within 10 seconds, and in the
    test network, where it finds no client address, for every client together;
    the suite signs in faster than people do. On 429 on_429 checks the page,
    and the test clicks again after the X-Retry-After of the server, at most
    three times."""
    for _ in range(4):
        with page.expect_response(lambda response: urlparse(response.url).path.endswith(route)) as answer:
            button.click()
        if answer.value.status != 429:
            return answer.value
        if on_429:
            on_429()
        page.wait_for_timeout(1000 * (int(answer.value.headers.get("x-retry-after", "10")) + 1))
    raise AssertionError(f"Better Auth refused {route} four times with 429")


def sign_in_with_password(page, email=EMAIL):
    page.fill("#email", email)
    page.fill("#password", PASSWORD)
    return click_past_rate_limit(page, page.get_by_role("button", name="Sign In", exact=True), "/api/auth/sign-in/email")


def sign_in(page, origin, prefix):
    page.goto(origin + prefix + "/auth")
    response = sign_in_with_password(page)
    assert response.ok, f"sign-in answered {response.status}: {response.text()[:300]}"
    page.wait_for_url(lambda url: not urlparse(url).path.startswith(prefix + "/auth"), timeout=30000)


def session_email(page):
    return page.evaluate("fetch('/api/auth/get-session', { credentials: 'include' }).then(r => r.json()).then(s => s && s.user && s.user.email)")


def session_user_id(page):
    return page.evaluate("fetch('/api/auth/get-session', { credentials: 'include' }).then(r => r.json()).then(s => s && s.user && s.user.id)")


def api_status(page, path):
    """The status the server answers the session of the page for a GET of path."""
    return page.evaluate("path => fetch(path, { credentials: 'include' }).then(r => r.status)", path)


def api_call(page, method, path, body=None):
    """The status, the JSON and the X-Retry-After of the rate limit the server
    answers the session of the page."""
    return page.evaluate("""([method, path, body]) => fetch(path, {
        method, credentials: 'include',
        headers: body === null ? {} : { 'Content-Type': 'application/json' },
        body: body === null ? undefined : JSON.stringify(body),
    }).then(async r => ({ status: r.status, json: await r.json().catch(() => null), retryAfter: r.headers.get('X-Retry-After') }))""", [method, path, body])


AUTHENTIK = urlparse(AUTHENTIK_URL).netloc
# the field of the identification stage of the flow of the sign-in
UID_FIELD = 'input[name="uidField"]'


def authentik_sign_in(page, uid):
    """On the sign-in of Authentik, which the sign-in through OpenID Connect
    opened: Authentik signs the account with the email address or user name uid
    in and returns to Paperclip."""
    try:
        page.wait_for_url(lambda url: urlparse(url).netloc == AUTHENTIK, timeout=30000)
    except PlaywrightTimeoutError as error:
        alerts = page.get_by_role("alert").all_inner_texts()
        raise AssertionError(f"the page did not open Authentik: it stays at {page.url}, alerts {alerts}") from error
    field = page.locator(UID_FIELD)
    try:
        # an Authentik page renders its flow with several API calls
        field.wait_for(timeout=60000)
    except PlaywrightTimeoutError:
        # an Authentik that keeps a session of this browser returns without its form
        if urlparse(page.url).netloc != AUTHENTIK:
            return
        raise
    field.fill(uid)
    field.press("Enter")
    password = page.locator('ak-stage-password input[type="password"]')
    password.wait_for(timeout=60000)
    password.fill(AUTHENTIK_PASSWORD)
    password.press("Enter")
    page.wait_for_url(lambda url: urlparse(url).netloc != AUTHENTIK, timeout=60000)


def reach_authentik(page, url, provider="Authentik"):
    """Open url without a session: the page goes to Authentik on its own. On
    the rate limit of Better Auth the page stays, names the wait and offers the
    provider button, which the test clicks after the wait."""
    page.goto(url)
    login = page.locator(UID_FIELD)
    limited = page.get_by_role("alert").filter(has_text="Too many sign-ins from this address")
    login.or_(limited).first.wait_for(timeout=60000)
    if urlparse(page.url).netloc != AUTHENTIK:
        click_past_rate_limit(page, page.get_by_role("button", name=f"Sign in with {provider}"), "/api/auth/sign-in/social",
                              lambda: limited.wait_for(timeout=30000))
        login.wait_for(timeout=60000)


def oidc_bootstrap_status():
    """bootstrap_pending while /sso has no instance admin, ready afterwards."""
    return requests.get(PROXY_URL + OIDC_PREFIX + "/api/health", timeout=10).json().get("bootstrapStatus")


def back_on_sign_in_page(code):
    """The sign-in page below /sso with the error code Better Auth returned."""
    return lambda url: urlparse(url).path == OIDC_PREFIX + "/auth" and f"error={code}" in url


def in_oidc_paperclip(url):
    """An address of Paperclip below /sso, outside the sign-in page."""
    return (urlparse(url).netloc == urlparse(PROXY_URL).netloc and below(url, OIDC_PREFIX)
            and not urlparse(url).path.startswith(OIDC_PREFIX + "/auth"))


# the headings of the page of the first admin of upstream
CLAIM_HEADINGS = ("Finish setting up this Paperclip", "This Paperclip is waiting on its first admin")


def board_loaded(page):
    """Wait until the board has mounted and shows no full-page loading state:
    the board decides between the sign-in, the page of the first admin, the
    page without access and the board itself only once its health, session and
    access are loaded, and shows that loading state until then."""
    page.wait_for_function("""() => {
        const root = document.getElementById('root');
        return root && root.children.length > 0
            && ![...document.querySelectorAll('[role=status]')].some(element => element.textContent.trim() === 'Loading…');
    }""", timeout=30000)


def assert_no_claim_page(page):
    """The board of the page, once loaded, shows no page of the first admin."""
    board_loaded(page)
    for heading in CLAIM_HEADINGS:
        assert page.get_by_role("heading", name=heading).count() == 0, heading
    assert page.get_by_role("button", name="Claim this instance").count() == 0


def oidc_session_email(page):
    """The email of the session of the page at /sso, None without a session."""
    session = api_call(page, "GET", OIDC_PREFIX + "/api/auth/get-session")["json"]
    return session and session.get("user", {}).get("email")


def board_access(page, prefix=OIDC_PREFIX):
    """Whether the session of the page is instance admin of the instance below
    prefix, /sso by default, and its companies."""
    answer = api_call(page, "GET", prefix + "/api/cli-auth/me")
    assert answer["status"] == 200, answer
    return answer["json"]


def sign_in_at(browser, url, email):
    """A new browser context that opens url, signs in at Authentik with email
    and returns; the caller closes the context."""
    context = browser.new_context()
    page = context.new_page()
    reach_authentik(page, url)
    authentik_sign_in(page, email)
    return context, page


class Forward(socketserver.BaseRequestHandler):
    """Relay one TCP connection from the local port to target, the proxy
    unless a subclass names another service."""
    target = PROXY_URL

    def handle(self):
        target = urlparse(self.target)
        with socket.create_connection((target.hostname, target.port or 80)) as upstream:
            def pump(source, sink):
                try:
                    while data := source.recv(65536):
                        sink.sendall(data)
                except OSError:
                    pass
                finally:
                    try:
                        sink.shutdown(socket.SHUT_WR)
                    except OSError:
                        pass

            back = threading.Thread(target=pump, args=(upstream, self.request), daemon=True)
            back.start()
            pump(self.request, upstream)
            back.join()


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


def relay(port, target):
    """Forward localhost:port to target in a thread of its own; the caller
    shuts the server down."""
    server = Server(("127.0.0.1", port), type("Relay", (Forward,), {"target": target}))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


@pytest.fixture(scope="session", autouse=True)
def services_ready():
    """Waits for the services of the range of tests/run-e2e.sh that
    PAPERCLIP_E2E_WAIT names, forwards localhost:8080 to /paperclip where it
    runs, and localhost:3100 to paperclip-mcp where it runs."""
    wait = os.environ["PAPERCLIP_E2E_WAIT"].split()
    for service, url in (("paperclip", PROXY_URL + PREFIX), ("paperclip-oidc", PROXY_URL + OIDC_PREFIX),
                         ("paperclip-root", ROOT_URL), ("paperclip-sso", SSO_URL)):
        if service in wait:
            wait_for(url + "/api/health")
    if "authentik" in wait:
        wait_for_authentik()
    servers = []
    if "paperclip" in wait:
        servers.append(relay(LOCAL_PORT, PROXY_URL))
        wait_for(LOCAL_URL + PREFIX + "/api/health")
    # paperclip-mcp accepts the host name of its public address alone, which
    # lies on localhost, so the suite waits for it through the relay
    if "paperclip-mcp" in wait:
        servers.append(relay(MCP_PORT, MCP_TARGET))
        wait_for(MCP_URL + "/api/health")
    yield
    for server in servers:
        server.shutdown()
        server.server_close()


@pytest.fixture(scope="session")
def admin_below_base_path(browser):
    """The first admin of the instance below the base path, with every request
    the page made on the way."""
    context = browser.new_context()
    page = context.new_page()
    requested, responses = record(page)
    sign_up_and_claim(page, PROXY_URL, PREFIX)
    page.wait_for_load_state("networkidle")
    yield {"requested": list(requested), "responses": dict(responses), "url": page.url}
    context.close()


@pytest.fixture(scope="session")
def admin_at_root(browser):
    context = browser.new_context()
    page = context.new_page()
    requested, responses = record(page)
    sign_up_and_claim(page, ROOT_URL, "")
    page.wait_for_load_state("networkidle")
    yield {"requested": list(requested), "responses": dict(responses), "url": page.url}
    context.close()
