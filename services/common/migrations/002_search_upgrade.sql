-- ==============================================================================
-- PDFpack PostgreSQL 16 Migration 002: Search Engine Upgrade (v4)
-- Adds SymSpell deletion index, canonical engineering specs B-tree, BM25 length
-- stats, selective page-region index, and stored tsvector GIN index.
--
-- Partitioning note for 100M+ region scale-out:
-- Once measured volume warrants it, hash-partition `text_regions`,
-- `search_term_pages`, `search_term_deletes`, and `search_specs` by
-- `document_id` (e.g. 16 or 32 partitions) so per-document pruning stays local.
-- ==============================================================================

ALTER TABLE pages
    ADD COLUMN IF NOT EXISTS token_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_regions_doc_page
    ON text_regions (document_id, page_id, reading_order);
CREATE INDEX IF NOT EXISTS idx_regions_doc_kind
    ON text_regions (document_id, region_kind);

-- Stored tsvector column + GIN index for PostgreSQL full-text ranking & pushdown
ALTER TABLE text_regions
    ADD COLUMN IF NOT EXISTS search_tsv tsvector
    GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce(normalized_text, '') || ' ' || coalesce(raw_text, ''))
    ) STORED;
CREATE INDEX IF NOT EXISTS idx_regions_tsv_gin
    ON text_regions USING gin (search_tsv);

-- SymSpell deletion-neighborhood index for O(k) fuzzy lookup (edit distance 1-2)
CREATE TABLE IF NOT EXISTS search_term_deletes (
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    delete_key TEXT NOT NULL,
    term_norm TEXT NOT NULL,
    PRIMARY KEY (document_id, delete_key, term_norm)
);
CREATE INDEX IF NOT EXISTS idx_std_doc_del
    ON search_term_deletes (document_id, delete_key text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_std_global_del
    ON search_term_deletes (delete_key text_pattern_ops, document_id);

-- Canonical engineering specs & measurements for O(log N) range/unit queries
CREATE TABLE IF NOT EXISTS search_specs (
    id UUID PRIMARY KEY,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    region_id UUID NOT NULL REFERENCES text_regions(id) ON DELETE CASCADE,
    dimension VARCHAR(32) NOT NULL,
    canonical_value DOUBLE PRECISION NOT NULL,
    raw_unit VARCHAR(32) NOT NULL,
    raw_text TEXT NOT NULL,
    source_type VARCHAR(16) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_specs_doc_dim_val
    ON search_specs (document_id, dimension, canonical_value);
CREATE INDEX IF NOT EXISTS idx_specs_global_dim_val
    ON search_specs (dimension, canonical_value, document_id);
CREATE INDEX IF NOT EXISTS idx_specs_region
    ON search_specs (region_id);

-- Per-document page length statistics for Okapi BM25 scoring
CREATE TABLE IF NOT EXISTS doc_search_stats (
    document_id UUID PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    total_pages INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    avg_page_tokens DOUBLE PRECISION NOT NULL DEFAULT 0.0
);

INSERT INTO schema_meta (key, value)
VALUES ('lexicon_schema_version', '4')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
