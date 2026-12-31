'use client';

import React, { useEffect, useState } from 'react';
import {
  getDocumentFeatureFlags,
  searchSemanticPages,
  type SemanticSearchHit,
} from '../lib/api';
import { useWorkstationStore } from '../store/useWorkstationStore';

/**
 * Isolated "Related pages (by meaning)" panel rendered below exact matches
 * only when the server-side ENABLE_SEMANTIC_SEARCH flag is on.
 */
export const SemanticRelatedSection: React.FC = () => {
  const searchQuery = useWorkstationStore((s) => s.searchQuery);
  const searchScope = useWorkstationStore((s) => s.searchScope);
  const documentId = useWorkstationStore((s) => s.document?.document_id);
  const setActivePage = useWorkstationStore((s) => s.setActivePage);
  const loadDocumentById = useWorkstationStore((s) => s.loadDocumentById);

  const [enabled, setEnabled] = useState(false);
  const [searchState, setSearchState] = useState<{ key: string; hits: SemanticSearchHit[] }>({
    key: '',
    hits: [],
  });

  const trimmedQuery = searchQuery.trim();
  const targetDoc = searchScope === 'ALL_VAULT' ? undefined : documentId;
  const requestKey = enabled && trimmedQuery ? `${targetDoc ?? 'ALL_VAULT'}::${trimmedQuery}` : '';

  useEffect(() => {
    let active = true;
    void getDocumentFeatureFlags().then((flags) => {
      if (active) setEnabled(flags.semantic_search);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!requestKey) {
      return;
    }
    let cancelled = false;
    void searchSemanticPages(trimmedQuery, targetDoc, 5).then((results) => {
      if (!cancelled) setSearchState({ key: requestKey, hits: results });
    });
    return () => {
      cancelled = true;
    };
  }, [requestKey, trimmedQuery, targetDoc]);

  const hits = requestKey && searchState.key === requestKey ? searchState.hits : [];

  if (!requestKey || hits.length === 0) {
    return null;
  }

  return (
    <div
      style={{
        marginTop: '12px',
        padding: '10px 12px',
        borderTop: '1px solid var(--neutral-1)',
        backgroundColor: 'var(--surface-alt)',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}
    >
      <div
        style={{
          fontSize: '11px',
          fontWeight: 600,
          color: 'var(--muted)',
        }}
      >
        Related pages (by meaning)
      </div>
      {hits.map((item) => (
        <button
          key={`${item.document_id}-${item.page_number}`}
          type="button"
          className="btn-ghost"
          onClick={() => {
            if (item.document_id !== documentId) {
              void loadDocumentById(item.document_id, { initialPage: item.page_number });
            } else {
              setActivePage(item.page_number);
            }
          }}
          style={{
            justifyContent: 'space-between',
            textAlign: 'left',
            padding: '8px 10px',
            border: '1px solid var(--neutral-1)',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--canvas)',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
        >
          <span
            title={item.filename || 'Document'}
            style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}
          >
            {item.filename || 'Document'} · Page {item.page_number} ({Math.round(item.score * 100)}%)
          </span>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--body)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              width: '100%',
            }}
          >
            {item.snippet}
          </span>
        </button>
      ))}
    </div>
  );
};
