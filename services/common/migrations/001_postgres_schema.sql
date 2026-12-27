-- ==============================================================================
-- PDFpack PostgreSQL 16 Migration 001 (Parity Schema for Scale-Out)
-- Aligns table and column names with the live SQLite WAL repository so
-- switching USE_POSTGRES=true with a PostgreSQLRepository adapter requires
-- zero route-level changes. Designed for 200 concurrent users x 1,000 pages.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pg_trgm";

CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT INTO schema_meta (key, value)
VALUES ('schema_version', '1'), ('lexicon_schema_version', '3')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY,
    original_filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    sha256_hash CHAR(64) NOT NULL,
    file_size_bytes BIGINT NOT NULL,
    total_pages INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    status_details JSONB NOT NULL DEFAULT '{}'::jsonb,
    organization_id VARCHAR(128) NOT NULL DEFAULT 'org_default',
    uploaded_by VARCHAR(128) NOT NULL DEFAULT 'pdfpack_engineer',
    workstation_id VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_docs_org_ws_created
    ON documents (organization_id, workstation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_docs_sha256 ON documents (sha256_hash);
CREATE INDEX IF NOT EXISTS idx_docs_storage_path ON documents (storage_path);

CREATE TABLE IF NOT EXISTS pages (
    id UUID PRIMARY KEY,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    width_points DOUBLE PRECISION NOT NULL,
    height_points DOUBLE PRECISION NOT NULL,
    rotation_degrees INTEGER NOT NULL DEFAULT 0,
    route TEXT NOT NULL,
    status TEXT NOT NULL,
    native_char_count INTEGER NOT NULL DEFAULT 0,
    warning_details TEXT,
    CONSTRAINT uq_pages_doc_page UNIQUE (document_id, page_number)
);

CREATE INDEX IF NOT EXISTS idx_pages_doc_status ON pages (document_id, status);

CREATE TABLE IF NOT EXISTS text_regions (
    id UUID PRIMARY KEY,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_id UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    source_type VARCHAR(16) NOT NULL,
    raw_text TEXT NOT NULL,
    normalized_text TEXT NOT NULL,
    bbox_x DOUBLE PRECISION NOT NULL,
    bbox_y DOUBLE PRECISION NOT NULL,
    bbox_width DOUBLE PRECISION NOT NULL,
    bbox_height DOUBLE PRECISION NOT NULL,
    confidence DOUBLE PRECISION NOT NULL,
    reading_order INTEGER NOT NULL DEFAULT 0,
    region_kind VARCHAR(32)
);

CREATE INDEX IF NOT EXISTS idx_regions_doc ON text_regions (document_id);
CREATE INDEX IF NOT EXISTS idx_regions_page ON text_regions (page_id);
CREATE INDEX IF NOT EXISTS idx_regions_doc_norm ON text_regions (document_id, normalized_text);
CREATE INDEX IF NOT EXISTS idx_regions_norm_trgm
    ON text_regions USING gin (normalized_text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_regions_raw_trgm
    ON text_regions USING gin (raw_text gin_trgm_ops);

CREATE TABLE IF NOT EXISTS search_term_pages (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    term_norm TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 1,
    source_mask INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (document_id, term_norm, page_number)
);
CREATE INDEX IF NOT EXISTS idx_stp_doc_page ON search_term_pages (document_id, page_number);

CREATE TABLE IF NOT EXISTS search_terms (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    term_norm TEXT NOT NULL,
    term_compact TEXT NOT NULL,
    term_skeleton TEXT NOT NULL DEFAULT '',
    display_term TEXT NOT NULL,
    term_kind VARCHAR(32) NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 1,
    page_count INTEGER NOT NULL DEFAULT 1,
    source_mask INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (document_id, term_norm)
);
CREATE INDEX IF NOT EXISTS idx_st_doc_prefix ON search_terms (document_id, term_norm text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_st_doc_compact ON search_terms (document_id, term_compact text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_st_doc_skeleton ON search_terms (document_id, term_skeleton);

CREATE TABLE IF NOT EXISTS search_bigram_pages (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    phrase_norm TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 1,
    source_mask INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (document_id, phrase_norm, page_number)
);

CREATE TABLE IF NOT EXISTS search_bigrams (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    phrase_norm TEXT NOT NULL,
    phrase_compact TEXT NOT NULL,
    display_phrase TEXT NOT NULL,
    first_term TEXT NOT NULL,
    second_term TEXT NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 1,
    page_count INTEGER NOT NULL DEFAULT 1,
    source_mask INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (document_id, phrase_norm)
);
CREATE INDEX IF NOT EXISTS idx_sb_doc_prefix ON search_bigrams (document_id, phrase_norm text_pattern_ops);

CREATE TABLE IF NOT EXISTS exports (
    export_id UUID PRIMARY KEY,
    document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
    file_path TEXT NOT NULL,
    status VARCHAR(32) NOT NULL,
    output_pages INTEGER NOT NULL,
    source_sha256 CHAR(64) NOT NULL,
    output_sha256 CHAR(64) NOT NULL,
    integrity_verified BOOLEAN NOT NULL DEFAULT TRUE,
    download_url TEXT NOT NULL,
    filename TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    organization_id VARCHAR(128) NOT NULL DEFAULT 'org_default',
    workstation_id VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exports_org_ws ON exports (organization_id, workstation_id);
CREATE INDEX IF NOT EXISTS idx_exports_expires ON exports (expires_at);

CREATE TABLE IF NOT EXISTS hit_verifications (
    id UUID PRIMARY KEY,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    hit_text TEXT NOT NULL,
    decision VARCHAR(32) NOT NULL,
    reviewer VARCHAR(255) NOT NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    scope_key VARCHAR(512) PRIMARY KEY,
    request_hash CHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL,
    response_status INTEGER,
    response_body JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_idem_expires ON idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    status VARCHAR(32) NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 1,
    last_error TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jobs_doc_status ON jobs (document_id, status);

CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY,
    actor_id VARCHAR(128) NOT NULL,
    role VARCHAR(64) NOT NULL,
    organization_id VARCHAR(128) NOT NULL,
    workstation_id VARCHAR(64),
    action VARCHAR(128) NOT NULL,
    resource_type VARCHAR(64) NOT NULL,
    resource_id VARCHAR(128),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_org_ws_created
    ON audit_logs (organization_id, workstation_id, created_at DESC);
