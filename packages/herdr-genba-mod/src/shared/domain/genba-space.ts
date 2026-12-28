const GENBA_PREFIX = 'genba:';

export type ParsedGenbaSpace = {
  repo: string;
  cell: string;
};

export const parseGenbaSpace = (
  name: string | null | undefined,
): ParsedGenbaSpace | null => {
  if (!name || !name.startsWith(GENBA_PREFIX)) return null;
  const rest = name.slice(GENBA_PREFIX.length);
  const sep = rest.lastIndexOf(':');
  if (sep <= 0 || sep === rest.length - 1) return null;
  return {
    repo: rest.slice(0, sep),
    cell: rest.slice(sep + 1),
  };
};

export const isDashboardSpace = (name: string | null | undefined): boolean =>
  parseGenbaSpace(name)?.cell === 'dashboard';
