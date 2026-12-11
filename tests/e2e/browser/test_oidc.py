"""Sign-in through OpenID Connect with dex as the provider, in Chromium: below
/paperclip with the provider button, and at the root (paperclip-sso) with the
automatic redirect and a client secret dex does not know."""
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import Page

from conftest import (
    APP, DEX_URL, EMAIL, OIDC_EMAIL, PASSWORD, PREFIX, PROXY_URL, SECOND_EMAIL, SSO_URL,
    api_status, below, dex_sign_in, record, session_email, session_user_id,
)

# an account of Paperclip that is no instance admin gets 403 here
ADMIN_ONLY = "/api/admin/users"


def open_sign_in_page(page, url):
    page.goto(url)
    page.get_by_role("heading", name="Sign in to Paperclip").wait_for(timeout=30000)


def in_paperclip(url):
    """An address of Paperclip below the base path, outside the sign-in page."""
    return urlparse(url).netloc == urlparse(PROXY_URL).netloc and below(url) and not urlparse(url).path.startswith(PREFIX + "/auth")


def start_sign_in(page, provider="Authentik"):
    """Click the provider button. Better Auth allows three sign-ins per address
    and route within 10 seconds, and the suite signs in faster than a person:
    on its 429 the page names the wait, and the test clicks again after the
    X-Retry-After of the server, at most three times."""
    for _ in range(4):
        with page.expect_response(lambda response: urlparse(response.url).path.endswith("/api/auth/sign-in/social")) as answer:
            page.get_by_role("button", name=f"Sign in with {provider}").click()
        if answer.value.status != 429:
            return
        page.get_by_role("alert").filter(has_text="Too many sign-ins from this address").wait_for(timeout=30000)
        page.wait_for_timeout(1000 * (int(answer.value.headers.get("x-retry-after", "10")) + 1))
    raise AssertionError("Better Auth refused the sign-in four times with 429")


def sign_in_through_dex(page, email, provider="Authentik"):
    open_sign_in_page(page, APP + "auth")
    start_sign_in(page, provider)
    dex_sign_in(page, email)


def test_sign_in_page_offers_the_provider_beside_email_and_password(page: Page):
    open_sign_in_page(page, APP + "auth")
    assert page.get_by_role("button", name="Sign in with Authentik").is_visible()
    assert page.locator("#email").is_visible()
    assert page.locator("#password").is_visible()
    assert page.get_by_role("button", name="Sign In", exact=True).is_visible()


def test_sign_in_through_the_provider_creates_an_account_and_a_session(admin_below_base_path, page: Page):
    requested, _ = record(page)
    sign_in_through_dex(page, OIDC_EMAIL)
    page.wait_for_url(in_paperclip, timeout=30000)
    assert session_email(page) == OIDC_EMAIL
    # a new account, without the instance admin role of the first admin
    assert api_status(page, ADMIN_ONLY) == 403
    # dex returned to the redirect URI below the base path
    callbacks = [url for url in requested if urlparse(url).path == PREFIX + "/api/auth/callback/oidc"]
    assert callbacks and all(url.startswith(PROXY_URL + PREFIX + "/api/auth/callback/oidc?") for url in callbacks), callbacks


def test_existing_account_is_linked_after_its_password_once_and_keeps_its_role(admin_below_base_path, browser):
    context = browser.new_context()
    page = context.new_page()
    # dex names the email of the first admin: no session, the page asks for the password once
    sign_in_through_dex(page, EMAIL)
    page.wait_for_url(lambda url: urlparse(url).path == PREFIX + "/auth" and "error=account_not_linked" in url, timeout=30000)
    alert = page.get_by_role("alert").filter(has_text="exists already")
    alert.wait_for(timeout=30000)
    assert "Sign in with its email and password once" in alert.inner_text()
    assert page.get_by_role("button", name="Sign in with Authentik").count() == 0
    assert session_email(page) is None
    # the password signs in, and the page links the account at dex
    page.fill("#email", EMAIL)
    page.fill("#password", PASSWORD)
    page.get_by_role("button", name="Sign In", exact=True).click()
    dex_sign_in(page, EMAIL)
    page.wait_for_url(in_paperclip, timeout=30000)
    admin = session_user_id(page)
    assert admin and api_status(page, ADMIN_ONLY) == 200
    context.close()

    # from now on dex alone signs in to the same account, with its role
    context = browser.new_context()
    page = context.new_page()
    sign_in_through_dex(page, EMAIL)
    page.wait_for_url(in_paperclip, timeout=30000)
    assert session_email(page) == EMAIL
    assert session_user_id(page) == admin
    assert api_status(page, ADMIN_ONLY) == 200
    context.close()


