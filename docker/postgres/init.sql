-- ==============================================================================
-- PDFpack Database Initialization Script
-- Executed automatically on PostgreSQL first boot via /docker-entrypoint-initdb.d/
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Enum Definitions
DO $$ BEGIN
    CREATE TYPE doc_status_enum AS ENUM (
        'CREATED', 'UPLOADING', 'VALIDATING', 'INVENTORYING',
        'EXTRACTING', 'INDEXING', 'READY_FOR_SEARCH',
        'COMPLETED_WITH_WARNINGS', 'FAILED', 'CANCELLED', 'EXPIRED'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE page_route_enum AS ENUM (
        'NATIVE_DIGITAL', 'SCANNED_RASTER', 'HYBRID_MIXED', 'LARGE_DRAWING', 'SKIPPED_BY_POLICY'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE page_status_enum AS ENUM (
        'PENDING', 'NATIVE_DONE', 'OCR_QUEUED', 'OCR_RUNNING',
        'INDEXED', 'PARTIAL_WARNING', 'FAILED', 'SKIPPED'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE match_tier_enum AS ENUM (
        'EXACT_NATIVE', 'EXACT_OCR', 'NORMALIZED_VARIANT', 'OCR_CONFUSION', 'FUZZY_CANDIDATE'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 1. Documents Table
CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id UUID NOT NULL DEFAULT uuid_generate_v4(),
    uploaded_by UUID NOT NULL DEFAULT uuid_generate_v4(),
    original_filename VARCHAR(255) NOT NULL,
    storage_key VARCHAR(512) NOT NULL UNIQUE,
    sha256_hash CHAR(64) NOT NULL,
    file_size_bytes BIGINT NOT NULL,
    mime_type VARCHAR(64) NOT NULL DEFAULT 'application/pdf',
    total_pages INTEGER NOT NULL DEFAULT 0,
    status doc_status_enum NOT NULL DEFAULT 'CREATED',
    status_details JSONB DEFAULT '{}'::jsonb,
    is_confidential BOOLEAN NOT NULL DEFAULT TRUE,
    retention_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_docs_org_status ON documents(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_docs_sha256 ON documents(sha256_hash);

-- 2. Document Pages Table
CREATE TABLE IF NOT EXISTS document_pages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    width_points NUMERIC(8,2) NOT NULL,
    height_points NUMERIC(8,2) NOT NULL,
    rotation_degrees INTEGER NOT NULL DEFAULT 0,
    route page_route_enum NOT NULL,
    status page_status_enum NOT NULL DEFAULT 'PENDING',
    native_char_count INTEGER NOT NULL DEFAULT 0,
    ocr_engine_version VARCHAR(64),
    ocr_confidence_score NUMERIC(5,2),
    processing_duration_ms INTEGER,
    error_code VARCHAR(64),
    warning_details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_doc_page UNIQUE (document_id, page_number)
);

CREATE INDEX IF NOT EXISTS idx_pages_doc_status ON document_pages(document_id, status);

-- 3. Page Text Regions Table (Granular Evidence Spans)
CREATE TABLE IF NOT EXISTS page_text_regions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    page_id UUID NOT NULL REFERENCES document_pages(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    source_type VARCHAR(16) NOT NULL, -- 'NATIVE' or 'OCR'
    raw_text TEXT NOT NULL,
    normalized_text TEXT NOT NULL,
    bbox_x NUMERIC(8,2) NOT NULL,
    bbox_y NUMERIC(8,2) NOT NULL,
    bbox_width NUMERIC(8,2) NOT NULL,
    bbox_height NUMERIC(8,2) NOT NULL,
    confidence NUMERIC(5,2),
    reading_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regions_page ON page_text_regions(page_id);
CREATE INDEX IF NOT EXISTS idx_regions_doc_norm ON page_text_regions(document_id, normalized_text);
CREATE INDEX IF NOT EXISTS idx_regions_trgm ON page_text_regions USING gin (normalized_text gin_trgm_ops);

-- 4. Search Runs Audit Table
CREATE TABLE IF NOT EXISTS search_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    user_id UUID NOT NULL DEFAULT uuid_generate_v4(),
    raw_query VARCHAR(255) NOT NULL,
    normalized_query VARCHAR(255) NOT NULL,
    search_mode VARCHAR(32) NOT NULL DEFAULT 'STRICT_BOUNDARY',
    total_results_found INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Search Results Snapshot Table
CREATE TABLE IF NOT EXISTS search_results (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    search_run_id UUID NOT NULL REFERENCES search_runs(id) ON DELETE CASCADE,
    page_id UUID NOT NULL REFERENCES document_pages(id) ON DELETE CASCADE,
    region_id UUID REFERENCES page_text_regions(id) ON DELETE SET NULL,
    match_tier match_tier_enum NOT NULL,
    matched_text TEXT NOT NULL,
    context_snippet TEXT NOT NULL,
    score NUMERIC(5,2) NOT NULL,
    user_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
    user_accepted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_search_results_run ON search_results(search_run_id);

-- 6. Exports & Manifest Table
CREATE TABLE IF NOT EXISTS exports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
    organization_id VARCHAR(128) NOT NULL DEFAULT 'org_default',
    workstation_id VARCHAR(64),
    created_by UUID NOT NULL DEFAULT uuid_generate_v4(),
    selected_page_numbers INTEGER[] NOT NULL,
    total_pages_exported INTEGER NOT NULL,
    source_sha256 CHAR(64) NOT NULL,
    output_sha256 CHAR(64),
    storage_key VARCHAR(512),
    status VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
    validation_report JSONB DEFAULT '{}'::jsonb,
    download_count INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exports_doc ON exports(document_id);
CREATE INDEX IF NOT EXISTS idx_exports_workstation ON exports(workstation_id);
