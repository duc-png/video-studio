FROM node:26.11.1-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates unzip \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /opt/rhubarb /opt/studio \
  && curl -fsSL -o /tmp/rhubarb.zip \
     "https://github.com/DanielSWolf/rhubarb-lip-sync/releases/download/v1.13.0/Rhubarb-Lip-Sync-1.13.0-Linux.zip" \
  && unzip -q /tmp/rhubarb.zip -d /opt/rhubarb \
  && rm -f /tmp/rhubarb.zip \
  && chmod -R a+rX /opt/rhubarb

COPY extract-visemes.mjs /opt/studio/extract-visemes.mjs
RUN chmod 0444 /opt/studio/extract-visemes.mjs

USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/studio/extract-visemes.mjs"]