def test_link_to_an_account_of_another_email_links_nothing_and_keeps_the_password_session(admin_below_base_path, browser):
    # a second account of Paperclip, with a password, whose email dex knows too
    context = browser.new_context()
    page = context.new_page()
    open_sign_in_page(page, APP + "auth")
    page.get_by_role("button", name="Create one").click()
    page.fill("#name", "E2E Second")
    page.fill("#email", SECOND_EMAIL)
    page.fill("#password", PASSWORD)
    page.get_by_role("button", name="Create Account").click()
    page.wait_for_url(in_paperclip, timeout=30000)
    context.close()

    context = browser.new_context()
    page = context.new_page()
    sign_in_through_dex(page, SECOND_EMAIL)
    page.wait_for_url(lambda url: "error=account_not_linked" in url, timeout=30000)
    page.get_by_role("alert").filter(has_text="exists already").wait_for(timeout=30000)
    # the password of another account: Paperclip signs it in and dex names the second email
    page.fill("#email", EMAIL)
    page.fill("#password", PASSWORD)
    page.get_by_role("button", name="Sign In", exact=True).click()
    dex_sign_in(page, SECOND_EMAIL)
    page.wait_for_url(lambda url: urlparse(url).path == PREFIX + "/auth" and "error=email_does_not_match" in url, timeout=30000)
    alert = page.get_by_role("alert").filter(has_text="linked nothing")
    alert.wait_for(timeout=30000)
    assert "has another email address than the Paperclip account you signed in with" in alert.inner_text()
    page.get_by_role("button", name="Continue to Paperclip").click()
    page.wait_for_url(in_paperclip, timeout=30000)
    assert session_email(page) == EMAIL
    context.close()

    # the second email stays unlinked
    context = browser.new_context()
    page = context.new_page()
    sign_in_through_dex(page, SECOND_EMAIL)
    page.wait_for_url(lambda url: urlparse(url).path == PREFIX + "/auth" and "error=account_not_linked" in url, timeout=30000)
    assert session_email(page) is None
    context.close()


def test_callback_without_its_sign_in_returns_to_the_sign_in_page_with_the_code(page: Page):
    page.goto(APP + "api/auth/callback/oidc?code=not-issued-by-dex")
    page.wait_for_url(lambda url: urlparse(url).path == PREFIX + "/auth", timeout=30000)
    alert = page.get_by_role("alert").filter(has_text="The sign-in through Authentik failed")
    alert.wait_for(timeout=30000)
    assert "state_not_found" in alert.inner_text()
    assert session_email(page) is None


def test_offline_browser_gets_a_clear_error_from_the_provider_button(page: Page):
    open_sign_in_page(page, APP + "auth")
    page.context.set_offline(True)
    page.get_by_role("button", name="Sign in with Authentik").click()
    alert = page.get_by_role("alert").filter(has_text="could not start the sign-in through Authentik")
    alert.wait_for(timeout=30000)
    assert "this browser is offline" in alert.inner_text()
    page.context.set_offline(False)


def test_automatic_redirect_opens_the_provider_from_the_sign_in_page(page: Page):
    page.goto(SSO_URL + "/auth")
    page.wait_for_url(lambda url: urlparse(url).netloc == urlparse(DEX_URL).netloc, timeout=30000)
    page.locator("#login").wait_for(timeout=30000)
    # back on the sign-in page within half a minute, the page shows its form and stays
    requested, _ = record(page)
    page.goto(SSO_URL + "/auth")
    page.get_by_role("button", name="Sign in with Dex").wait_for(timeout=30000)
    page.wait_for_load_state("networkidle")
    assert page.locator("#email").is_visible()
    assert urlparse(page.url).netloc == urlparse(SSO_URL).netloc
    assert not [url for url in requested if urlparse(url).path == "/api/auth/sign-in/social"], requested


def test_wrong_client_secret_ends_in_a_clear_error_and_no_session(page: Page):
    requested, _ = record(page)
    page.goto(SSO_URL + "/auth")
    dex_sign_in(page, OIDC_EMAIL)
    page.wait_for_url(lambda url: urlparse(url).netloc == urlparse(SSO_URL).netloc and urlparse(url).path == "/auth"
                      and "error=invalid_code" in url, timeout=30000)
    alert = page.get_by_role("alert").filter(has_text="Dex did not confirm the sign-in to Paperclip")
    alert.wait_for(timeout=30000)
    assert "client secret" in alert.inner_text()
    # the page stays with the error and its form, and does not open dex again
    page.locator("#email").wait_for(timeout=30000)
    page.wait_for_load_state("networkidle")
    assert session_email(page) is None
    assert len([url for url in requested if urlparse(url).path == "/api/auth/sign-in/social"]) == 1
    assert urlparse(page.url).netloc == urlparse(SSO_URL).netloc
    # one sign-in reached dex: every authorization request of Paperclip carries a
    # new state, and the forwards of dex to its login form repeat it or carry none
    states = {state for url in requested if urlparse(url).netloc == urlparse(DEX_URL).netloc
              for state in parse_qs(urlparse(url).query).get("state", [])}
    assert len(states) == 1, requested
