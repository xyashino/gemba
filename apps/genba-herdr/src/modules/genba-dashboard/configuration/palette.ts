const ACTIVITY_BAD_RE = /fail|crash|error|blocked/;
const ACTIVITY_GOOD_RE = /passed|delivered|pr$|complete|done/;
const ACTIVITY_START_RE = /claim|start|running|dispatch/;

export const DARK_PALETTE = {
  backdrop: 'mods/genba-dashboard/art/backdrop-dark.jpg',
  canvas: '#12100E',
  rail: '#171411E8',
  header: '#181411E0',
  panel: '#1C1814DD',
  panelSelected: '#251F1AEF',
  panelHover: '#26201AE6',
  inset: '#14110EE8',
  buttonBg: '#221D18E6',
  buttonHover: '#2E2620F0',
  border: '#342B22',
  borderStrong: '#4A3D30',
  ink: '#EFE8DA',
  muted: '#A69A88',
  dim: '#756A5D',
  shu: '#D14836',
  shuSoft: '#D1483624',
  shuBorder: '#D1483688',
  kin: '#C9A45C',
  kinSoft: '#C9A45C20',
  kinMuted: '#C9A45C66',
  hisui: '#5D9C76',
  hisuiSoft: '#5D9C7622',
  aizome: '#6892C2',
  aizomeSoft: '#6892C222',
  sealInk: '#FAF3E6',
} as const;

export const LIGHT_PALETTE = {
  backdrop: 'mods/genba-dashboard/art/backdrop-light.jpg',
  canvas: '#F5F0E6',
  rail: '#EFE8DBEC',
  header: '#F5EFE3E6',
  panel: '#FAF6EDE3',
  panelSelected: '#EFE7D8F2',
  panelHover: '#F2EBDDE8',
  inset: '#F0E8DAEA',
  buttonBg: '#F4EDE0E8',
  buttonHover: '#E8DFCEEE',
  border: '#D5C9B6',
  borderStrong: '#B8A68C',
  ink: '#1F1A15',
  muted: '#5E5346',
  dim: '#877A6A',
  shu: '#B83828',
  shuSoft: '#B838281A',
  shuBorder: '#B8382877',
  kin: '#9C7629',
  kinSoft: '#9C76291A',
  kinMuted: '#9C762966',
  hisui: '#397352',
  hisuiSoft: '#3973521A',
  aizome: '#2F5882',
  aizomeSoft: '#2F58821A',
  sealInk: '#FAF5EB',
} as const;

export type Palette = {
  [K in keyof typeof DARK_PALETTE]: string;
};

export type Tone = {
  fg: string;
  bg: string;
};

export type LabeledTone = Tone & {
  label: string;
};

export const isLightHex = (hex: string | undefined): boolean => {
  if (typeof hex !== 'string' || !hex.startsWith('#') || hex.length < 7) {
    return false;
  }
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return 0.299 * r + 0.587 * g + 0.114 * b > 145;
};

export const paletteOf = (
  t: { background?: string } | null | undefined,
): Palette => (isLightHex(t?.background) ? LIGHT_PALETTE : DARK_PALETTE);

export const statusTone = (p: Palette, status: string | undefined): Tone => {
  switch (status) {
    case 'running':
      return { fg: p.aizome, bg: p.aizomeSoft };
    case 'blocked':
    case 'failing':
    case 'failed':
    case 'invalid':
      return { fg: p.shu, bg: p.shuSoft };
    case 'delivered':
    case 'merged':
    case 'passing':
    case 'passed':
    case 'ready':
      return { fg: p.hisui, bg: p.hisuiSoft };
    case 'queued':
    case 'pending':
      return { fg: p.kin, bg: p.kinSoft };
    default:
      return { fg: p.dim, bg: p.inset };
  }
};

export const inboxTone = (p: Palette, state: string): Tone => {
  switch (state) {
    case 'ready':
      return { fg: p.hisui, bg: p.hisuiSoft };
    case 'updated':
      return { fg: p.aizome, bg: p.aizomeSoft };
    case 'invalid':
      return { fg: p.shu, bg: p.shuSoft };
    case 'not_queued':
      return { fg: p.kin, bg: p.kinSoft };
    default:
      return { fg: p.dim, bg: p.inset };
  }
};

export const mergeableBadge = (
  p: Palette,
  mergeable: string | undefined,
): LabeledTone => {
  switch (mergeable) {
    case 'mergeable':
      return { fg: p.hisui, bg: p.hisuiSoft, label: 'mergeable' };
    case 'conflicting':
      return { fg: p.shu, bg: p.shuSoft, label: 'conflicting' };
    default:
      return { fg: p.kin, bg: p.kinSoft, label: mergeable ?? 'unknown' };
  }
};

export const checksBadge = (
  p: Palette,
  state: string | undefined,
): LabeledTone => {
  switch (state) {
    case 'passing':
      return { fg: p.hisui, bg: p.hisuiSoft, label: 'CI passing' };
    case 'failing':
      return { fg: p.shu, bg: p.shuSoft, label: 'CI failing' };
    case 'pending':
      return { fg: p.kin, bg: p.kinSoft, label: 'CI pending' };
    default:
      return { fg: p.dim, bg: p.inset, label: `CI ${state ?? 'unknown'}` };
  }
};

export const prStateBadge = (
  p: Palette,
  state: string | undefined,
  isDraft: boolean | undefined,
): LabeledTone => {
  const base = isDraft ? `${state ?? 'open'} · draft` : (state ?? 'open');
  if (state === 'merged') {
    return { fg: p.hisui, bg: p.hisuiSoft, label: base };
  }
  if (state === 'closed') {
    return { fg: p.shu, bg: p.shuSoft, label: base };
  }
  return {
    fg: isDraft ? p.kin : p.aizome,
    bg: isDraft ? p.kinSoft : p.aizomeSoft,
    label: base,
  };
};

export const diffLineColors = (p: Palette, line: string): Tone => {
  if (line.startsWith('+') && !line.startsWith('+++')) {
    return { fg: p.hisui, bg: p.hisuiSoft };
  }
  if (line.startsWith('-') && !line.startsWith('---')) {
    return { fg: p.shu, bg: p.shuSoft };
  }
  if (line.startsWith('@@')) {
    return { fg: p.aizome, bg: p.aizomeSoft };
  }
  if (
    line.startsWith('diff --git') ||
    line.startsWith('+++') ||
    line.startsWith('---') ||
    line.startsWith('index ')
  ) {
    return { fg: p.kin, bg: p.inset };
  }
  return { fg: p.muted, bg: '#00000000' };
};

export const activityTone = (p: Palette, kind: string): Tone => {
  if (ACTIVITY_BAD_RE.test(kind)) return { fg: p.shu, bg: p.shuSoft };
  if (ACTIVITY_GOOD_RE.test(kind)) return { fg: p.hisui, bg: p.hisuiSoft };
  if (ACTIVITY_START_RE.test(kind)) return { fg: p.aizome, bg: p.aizomeSoft };
  return { fg: p.kin, bg: p.kinSoft };
};
