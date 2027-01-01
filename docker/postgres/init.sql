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
    organization_id VARCHAR(128) NOT NULL DEFAULT 'org_default',
    workstation_id VARCHAR(64),
    uploaded_by VARCHAR(128) NOT NULL DEFAULT 'pdfpack_engineer',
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
CREATE INDEX IF NOT EXISTS idx_docs_workstation ON documents(workstation_id);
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
    region_kind VARCHAR(32),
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
    document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
    organization_id VARCHAR(128) NOT NULL DEFAULT 'org_default',
    workstation_id VARCHAR(64),
    created_by VARCHAR(128) NOT NULL DEFAULT 'pdfpack_engineer',
    selected_page_numbers INTEGER[] NOT NULL,
    total_pages_exported INTEGER NOT NULL,
    source_sha256 CHAR(64) NOT NULL,
    output_sha256 CHAR(64),
    storage_key VARCHAR(512),
    filename VARCHAR(255),
    download_url VARCHAR(512),
    integrity_verified BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
    validation_report JSONB DEFAULT '{}'::jsonb,
    download_count INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exports_doc ON exports(document_id);
CREATE INDEX IF NOT EXISTS idx_exports_workstation ON exports(workstation_id);

-- 7. Lexicon & Phrase Autocomplete Tables
CREATE TABLE IF NOT EXISTS search_term_pages (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    term_norm TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 1,
    source_mask INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (document_id, term_norm, page_number)
);
CREATE INDEX IF NOT EXISTS idx_stp_doc_page ON search_term_pages(document_id, page_number);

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
CREATE INDEX IF NOT EXISTS idx_st_doc_prefix ON search_terms(document_id, term_norm text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_st_doc_compact ON search_terms(document_id, term_compact text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_st_doc_skeleton ON search_terms(document_id, term_skeleton);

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
CREATE INDEX IF NOT EXISTS idx_sb_doc_prefix ON search_bigrams(document_id, phrase_norm text_pattern_ops);

-- 8. Hit Verifications
CREATE TABLE IF NOT EXISTS hit_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    hit_text TEXT NOT NULL,
    decision VARCHAR(32) NOT NULL,
    reviewer VARCHAR(255) NOT NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Atomic Idempotency Keys (14-day retention)
CREATE TABLE IF NOT EXISTS idempotency_keys (
    scope_key VARCHAR(512) PRIMARY KEY,
    request_hash CHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL,
    response_status INTEGER,
    response_body JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_idem_expires ON idempotency_keys(expires_at);

-- 10. Durable Job Execution Tracking
CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    status VARCHAR(32) NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 1,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    last_error TEXT,
    locked_by VARCHAR(128),
    started_at TIMESTAMPTZ,
    heartbeat_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jobs_doc_status ON jobs(document_id, status);

-- 11. Append-Only Security & Compliance Audit Log
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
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
CREATE INDEX IF NOT EXISTS idx_audit_org_created ON audit_logs(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action_created ON audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_created ON audit_logs(actor_id, created_at DESC);

-- 12. Users (strictly 2 roles: 'admin' and 'user')
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(128) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE,
    role VARCHAR(16) NOT NULL CHECK (role IN ('admin', 'user')),
    -- Three canonical states: 'pending' (Waiting), 'approved' (Approved), 'rejected' (Rejected).
    -- Legacy 'disabled' rows are mapped to 'rejected' by migration/normalization.
    status VARCHAR(16) NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    workspace_id VARCHAR(64) UNIQUE,
    pin_hash TEXT,
    failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    approved_at TIMESTAMPTZ,
    approved_by VARCHAR(128),
    last_login_at TIMESTAMPTZ,
    notified_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 13. Workspaces (one isolated workspace per approved user)
CREATE TABLE IF NOT EXISTS workspaces (
    id VARCHAR(64) PRIMARY KEY,
    owner_user_id VARCHAR(128) NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. WebAuthn Passkey Credentials
CREATE TABLE IF NOT EXISTS webauthn_credentials (
    id VARCHAR(512) PRIMARY KEY,
    user_id VARCHAR(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key TEXT NOT NULL,
    sign_count BIGINT NOT NULL DEFAULT 0,
    transports JSONB NOT NULL DEFAULT '[]'::jsonb,
    label VARCHAR(120) NOT NULL DEFAULT 'Passkey',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_webauthn_user ON webauthn_credentials(user_id);

-- 15. Application Settings (approval toggle, setup sentinel)
CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(128) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by VARCHAR(128),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO app_settings (key, value, updated_by)
VALUES ('require_approval', 'true', 'system')
ON CONFLICT (key) DO NOTHING;
