FROM debian:bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends blender ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && useradd -m -u 10001 blenderuser

COPY blender-turntable.py /opt/studio/blender-turntable.py
COPY blender-render-blend.py /opt/studio/blender-render-blend.py
RUN chmod 0444 /opt/studio/blender-turntable.py /opt/studio/blender-render-blend.py

USER blenderuser
WORKDIR /work

ENTRYPOINT ["blender", "--background", "--factory-startup", "-noaudio", "--python", "/opt/studio/blender-turntable.py", "--"]
