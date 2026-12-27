export interface DustMoteSpec {
  id: number;
  leftPct: number;
  bottomPx: number;
  sizePx: number;
  delayS: number;
  durationS: number;
  driftX: number;
  driftY: number;
  opacity: number;
}

export interface PuddleSpec {
  id: number;
  leftPct: number;
  bottomPx: number;
  widthPx: number;
  heightPx: number;
  tint: 'cool' | 'amber' | 'crimson';
}

export interface WaterDropletSpec {
  id: string;
  leftPx: number;
  dxPx: number;
  dyPx: number;
  sizePx: number;
  kind: 'fall' | 'takeoff' | 'land';
}

// Deterministic pseudo-random helper so SSR and client hydration stay 100% identical.
function seeded(index: number, salt: number): number {
  const x = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

export const DUST_MOTES: DustMoteSpec[] = Array.from({ length: 14 }, (_, i) => ({
  id: i + 1,
  leftPct: +(8 + seeded(i, 31) * 86).toFixed(2),
  bottomPx: Math.round(34 + seeded(i, 32) * 180),
  sizePx: +(1.5 + seeded(i, 33) * 2.1).toFixed(1),
  delayS: +(-(seeded(i, 34) * 6.0)).toFixed(2),
  durationS: +(5.4 + seeded(i, 35) * 4.2).toFixed(2),
  driftX: Math.round(-16 + seeded(i, 36) * 32),
  driftY: Math.round(-20 + seeded(i, 37) * 16),
  opacity: +(0.24 + seeded(i, 38) * 0.34).toFixed(2),
}));

export const PUDDLES: PuddleSpec[] = [
  { id: 1, leftPct: 2, bottomPx: 2, widthPx: 210, heightPx: 30, tint: 'cool' },
  { id: 2, leftPct: 24, bottomPx: 10, widthPx: 196, heightPx: 28, tint: 'amber' },
  { id: 3, leftPct: 45, bottomPx: 0, widthPx: 250, heightPx: 36, tint: 'cool' },
  { id: 4, leftPct: 69, bottomPx: 6, widthPx: 215, heightPx: 30, tint: 'crimson' },
  { id: 5, leftPct: 84, bottomPx: 16, widthPx: 170, heightPx: 24, tint: 'amber' },
];

export const FALL_DROPLETS: WaterDropletSpec[] = [
  { id: 'fd1', leftPx: 44, dxPx: -54, dyPx: -30, sizePx: 4, kind: 'fall' },
  { id: 'fd2', leftPx: 49, dxPx: -32, dyPx: -48, sizePx: 3.5, kind: 'fall' },
  { id: 'fd3', leftPx: 54, dxPx: -10, dyPx: -54, sizePx: 3, kind: 'fall' },
  { id: 'fd4', leftPx: 57, dxPx: 14, dyPx: -50, sizePx: 3.5, kind: 'fall' },
  { id: 'fd5', leftPx: 61, dxPx: 36, dyPx: -40, sizePx: 4, kind: 'fall' },
  { id: 'fd6', leftPx: 65, dxPx: 54, dyPx: -26, sizePx: 3, kind: 'fall' },
];

export const TAKEOFF_DROPLETS: WaterDropletSpec[] = [
  { id: 'td1', leftPx: 42, dxPx: -40, dyPx: -28, sizePx: 3, kind: 'takeoff' },
  { id: 'td2', leftPx: 50, dxPx: -18, dyPx: -38, sizePx: 3.5, kind: 'takeoff' },
  { id: 'td3', leftPx: 58, dxPx: 18, dyPx: -36, sizePx: 3.5, kind: 'takeoff' },
  { id: 'td4', leftPx: 66, dxPx: 42, dyPx: -24, sizePx: 3, kind: 'takeoff' },
];

export const LAND_DROPLETS: WaterDropletSpec[] = [
  { id: 'ld1', leftPx: 40, dxPx: -58, dyPx: -26, sizePx: 4, kind: 'land' },
  { id: 'ld2', leftPx: 47, dxPx: -36, dyPx: -44, sizePx: 3.5, kind: 'land' },
  { id: 'ld3', leftPx: 53, dxPx: -8, dyPx: -52, sizePx: 3.5, kind: 'land' },
  { id: 'ld4', leftPx: 59, dxPx: 22, dyPx: -46, sizePx: 3.5, kind: 'land' },
  { id: 'ld5', leftPx: 64, dxPx: 44, dyPx: -34, sizePx: 4, kind: 'land' },
  { id: 'ld6', leftPx: 68, dxPx: 60, dyPx: -20, sizePx: 3, kind: 'land' },
];
