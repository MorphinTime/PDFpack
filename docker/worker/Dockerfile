# Multi-stage Dockerfile for PDFpack Worker Fleet
FROM python:3.12-slim-bookworm as builder

WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY services/common /build/services/common
COPY services/worker /build/services/worker

RUN pip install --no-cache-dir --prefix=/install \
    /build/services/common \
    /build/services/worker

# Final Runner Stage
FROM python:3.12-slim-bookworm as runner

RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr \
    tesseract-ocr-eng \
    qpdf \
    libmupdf-dev \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 10001 workergroup && \
    useradd -u 10001 -g workergroup -s /bin/false workeruser

COPY --from=builder /install /usr/local
COPY services/worker/src/pdfpack_worker /app/pdfpack_worker

WORKDIR /app
USER workeruser

ENV TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata
ENV OMP_THREAD_LIMIT=1
ENV OMP_NUM_THREADS=1
CMD ["python", "-m", "pdfpack_worker"]
