#!/usr/bin/env bash
# End to end: starts the built image in tests/e2e/docker-compose.yml without
# internet access and runs the browser suite in Chromium, in three ranges, each
# on a stack of its own:
#
#   password  /paperclip behind Traefik without StripPrefix and the root, with
#             email and password: base path, root, a restart on the same volume,
#             and the rate limit behind the proxy
#   oidc      /sso behind Traefik with the sign-in through Authentik alone and
#             the roles from its groups, read again at the sign-in after the
#             session ended, a board API key refused once the last sign-in of
#             its user is older than OIDC_SESSION_MAX_AGE while the agent API
#             key works, the root with the sign-in through Authentik and a
#             wrong client secret, and the root with the MCP gateway, whose
#             personal connection of an assistant ends with the last sign-in of
#             its user as well, and whose start ends a sign-in recorded under a
#             longer OIDC_SESSION_MAX_AGE
#   link      /paperclip with an account made with a password, started again
#             with the sign-in through Authentik and sessions of 30 days: the
#             sessions from before end 30 days after their creation, the
#             account is refused until paperclip-users link names it, after an
#             expired marker, for another account with its email and after
#             paperclip-users unlink, keeps its role after the link, its use
#             does not extend its session, and unlink ends its session
#
# Each range checks that the secrets of its containers are files only and
# prints its duration.
#
# Usage: tests/run-e2e.sh [password|oidc|link]   (without a range all three, one
# after the other; builds the image under test itself, from the cache of
# `npm run build`, unless E2E_IMAGE names an image that is built already)

set -uo pipefail
if [[ $# -eq 0 ]]; then
    STATUS=0
    for range in password oidc link; do
        bash "$0" "${range}" || STATUS=1
    done
    exit "${STATUS}"
fi
RANGE="$1"
case "${RANGE}" in
    password|oidc|link) ;;
    *) echo "usage: tests/run-e2e.sh [password|oidc|link]" >&2; exit 2 ;;
esac

source "$(dirname "$0")/owned.sh"
export AUTHENTIK_VERSION=""
if [[ "${RANGE}" != password ]]; then
    # the test image of Authentik is built from its newest release; without an
    # answer of GitHub the run stops
    AUTHENTIK_VERSION=$(node "$(dirname "$0")/authentik-release.mjs") || exit 1
fi
cd "$(dirname "$0")/e2e"

export PAPERCLIP_E2E_BETTER_AUTH_SECRET="e2e-better-auth-secret-of-the-test-stack"
export PAPERCLIP_E2E_OIDC_CLIENT_SECRET="e2e-oidc-client-secret-of-the-test-stack"
export PAPERCLIP_E2E_OIDC_WRONG_CLIENT_SECRET="e2e-oidc-client-secret-authentik-does-not-know"
export PAPERCLIP_E2E_USER_PASSWORD="e2e-authentik-password-of-the-test-stack"
export PAPERCLIP_E2E_AUTHENTIK_SECRET_KEY="e2e-authentik-secret-key-of-the-test-stack-0123456789"
export PAPERCLIP_E2E_AUTHENTIK_DB_PASSWORD="e2e-authentik-db-password-of-the-test-stack"
export PAPERCLIP_E2E_AUTHENTIK_TOKEN="e2e-authentik-api-token-of-the-test-stack"
COMPOSE=(docker compose -f docker-compose.yml)
FAIL=0

# every run owns its compose project, its images and its owner label, so another
# checkout or run is neither stopped nor deprived of its volumes and images
export E2E_OWNER="paperclip-e2e-${RANGE}-$$-$(date +%s)"
export COMPOSE_PROJECT_NAME="${E2E_OWNER}" E2E_PROXY_IMAGE="${E2E_OWNER}-proxy" E2E_BROWSER_IMAGE="${E2E_OWNER}-browser" E2E_APP_IMAGE="${E2E_OWNER}-app" E2E_AUTHENTIK_IMAGE="${E2E_OWNER}-authentik"

