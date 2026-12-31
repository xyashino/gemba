import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const textAssetPlugin = {
  name: 'gemba-herdr-text-assets',
  load(id: string) {
    if (
      !id.endsWith('.svg') &&
      !/\/gemba-herdr\/(mods|dist)\/.*\.js$/.test(id)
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
  },
});
