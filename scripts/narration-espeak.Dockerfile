FROM node:26.11.1-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends espeak-ng=1.51+dfsg-10+deb12u2 \
    && rm -rf /var/lib/apt/lists/*
COPY synthesize-espeak.mjs /opt/studio/synthesize-espeak.mjs
ENTRYPOINT ["node", "/opt/studio/synthesize-espeak.mjs"]
