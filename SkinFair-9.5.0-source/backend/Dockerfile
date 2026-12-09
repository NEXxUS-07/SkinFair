# Build context: repository root  (docker compose handles this)
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# CPU wheels by default; for CUDA set --build-arg TORCH_INDEX=https://download.pytorch.org/whl/cu124
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu
RUN pip install torch torchvision --index-url ${TORCH_INDEX}
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install -r /app/backend/requirements.txt
COPY scripts/export_clip.py /app/scripts/export_clip.py
COPY models /app/models
RUN python /app/scripts/export_clip.py  # bake the CLIP vision weights into the image

COPY ml /app/ml
COPY backend /app/backend
COPY results /app/results
WORKDIR /app/backend
RUN mkdir -p static/uploads static/explanations static/generated

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD curl -fs http://localhost:${PORT:-8000}/health || exit 1
# migrations run on start-up (database.init_db); --proxy-headers trusts X-Forwarded-Proto from the TLS proxy
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --proxy-headers --forwarded-allow-ips=*"]
