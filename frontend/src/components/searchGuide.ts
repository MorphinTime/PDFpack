import type { SearchScope } from '../types';

export type SearchModeId =
  | 'word'
  | 'tag'
  | 'phrase'
  | 'spec_range'
  | 'wildcard'
  | 'boolean'
  | 'proximity'
  | 'fuzzy'
  | 'regex';

export type SearchModeGroup = 'basic' | 'advanced';

export interface SearchModeInfo {
  id: SearchModeId;
  group: SearchModeGroup;
  badge: string;
  title: string;
  syntax: string;
  example: string;
  extraExamples: string[];
  whenToUse: string;
  howItWorks: string;
}

export const SEARCH_MODE_GROUPS: Array<{ id: SearchModeGroup; label: string }> = [
  { id: 'basic', label: 'Basic' },
  { id: 'advanced', label: 'Advanced' },
];

export const SEARCH_MODES: SearchModeInfo[] = [
  {
    id: 'word',
    group: 'basic',
    badge: 'WORD',
    title: 'Word, number, or spec',
    syntax: 'plain text',
    example: 'VALVE',
    extraExamples: ['VALVE', '3/4"', '+24V', 'P&ID'],
    whenToUse: 'You know the exact word, number, size, or symbol.',
    howItWorks: 'Matches full words and keeps symbols like ", %, #, +, and / intact.',
  },
  {
    id: 'tag',
    group: 'basic',
    badge: 'TAG',
    title: 'Equipment tag',
    syntax: 'AA-000A',
    example: 'PT-001A',
    extraExamples: ['PT-001A', '10-FV-102B', 'PT 001A'],
    whenToUse: 'Drawings mix hyphens, spaces, underscores, or stacked bubbles.',
    howItWorks: 'Matches formatting variants and skips sub-tags like PT-001AB.',
  },
  {
    id: 'phrase',
    group: 'basic',
    badge: 'PHRASE',
    title: 'Exact phrase',
    syntax: '"..."',
    example: '"FEEDWATER CONTROL"',
    extraExamples: ['"FEEDWATER CONTROL"', 'ball valve'],
    whenToUse: 'You want words sitting right next to each other on the page.',
    howItWorks: 'Matches word boundaries, handles OCR lookalikes and hyphenated line breaks, and draws one box.',
  },
  {
    id: 'spec_range',
    group: 'advanced',
    badge: 'SPEC',
    title: 'Spec range or unit',
    syntax: '..  >=  ±  DN',
    example: '>=150 PSI',
    extraExamples: ['>=150 PSI', '100..500', '150 PSI ±5%', 'DN50'],
    whenToUse: 'You want pressure, size, flow, temperature, or pipe equivalents like DN50 and 2".',
    howItWorks: 'Converts units before comparing (bar to psi, mm to in, DN50 to 2") using an indexed spec table.',
  },
  {
    id: 'wildcard',
    group: 'advanced',
    badge: 'WILDCARD',
    title: 'Wildcard',
    syntax: '*  ?',
    example: 'PT-*',
    extraExamples: ['PT-*', '*001A', 'TI-?001'],
    whenToUse: 'You only know part of a tag or code and want all matching versions.',
    howItWorks: '* matches any run of letters, digits, _, or -. ? matches one character. Neither crosses spaces.',
  },
  {
    id: 'boolean',
    group: 'advanced',
    badge: 'BOOLEAN',
    title: 'Boolean logic',
    syntax: 'AND  OR  NOT  ( )',
    example: 'PT-001A AND VALVE NOT SPARE',
    extraExamples: [
      'PT-001A AND VALVE NOT SPARE',
      '(PT-001A OR /FV-\\d+/) AND >=150PSI',
    ],
    whenToUse: 'You need multiple terms on the same page or want to leave words out.',
    howItWorks: 'Runs per page. Supports phrases, wildcards, /regex/, and spec ranges inside parentheses.',
  },
  {
    id: 'proximity',
    group: 'advanced',
    badge: 'PROXIMITY',
    title: 'Nearby words',
    syntax: 'NEAR/N',
    example: 'SUCTION NEAR/100 TRANSMITTER',
    extraExamples: ['SUCTION NEAR/100 TRANSMITTER', 'VALVE NEAR/72 RELIEF'],
    whenToUse: 'Two words sit close on a drawing, even across lines or in reverse order.',
    howItWorks: 'N is the distance in PDF points between box centers (72 pt = 1 inch, so NEAR/100 is about 1.4 in).',
  },
  {
    id: 'fuzzy',
    group: 'advanced',
    badge: 'FUZZY',
    title: 'Fuzzy typo match',
    syntax: '1 or 2 edits',
    example: 'VAVLE',
    extraExamples: ['VAVLE', 'COMPRESER', 'TRANSMITER'],
    whenToUse: 'A word may have swapped letters or scan typos.',
    howItWorks: 'Catches transpositions, missing letters, and extra letters using a deletion index. Kept below exact tiers.',
  },
  {
    id: 'regex',
    group: 'advanced',
    badge: 'REGEX',
    title: 'Regex pattern',
    syntax: '/pattern/',
    example: '/PID-\\d+/',
    extraExamples: ['/PID-\\d+/', '/PT-00[1-5][A-B]?/'],
    whenToUse: 'You need strict numbering rules that * and ? cannot express.',
    howItWorks: 'Wrap in /.../ or start with regex:. Up to 128 chars with a 1.5s limit. Invalid or unsafe patterns return an error.',
  },
];

