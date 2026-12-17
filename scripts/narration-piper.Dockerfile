FROM node:26.11.1-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates tar \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /opt/piper /opt/models /opt/studio \
  && curl -fsSL "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz" \
     | tar -xz -C /opt \
  && curl -fsSL -o /opt/models/vi_VN-vais1000-medium.onnx \
     "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/vi/vi_VN/vais1000/medium/vi_VN-vais1000-medium.onnx" \
  && curl -fsSL -o /opt/models/vi_VN-vais1000-medium.onnx.json \
     "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/vi/vi_VN/vais1000/medium/vi_VN-vais1000-medium.onnx.json" \
  && curl -fsSL -o /opt/models/MODEL_CARD.txt \
     "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/vi/vi_VN/vais1000/medium/MODEL_CARD" \
  && chmod -R a+rX /opt/piper /opt/models

COPY synthesize-piper.mjs /opt/studio/synthesize-piper.mjs
RUN chmod 0444 /opt/studio/synthesize-piper.mjs

USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/studio/synthesize-piper.mjs"]
