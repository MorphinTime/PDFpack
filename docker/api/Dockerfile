# Multi-stage Dockerfile for PDFpack API Gateway
FROM python:3.12-slim-bookworm as builder

WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY services/common /build/services/common
COPY services/worker /build/services/worker
COPY services/api /build/services/api

RUN pip install --no-cache-dir --prefix=/install \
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
COPY services/api/src/pdfpack_api /app/pdfpack_api

WORKDIR /app
USER appuser

ENV TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata
ENV WEB_CONCURRENCY=4
EXPOSE 8000
CMD ["sh", "-c", "python -m uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --workers ${UVICORN_WORKERS:-${WEB_CONCURRENCY:-4}}"]

