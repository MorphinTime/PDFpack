import type { DocumentMeta } from '../types';

export interface VaultDuplicateCluster {
  kind: 'cluster';
  sha256: string;
  count: number;
  docs: DocumentMeta[];
}

export interface VaultSingleItem {
  kind: 'single';
  doc: DocumentMeta;
}

export type VaultDisplayEntry = VaultDuplicateCluster | VaultSingleItem;

export function normalizeSha256(sha?: string | null): string {
  return (sha ?? '').trim().toLowerCase();
}

export function shortSha256(sha?: string | null): string | null {
  const norm = normalizeSha256(sha);
  if (!norm) return null;
  if (norm.length <= 12) return norm;
  return `${norm.slice(0, 8)}…${norm.slice(-4)}`;
}

/**
 * Groups documents strictly by content SHA-256 (never by filename).
 * Preserves the caller's ordering by placing each cluster at its first member's position.
 */
export function groupVaultDocumentsBySha(docs: DocumentMeta[]): {
  entries: VaultDisplayEntry[];
  countsBySha: Map<string, number>;
  duplicateGroupCount: number;
  duplicateFileCount: number;
} {
  const bySha = new Map<string, DocumentMeta[]>();
  const countsBySha = new Map<string, number>();

  for (const doc of docs) {
    const sha = normalizeSha256(doc.sha256);
    if (!sha) continue;
    const list = bySha.get(sha);
    if (list) {
      list.push(doc);
    } else {
      bySha.set(sha, [doc]);
    }
    countsBySha.set(sha, (countsBySha.get(sha) ?? 0) + 1);
  }

  const emittedSha = new Set<string>();
  const entries: VaultDisplayEntry[] = [];
  let duplicateGroupCount = 0;
  let duplicateFileCount = 0;

  for (const doc of docs) {
    const sha = normalizeSha256(doc.sha256);
    if (!sha) {
      entries.push({ kind: 'single', doc });
      continue;
    }
    const members = bySha.get(sha);
    if (!members || members.length < 2) {
      entries.push({ kind: 'single', doc });
      continue;
    }
    if (emittedSha.has(sha)) {
      continue;
    }
    emittedSha.add(sha);
    duplicateGroupCount += 1;
    duplicateFileCount += members.length;
    entries.push({
      kind: 'cluster',
      sha256: sha,
      count: members.length,
      docs: members,
    });
  }

  return { entries, countsBySha, duplicateGroupCount, duplicateFileCount };
}

/**
 * Returns other documents in `allDocs` sharing the exact same SHA-256 as `target`.
 */
export function getOtherDuplicateCopies(
  target: Pick<DocumentMeta, 'document_id' | 'sha256'>,
  allDocs: DocumentMeta[]
): DocumentMeta[] {
  const sha = normalizeSha256(target.sha256);
  if (!sha) return [];
  const targetId = target.document_id.trim().toLowerCase();
  return allDocs.filter(
    (d) =>
      d.document_id.trim().toLowerCase() !== targetId &&
      normalizeSha256(d.sha256) === sha
  );
}

/**
 * Formats an ISO or SQLite UTC timestamp into a concise, readable date/time label.
 */
export function formatVaultDate(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Normalize SQLite "YYYY-MM-DD HH:MM:SS" to ISO UTC so browsers parse consistently.
  const iso =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed) && !trimmed.includes('T')
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/**
 * Builds clear single-delete confirmation copy naming what will be removed and what stays.
 */
export function buildDeleteConfirmCopy(
  doc: Pick<DocumentMeta, 'document_id' | 'filename' | 'sha256'>,
  allDocs: DocumentMeta[],
  sheetsInPack: number
): { title: string; message: string; detail?: string } {
  const otherCopies = getOtherDuplicateCopies(doc, allDocs);
  const packLine =
    sheetsInPack > 0
      ? `This also removes ${sheetsInPack} ${sheetsInPack === 1 ? 'sheet' : 'sheets'} from your WorkPack.`
      : undefined;

  if (otherCopies.length > 0) {
    const keptNames = otherCopies.slice(0, 2).map((d) => `"${d.filename}"`).join(', ');
    const extraCount = otherCopies.length - 2;
    const keptSummary =
      extraCount > 0 ? `${keptNames} and ${extraCount} more` : keptNames;
    const keepNote = `Keeping ${keptSummary}. The shared file stays in storage until you delete the last copy.`;

    return {
      title: 'Delete this copy?',
      message: `Removes only "${doc.filename}" (${doc.document_id.slice(0, 8)}) and its search index.`,
      detail: packLine ? `${keepNote}\n${packLine}` : keepNote,
    };
  }

  const lastCopyNote = 'This is the only copy. Deleting it also removes the PDF file from storage.';
  return {
    title: 'Delete document?',
    message: `"${doc.filename}" and its search index will be permanently removed from the vault.`,
    detail: packLine ? `${lastCopyNote}\n${packLine}` : lastCopyNote,
  };
}

/**
 * Builds accurate bulk-delete confirmation copy distinguishing kept duplicate copies
 * from files whose last copy will be removed from storage.
 */
export function buildBulkDeleteConfirmCopy(
  selectedIds: string[],
  allDocs: DocumentMeta[],
  sheetsInPack: number
): { title: string; message: string; detail?: string } {
  const count = selectedIds.length;
  const selectedSet = new Set(selectedIds.map((id) => id.trim().toLowerCase()));
  const keptDuplicates = new Set<string>();
  const keptNames: string[] = [];

  for (const doc of allDocs) {
    const id = doc.document_id.trim().toLowerCase();
    if (!selectedSet.has(id)) continue;
    const sha = normalizeSha256(doc.sha256);
    if (!sha) continue;
    const survivors = allDocs.filter(
      (other) =>
        !selectedSet.has(other.document_id.trim().toLowerCase()) &&
        normalizeSha256(other.sha256) === sha
    );
    for (const s of survivors) {
      const sid = s.document_id.trim().toLowerCase();
      if (!keptDuplicates.has(sid)) {
        keptDuplicates.add(sid);
        keptNames.push(`"${s.filename}"`);
      }
    }
  }

  const packLine =
    sheetsInPack > 0
      ? `This also removes ${sheetsInPack} ${sheetsInPack === 1 ? 'sheet' : 'sheets'} from your WorkPack.`
      : undefined;

  let storageNote: string;
  if (keptDuplicates.size > 0) {
    const preview = keptNames.slice(0, 2).join(', ');
    const extra = keptNames.length - 2;
    const summary = extra > 0 ? `${preview} and ${extra} more` : preview;
    storageNote = `Keeping duplicate ${keptDuplicates.size === 1 ? 'copy' : 'copies'} (${summary}). Shared files stay in storage until their last copy is deleted; unique files are removed from storage.`;
  } else {
    storageNote = 'This permanently removes the selected PDF files from storage.';
  }

  return {
    title: `Delete ${count} document${count === 1 ? '' : 's'}?`,
    message: `Removes ${count} selected vault ${count === 1 ? 'entry' : 'entries'} and their search indexes.`,
    detail: packLine ? `${storageNote}\n${packLine}` : storageNote,
  };
}
