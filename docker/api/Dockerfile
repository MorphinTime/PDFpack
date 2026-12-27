# Multi-stage Dockerfile for PDFpack API Gateway
FROM python:3.12-slim-bookworm AS builder

WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.lock /build/requirements.lock

# Install pinned third-party deps in a cached layer BEFORE copying app source
# so code-only changes rebuild in seconds instead of re-downloading pymupdf.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --prefix=/install -r /build/requirements.lock && \
    pip install --no-cache-dir --no-deps --force-reinstall --prefix=/install opencv-python-headless==5.1.0.95 && \
    rm -rf /install/lib/python3.12/site-packages/opencv_python-*.dist-info

COPY services/common /build/services/common
COPY services/worker /build/services/worker
COPY services/api /build/services/api

RUN pip install --no-cache-dir --no-deps --prefix=/install \
    /build/services/common \
    /build/services/worker \
    /build/services/api

# Final Runner Stage
FROM python:3.12-slim-bookworm AS runner

RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr \
    tesseract-ocr-eng \
    qpdf \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 10001 appgroup && \
    useradd -u 10001 -g appgroup -s /bin/false appuser && \
    mkdir -p /data/vault && \
    chown -R appuser:appgroup /data

COPY --from=builder /install /usr/local

WORKDIR /app
USER appuser

ENV TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata
ENV WEB_CONCURRENCY=4
ENV PROMETHEUS_MULTIPROC_DIR=/tmp/prometheus_multiproc
EXPOSE 8000
CMD ["sh", "-c", "mkdir -p \"$PROMETHEUS_MULTIPROC_DIR\" && rm -f \"$PROMETHEUS_MULTIPROC_DIR\"/pdfpack_metrics_*.json && exec python -m uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --workers ${UVICORN_WORKERS:-${WEB_CONCURRENCY:-4}}"]

