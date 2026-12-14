"""After the sign-in through Authentik was switched on below /paperclip: the
account of its first admin, created with email and password, is linked to no
account of Authentik, and a sign-in with its email address gets no session
until paperclip-users link names the account of Authentik. Depends on
test_base_path.py::test_first_admin_signs_up_and_claims_below_the_base_path,
which signs that admin up; the range link of tests/run-e2e.sh runs it first and
then starts /paperclip again with PAPERCLIP_E2E_OIDC_ISSUER.

The range runs test_existing_account_without_a_link_gets_no_session_and_is_sent_to_the_administrator
without a marker of paperclip-users link, with an expired marker and after
paperclip-users unlink, and
test_other_account_with_the_same_email_gets_no_session_and_leaves_the_link
while a marker names the account e2e-admin, and
test_other_account_of_a_linked_user_gets_no_session_and_is_sent_to_unlink_and_link
once e2e-admin is linked; each state comes from the range."""
from urllib.parse import quote, urlparse

from playwright.sync_api import Page

from conftest import APP, EMAIL, EMAIL_USERNAME, IMPOSTOR_USERNAME, PREFIX, PROXY_URL, authentik_sign_in, reach_authentik, session_email


NOT_LINKED = ("account_not_linked", "exists already and is not linked to this Authentik account",
              "Ask the administrator to link it with the command paperclip-users link in the Paperclip container, "
              "and tell him your email address and your Authentik user name")
LINKED_TO_ANOTHER = ("other_account_linked", "exists already and is linked to another Authentik account",
                     "Ask the administrator to remove that link with the command paperclip-users unlink and then to link "
                     "your account with the command paperclip-users link in the Paperclip container, "
                     "and tell him your email address and your Authentik user name")


def assert_refused_without_link(page, username, refusal=NOT_LINKED):
    """The account of Authentik with this user name and the email address of the
    first admin signs in below /paperclip and is refused with the code, the
    message and the commands of the administrator of refusal."""
    code, message, commands = refusal
    reach_authentik(page, APP)
    # every sign-in the page starts after Authentik returned
    started = []
    page.on("request", lambda request: started.append(request.url)
            if urlparse(request.url).path == PREFIX + "/api/auth/sign-in/social" else None)
    authentik_sign_in(page, username)
    page.wait_for_url(lambda url: urlparse(url).path == PREFIX + "/auth" and f"error={code}" in url, timeout=30000)
    alert = page.get_by_role("alert").filter(has_text=message)
    alert.wait_for(timeout=30000)
    # the message names the commands of the administrator and what he needs from the user
    assert commands in alert.inner_text()
    # the address of the page, which a proxy writes into its log, names neither the email address nor the user name
    for name in (EMAIL, quote(EMAIL, safe=""), username):
        assert name not in page.url, page.url
    # no password links the account: the page offers the provider alone
    page.get_by_role("button", name="Sign in with Authentik").wait_for(timeout=30000)
    assert page.locator("#email").count() == 0
    assert page.locator("#password").count() == 0
    assert session_email(page) is None
    # the page decides on the automatic start when it mounts, in the render that shows the error
    assert started == [], started
    assert urlparse(page.url).netloc == urlparse(PROXY_URL).netloc


def test_existing_account_without_a_link_gets_no_session_and_is_sent_to_the_administrator(page: Page):
    assert_refused_without_link(page, EMAIL_USERNAME)


def test_other_account_with_the_same_email_gets_no_session_and_leaves_the_link(page: Page):
    # the marker names e2e-admin; test_oidc_linked.py shows that it stays
    assert_refused_without_link(page, IMPOSTOR_USERNAME)


def test_other_account_of_a_linked_user_gets_no_session_and_is_sent_to_unlink_and_link(page: Page):
    # e2e-admin is linked to the user: impostor is another account of Authentik
    assert_refused_without_link(page, IMPOSTOR_USERNAME, LINKED_TO_ANOTHER)
