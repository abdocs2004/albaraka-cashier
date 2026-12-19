import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations, schemaVersion } from '../electron/database/connection';
import { createTestApp, all, one } from './helpers';

const TABLES = [
  'users', 'roles', 'permissions', 'role_permissions', 'products', 'categories', 'customers', 'sales', 'sale_items', 'payments',
  'inventory_movements', 'expenses', 'expense_categories', 'settings', 'audit_logs', 'returns', 'return_items', 'shifts', 'invoice_counters',
];

describe('migrations', () => {
  it('creates every required table and is idempotent', () => {
    const db = openDatabase(':memory:');
    expect(runMigrations(db)).toEqual([1]);
    expect(runMigrations(db)).toEqual([]);
    expect(schemaVersion(db)).toBe(1);
    const names = all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name);
    for (const t of TABLES) expect(names).toContain(t);
  });

  it('enforces foreign keys', () => {
    const { db } = createTestApp({ seed: false });
    expect(() => db.prepare("INSERT INTO products (name, sku, category_id, unit, cost_price, selling_price, created_at, updated_at) VALUES ('x','x',999,'PIECE',1,1,'t','t')").run()).toThrow(/FOREIGN KEY/);
  });

  it('enforces unique barcodes, SKUs and invoice numbers', () => {
    const { db } = createTestApp();
    const p = one<{ barcode: string; sku: string; category_id: number }>(db, 'SELECT barcode, sku, category_id FROM products LIMIT 1');
    const ins = db.prepare("INSERT INTO products (name, sku, barcode, category_id, unit, cost_price, selling_price, created_at, updated_at) VALUES (?,?,?,?, 'PIECE',1,2,'t','t')");
    expect(() => ins.run('dup', 'NEW-SKU', p.barcode, p.category_id)).toThrow(/UNIQUE/);
    expect(() => ins.run('dup', p.sku, '6229999999999', p.category_id)).toThrow(/UNIQUE/);
    const inv = one<{ invoice_no: string }>(db, 'SELECT invoice_no FROM sales LIMIT 1').invoice_no;
    expect(() => db.prepare(`INSERT INTO sales (invoice_no, sale_date, sold_at, user_id, subtotal, total, payment_method, created_at) VALUES (?, '2026-10-01', 't', 1, 0, 0, 'CASH', 't')`).run(inv)).toThrow(/UNIQUE/);
  });

  it('rejects invalid business data at the database level', () => {
    const { db } = createTestApp();
    const cat = one<{ id: number }>(db, 'SELECT id FROM categories LIMIT 1').id;
    const ins = (cost: number, price: number, unit = 'PIECE') =>
      db.prepare("INSERT INTO products (name, sku, category_id, unit, cost_price, selling_price, created_at, updated_at) VALUES ('n', ?, ?, ?, ?, ?, 't', 't')")
        .run(`S${Math.random()}`, cat, unit, cost, price);
    expect(() => ins(100, -5)).toThrow(/CHECK/);
    expect(() => ins(-1, 5)).toThrow(/CHECK/);
    expect(() => ins(1, 5, 'BOX')).toThrow(/CHECK/);
    expect(() => db.prepare("INSERT INTO sales (invoice_no, sale_date, sold_at, user_id, subtotal, total, payment_method, created_at) VALUES ('X','d','t',1,100,999,'CASH','t')").run()).toThrow(/CHECK/); // total must equal subtotal - discount + tax
    expect(() => db.prepare("INSERT INTO sales (invoice_no, sale_date, sold_at, user_id, subtotal, total, payment_method, status, created_at) VALUES ('Y','d','t',1,100,100,'CASH','BOGUS','t')").run()).toThrow(/CHECK/);
  });

  it('allows only one open shift per user', () => {
    const { db } = createTestApp();
    const open = one<{ user_id: number }>(db, "SELECT user_id FROM shifts WHERE status='OPEN'");
    expect(() => db.prepare("INSERT INTO shifts (user_id, opened_at, opening_cash, status) VALUES (?, 't', 0, 'OPEN')").run(open.user_id)).toThrow(/UNIQUE/);
  });

  it('refuses to delete a sale referenced by items (history cannot be deleted)', () => {
    const { db } = createTestApp();
    const id = one<{ id: number }>(db, 'SELECT sale_id AS id FROM sale_items LIMIT 1').id;
    expect(() => db.prepare('DELETE FROM sales WHERE id = ?').run(id)).toThrow(/FOREIGN KEY/);
  });

  it('refuses to delete a product referenced by sales', () => {
    const { db } = createTestApp();
    const id = one<{ id: number }>(db, 'SELECT product_id AS id FROM sale_items LIMIT 1').id;
    expect(() => db.prepare('DELETE FROM products WHERE id = ?').run(id)).toThrow(/FOREIGN KEY/);
  });

  it('rolls back a failed transaction completely (atomicity)', () => {
    const { db } = createTestApp();
    const before = one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c;
    const run = db.transaction(() => {
      db.prepare("INSERT INTO sales (invoice_no, sale_date, sold_at, user_id, subtotal, total, payment_method, created_at) VALUES ('INV-ATOMIC-1','2026-10-01','t',1,100,100,'CASH','t')").run();
      db.prepare("INSERT INTO sale_items (sale_id, product_id, product_name, unit, quantity_milli, unit_price, cost_price, line_total) VALUES (last_insert_rowid(), 99999,'x','PIECE',1000,100,50,100)").run(); // bad product FK
    });
    expect(run).toThrow();
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c).toBe(before);
  });
});
