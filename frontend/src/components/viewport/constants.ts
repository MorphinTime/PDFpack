export interface PreviewResolutionOption {
  dpi: number;
  label: string;
  tier: string;
}

export const PREVIEW_RESOLUTIONS: PreviewResolutionOption[] = [
  { dpi: 72, label: '72 DPI', tier: 'Draft' },
  { dpi: 100, label: '100 DPI', tier: 'Compact' },
  { dpi: 150, label: '150 DPI', tier: 'Default' },
  { dpi: 200, label: '200 DPI', tier: 'High Quality' },
  { dpi: 300, label: '300 DPI', tier: 'Max' },
];
