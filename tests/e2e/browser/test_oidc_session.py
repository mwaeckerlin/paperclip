"""The browser of the account test_oidc_linked.py signed in to /paperclip
through Authentik, kept in STATE: use does not extend its session, and
paperclip-users unlink ends it. /paperclip runs with OIDC_SESSION_MAX_AGE=30d.

The tests run in the range link of tests/run-e2e.sh, which moves the session two
days back before the first (the check use_does_not_extend_the_session compares
its expiry before and after it) and runs paperclip-users unlink before the
second."""
from urllib.parse import urlparse

from conftest import APP, EMAIL, PREFIX, board_loaded

# the cookies of test_oidc_linked.py, on the volume browser-state of the stack
STATE = "/state/linked.json"


def session_of(context):
    """The session /paperclip answers the cookies of the browser context, None without one."""
    answer = context.request.get(APP + "api/auth/get-session")
    assert answer.ok, f"get-session answered {answer.status}: {answer.text()[:300]}"
    return answer.json()


def test_page_load_of_a_session_used_two_days_after_its_sign_in_keeps_its_expiry(browser):
    context = browser.new_context(storage_state=STATE)
    page = context.new_page()
    page.goto(APP)
    page.wait_for_url(lambda url: urlparse(url).path.startswith(PREFIX + "/") and not urlparse(url).path.startswith(PREFIX + "/auth"), timeout=30000)
    board_loaded(page)
    assert session_of(context)["user"]["email"] == EMAIL
    context.close()


def test_browser_of_the_account_paperclip_users_unlink_unlinked_has_no_session(browser):
    context = browser.new_context(storage_state=STATE)
    # the cookie names a session that no longer exists: the server answers it
    # as a request without a board session
    answer = context.request.get(APP + "api/auth/get-session")
    assert answer.status == 401, f"get-session answered {answer.status}: {answer.text()[:300]}"
    assert answer.json() == {"error": "Board authentication required"}, answer.text()
    context.close()
