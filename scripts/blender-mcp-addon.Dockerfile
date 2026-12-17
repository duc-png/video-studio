FROM debian:bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
     blender \
     xvfb \
     xauth \
     libgl1-mesa-dri \
     ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && useradd -m -u 10001 blenderuser

COPY start-blender-mcp-addon.py /opt/studio/start-blender-mcp-addon.py
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3-requests python3-numpy \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /tmp/.X11-unix \
  && chmod 1777 /tmp/.X11-unix \
  && chmod 0444 /opt/studio/start-blender-mcp-addon.py

USER blenderuser
WORKDIR /workspace

ENV LIBGL_ALWAYS_SOFTWARE=1 \
    BLENDER_BIND_HOST=127.0.0.1 \
    BLENDER_PORT=9876 \
    BLENDERMCP_NO_UPDATE_CHECK=1 \
    BLENDER_MCP_DISABLE_TELEMETRY=1 \
    DISABLE_TELEMETRY=1

ENTRYPOINT ["xvfb-run", "-a", "-s", "-screen 0 1280x720x24", "blender", "--factory-startup", "-noaudio", "--python", "/opt/studio/start-blender-mcp-addon.py"]
