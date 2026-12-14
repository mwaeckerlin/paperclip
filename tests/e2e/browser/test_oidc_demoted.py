"""The groups in the ID token of every sign-in, and the end of a session and of
the board API key of its user. The first admin of /sso signs in as a member of
"Paperclip Admins", creates a company of his own, and "E2E Company" of
"Paperclip Members" where it does not exist yet, a board API key without expiry
and an agent with its API key; then the administrator of Authentik takes him out
of "Paperclip Admins", which leaves him in "Paperclip Members".

The tests run one after the other in the range oidc of tests/run-e2e.sh, after
test_oidc.py, as they take the groups from the first admin for good. The first
makes its state itself and keeps the browser of the first admin in STATE and
the keys in KEYS; the second depends on them and on the checks
sessions_of_the_demoted_admin_end and signin_of_the_demoted_admin_ends of the
range, which end his sessions and his last sign-in in the database as
OIDC_SESSION_MAX_AGE ends them; each later test depends on the one before."""
import json
import time
from urllib.parse import urlparse

import requests

from conftest import (
    ADMIN_GROUP, COMPANY, FIRST_ADMIN_EMAIL, FIRST_ADMIN_USERNAME, MEMBER_GROUP, OIDC_APP, OIDC_PREFIX, PROXY_URL, api_call,
    assert_no_claim_page, back_on_sign_in_page, board_access, board_loaded, in_oidc_paperclip, leave_group, oidc_bootstrap_status,
    oidc_session_email, reach_authentik, authentik_sign_in, sign_in_at,
)

# the cookies of the first admin at Paperclip and at Authentik between the
# tests, on the volume browser-state of the stack
STATE = "/state/first-admin.json"
# his board API key and the API key of his agent between the tests
KEYS = "/state/first-admin-keys.json"
# OIDC_SESSION_MAX_AGE of paperclip-oidc: the default
SESSION_MAX_AGE = 8 * 3600
# the answer to a board API key whose user signed in through Authentik longer
# ago than that (boardKeySignInRefusal of app/configuration.mjs)
SIGN_IN_AGAIN = ("Paperclip accepts a board API key for 8h after the last sign-in of its user through Authentik; "
                 "sign in to Paperclip through Authentik in the browser, then the key works again")


def with_key(path, token):
    """The answer of /sso to a GET of path with the API key token, without a cookie."""
    return requests.get(PROXY_URL + OIDC_PREFIX + path, headers={"Authorization": f"Bearer {token}"}, timeout=30)


def test_admin_who_left_the_admin_group_stays_admin_until_his_session_ends(browser):
    context, page = sign_in_at(browser, OIDC_APP, FIRST_ADMIN_EMAIL)
    page.wait_for_url(in_oidc_paperclip, timeout=30000)
    signed_in = time.time()
    assert board_access(page)["isInstanceAdmin"] is True
    created = api_call(page, "POST", OIDC_PREFIX + "/api/companies", {"name": "Company of the Demoted Admin"})
    assert created["status"] == 201, created
    # a board API key a user creates for his scripts, without expiry, works with his role
    board_key = api_call(page, "POST", OIDC_PREFIX + "/api/board-api-keys", {"name": "E2E script", "expiresAt": None})
    assert board_key["status"] == 201, board_key
    assert board_key["json"]["expiresAt"] is None, board_key
    me = with_key("/api/cli-auth/me", board_key["json"]["token"])
    assert me.status_code == 200, me.text
    assert (me.json()["source"], me.json()["isInstanceAdmin"]) == ("board_key", True), me.text
    # an agent of his company with its API key, which no sign-in of his limits
    agent = api_call(page, "POST", OIDC_PREFIX + f"/api/companies/{created['json']['id']}/agents", {"name": "E2E Agent", "adapterType": "process"})
    assert agent["status"] == 201, agent
    agent_key = api_call(page, "POST", OIDC_PREFIX + f"/api/agents/{agent['json']['id']}/keys", {"name": "E2E agent key"})
    assert agent_key["status"] == 201, agent_key
    assert with_key("/api/agents/me", agent_key["json"]["token"]).json()["id"] == agent["json"]["id"]
    with open(KEYS, "w", encoding="utf-8") as keys:
        json.dump({"board": board_key["json"]["token"], "agent": agent_key["json"]["token"], "agentId": agent["json"]["id"]}, keys)
    # out of the admin group he stays in "Paperclip Members", whose sign-in
    # needs exactly one company of that name: created once, never twice
    companies = api_call(page, "GET", OIDC_PREFIX + "/api/companies")
    assert companies["status"] == 200, companies
    if not [company for company in companies["json"] if company["name"] == COMPANY]:
        member_company = api_call(page, "POST", OIDC_PREFIX + "/api/companies", {"name": COMPANY})
        assert member_company["status"] == 201, member_company
    # the session of Paperclip ends OIDC_SESSION_MAX_AGE after the sign-in
    [token] = [cookie for cookie in context.cookies(PROXY_URL) if cookie["name"].endswith("session_token")]
    assert abs(token["expires"] - (signed_in + SESSION_MAX_AGE)) < 300, token

    leave_group(FIRST_ADMIN_USERNAME, ADMIN_GROUP)
    # the groups count at a sign-in: until his session ends he stays instance
    # admin, and so does his board API key
    page.reload()
    board_loaded(page)
    assert board_access(page)["isInstanceAdmin"] is True
    assert with_key("/api/cli-auth/me", board_key["json"]["token"]).json()["isInstanceAdmin"] is True
    context.storage_state(path=STATE)
    context.close()


