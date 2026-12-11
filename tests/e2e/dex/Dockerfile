# dex, the OpenID Connect provider of the end-to-end stack, with its
# configuration in the image
FROM ghcr.io/dexidp/dex
COPY config.yaml /etc/dex/e2e.yaml
USER dex
ENTRYPOINT ["dex", "serve", "/etc/dex/e2e.yaml"]
CMD []
