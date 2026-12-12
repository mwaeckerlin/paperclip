#!/usr/bin/env bash
# End to end: starts the built image in tests/e2e/docker-compose.yml without
# internet access, once below the base path /paperclip behind Traefik without
# StripPrefix and with dex as OpenID Connect provider, once at the root, and
# once at the root with the automatic redirect to dex and a wrong client
# secret; checks that the secrets reach the containers as files only, and runs
# the browser suite in Chromium.
#
# Usage: tests/run-e2e.sh   (builds the image under test itself, from the cache of `npm run build`)

set -uo pipefail
source "$(dirname "$0")/owned.sh"
cd "$(dirname "$0")/e2e"

export PAPERCLIP_E2E_BETTER_AUTH_SECRET="e2e-better-auth-secret-of-the-test-stack"
export PAPERCLIP_E2E_OIDC_CLIENT_SECRET="e2e-oidc-client-secret-of-the-test-stack"
export PAPERCLIP_E2E_OIDC_WRONG_CLIENT_SECRET="e2e-oidc-client-secret-dex-does-not-know"
COMPOSE=(docker compose -f docker-compose.yml)
FAIL=0

# every run owns its compose project, its images and its owner label, so another
# checkout or run is neither stopped nor deprived of its volumes and images
export E2E_OWNER="paperclip-e2e-$$-$(date +%s)"
export COMPOSE_PROJECT_NAME="${E2E_OWNER}" E2E_PROXY_IMAGE="${E2E_OWNER}-proxy" E2E_BROWSER_IMAGE="${E2E_OWNER}-browser" E2E_APP_IMAGE="${E2E_OWNER}-app" E2E_DEX_IMAGE="${E2E_OWNER}-dex"

# every container of the project carries this run's owner; a failed listing and a
# container without an owner count as not owned, and the resources stay
owned() { owned_by paperclip.e2e-owner "${E2E_OWNER}"; }
stack_down() { "${COMPOSE[@]}" down -v --remove-orphans > /dev/null 2>&1; }
trap 'finish paperclip.e2e-owner "${E2E_OWNER}" "${E2E_PROXY_IMAGE}" "${E2E_BROWSER_IMAGE}" "${E2E_APP_IMAGE}" "${E2E_DEX_IMAGE}"' EXIT
owned || exit 1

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
    "${COMPOSE[@]}" logs --tail 120 "${service}"
    return 1
}

echo "==> Paperclip end to end"
"${COMPOSE[@]}" build paperclip proxy browser dex || exit 1
"${COMPOSE[@]}" up -d dex paperclip paperclip-root paperclip-sso proxy || exit 1
for service in paperclip paperclip-root paperclip-sso; do
    wait_healthy "${service}" || exit 1
    echo "  PASS  ${service}_becomes_healthy_without_internet"
done

# the whole log first: grep -q stops at the first line, the logs command then
# dies on a closed pipe, and pipefail would count the match as a failure
LOG=$("${COMPOSE[@]}" logs paperclip)
if grep -q "paperclip: serving below /paperclip/" <<< "${LOG}"; then
    echo "  PASS  serves_below_the_base_path"
else
    echo "  FAIL  serves_below_the_base_path: the start did not report the base path"
    FAIL=1
fi

# the redirect URI the administrator registers at the provider
if grep -q "paperclip: sign-in through OpenID Connect at http://dex:5556/dex, redirect URI http://proxy:8080/paperclip/api/auth/callback/oidc" <<< "${LOG}"; then
    echo "  PASS  names_the_redirect_uri_of_openid_connect"
else
    echo "  FAIL  names_the_redirect_uri_of_openid_connect: the start did not name the redirect URI"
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

# the secrets are files under /run/secrets, never values in the environment
for service in paperclip paperclip-root paperclip-sso; do
    ENV=$(docker inspect --format '{{join .Config.Env "\n"}}' "$("${COMPOSE[@]}" ps -q "${service}")")
    if grep -q -e "${PAPERCLIP_E2E_BETTER_AUTH_SECRET}" -e "${PAPERCLIP_E2E_OIDC_CLIENT_SECRET}" -e "${PAPERCLIP_E2E_OIDC_WRONG_CLIENT_SECRET}" <<< "${ENV}"; then
        echo "  FAIL  ${service}_secret_not_in_environment: a secret stands in the container environment"
        FAIL=1
    else
        echo "  PASS  ${service}_secret_not_in_environment"
    fi
done

# test_restart.py belongs after the restart below; test_oidc.py links the
# account of the first admin, which test_restart.py then signs in with its password;
# test_forwarded.py runs last, as it uses up the sign-ins of the test runner at paperclip-root
"${COMPOSE[@]}" run --rm browser pytest -v --tb=short -W error -p no:cacheprovider test_base_path.py test_root.py test_oidc.py test_forwarded.py || FAIL=1

# a new container on the same volume /paperclip knows the account of the first admin
"${COMPOSE[@]}" up -d --force-recreate paperclip || exit 1
wait_healthy paperclip || exit 1
"${COMPOSE[@]}" run --rm browser pytest -v --tb=short -W error -p no:cacheprovider test_restart.py || FAIL=1

if [[ ${FAIL} -ne 0 ]]; then
    "${COMPOSE[@]}" logs --tail 120 paperclip paperclip-root paperclip-sso dex proxy
    exit 1
fi
echo "==> Paperclip end to end: green"
