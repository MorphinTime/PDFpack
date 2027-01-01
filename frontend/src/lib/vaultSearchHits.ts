import type { DocumentMeta, SearchResponse, SearchScope } from '../types/index.ts';
import { normalizeDocId } from '../store/selectionHelpers.ts';

export interface VaultSearchHitSummary {
  isActive: boolean;
  countsByDocId: Map<string, number>;
  totalMatchedDocs: number;
}

export interface ResolveVaultSearchHitCountsInput {
  searchScope: SearchScope;
  lastSearchQuery: string;
  isSearching: boolean;
  searchResponse: Pick<SearchResponse, 'hits' | 'facets'> | null | undefined;
}

/**
 * Resolves per-document hit counts for the Vault file list when an All vault search
 * has finished running. Prefers backend `facets.by_document` (computed over the full
 * post-NMS result set across all paginated pages) and falls back to loaded `hits`
 * only if facets are unavailable.
 */
export function resolveVaultSearchHitCounts({
  searchScope,
  lastSearchQuery,
  isSearching,
  searchResponse,
}: ResolveVaultSearchHitCountsInput): VaultSearchHitSummary {
  const countsByDocId = new Map<string, number>();

  if (searchScope !== 'ALL_VAULT' || isSearching || !lastSearchQuery.trim() || !searchResponse) {
    return {
      isActive: false,
      countsByDocId,
      totalMatchedDocs: 0,
    };
  }

  const byDocument = searchResponse.facets?.by_document;
  if (Array.isArray(byDocument)) {
    for (const entry of byDocument) {
      const key = normalizeDocId(entry.document_id);
      if (!key || !Number.isFinite(entry.count) || entry.count <= 0) continue;
      countsByDocId.set(key, (countsByDocId.get(key) ?? 0) + entry.count);
    }
  } else if (Array.isArray(searchResponse.hits)) {
    for (const hit of searchResponse.hits) {
      const key = normalizeDocId(hit.document_id);
      if (!key) continue;
      countsByDocId.set(key, (countsByDocId.get(key) ?? 0) + 1);
    }
  }

  return {
    isActive: true,
    countsByDocId,
    totalMatchedDocs: countsByDocId.size,
  };
}

export function getDocHitCount(
  countsByDocId: Map<string, number>,
  documentId: string | null | undefined
): number {
  const key = normalizeDocId(documentId);
  if (!key) return 0;
  return countsByDocId.get(key) ?? 0;
}

export function countMatchedDocs(
  docs: Pick<DocumentMeta, 'document_id'>[],
  countsByDocId: Map<string, number>
): number {
  let matched = 0;
  for (const doc of docs) {
    if (getDocHitCount(countsByDocId, doc.document_id) > 0) {
      matched += 1;
    }
  }
  return matched;
}

export function sumDocHitCounts(
  docs: Pick<DocumentMeta, 'document_id'>[],
  countsByDocId: Map<string, number>
): number {
  let total = 0;
  for (const doc of docs) {
    total += getDocHitCount(countsByDocId, doc.document_id);
  }
  return total;
}
