# Multi-stage Dockerfile for PDFpack Worker Fleet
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

RUN pip install --no-cache-dir --no-deps --prefix=/install \
    /build/services/common \
    /build/services/worker

# Final Runner Stage
FROM python:3.12-slim-bookworm AS runner

RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr \
    tesseract-ocr-eng \
    qpdf \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 10001 workergroup && \
    useradd -u 10001 -g workergroup -s /bin/false workeruser && \
    mkdir -p /data/vault && \
    chown -R workeruser:workergroup /data

COPY --from=builder /install /usr/local

WORKDIR /app
USER workeruser

ENV TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata
ENV OMP_THREAD_LIMIT=1
ENV OMP_NUM_THREADS=1
CMD ["python", "-m", "pdfpack_worker"]
