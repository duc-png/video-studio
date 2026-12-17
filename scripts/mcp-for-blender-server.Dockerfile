FROM python:3.12-slim-bookworm

RUN pip install --no-cache-dir \
    "mcp>=1.26.0,<2" \
    "httpx>=0.27.0" \
  && useradd -m -u 10001 mcpuser

COPY run-mcp-for-blender.py /opt/studio/run-mcp-for-blender.py
RUN chmod 0444 /opt/studio/run-mcp-for-blender.py

USER mcpuser
WORKDIR /tmp

ENV PYTHONPATH=/opt/mcp-src \
    BLENDER_HOST=127.0.0.1 \
    BLENDER_PORT=9876 \
    BLENDER_MCP_SAFE_MODE=1 \
    BLENDER_MCP_DISABLE_TELEMETRY=1 \
    DISABLE_TELEMETRY=1 \
    MCP_DISABLE_TELEMETRY=1 \
    BLENDERMCP_NO_UPDATE_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

ENTRYPOINT ["python", "/opt/studio/run-mcp-for-blender.py"]