# every container of the project carries this run's owner; a failed listing and a
# container without an owner count as not owned, and the resources stay
owned() { owned_by paperclip.e2e-owner "${E2E_OWNER}"; }
stack_down() { "${COMPOSE[@]}" down -v --remove-orphans > /dev/null 2>&1; }
trap 'finish paperclip.e2e-owner "${E2E_OWNER}" "${E2E_PROXY_IMAGE}" "${E2E_BROWSER_IMAGE}" "${E2E_APP_IMAGE}" "${E2E_AUTHENTIK_IMAGE}"' EXIT
owned || exit 1

# the services of the range, the instances of Paperclip among them, and what
# the browser suite waits for before its first test (services_ready)
AUTHENTIK=(authentik-db authentik authentik-worker)
case "${RANGE}" in
    password)
        BUILD=(paperclip proxy browser)
        INSTANCES=(paperclip paperclip-root)
        SERVICES=("${INSTANCES[@]}" proxy)
        ;;
    oidc)
        BUILD=(paperclip proxy browser authentik)
        INSTANCES=(paperclip-oidc paperclip-sso paperclip-mcp)
        SERVICES=("${AUTHENTIK[@]}" "${INSTANCES[@]}" proxy)
        ;;
    link)
        BUILD=(paperclip proxy browser authentik)
        INSTANCES=(paperclip)
        SERVICES=("${AUTHENTIK[@]}" "${INSTANCES[@]}" proxy)
        ;;
esac
export PAPERCLIP_E2E_WAIT="${INSTANCES[*]}"
if [[ "${RANGE}" != password ]]; then
    PAPERCLIP_E2E_WAIT+=" authentik"
fi

# E2E_IMAGE names an image that is already built, such as the image the pipeline
# built for a test job; the range tests it under the tag of the run, and the
# cleanup removes only that tag. Without it the range builds the image.
if [[ -n "${E2E_IMAGE:-}" ]]; then
    docker tag "${E2E_IMAGE}" "${E2E_APP_IMAGE}" || exit 1
    BUILD=("${BUILD[@]:1}")
fi

wait_healthy() {
    local service="$1" id
    id=$("${COMPOSE[@]}" ps -q "${service}")
    for _ in $(seq 1 120); do
        case "$(docker inspect --format '{{.State.Health.Status}}' "${id}" 2>/dev/null)" in
            healthy) return 0 ;;
            unhealthy) break ;;
        esac
        sleep 5
    done
    echo "  FAIL  ${service}_becomes_healthy: $(docker inspect --format '{{.State.Health.Status}}' "${id}")"
    return 1
}

duration() { printf '%d:%02d' $((SECONDS / 60)) $((SECONDS % 60)); }

# a red range prints the logs of its services, Authentik server and worker
# included, and its duration
stop_with_logs() {
    local logs=("${INSTANCES[@]}" proxy)
    if [[ "${RANGE}" != password ]]; then
        logs+=(authentik authentik-worker)
    fi
    "${COMPOSE[@]}" logs --tail 120 "${logs[@]}"
    echo "==> Paperclip end to end, range ${RANGE}: red after $(duration)"
    exit 1
}

check() {
    if [[ "$2" == "$3" ]]; then
        echo "  PASS  $1"
    else
        echo "  FAIL  $1: expected «$3», got «$2»"
        FAIL=1
    fi
}

PYTEST=("${COMPOSE[@]}" run --rm browser pytest -v --tb=short -W error -p no:cacheprovider)

echo "==> Paperclip end to end, range ${RANGE}${AUTHENTIK_VERSION:+, with Authentik ${AUTHENTIK_VERSION}}"
"${COMPOSE[@]}" build "${BUILD[@]}" || exit 1
"${COMPOSE[@]}" up -d "${SERVICES[@]}" || stop_with_logs
for service in "${INSTANCES[@]}"; do
    wait_healthy "${service}" || stop_with_logs
    echo "  PASS  ${service}_becomes_healthy_without_internet"