export const SEARCH_DEFAULT_NOTES: string[] = [
  'Case is ignored by default. Turn on Case sensitive in the filter menu when case matters.',
  'OCR lookalikes (O/0, I/1/L, S/5, B/8) are checked automatically unless Exact only is on.',
  'Pick Fuzzy (1 or 2 edits) in the filter menu to catch typos and swapped letters on scans.',
];

export type DetectedQueryLabel =
  | 'Word'
  | 'Number'
  | 'Spec'
  | 'Tag'
  | 'Phrase'
  | 'Wildcard'
  | 'Boolean'
  | 'Proximity'
  | 'Fuzzy'
  | 'Regex';

/**
 * Lightweight client-side mirror of TagNormalizer.classify_query_type.
 * Distinguishes Proximity (NEAR/N) from Boolean so the live badge in the
 * suggestion dropdown stays specific while typing.
 */
export function classifyQueryClient(rawQuery: string): {
  modeId: SearchModeId;
  label: DetectedQueryLabel;
} {
  const s = rawQuery.trim();
  if (!s) return { modeId: 'word', label: 'Word' };

  if (
    (s.startsWith('/') && s.endsWith('/') && s.length > 2) ||
    s.toLowerCase().startsWith('regex:')
  ) {
    return { modeId: 'regex', label: 'Regex' };
  }

  if (
    (s.startsWith('"') && s.endsWith('"') && s.length > 1) ||
    (s.startsWith("'") && s.endsWith("'") && s.length > 1)
  ) {
    return { modeId: 'phrase', label: 'Phrase' };
  }

  const upper = s.toUpperCase().replace(/[()]/g, ' ');
  if (
    /\bNEAR(?:\/\d+)?\b/.test(upper) &&
    !['AND', 'OR', 'NOT'].some((op) => ` ${upper} `.includes(` ${op} `))
  ) {
    return { modeId: 'proximity', label: 'Proximity' };
  }
  if (['AND', 'OR', 'NOT'].some((op) => ` ${upper} `.includes(` ${op} `))) {
    return { modeId: 'boolean', label: 'Boolean' };
  }

  if (s.includes('*') || s.includes('?')) {
    return { modeId: 'wildcard', label: 'Wildcard' };
  }

  if (
    /^(?:>=|<=|>|<|=)/.test(s) ||
    /^\S+\.\.\S+/.test(s) ||
    /(?:±|\+\/-)/.test(s) ||
    /^\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*(?:psi|psig|psia|bar|barg|bara|kpa|mpa|pa|mm|cm|m|in|ft|gpm|lpm|v|mv|kv|a|ma|kg|lb|c|f|k|°c|°f|%)$/i.test(s)
  ) {
    return { modeId: 'spec_range', label: 'Spec' };
  }

  const tokens = s.split(/\s+/);
  if (tokens.length > 1) {
    if (
      tokens.length === 2 &&
      /^[A-Za-z]{1,4}$/.test(tokens[0]) &&
      /^\d+[A-Za-z]?$/.test(tokens[1])
    ) {
      return { modeId: 'tag', label: 'Tag' };
    }
    return { modeId: 'phrase', label: 'Phrase' };
  }

  const hasAlpha = /[A-Za-z]/.test(s);
  const hasDigit = /\d/.test(s);
  const hasSym = /[^A-Za-z0-9]/.test(s);

  if (hasAlpha && hasDigit && (hasSym || s.length >= 4)) {
    return { modeId: 'tag', label: 'Tag' };
  }
  if (hasDigit && !hasAlpha) {
    return hasSym
      ? { modeId: 'word', label: 'Spec' }
      : { modeId: 'word', label: 'Number' };
  }
  if (hasSym && !hasDigit && /["#%&/+]/.test(s)) {
    return { modeId: 'word', label: 'Spec' };
  }
  return { modeId: 'word', label: 'Word' };
}

export interface ZeroResultTip {
  id: string;
  label: string;
  detail: string;
  action:
    | { kind: 'query'; value: string }
    | { kind: 'fuzzy' }
    | { kind: 'vault' }
    | { kind: 'guide' };
}

/**
 * Builds 1-3 concrete, one-click recovery suggestions for a search with zero matches.
 */
export function buildZeroResultTips(params: {
  query: string;
  reason?: string | null;
  scope: SearchScope;
  vaultCount: number;
  includeFuzzy: boolean;
  exactOnly: boolean;
}): ZeroResultTip[] {
  const { query, reason, scope, vaultCount, includeFuzzy, exactOnly } = params;
  const q = query.trim();
  if (!q) return [];

  if (reason === 'TIMEOUT') {
    return [
      {
        id: 'regex-rules',
        label: 'Check regex limits',
        detail: 'Patterns run for up to 1.5s and 128 chars. Try a simpler pattern or * wildcard.',
        action: { kind: 'guide' },
      },
    ];
  }

  if (reason === 'NO_INDEXED_CONTENT') {
    return [];
  }

  const tips: ZeroResultTip[] = [];
  const { modeId } = classifyQueryClient(q);
  const stripped = q.replace(/^["']|["']$/g, '').trim();
  const words = stripped.split(/\s+/).filter(Boolean);

  // Multi-word phrase with no adjacent match -> offer AND / NEAR/150
  if (modeId === 'phrase' && words.length >= 2 && words.length <= 4) {
    tips.push({
      id: 'try-and',
      label: `Search ${words.join(' AND ')}`,
      detail: 'Finds pages with all these words anywhere on the sheet.',
      action: { kind: 'query', value: words.join(' AND ') },
    });
    if (words.length === 2) {
      tips.push({
        id: 'try-near',
        label: `Search ${words[0]} NEAR/150 ${words[1]}`,
        detail: 'Finds them within about 2 inches, even across lines.',
        action: { kind: 'query', value: `${words[0]} NEAR/150 ${words[1]}` },
      });
    }
  }

  // Single word/tag without wildcards -> offer prefix wildcard
  if (
    (modeId === 'word' || modeId === 'tag') &&
    !/[*?]/.test(q) &&
    words.length === 1 &&
    q.length >= 2 &&
    /^[A-Za-z0-9\-_]+$/.test(q)
  ) {
    tips.push({
      id: 'try-wildcard',
      label: `Search ${q}*`,
      detail: 'Matches anything starting with these characters.',
      action: { kind: 'query', value: `${q}*` },
    });
  }

  // Single-word / tag search without fuzzy -> offer fuzzy retry
  if ((modeId === 'word' || modeId === 'tag') && (!includeFuzzy || exactOnly)) {
    tips.push({
      id: 'try-fuzzy',
      label: 'Try fuzzy matching',
      detail: 'Catches typos, swapped letters, and rough scan text.',
      action: { kind: 'fuzzy' },
    });
  }

  // Spec / range query with no matches -> suggest checking unit or wider range
  if (modeId === 'spec_range') {
    tips.push({
      id: 'spec-syntax',
      label: 'Check range or unit syntax',
      detail: 'Try 100..500, >=150 PSI, 150 PSI ±5%, or switch Mode to Spec for DN50.',
      action: { kind: 'guide' },
    });
  }

  // Searching active PDF when more files live in the vault
  if (scope === 'ACTIVE_DOC' && vaultCount > 1) {
    tips.push({
      id: 'try-vault',
      label: `Search all ${vaultCount} vault PDFs`,
      detail: 'This term may appear in another drawing in your vault.',
      action: { kind: 'vault' },
    });
  }

  return tips.slice(0, 3);
}
