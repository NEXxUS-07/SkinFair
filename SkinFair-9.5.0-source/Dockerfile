# Single-container image (UI + API + models) for Render, Railway, Fly.io or any Docker host.
# The platform terminates TLS; set ENV=production, FORCE_HTTPS=true, PUBLIC_URL and SECRET_KEY (see .env.example).
FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY models/onnx /models/onnx
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 DATA_DIR=/data
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
COPY backend/requirements.txt backend/requirements.txt
RUN pip install -r backend/requirements.txt
COPY models models
COPY scripts/check_weights.py scripts/check_weights.py
RUN python scripts/check_weights.py
COPY ml ml
COPY results results
COPY backend backend
COPY --from=ui /ui/dist frontend/dist
RUN useradd --create-home --uid 10001 app && mkdir -p /data && chown -R app /data /app/backend
USER app
WORKDIR /app/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s CMD curl -fs http://localhost:${PORT:-8000}/health || exit 1
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips=*"]