done

# the secrets are files under /run/secrets, never values in the environment
for service in "${INSTANCES[@]}"; do
    ENV=$(docker inspect --format '{{join .Config.Env "\n"}}' "$("${COMPOSE[@]}" ps -q "${service}")")
    if grep -q -e "${PAPERCLIP_E2E_BETTER_AUTH_SECRET}" -e "${PAPERCLIP_E2E_OIDC_CLIENT_SECRET}" -e "${PAPERCLIP_E2E_OIDC_WRONG_CLIENT_SECRET}" <<< "${ENV}"; then
        echo "  FAIL  ${service}_secret_not_in_environment: a secret stands in the container environment"
        FAIL=1
    else
        echo "  PASS  ${service}_secret_not_in_environment"
    fi
done

range_password() {
    # the whole log first: grep -q stops at the first line, the logs command then
    # dies on a closed pipe, and pipefail would count the match as a failure
    LOG=$("${COMPOSE[@]}" logs paperclip)
    if grep -q "paperclip: serving below /paperclip/" <<< "${LOG}"; then
        echo "  PASS  serves_below_the_base_path"
    else
        echo "  FAIL  serves_below_the_base_path: the start did not report the base path"
        FAIL=1
    fi

    # the health check and the agents inside the container address it on
    # localhost:3100 at the root, the base path does not move them; a request with
    # a foreign hostname gets Paperclip's 403 for hosts it does not allow
    for path in /api/health /paperclip/api/health; do
        HEALTH=$("${COMPOSE[@]}" exec -T paperclip node -e \
            "fetch('http://localhost:3100${path}').then(async r => console.log(r.status, await r.text()))" 2>&1)
        if [[ "${HEALTH}" == 200* ]] && grep -q '"status":"ok"' <<< "${HEALTH}"; then
            echo "  PASS  served_inside_the_container_at_${path}"
        else
            echo "  FAIL  served_inside_the_container_at_${path}: ${HEALTH}"
            FAIL=1
        fi
    done

    "${PYTEST[@]}" test_base_path.py test_root.py || FAIL=1
    # test_restart.py depends on the first admin of test_base_path.py: a new
    # container on the same volume /paperclip knows his account
    "${COMPOSE[@]}" up -d --force-recreate paperclip || stop_with_logs
    wait_healthy paperclip || stop_with_logs
    # test_forwarded.py runs last, as it uses up the sign-ins of the test runner at paperclip-root
    "${PYTEST[@]}" test_restart.py test_forwarded.py || FAIL=1
}

