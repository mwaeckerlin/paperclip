"""Sign-in through OpenID Connect with Authentik as the provider, in Chromium.

Below /sso (paperclip-oidc) Paperclip signs in through Authentik alone with
the default scopes, and the groups in the ID token of Authentik decide:
"Paperclip Admins" names the instance admins, "Paperclip Members" the members
of "E2E Company". Each test names its prerequisites through the fixtures: the
fixture of the first admin requests the visits and the refusals that need the
new instance, and the fixture of the company the refusal of the member while it
does not exist, so these come first whichever test asks first.
test_oidc_demoted.py takes the admin group from the first admin and runs after
this file.

At the root (paperclip-sso) the sign-in has no groups, the provider carries
the name "Single Sign-On", and Authentik does not know the client secret of
Paperclip."""
import json
from urllib.parse import parse_qs, unquote_plus, urlparse

import pytest
from playwright.sync_api import Page

from conftest import (
    AUTHENTIK, COMPANY, FIRST_ADMIN_EMAIL, MEMBER_EMAIL, OIDC_APP, OIDC_EMAIL, OIDC_PREFIX, OUTSIDER_EMAIL, PASSWORD,
    PROXY_URL, SSO_URL, api_call, assert_no_claim_page, authentik_sign_in, back_on_sign_in_page, board_access, board_loaded, in_oidc_paperclip,
    oidc_bootstrap_status, oidc_session_email, reach_authentik, record, session_email, sign_in_at,
)

# OIDC_PROVIDER_NAME of paperclip-sso
SSO_PROVIDER = "Single Sign-On"

# an account of Paperclip that is no instance admin gets 403 here
ADMIN_ONLY = OIDC_PREFIX + "/api/admin/users"


def assert_only_the_provider(page, provider="Authentik"):
    """The sign-in page offers the provider alone: no email, no password, no
    account to create."""
    page.get_by_role("button", name=f"Sign in with {provider}").wait_for(timeout=30000)
    assert page.locator("#email").count() == 0
    assert page.locator("#password").count() == 0
    assert page.get_by_role("button", name="Create one").count() == 0
    assert page.get_by_role("button", name="Sign In", exact=True).count() == 0


@pytest.fixture(scope="session")
def new_instance_visits(browser):
    """While /sso waits for its first admin, the start page, the sign-in page
    and a deep link each open Authentik in a new browser; each visit with the
    page the sign-in asks Authentik to return to."""
    status = oidc_bootstrap_status()
    visits = []
    for path, back in (("", "/"), ("auth", "/"), ("issues?filter=open", "/issues?filter=open")):
        context = browser.new_context()
        page = context.new_page()
        with page.expect_request(lambda request: urlparse(request.url).path == OIDC_PREFIX + "/api/auth/sign-in/social") as start:
            reach_authentik(page, OIDC_APP + path)
        visits.append((path, back, json.loads(start.value.post_data)["callbackURL"]))
        context.close()
    return {"status": status, "visits": visits}


@pytest.fixture(scope="session")
def outsider_refused(browser):
    """An account of Authentik in neither group signs in below /sso, with every
    sign-in the page starts after Authentik returned."""
    context = browser.new_context()
    page = context.new_page()
    reach_authentik(page, OIDC_APP)
    started = []
    page.on("request", lambda request: started.append(request.url)
            if urlparse(request.url).path == OIDC_PREFIX + "/api/auth/sign-in/social" else None)
    authentik_sign_in(page, OUTSIDER_EMAIL)
    page.wait_for_url(back_on_sign_in_page("not_in_group"), timeout=30000)
    yield {"page": page, "started": started}
    context.close()


@pytest.fixture(scope="session")
def password_refused(browser):
    """The sign-up and the sign-in with email and password below /sso."""
    context = browser.new_context()
    page = context.new_page()
    page.goto(OIDC_APP + "api/health")
    sign_up = api_call(page, "POST", OIDC_PREFIX + "/api/auth/sign-up/email",
                       {"name": "E2E Intruder", "email": "intruder@e2e.example", "password": PASSWORD})
    sign_in = api_call(page, "POST", OIDC_PREFIX + "/api/auth/sign-in/email", {"email": FIRST_ADMIN_EMAIL, "password": PASSWORD})
    context.close()
    return {"sign_up": (sign_up["status"], (sign_up["json"] or {}).get("code")), "sign_in": (sign_in["status"], (sign_in["json"] or {}).get("code"))}


@pytest.fixture(scope="session")
def member_refused_before_company(browser):
    """A member of "Paperclip Members" signs in while "E2E Company" does not
    exist; oidc_company requests it, so the company comes after it."""
    context, page = sign_in_at(browser, OIDC_APP, MEMBER_EMAIL)
    page.wait_for_url(back_on_sign_in_page("company_not_found"), timeout=30000)
    yield page
    context.close()


