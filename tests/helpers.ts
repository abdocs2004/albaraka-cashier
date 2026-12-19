import { createContainer, type Container } from '../electron/app/container';
import type { Clock } from '../electron/core/clock';
import { silentLogger } from '../electron/core/logger';
import { openDatabase, runMigrations, type Db } from '../electron/database/connection';
import { seedDatabase } from '../electron/database/seed/seed';

export class TestClock implements Clock {
  constructor(public current: Date) {}
  now(): Date { return new Date(this.current); }
  advanceMinutes(m: number) { this.current = new Date(this.current.getTime() + m * 60_000); }
}

/** A fixed "now" so seeded data and date-based assertions are deterministic. */
export const NOW = new Date(2026, 9, 1, 21, 35, 0);

export function createTestApp(opts: { seed?: boolean } = {}): { db: Db; container: Container; clock: TestClock } {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const clock = new TestClock(NOW);
  if (opts.seed !== false) seedDatabase(db, { now: NOW, bcryptRounds: 4 });
  const container = createContainer({ db, logger: silentLogger, clock, bcryptRounds: 4 });
  return { db, container, clock };
}

export const one = <T>(db: Db, sql: string, ...params: unknown[]): T => db.prepare(sql).get(...params) as T;
export const all = <T>(db: Db, sql: string, ...params: unknown[]): T[] => db.prepare(sql).all(...params) as T[];

import type { SessionUser } from '../shared/types';

export async function loginAs(c: Container, who: 'admin' | 'cashier' | 'sara', senderId = 1): Promise<SessionUser> {
  const pw = { admin: 'Admin@123', cashier: 'Cashier@123', sara: 'Sara@12345' }[who];
  return c.auth.login({ username: who, password: pw }, senderId);
}

export const productId = (db: Db, name: string): number => one<{ id: number }>(db, 'SELECT id FROM products WHERE name = ?', name).id;
export const stockOf = (db: Db, name: string): number => one<{ s: number }>(db, 'SELECT stock_milli s FROM products WHERE name = ?', name).s;
export const cashPay = (total: number, tendered?: number) => [{ method: 'CASH' as const, amount: total, ...(tendered ? { tendered } : {}) }];