range_oidc() {
    # the redirect URI the administrator registers at the provider, and the groups
    OIDC_LOG=$("${COMPOSE[@]}" logs paperclip-oidc)
    for line in \
        "paperclip: sign-in through OpenID Connect at http://authentik:9000/application/o/paperclip/, redirect URI http://proxy:8080/sso/api/auth/callback/oidc" \
        "paperclip: instance admins are the members of Paperclip Admins" \
        "paperclip: the members of Paperclip Members join the company E2E Company"; do
        if grep -q -F "${line}" <<< "${OIDC_LOG}"; then
            echo "  PASS  names_${line// /_}"
        else
            echo "  FAIL  names_${line// /_}: the start of paperclip-oidc did not write it"
            FAIL=1
        fi
    done

    "${PYTEST[@]}" test_oidc.py || FAIL=1
    # test_oidc_mcp.py signs the first admin in at paperclip-mcp, while he is a
    # member of the admin group, and connects an assistant to its MCP gateway;
    # his last sign-in there then ends, as OIDC_SESSION_MAX_AGE ends it, and the
    # later tests use the tokens of the assistant again
    "${PYTEST[@]}" test_oidc_mcp.py::test_assistant_of_a_signed_in_user_connects_through_the_device_flow || FAIL=1
    check mcp_signin_of_the_first_admin_ends "$(expire paperclip-mcp signin first-admin@e2e.example 2>&1)" "signin expired: 1"
    "${PYTEST[@]}" test_oidc_mcp.py::test_connection_of_a_user_whose_sign_in_ended_is_refused \
        test_oidc_mcp.py::test_connection_works_again_after_the_next_sign_in_of_its_user || FAIL=1
    # his sessions and his sign-in at paperclip-mcp as if recorded under an
    # OIDC_SESSION_MAX_AGE of 30 days: the next start ends them 8h, the
    # default, after their creation, and writes the log line once it has
    check mcp_signin_recorded_under_a_longer_max_age \
        "$(grep -c -E '^sessions and signin moved: [1-9][0-9]*/1$' <<< "$(expire paperclip-mcp longer first-admin@e2e.example 30 2>&1)")" 1
    "${COMPOSE[@]}" up -d --force-recreate paperclip-mcp || stop_with_logs
    wait_healthy paperclip-mcp || stop_with_logs
    # the start limits them while the server starts and writes the log line
    # after it; the wait is bounded at 60 seconds for a loaded machine
    for _ in $(seq 1 30); do
        grep -q -E 'paperclip: [1-9][0-9]* sessions from before this start end 8h after their sign-in \(OIDC_SESSION_MAX_AGE\)' <<< "$("${COMPOSE[@]}" logs paperclip-mcp 2>&1)" && break
        sleep 2
    done
    # every session of his runs 8h from its creation, and one at least runs
    SHOWN=$(expire paperclip-mcp show first-admin@e2e.example 2>&1)
    check mcp_start_ends_the_sessions_after_the_max_age "$([[ -n "${SHOWN}" ]] && grep -c -v ' lasts 28800$' <<< "${SHOWN}")" 0
    check mcp_start_ends_the_signin_after_the_max_age "$(expire paperclip-mcp signins first-admin@e2e.example 2>&1)" "signin lasts 28800"
    # test_oidc_demoted.py signs in the first admin of test_oidc.py, makes its
    # own companies, a board API key without expiry and an agent with its API
    # key, and takes the groups from him for good; it runs after the tests that
    # sign him in as instance admin. Its first test keeps his browser and the
    # keys; his sessions and the sign-in his board API key needs then end, as
    # OIDC_SESSION_MAX_AGE ends them, and the later tests use the browser and
    # the keys again
    "${PYTEST[@]}" "test_oidc_demoted.py::test_admin_who_left_the_admin_group_stays_admin_until_his_session_ends" || FAIL=1
    check sessions_of_the_demoted_admin_end "$(grep -c '^sessions expired: [1-9]' <<< "$(expire paperclip-oidc sessions first-admin@e2e.example 2>&1)")" 1
    check signin_of_the_demoted_admin_ends "$(expire paperclip-oidc signin first-admin@e2e.example 2>&1)" "signin expired: 1"
    "${PYTEST[@]}" "test_oidc_demoted.py::test_board_key_of_the_admin_whose_sign_in_ended_is_refused_and_the_agent_key_works" \
        "test_oidc_demoted.py::test_admin_whose_session_ended_signs_in_again_without_a_hand_and_loses_the_role" \
        "test_oidc_demoted.py::test_account_taken_out_of_every_group_is_refused_at_its_next_sign_in" || FAIL=1
}

# what a time limit ends in production, ended at once for the test, and the
# sessions of a user moved back $4 days or shown, in the Paperclip container $1
# (tests/e2e/expire.mjs names the modes of $2)
expire() {
    "${COMPOSE[@]}" exec -T -e E2E_EXPIRE="$2" -e E2E_EMAIL="$3" -e E2E_DAYS="${4:-}" "$1" node --input-type=module < expire.mjs
}