@pytest.fixture(scope="session")
def oidc_admin(browser, new_instance_visits, outsider_refused, password_refused, member_refused_before_company):
    """The first instance admin of /sso: he signs in through Authentik from the
    start page of the new instance, after the visits and the refusals that need
    an instance without an admin, with every request the page made on the way
    and the users of the instance right after his sign-in."""
    context = browser.new_context()
    page = context.new_page()
    requested, _ = record(page)
    reach_authentik(page, OIDC_APP)
    authentik_sign_in(page, FIRST_ADMIN_EMAIL)
    page.wait_for_url(in_oidc_paperclip, timeout=30000)
    users = api_call(page, "GET", ADMIN_ONLY)
    yield {"page": page, "requested": requested, "users": users}
    context.close()


@pytest.fixture(scope="session")
def oidc_company(oidc_admin, member_refused_before_company):
    """The company of the members of "Paperclip Members", which the first admin
    creates after the refusal of the member while it does not exist."""
    created = api_call(oidc_admin["page"], "POST", OIDC_PREFIX + "/api/companies", {"name": COMPANY})
    assert created["status"] == 201, created
    return created["json"]["id"]


def test_visitor_goes_straight_to_the_provider_from_every_page_of_a_new_instance(new_instance_visits):
    assert new_instance_visits["status"] == "bootstrap_pending"
    for path, back, callback in new_instance_visits["visits"]:
        assert callback == back, (path, callback)


def test_account_in_neither_group_is_refused_with_a_clear_message(outsider_refused):
    page = outsider_refused["page"]
    alert = page.get_by_role("alert").filter(has_text="is in none of the groups that may use this Paperclip")
    alert.wait_for(timeout=30000)
    assert "Ask the administrator" in alert.inner_text()
    # the page and its address, which a proxy writes into its log, name no group
    for text in (alert.inner_text(), unquote_plus(page.url)):
        assert "Paperclip Admins" not in text and "Paperclip Members" not in text, text
    assert_only_the_provider(page)
    assert oidc_session_email(page) is None
    # the page stays with the error and does not open Authentik again: the page decides
    # on the automatic start when it mounts, in the render that shows the error
    assert outsider_refused["started"] == [], outsider_refused["started"]
    assert urlparse(page.url).netloc == urlparse(PROXY_URL).netloc


def test_member_is_refused_while_the_company_does_not_exist(member_refused_before_company):
    page = member_refused_before_company
    alert = page.get_by_role("alert").filter(has_text="does not exist yet")
    alert.wait_for(timeout=30000)
    # the page and its address name neither the company nor the group
    for text in (alert.inner_text(), unquote_plus(page.url)):
        assert COMPANY not in text and "Paperclip Members" not in text, text
    assert oidc_session_email(page) is None


def test_email_and_password_neither_sign_in_nor_create_an_account(password_refused):
    assert password_refused["sign_up"] == (400, "EMAIL_PASSWORD_SIGN_UP_DISABLED"), password_refused
    assert password_refused["sign_in"] == (400, "EMAIL_PASSWORD_DISABLED"), password_refused


def test_client_signs_in_with_no_id_token_of_its_own(page: Page):
    # an ID token of an earlier sign-in would give back a role the groups took
    # since; the refusal comes before Better Auth looks at the token
    page.goto(OIDC_APP + "api/health")
    for path in ("/api/auth/sign-in/social", "/api/auth/link-social"):
        # the rate limit of Better Auth counts every client of the test network together
        for _ in range(4):
            answer = api_call(page, "POST", OIDC_PREFIX + path, {"provider": "oidc", "idToken": {"token": "eyJhbGciOiJSUzI1NiJ9.e30.c2lnbmF0dXJl"}})
            if answer["status"] != 429:
                break
            page.wait_for_timeout(1000 * (int(answer["retryAfter"] or "10") + 1))
        assert (answer["status"], answer["json"]["code"]) == (403, "id_token_sign_in_refused"), (path, answer)
    assert oidc_session_email(page) is None


def test_first_sign_in_of_an_admin_group_member_lands_in_the_board_as_instance_admin(oidc_admin):
    page = oidc_admin["page"]
    assert oidc_session_email(page) == FIRST_ADMIN_EMAIL
    assert board_access(page)["isInstanceAdmin"] is True
    users = oidc_admin["users"]
    assert users["status"] == 200, users
    assert oidc_bootstrap_status() == "ready"
    assert_no_claim_page(page)
    # Authentik returned to the redirect URI below the base path
    callbacks = [url for url in oidc_admin["requested"] if urlparse(url).path == OIDC_PREFIX + "/api/auth/callback/oidc"]
    assert callbacks and all(url.startswith(PROXY_URL + OIDC_PREFIX + "/api/auth/callback/oidc?") for url in callbacks), callbacks
    # the refused sign-ins of the fixtures before his sign-in left no account
    listed = json.dumps(users["json"])
    assert OUTSIDER_EMAIL not in listed and MEMBER_EMAIL not in listed and "intruder@e2e.example" not in listed


