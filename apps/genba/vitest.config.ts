import { readFileSync } from 'node:fs';
import { configDefaults, defineConfig } from 'vitest/config';

const textAssetPlugin = {
  name: 'genba-text-assets',
  load(id: string) {
    if (
      !/\.(md|yml|sql|svg)$/.test(id) &&
      !/\/herdr-genba-mod\/(mods|dist)\/.*\.js$/.test(id)
    ) {
      return null;
    }
    return `export default ${JSON.stringify(readFileSync(id, 'utf8'))};`;
  },
};

export default defineConfig({
  plugins: [textAssetPlugin],
  test: {
    environment: 'node',
    exclude: [...configDefaults.exclude, 'src/__e2e__/**'],
    globalSetup: '../../packages/os-kit/src/__tests__/support/temp-root.ts',
  },
});
