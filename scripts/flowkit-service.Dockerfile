FROM python:3.12-slim-bookworm

RUN pip install --no-cache-dir \
    "fastapi>=0.104.0" \
    "uvicorn>=0.24.0" \
    "aiosqlite>=0.19.0" \
    "websockets>=12.0" \
    "pydantic>=2.5.0" \
    "aiohttp>=3.9.0" \
    "httpx>=0.25.0" \
    "anthropic>=0.40.0" \
    "google-api-python-client>=2.100.0" \
    "google-auth-oauthlib>=1.0.0" \
    "python-multipart>=0.0.9" \
  && useradd -m -u 10001 flowkituser

USER flowkituser
WORKDIR /app

ENV API_HOST=0.0.0.0 \
    API_PORT=8100 \
    WS_HOST=127.0.0.1 \
    WS_PORT=9222 \
    FLOWKIT_DEBUG_ENDPOINTS=0 \
    FLOW_AGENT_DIR=/state \
    PYTHONDONTWRITEBYTECODE=1

ENTRYPOINT ["python", "-m", "agent.main"]
