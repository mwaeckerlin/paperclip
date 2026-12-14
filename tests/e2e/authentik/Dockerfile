# The image of Authentik carries a tag per release and no tag latest, so
# tests/run-e2e.sh reads the newest release and passes it as AUTHENTIK_VERSION;
# a build without it stops.
ARG AUTHENTIK_VERSION
FROM ghcr.io/goauthentik/server:${AUTHENTIK_VERSION:?AUTHENTIK_VERSION_must_name_the_newest_release_of_Authentik}
COPY --chown=1000:1000 blueprints /blueprints/custom
USER 1000:1000
