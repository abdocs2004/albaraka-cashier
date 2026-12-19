// Bundles the Electron main + preload processes with esbuild.
// Native / heavy dependencies stay external and are shipped via node_modules.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  packages: 'external',
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['electron/main/main.ts'], outfile: 'dist-electron/main/main.js', format: 'cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['electron/preload/preload.ts'], outfile: 'dist-electron/preload/preload.js', format: 'cjs', external: ['electron'] });
