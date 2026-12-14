"""After the administrator ran paperclip-users link for the account of the first
admin of /paperclip: its next sign-in through Authentik reaches the same user
of Paperclip, with his role. Depends on
test_base_path.py::test_first_admin_signs_up_and_claims_below_the_base_path and
on the check users_link_again_names_the_user of the range link of
tests/run-e2e.sh, which runs the link and hands in the id paperclip-users list
named for the account; the sign-in of the impostor before it left the marker.
It keeps the browser for test_oidc_session.py."""
import os
from urllib.parse import urlparse

from playwright.sync_api import Page

from conftest import APP, EMAIL, EMAIL_USERNAME, PREFIX, authentik_sign_in, board_access, reach_authentik, session_email, session_user_id

LINKED_USER_ID = os.environ["PAPERCLIP_E2E_LINKED_USER_ID"]


def test_linked_account_signs_in_through_the_provider_to_the_same_user_with_its_role(page: Page):
    assert LINKED_USER_ID, "tests/run-e2e.sh found no user with the email address in paperclip-users list"
    reach_authentik(page, APP)
    authentik_sign_in(page, EMAIL_USERNAME)
    page.wait_for_url(lambda url: urlparse(url).path.startswith(PREFIX + "/") and not urlparse(url).path.startswith(PREFIX + "/auth"),
                      timeout=30000)
    assert session_email(page) == EMAIL
    assert session_user_id(page) == LINKED_USER_ID
    # without OIDC_ADMIN_GROUP the sign-in leaves his role as it was
    assert board_access(page, PREFIX)["isInstanceAdmin"] is True
    # the browser for test_oidc_session.py
    page.context.storage_state(path="/state/linked.json")
