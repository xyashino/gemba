const GENBA_PREFIX = 'genba:';
const REPO_HASH_SUFFIX_RE = /-[0-9a-f]{6}$/i;
export const GLOBAL_DASHBOARD_SPACE_NAME = 'gemba:dashboard';

export type ParsedGembaSpace = {
  repo: string;
  cell: string;
  raw: string;
};

export const parseGembaSpace = (
  name: string | null | undefined,
): ParsedGembaSpace | null => {
  if (!name || !name.startsWith(GENBA_PREFIX)) return null;
  const rest = name.slice(GENBA_PREFIX.length);
  const sep = rest.lastIndexOf(':');
  if (sep <= 0 || sep === rest.length - 1) return null;
  return {
    repo: rest.slice(0, sep).replace(REPO_HASH_SUFFIX_RE, ''),
    cell: rest.slice(sep + 1),
    raw: name,
  };
};

export const isGembaSpace = (name: string | null | undefined): boolean =>
  parseGembaSpace(name) !== null;

export const isDashboardSpace = (name: string | null | undefined): boolean =>
  name === GLOBAL_DASHBOARD_SPACE_NAME ||
  parseGembaSpace(name)?.cell === 'dashboard';

export const gembaCellLabel = (name: string | null | undefined): string => {
  const parsed = parseGembaSpace(name);
  return parsed ? parsed.cell : (name ?? '');
};
