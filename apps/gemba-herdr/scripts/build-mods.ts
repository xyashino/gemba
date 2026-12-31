import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PKG_DIR = resolve(import.meta.dir, '..');
const DIST_DIR = join(PKG_DIR, 'dist');
const HERDR_EXTERNALS = ['gpui-kit', 'gpui-base', 'herdr'];
const TEXT_ASSET_DTS = 'declare const text: string;\nexport default text;\n';

const MOD_BUNDLES = [
  {
    name: 'gemba-auto-rename',
    entry: join(PKG_DIR, 'src/modules/gemba-auto-rename/presentation/main.ts'),
    staticDir: join(PKG_DIR, 'mods/gemba-auto-rename'),
  },
  {
    name: 'gemba-dashboard',
    entry: join(PKG_DIR, 'src/modules/gemba-dashboard/presentation/main.ts'),
    staticDir: join(PKG_DIR, 'mods/gemba-dashboard'),
  },
  {
    name: 'sheet-side-gemba',
    entry: join(PKG_DIR, 'src/modules/sheet-side-gemba/upstream/main.ts'),
    staticDir: join(PKG_DIR, 'mods/sheet-side-gemba'),
  },
  {
    name: 'sheet-tabs-gemba',
    entry: join(PKG_DIR, 'src/modules/sheet-tabs-gemba/upstream/main.ts'),
    staticDir: join(PKG_DIR, 'mods/sheet-tabs-gemba'),
  },
];

for (const mod of MOD_BUNDLES) {
  const outdir = join(DIST_DIR, mod.name);
  mkdirSync(outdir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [mod.entry],
    outdir,
    naming: 'main.js',
    target: 'browser',
    format: 'esm',
    external: HERDR_EXTERNALS,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  writeFileSync(join(outdir, 'main.d.ts'), TEXT_ASSET_DTS);
  cpSync(mod.staticDir, outdir, { recursive: true });
}
