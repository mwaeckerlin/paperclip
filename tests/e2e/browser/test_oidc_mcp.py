"""The personal connection of an assistant to the MCP gateway of upstream,
which ends with the last sign-in of its user through Authentik, as a board API
key does. paperclip-mcp offers the gateway at the root of its public address
http://localhost:3100, which the suite forwards to it (conftest.py). The first
admin of Authentik signs in, creates a company and connects an assistant
through the device flow of the gateway, as an assistant without a browser does:
the assistant calls the gateway, and the first admin approves the code on the
page «Connect … to Paperclip» of upstream; its access token and its refresh
token work.

The tests run one after the other in the range oidc of tests/run-e2e.sh, before
test_oidc_demoted.py takes the admin group from the first admin. The first
makes its state itself and keeps the client and the tokens in TOKENS; the
second depends on them and on the check mcp_signin_of_the_first_admin_ends of
the range, which ends his last sign-in at paperclip-mcp in the database as
OIDC_SESSION_MAX_AGE ends it; the third depends on the second."""
import json
import time
from urllib.parse import urlparse

import requests
from playwright.sync_api import expect

from conftest import FIRST_ADMIN_EMAIL, MCP_URL, api_call, board_loaded, sign_in_at

# the client and the tokens of the assistant between the tests, on the volume
# browser-state of the stack
TOKENS = "/state/mcp-tokens.json"
# PUBLIC_MCP_PATH of upstream below the public address of paperclip-mcp
RESOURCE = MCP_URL + "/mcp/paperclip"
DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
# the access tokens of the gateway last 15 minutes; the second test refuses a
# token younger than ACCESS_BOUND, so its expiry cannot pass for the refusal
ACCESS_BOUND = 10 * 60


def signed_in_at_mcp(browser):
    """The first admin signs in through Authentik at paperclip-mcp; his page
    shows the board."""
    context, page = sign_in_at(browser, MCP_URL + "/", FIRST_ADMIN_EMAIL)
    page.wait_for_url(lambda url: url.startswith(MCP_URL + "/") and not urlparse(url).path.startswith("/auth"), timeout=30000)
    board_loaded(page)
    return context, page


def token(**fields):
    """The answer of the token endpoint of the gateway."""
    return requests.post(MCP_URL + "/mcp/oauth/token", data={"resource": RESOURCE, **fields}, timeout=30)


def discover(access_token):
    """The answer of the gateway to server/discover with the access token."""
    return requests.post(RESOURCE, timeout=30, headers={
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2026-07-28",
        "MCP-Method": "server/discover",
    }, json={"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
    }}})


def assert_discovered(response):
    assert response.status_code == 200, response.text
    assert "2026-07-28" in response.json()["result"]["supportedVersions"], response.text


def test_assistant_of_a_signed_in_user_connects_through_the_device_flow(browser):
    context, page = signed_in_at_mcp(browser)
    company = api_call(page, "POST", "/api/companies", {"name": "Company of the Assistant"})
    assert company["status"] == 201, company
    # the assistant registers, asks for a code, and the user approves it in the board
    client = requests.post(MCP_URL + "/mcp/oauth/register", timeout=30,
                           json={"client_name": "E2E Assistant", "grant_types": [DEVICE_GRANT, "refresh_token"]})
    assert client.status_code == 201, client.text
    client_id = client.json()["client_id"]
    device = requests.post(MCP_URL + "/mcp/oauth/device_authorization", timeout=30,
                           data={"client_id": client_id, "resource": RESOURCE, "scope": "paperclip:read offline_access"})
    assert device.status_code == 200, device.text
    user_code = device.json()["user_code"]
    assert device.json()["verification_uri_complete"] == f"{MCP_URL}/mcp-device?user_code={user_code}", device.text
    # the user opens the address the assistant shows, checks the code and
    # connects the company, the only one of his account, which the page selects
    page.goto(device.json()["verification_uri_complete"])
    page.get_by_role("heading", name="Connect E2E Assistant to Paperclip").wait_for(timeout=30000)
    assert page.locator("strong.font-mono").inner_text() == user_code
    company_choice = page.get_by_role("radio", name="Company of the Assistant")
    company_choice.wait_for(timeout=30000)
    assert company_choice.is_checked()
    connect = page.get_by_role("button", name="Connect organization")
    expect(connect).to_be_enabled(timeout=30000)
    connect.click()
    page.get_by_role("heading", name="Access approved").wait_for(timeout=30000)
    context.close()
    tokens = token(grant_type=DEVICE_GRANT, device_code=device.json()["device_code"], client_id=client_id)
    issued = time.time()
    assert tokens.status_code == 200, tokens.text
    assert tokens.json()["refresh_token"], tokens.text
    assert_discovered(discover(tokens.json()["access_token"]))
    with open(TOKENS, "w", encoding="utf-8") as saved:
        json.dump({"client": client_id, "access": tokens.json()["access_token"], "refresh": tokens.json()["refresh_token"], "issued": issued}, saved)


def test_connection_of_a_user_whose_sign_in_ended_is_refused():
    with open(TOKENS, encoding="utf-8") as saved:
        tokens = json.load(saved)
    assert time.time() - tokens["issued"] < ACCESS_BOUND, tokens["issued"]
    # his last sign-in through Authentik is older than OIDC_SESSION_MAX_AGE: the
    # gateway refuses the access token, which has not expired, and its refresh
    refused = discover(tokens["access"])
    assert refused.status_code == 401, refused.text
    assert refused.json() == {"error": "invalid_token"}, refused.text
    refresh = token(grant_type="refresh_token", refresh_token=tokens["refresh"], client_id=tokens["client"])
    assert refresh.status_code == 400, refresh.text
    assert refresh.json()["error"] == "invalid_grant", refresh.text


def test_connection_works_again_after_the_next_sign_in_of_its_user(browser):
    context, _ = signed_in_at_mcp(browser)
    context.close()
    with open(TOKENS, encoding="utf-8") as saved:
        tokens = json.load(saved)
    # the refused refresh used nothing up: after the sign-in it issues new tokens
    refresh = token(grant_type="refresh_token", refresh_token=tokens["refresh"], client_id=tokens["client"])
    assert refresh.status_code == 200, refresh.text
    assert_discovered(discover(refresh.json()["access_token"]))