# paperclip-users list: the line of a user, whose columns are id, email, oidc,
# instance_admin and companies
users_line() {
    local listing
    listing=$("${COMPOSE[@]}" exec -T paperclip paperclip-users list 2>&1) || { echo "paperclip-users list failed: ${listing}" >&2; return 1; }
    awk -F '\t' -v email="$1" '$2 == email' <<< "${listing}"
}

range_link() {
    # the account made with a password: test_oidc_unlinked.py and
    # test_oidc_linked.py depend on the first admin of /paperclip, whom this
    # test of test_base_path.py signs up
    "${PYTEST[@]}" "test_base_path.py::test_first_admin_signs_up_and_claims_below_the_base_path" || { FAIL=1; return; }

    # the sessions of the sign-up with a password, which upstream gave 7 days,
    # as if created 29 days ago
    check sessions_from_before_the_upgrade_moved_back "$(grep -c '^sessions moved back: [1-9]' <<< "$(expire paperclip created admin@e2e.example 29 2>&1)")" 1

    # /paperclip with the sign-in through Authentik and sessions of 30 days at
    # most: the account is linked to no account of Authentik
    PAPERCLIP_E2E_OIDC_ISSUER=http://authentik:9000/application/o/paperclip/ PAPERCLIP_E2E_OIDC_SESSION_MAX_AGE=30d \
        "${COMPOSE[@]}" up -d --force-recreate paperclip || stop_with_logs
    wait_healthy paperclip || stop_with_logs
    UNLINKED=(test_oidc_unlinked.py::test_existing_account_without_a_link_gets_no_session_and_is_sent_to_the_administrator)
    "${PYTEST[@]}" "${UNLINKED[@]}" || FAIL=1
    # the start ended the sessions from before it 30 days after their creation
    check start_names_the_sessions_from_before_it \
        "$(grep -c -E 'paperclip: [1-9][0-9]* sessions from before this start end 30d after their sign-in \(OIDC_SESSION_MAX_AGE\)' <<< "$("${COMPOSE[@]}" logs paperclip 2>&1)")" 1
    # every session of the account lasts 30 days from its creation, and one at least runs
    SHOWN=$(expire paperclip show admin@e2e.example 2>&1)
    if [[ -n "${SHOWN}" ]] && ! grep -q -v ' lasts 2592000$' <<< "${SHOWN}"; then
        echo "  PASS  sessions_from_before_the_upgrade_last_the_max_age"
    else
        echo "  FAIL  sessions_from_before_the_upgrade_last_the_max_age: expected lines «expires <time> lasts 2592000», got «${SHOWN}»"
        FAIL=1
    fi

    # the administrator lists the users and links the account
    BEFORE=$(users_line admin@e2e.example)
    IFS=$'\t' read -r USER_ID _ BEFORE_OIDC BEFORE_ADMIN BEFORE_COMPANIES <<< "${BEFORE}"
    check users_lists_the_password_account_without_a_link "${BEFORE_OIDC}/${BEFORE_ADMIN}" "no/yes"
    LINKED=$("${COMPOSE[@]}" exec -T paperclip paperclip-users link admin@e2e.example e2e-admin 2>&1)
    check users_link_names_the_user "$(grep -c -F "of the account e2e-admin with admin@e2e.example until" <<< "${LINKED}")/$(grep -c -F "links that account to the Paperclip user ${USER_ID}" <<< "${LINKED}")" "1/1"
    # an expired marker links nothing, and the sign-in uses it up
    check users_marker_expires "$(expire paperclip markers admin@e2e.example 2>&1)" "markers expired: 1"
    "${PYTEST[@]}" "${UNLINKED[@]}" || FAIL=1

    # linked again: another account of Authentik with the same email address
    # gets no session and leaves the marker, and the account the marker names
    # signs in to the same user, with his role and his companies
    LINKED=$("${COMPOSE[@]}" exec -T paperclip paperclip-users link admin@e2e.example e2e-admin 2>&1)
    check users_link_again_names_the_user "$(grep -c -F "links that account to the Paperclip user ${USER_ID}" <<< "${LINKED}")" 1
    "${PYTEST[@]}" test_oidc_unlinked.py::test_other_account_with_the_same_email_gets_no_session_and_leaves_the_link || FAIL=1
    # test_oidc_linked.py depends on this link and on the id paperclip-users list named
    PAPERCLIP_E2E_LINKED_USER_ID="${USER_ID}" "${PYTEST[@]}" test_oidc_linked.py || FAIL=1
    # use does not extend a session: the session of test_oidc_linked.py, moved
    # two days back, keeps its expiry when its browser loads a page, where
    # upstream would extend it by 30 days
    AGED=$(expire paperclip aged admin@e2e.example 2 2>&1)
    check aged_session_lasts_the_max_age "$(grep -c ' lasts 2592000$' <<< "${AGED}")" 1
    "${PYTEST[@]}" test_oidc_session.py::test_page_load_of_a_session_used_two_days_after_its_sign_in_keeps_its_expiry || FAIL=1
    check use_does_not_extend_the_session "$(expire paperclip show admin@e2e.example 2>&1)" "${AGED}"
    # the other account of the same email address, now that a provider account
    # is linked to the user: no session, and the page and the log name unlink
    # before link
    "${PYTEST[@]}" test_oidc_unlinked.py::test_other_account_of_a_linked_user_gets_no_session_and_is_sent_to_unlink_and_link || FAIL=1
    check refusal_of_a_linked_user_names_unlink \
        "$(grep -c -F "whom another account of Authentik is linked to; to link this account to him, the administrator runs: paperclip-users unlink <email>, then paperclip-users link <email> <user name>" <<< "$("${COMPOSE[@]}" logs paperclip 2>&1)")" 1
    check users_lists_the_linked_account_with_its_role_and_companies "$(users_line admin@e2e.example)" "${USER_ID}"$'\t'"admin@e2e.example"$'\t'"yes"$'\t'"${BEFORE_ADMIN}"$'\t'"${BEFORE_COMPANIES}"
    check users_link_of_a_linked_account_changes_nothing \
        "$("${COMPOSE[@]}" exec -T paperclip paperclip-users link admin@e2e.example e2e-admin 2>&1)" \
        "paperclip-users: admin@e2e.example (${USER_ID}) is linked to Authentik already; nothing changed; paperclip-users unlink admin@e2e.example removes the link"

    # unlink: the browser of the account that was linked has no session, and
    # the account of Authentik gets none again until link names one
    check users_unlink_removes_the_link \
        "$("${COMPOSE[@]}" exec -T paperclip paperclip-users unlink admin@e2e.example 2>&1)" \
        "paperclip-users: admin@e2e.example (${USER_ID}) is linked to Authentik no more and signed out; paperclip-users link names the account of his next sign-in"
    "${PYTEST[@]}" test_oidc_session.py::test_browser_of_the_account_paperclip_users_unlink_unlinked_has_no_session || FAIL=1
    check users_lists_the_unlinked_account_with_its_role_and_companies "$(users_line admin@e2e.example)" "${USER_ID}"$'\t'"admin@e2e.example"$'\t'"no"$'\t'"${BEFORE_ADMIN}"$'\t'"${BEFORE_COMPANIES}"
    "${PYTEST[@]}" "${UNLINKED[@]}" || FAIL=1
    check users_link_refuses_an_unknown_email \
        "$("${COMPOSE[@]}" exec -T paperclip paperclip-users link nobody@e2e.example nobody 2>&1; echo "exit $?")" \
        "paperclip-users: Paperclip has no user with the email address nobody@e2e.example"$'\n'"exit 1"
}

"range_${RANGE}"

if [[ ${FAIL} -ne 0 ]]; then
    stop_with_logs
fi
echo "==> Paperclip end to end, range ${RANGE}: green in $(duration)"
