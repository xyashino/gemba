import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { ensurePrivateDir } from '@repo/os-kit/fs/private-dir';
import { z } from 'zod';

const APP_DIR = 'genba';
const TUNNELS_DIR = 'tunnels';
const HASH_LENGTH = 16;
const FILE_MODE = 0o600;

const tunnelRecordSchema = z.object({
  targetKey: z.string().min(1),
  sshTarget: z.string().nullable(),
  cwd: z.string().min(1),
  remotePort: z.number().int().min(1).max(65_535),
  localPort: z.number().int().min(1).max(65_535),
  token: z.string(),
  sshPid: z.number().int().positive().nullable(),
  lastEventSeq: z.number().int().nonnegative(),
  updatedAt: z.number().nonnegative(),
});

type Env = Readonly<Record<string, string | undefined>>;

export type TunnelRecord = z.infer<typeof tunnelRecordSchema>;

export type TunnelCacheOptions = {
  dir?: string;
  env?: Env;
  home?: string;
};

export type TunnelCache = {
  dir: string;
  get: (targetKey: string) => TunnelRecord | null;
  set: (record: TunnelRecord) => void;
  delete: (targetKey: string) => boolean;
  list: () => TunnelRecord[];
  pruneDead: (isAlive: (pid: number) => boolean) => TunnelRecord[];
};

const baseStateDirOf = (env: Env, home: string): string => {
  const stateHome = env['XDG_STATE_HOME'];
  return stateHome !== undefined && isAbsolute(stateHome)
    ? stateHome
    : join(home, '.local', 'state');
};

const recordPathOf = (dir: string, targetKey: string): string =>
  join(dir, `${targetKey}.json`);

const readRecordFile = (path: string): TunnelRecord | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    const result = tunnelRecordSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
};

export const tunnelTargetKey = (
  sshTarget: string | null | undefined,
  cwd: string,
): string =>
  createHash('sha256')
    .update(JSON.stringify([sshTarget ?? null, cwd]))
    .digest('hex')
    .slice(0, HASH_LENGTH);

export const tunnelsDirOf = (
  env: Env = process.env,
  home: string = homedir(),
): string => join(baseStateDirOf(env, home), APP_DIR, TUNNELS_DIR);

export const createTunnelCache = (
  options: TunnelCacheOptions = {},
): TunnelCache => {
  const dir = options.dir ?? tunnelsDirOf(options.env, options.home);
  const memory = new Map<string, TunnelRecord>();

  const removeFile = (targetKey: string): void => {
    const path = recordPathOf(dir, targetKey);
    if (existsSync(path)) {
      rmSync(path, { force: true });
    }
  };

  const get = (targetKey: string): TunnelRecord | null => {
    const cached = memory.get(targetKey);
    if (cached !== undefined) return cached;
    const loaded = readRecordFile(recordPathOf(dir, targetKey));
    if (loaded !== null) {
      memory.set(targetKey, loaded);
    }
    return loaded;
  };

  const set = (record: TunnelRecord): void => {
    const validated = tunnelRecordSchema.parse(record);
    ensurePrivateDir(dir);
    const path = recordPathOf(dir, validated.targetKey);
    writeFileSync(path, JSON.stringify(validated), {
      encoding: 'utf8',
      mode: FILE_MODE,
    });
    chmodSync(path, FILE_MODE);
    memory.set(validated.targetKey, validated);
  };

  const del = (targetKey: string): boolean => {
    const hadMemory = memory.delete(targetKey);
    const path = recordPathOf(dir, targetKey);
    const hadFile = existsSync(path);
    if (hadFile) {
      rmSync(path, { force: true });
    }
    return hadMemory || hadFile;
  };

  const list = (): TunnelRecord[] => {
    const merged = new Map<string, TunnelRecord>(memory);
    if (existsSync(dir)) {
      for (const entry of readdirSync(dir)) {
        if (!entry.endsWith('.json')) continue;
        const loaded = readRecordFile(join(dir, entry));
        if (loaded !== null && !merged.has(loaded.targetKey)) {
          memory.set(loaded.targetKey, loaded);
          merged.set(loaded.targetKey, loaded);
        }
      }
    }
    return [...merged.values()];
  };

  const pruneDead = (isAlive: (pid: number) => boolean): TunnelRecord[] => {
    const pruned: TunnelRecord[] = [];
    for (const record of list()) {
      if (record.sshPid !== null && !isAlive(record.sshPid)) {
        memory.delete(record.targetKey);
        removeFile(record.targetKey);
        pruned.push(record);
      }
    }
    return pruned;
  };

  return {
    dir,
    get,
    set,
    delete: del,
    list,
    pruneDead,
  };
};