def test_board_key_of_the_admin_whose_sign_in_ended_is_refused_and_the_agent_key_works():
    with open(KEYS, encoding="utf-8") as keys:
        saved = json.load(keys)
    # his last sign-in through Authentik is older than OIDC_SESSION_MAX_AGE: the
    # server refuses his board API key and names the way back
    refused = with_key("/api/cli-auth/me", saved["board"])
    assert refused.status_code == 401, refused.text
    assert refused.json()["error"] == SIGN_IN_AGAIN, refused.text
    assert with_key("/api/companies", saved["board"]).status_code == 401
    # the API key of his agent stays as upstream has it
    agent = with_key("/api/agents/me", saved["agent"])
    assert agent.status_code == 200, agent.text
    assert agent.json()["id"] == saved["agentId"]


def test_admin_whose_session_ended_signs_in_again_without_a_hand_and_loses_the_role(browser):
    context = browser.new_context(storage_state=STATE)
    page = context.new_page()
    # Paperclip has no session for him any more and opens Authentik, which
    # still has his session and returns at once: the sign-in reads his groups
    # again, and nobody fills in a form
    with page.expect_request(lambda request: urlparse(request.url).path == OIDC_PREFIX + "/api/auth/callback/oidc", timeout=60000):
        page.goto(OIDC_APP)
    page.wait_for_url(in_oidc_paperclip, timeout=30000)
    assert oidc_session_email(page) == FIRST_ADMIN_EMAIL
    access = board_access(page)
    assert access["isInstanceAdmin"] is False, access
    # he stays in his companies
    companies = api_call(page, "GET", OIDC_PREFIX + "/api/companies")
    assert "Company of the Demoted Admin" in [company["name"] for company in companies["json"]], companies
    assert api_call(page, "GET", OIDC_PREFIX + "/api/admin/users")["status"] == 403
    # no instance admin is left, and the group still names them: nobody claims
    # the instance, and the answer names no group
    assert oidc_bootstrap_status() == "bootstrap_pending"
    claim = api_call(page, "POST", OIDC_PREFIX + "/api/bootstrap/claim", {})
    assert claim["status"] == 403, claim
    assert claim["json"]["error"] == "Paperclip takes its instance admins from Authentik: a member of its admin group becomes instance admin when he signs in"
    assert_no_claim_page(page)
    assert board_access(page)["isInstanceAdmin"] is False
    context.close()
    # the sign-in in the browser lets his board API key work again, with the role of that sign-in
    with open(KEYS, encoding="utf-8") as keys:
        board_key = json.load(keys)["board"]
    me = with_key("/api/cli-auth/me", board_key)
    assert me.status_code == 200, me.text
    assert me.json()["isInstanceAdmin"] is False, me.text
    assert "Company of the Demoted Admin" in [company["name"] for company in with_key("/api/companies", board_key).json()]


def test_account_taken_out_of_every_group_is_refused_at_its_next_sign_in(browser):
    leave_group(FIRST_ADMIN_USERNAME, MEMBER_GROUP)
    context = browser.new_context()
    page = context.new_page()
    reach_authentik(page, OIDC_APP)
    authentik_sign_in(page, FIRST_ADMIN_EMAIL)
    page.wait_for_url(back_on_sign_in_page("not_in_group"), timeout=30000)
    assert oidc_session_email(page) is None
    context.close()
