import { defineConfig } from 'tsdown'

/** Build the service seam, crypto helpers, and invariant companion. */
export default defineConfig([
  {
    entry: ['lib/types/index.js', 'lib/types/crypto.js', 'lib/types/invariant.js'],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  },
])
