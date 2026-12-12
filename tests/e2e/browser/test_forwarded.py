"""The rate limit of Better Auth per client address: three password sign-ins
within 10 seconds, the fourth gets 429.

Below /paperclip the request passes Traefik, which keeps the X-Forwarded-For
of the test runner (tests/e2e/proxy/traefik.yml) and adds the address of the
runner, as a proxy in front of Traefik would; Paperclip trusts the private
networks by default, so the address the test names counts. paperclip-root
trusts 192.0.2.0/24 only, so the test runner is no proxy there and its forged
header counts for nothing.

Every test names addresses of its own from the documentation ranges, so no
other test shares their limit."""
import requests

from conftest import PREFIX, PROXY_URL, ROOT_URL

ATTEMPTS = 4


def sign_in(origin, path, forwarded_for):
    """A password sign-in that fails: the account does not exist."""
    return requests.post(
        origin + path + "/api/auth/sign-in/email",
        json={"email": "nobody@e2e.example", "password": "not-the-password"},
        headers={"Origin": origin, "X-Forwarded-For": forwarded_for},
        timeout=30,
    )


def until_refused(origin, path, forwarded_for):
    """The answers of up to four sign-ins, up to the first 429."""
    answers = []
    for _ in range(ATTEMPTS):
        answers.append(sign_in(origin, path, forwarded_for(len(answers))))
        if answers[-1].status_code == 429:
            break
    return answers


def statuses(answers):
    return [answer.status_code for answer in answers]


def refused_on_the_fourth(answers):
    """Three answers of the sign-in, the same refused password each time, then 429."""
    first = answers[0].status_code
    assert first != 429 and statuses(answers) == [first, first, first, 429], statuses(answers)
    return first


def test_same_client_behind_the_proxy_hits_the_limit():
    answers = until_refused(PROXY_URL, PREFIX, lambda _: "203.0.113.11")
    refused_on_the_fourth(answers)
    assert int(answers[-1].headers["X-Retry-After"]) > 0


def test_two_clients_behind_the_proxy_do_not_share_the_limit():
    refused = refused_on_the_fourth(until_refused(PROXY_URL, PREFIX, lambda _: "203.0.113.21"))
    # at once a second client behind the same proxy signs in, and Better Auth
    # answers it as it answered the first three sign-ins of the first client
    other = sign_in(PROXY_URL, PREFIX, "203.0.113.22")
    assert other.status_code == refused, (other.status_code, other.text[:300])


def test_forged_header_from_an_untrusted_address_counts_for_that_address():
    # every sign-in names another client, and every one counts for the test runner
    answers = until_refused(ROOT_URL, "", lambda attempt: f"198.51.100.{31 + attempt}")
    assert answers[-1].status_code == 429, statuses(answers)
