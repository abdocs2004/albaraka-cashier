// Generates a sample Excel workbook with the REAL export service from a freshly seeded in-memory database.
// Usage: npm run sample:xlsx -- [output.xlsx]
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const entry = path.resolve('scripts/export-sample.ts');
const out = path.resolve('dist-electron/export-sample.mjs');
await build({ entryPoints: [entry], bundle: true, platform: 'node', packages: 'external', format: 'esm', outfile: out, logLevel: 'error' });
process.argv[2] ??= 'AlBarakaPOS_Sample_Report.xlsx';
await import(pathToFileURL(out).href);
