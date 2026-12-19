// Generates a sample workbook from a freshly seeded in-memory DB using the real export service.
import path from 'node:path';
import { createContainer } from '../electron/app/container';
import { silentLogger } from '../electron/core/logger';
import { openDatabase, runMigrations } from '../electron/database/connection';
import { seedDatabase } from '../electron/database/seed/seed';

const out = process.argv[2] ?? 'AlBarakaPOS_Sample_Report.xlsx';
const now = new Date();
const db = openDatabase(':memory:');
runMigrations(db);
seedDatabase(db, { now, bcryptRounds: 4 });
const c = createContainer({ db, logger: silentLogger, bcryptRounds: 4 });
const opts = c.reports.filterOptions();
await c.excel.exportToFile({ dateFrom: opts.defaultDateFrom, dateTo: opts.defaultDateTo }, path.resolve(out));
console.log('written', path.resolve(out));