def test_member_group_lands_in_the_company_without_the_admin_role(oidc_company, browser):
    # from a deep link of the board: after the sign-in the browser is back at the
    # issues, which the board moves below the prefix of the company
    context, page = sign_in_at(browser, OIDC_APP + "issues?filter=open", MEMBER_EMAIL)
    page.wait_for_url(lambda url: in_oidc_paperclip(url) and urlparse(url).path.endswith("/issues")
                      and urlparse(url).path != OIDC_PREFIX + "/issues"
                      and parse_qs(urlparse(url).query).get("filter") == ["open"], timeout=30000)
    assert oidc_session_email(page) == MEMBER_EMAIL
    access = board_access(page)
    assert access["isInstanceAdmin"] is False and access["companyIds"] == [oidc_company], access
    assert api_call(page, "GET", ADMIN_ONLY)["status"] == 403
    board_loaded(page)
    assert page.get_by_role("heading", name="No organization access").count() == 0
    context.close()


def test_invitation_signs_in_through_the_provider_and_returns_to_the_invitation(oidc_admin, oidc_company, browser):
    invite = api_call(oidc_admin["page"], "POST", f"{OIDC_PREFIX}/api/companies/{oidc_company}/invites", {"allowedJoinTypes": "human"})
    assert invite["status"] in (200, 201), invite
    token = invite["json"]["token"]
    context, page = sign_in_at(browser, f"{OIDC_APP}invite/{token}", MEMBER_EMAIL)
    page.wait_for_url(lambda url: urlparse(url).path == f"{OIDC_PREFIX}/invite/{token}", timeout=30000)
    assert oidc_session_email(page) == MEMBER_EMAIL
    context.close()


def test_callback_without_its_sign_in_returns_to_the_sign_in_page_with_the_code(page: Page):
    page.goto(OIDC_APP + "api/auth/callback/oidc?code=not-issued-by-authentik")
    page.wait_for_url(back_on_sign_in_page("state_not_found"), timeout=30000)
    alert = page.get_by_role("alert").filter(has_text="The sign-in through Authentik failed")
    alert.wait_for(timeout=30000)
    assert "state_not_found" in alert.inner_text()
    assert_only_the_provider(page)
    assert oidc_session_email(page) is None


def test_offline_browser_gets_a_clear_error_from_the_provider_button(page: Page):
    reach_authentik(page, OIDC_APP + "auth")
    # back on the sign-in page within half a minute, the page stays and offers the provider
    page.goto(OIDC_APP + "auth")
    button = page.get_by_role("button", name="Sign in with Authentik")
    button.wait_for(timeout=30000)
    page.context.set_offline(True)
    button.click()
    alert = page.get_by_role("alert").filter(has_text="could not start the sign-in through Authentik")
    alert.wait_for(timeout=30000)
    assert "this browser is offline" in alert.inner_text()
    page.context.set_offline(False)


def test_automatic_redirect_opens_the_provider_and_the_page_offers_only_the_provider(page: Page):
    reach_authentik(page, SSO_URL + "/auth", provider=SSO_PROVIDER)
    # back on the sign-in page within half a minute, the page shows the provider button and stays
    requested, _ = record(page)
    page.goto(SSO_URL + "/auth")
    assert_only_the_provider(page, provider=SSO_PROVIDER)
    page.wait_for_load_state("networkidle")
    assert urlparse(page.url).netloc == urlparse(SSO_URL).netloc
    assert not [url for url in requested if urlparse(url).path == "/api/auth/sign-in/social"], requested


def test_wrong_client_secret_ends_in_a_clear_error_and_no_session(page: Page):
    requested, _ = record(page)
    # the sign-ins Better Auth accepted; reach_authentik clicks again after a 429 of its rate limit
    accepted = []
    page.on("response", lambda response: accepted.append(response.url)
            if urlparse(response.url).path == "/api/auth/sign-in/social" and response.status != 429 else None)
    reach_authentik(page, SSO_URL + "/auth", provider=SSO_PROVIDER)
    authentik_sign_in(page, OIDC_EMAIL)
    page.wait_for_url(lambda url: urlparse(url).netloc == urlparse(SSO_URL).netloc and urlparse(url).path == "/auth"
                      and "error=invalid_code" in url, timeout=30000)
    alert = page.get_by_role("alert").filter(has_text=f"{SSO_PROVIDER} did not confirm the sign-in to Paperclip")
    alert.wait_for(timeout=30000)
    assert "client secret" in alert.inner_text()
    # the page stays with the error and the provider button, and does not open Authentik again
    assert_only_the_provider(page, provider=SSO_PROVIDER)
    page.wait_for_load_state("networkidle")
    assert session_email(page) is None
    assert len(accepted) == 1, accepted
    assert urlparse(page.url).netloc == urlparse(SSO_URL).netloc
    # one sign-in reached Authentik: every authorization request of Paperclip
    # carries a new PKCE code_challenge, and the authorization request Authentik
    # repeats after its sign-in carries the same one
    challenges = {challenge for url in requested if urlparse(url).netloc == AUTHENTIK
                  for challenge in parse_qs(urlparse(url).query).get("code_challenge", [])}
    assert len(challenges) == 1, requested
