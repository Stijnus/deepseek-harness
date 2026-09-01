import { defineConfig } from 'tsdown'

/** Build the provider and its independently testable boundaries. */
export default defineConfig({
  entry: ['lib/types/index.js', 'lib/types/invariant.js', 'lib/types/collector.js', 'lib/types/keyring.js', 'lib/types/database.types.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
