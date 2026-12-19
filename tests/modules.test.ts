import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BusinessRuleError, ConflictError, ForbiddenError, ValidationError } from '../electron/core/errors';
import { all, cashPay, createTestApp, loginAs, one, productId, stockOf } from './helpers';

const newProduct = (over: Record<string, unknown> = {}) => ({ name: 'منتج تجريبي', categoryId: 1, unit: 'PIECE', costPrice: 1000, sellingPrice: 2000, minStockMilli: 5000, initialStockMilli: 20000, ...over });

describe('products', () => {
  it('creates a product with opening stock and a PURCHASE movement; auto SKU', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const p = container.products.create(admin, newProduct({ barcode: '6221234567890' }));
    expect(p).toMatchObject({ name: 'منتج تجريبي', sellingPrice: 2000, stockMilli: 20000, isActive: true });
    expect(p.sku).toMatch(/^PRD-\d{5}$/);
    const m = one<{ type: string; new_milli: number }>(db, 'SELECT type, new_milli FROM inventory_movements WHERE product_id = ?', p.id);
    expect(m).toMatchObject({ type: 'PURCHASE', new_milli: 20000 });
  });

  it('validates input in Arabic and rejects duplicate barcode / SKU', async () => {
    const { container } = createTestApp();
    const admin = await loginAs(container, 'admin');
    expect(() => container.products.create(admin, newProduct({ name: '' }))).toThrow('اسم المنتج مطلوب');
    expect(() => container.products.create(admin, newProduct({ sellingPrice: -5 }))).toThrow('المبلغ لا يمكن أن يكون سالباً');
    expect(() => container.products.create(admin, newProduct({ initialStockMilli: -1000 }))).toThrow('الكمية لا يمكن أن تكون سالبة');
    expect(() => container.products.create(admin, newProduct({ initialStockMilli: 1500 }))).toThrow('كميات صحيحة');
    const existing = container.products.list(admin, {})[0]!;
    expect(() => container.products.create(admin, newProduct({ barcode: existing.barcode }))).toThrow(ConflictError);
    expect(() => container.products.create(admin, newProduct({ sku: existing.sku }))).toThrow(ConflictError);
  });

  it('cashiers see products but never the purchase cost and cannot manage them', async () => {
    const { container } = createTestApp();
    const cashier = await loginAs(container, 'cashier', 2);
    const list = container.products.list(cashier, {});
    expect(list.length).toBeGreaterThanOrEqual(30);
    expect(list.every((p) => p.costPrice === null)).toBe(true);
    for (const perm of ['products.manage', 'products.price', 'categories.manage', 'inventory.adjust'] as const) expect(() => container.auth.authorize(2, perm)).toThrow(ForbiddenError);
  });

  it('price changes need the price permission and are audited with old -> new', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const p = container.products.list(admin, { search: 'شاي' })[0]!;
    const upd = container.products.update(admin, { id: p.id, name: p.name, sku: p.sku, barcode: p.barcode ?? undefined, categoryId: p.categoryId, unit: p.unit, costPrice: p.costPrice!, sellingPrice: 2500, minStockMilli: p.minStockMilli });
    expect(upd.sellingPrice).toBe(2500);
    expect(one<{ details: string }>(db, "SELECT details FROM audit_logs WHERE action='PRICE_CHANGED' ORDER BY id DESC LIMIT 1").details).toContain('20.00 إلى 25.00');
    const limited = { ...admin, permissions: admin.permissions.filter((x) => x !== 'products.price') };
    expect(() => container.products.update(limited, { id: p.id, name: p.name, sku: p.sku, categoryId: p.categoryId, unit: p.unit, costPrice: p.costPrice!, sellingPrice: 9999, minStockMilli: 0 })).toThrow(ForbiddenError);
  });

  it('deactivate/reactivate; delete only when never sold', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const fresh = container.products.create(admin, newProduct());
    container.products.setActive(admin, { id: fresh.id, isActive: false });
    expect(container.products.list(admin, { status: 'INACTIVE' }).map((p) => p.id)).toContain(fresh.id);
    container.products.delete(admin, { id: fresh.id });
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM products WHERE id = ?', fresh.id).c).toBe(0);
    const sold = productId(db, 'شاي');
    expect(() => container.products.delete(admin, { id: sold })).toThrow(BusinessRuleError);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM products WHERE id = ?', sold).c).toBe(1);
  });

  it('search by name, SKU and barcode', async () => {
    const { container } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const p = container.products.list(admin, {})[5]!;
    for (const q of [p.name.slice(0, 4), p.sku, p.barcode!]) expect(container.products.list(admin, { search: q }).map((x) => x.id)).toContain(p.id);
    expect(container.products.list(admin, { search: 'لا يوجد منتج بهذا الاسم' })).toEqual([]);
  });
});

describe('categories', () => {
  it('create / rename / deactivate with unique names', async () => {
    const { container } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const c = container.categories.save(admin, { name: 'تورتات', description: 'تورتات المناسبات' });
    expect(container.categories.list().find((x) => x.id === c.id)).toMatchObject({ name: 'تورتات', isActive: true, productCount: 0 });
    expect(() => container.categories.save(admin, { name: 'تورتات' })).toThrow(ConflictError);
    expect(container.categories.save(admin, { id: c.id, name: 'تورتات فاخرة' }).name).toBe('تورتات فاخرة');
    container.categories.setActive(admin, { id: c.id, isActive: false });
    expect(container.categories.list().find((x) => x.id === c.id)?.isActive).toBe(false);
    expect(() => container.categories.save(admin, { name: 'x' })).toThrow('اسم التصنيف مطلوب');
  });
});

describe('inventory', () => {
  it('add / remove / stocktake / waste each create a movement with previous & new balance and an audit entry', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const id = productId(db, 'شاي');
    const start = stockOf(db, 'شاي');
    container.inventory.adjust(admin, { productId: id, mode: 'ADD', quantityMilli: 50000, reason: 'توريد جديد', unitCost: 700 }, false);
    container.inventory.adjust(admin, { productId: id, mode: 'REMOVE', quantityMilli: 5000, reason: 'استخدام داخلي' }, false);
    container.inventory.adjust(admin, { productId: id, mode: 'WASTE', quantityMilli: 2000, reason: 'تالف' }, false);
    container.inventory.adjust(admin, { productId: id, mode: 'SET', quantityMilli: 100000, reason: 'جرد' }, false);
    const m = all<{ type: string; change_milli: number; previous_milli: number; new_milli: number; reason: string }>(db, 'SELECT * FROM inventory_movements WHERE product_id = ? ORDER BY id DESC LIMIT 4', id).reverse();
    expect(m.map((x) => x.type)).toEqual(['PURCHASE', 'MANUAL', 'WASTE', 'STOCKTAKE']);
    expect(m[0]).toMatchObject({ previous_milli: start, new_milli: start + 50000 });
    expect(m[3]).toMatchObject({ new_milli: 100000, reason: 'جرد' });
    expect(stockOf(db, 'شاي')).toBe(100000);
    expect(one<{ c: number }>(db, 'SELECT cost_price c FROM products WHERE id = ?', id).c).toBe(700);
    expect(one<{ c: number }>(db, "SELECT COUNT(*) c FROM audit_logs WHERE entity='product' AND entity_id = ? AND action IN ('STOCK_ADDED','STOCK_REMOVED','STOCK_ADJUSTED')", String(id)).c).toBe(4);
  });

  it('rejects removing more than available, missing reason, and no-op stocktakes', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const id = productId(db, 'شاي');
    expect(() => container.inventory.adjust(admin, { productId: id, mode: 'REMOVE', quantityMilli: 99999000, reason: 'سبب' }, false)).toThrow('غير كافية');
    expect(() => container.inventory.adjust(admin, { productId: id, mode: 'ADD', quantityMilli: 1000, reason: '' }, false)).toThrow('السبب مطلوب');
    expect(() => container.inventory.adjust(admin, { productId: id, mode: 'SET', quantityMilli: stockOf(db, 'شاي'), reason: 'جرد' }, false)).toThrow('مطابقة');
    expect(() => container.inventory.adjust(admin, { productId: id, mode: 'ADD', quantityMilli: -5, reason: 'سالب' }, false)).toThrow(ValidationError);
  });

  it('inventory list: statuses, totals, value = stock x cost, filters; movement log pagination', async () => {
    const { container, db } = createTestApp();
    const inv = container.inventory.list({});
    expect(inv.rows.find((r) => r.name === 'تشيز كيك')?.status).toBe('OUT');
    expect(inv.rows.find((r) => r.name === 'كرواسون سادة')?.status).toBe('LOW');
    expect(inv.rows.find((r) => r.name === 'رغيف بلدي')?.stockValue).toBe(Math.round((one<{ c: number; s: number }>(db, "SELECT cost_price c, stock_milli s FROM products WHERE name='رغيف بلدي'").c * stockOf(db, 'رغيف بلدي')) / 1000));
    expect(inv.totalValue).toBe(inv.rows.reduce((a, r) => a + r.stockValue, 0));
    expect(inv.outCount).toBeGreaterThan(0);
    expect(container.inventory.list({ status: 'OUT' }).rows.every((r) => r.status === 'OUT')).toBe(true);
    const page = container.inventory.movements({ productId: productId(db, 'شاي'), limit: 5, offset: 0 });
    expect(page.rows).toHaveLength(5);
    expect(page.total).toBeGreaterThan(5);
    expect(container.inventory.movements({ type: 'WASTE', limit: 500 }).rows.every((r) => r.type === 'WASTE')).toBe(true);
  });
});

describe('customers & expenses', () => {
  it('customers: create, unique phone, edit, stats update after a sale', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const c = container.customers.save(admin, { name: 'ليلى حسن', phone: '01099998888', address: 'الجيزة' });
    expect(c).toMatchObject({ orders: 0, totalSpent: 0, lastPurchase: null });
    expect(() => container.customers.save(admin, { name: 'آخر', phone: '01099998888' })).toThrow(ConflictError);
    expect(() => container.customers.save(admin, { name: 'x' })).toThrow('اسم العميل مطلوب');
    expect(container.customers.save(admin, { id: c.id, name: 'ليلى حسن علي', phone: '01099998888' }).name).toBe('ليلى حسن علي');
    container.sales.create(admin, { items: [{ productId: productId(db, 'شاي'), quantityMilli: 1000 }], payments: cashPay(2280), customerId: c.id });
    const d = container.customers.get({ id: c.id });
    expect(d).toMatchObject({ orders: 1, totalSpent: 2280 });
    expect(d.lastPurchase).not.toBeNull();
    expect(d.recent).toHaveLength(1);
    expect(container.customers.list({ search: '0109999' }).map((x) => x.id)).toContain(c.id);
  });

  it('a sale does not require a customer', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    expect(container.sales.create(admin, { items: [{ productId: productId(db, 'شاي'), quantityMilli: 1000 }], payments: cashPay(2280) }).customer).toBeNull();
  });

  it('expenses: create / update / delete with validation and audit; totals', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const cat = container.expenses.categories()[0]!;
    const e = container.expenses.save(admin, { categoryId: cat.id, description: 'فاتورة اختبار', amount: 12345, expenseDate: '2026-10-01' });
    expect(e).toMatchObject({ amount: 12345, categoryName: cat.name, paidFromDrawer: false });
    expect(() => container.expenses.save(admin, { categoryId: cat.id, description: 'وصف', amount: 0, expenseDate: '2026-10-01' })).toThrow('أكبر من صفر');
    expect(() => container.expenses.save(admin, { categoryId: cat.id, description: 'وصف', amount: -5, expenseDate: '2026-10-01' })).toThrow(ValidationError);
    expect(container.expenses.save(admin, { id: e.id, categoryId: cat.id, description: 'فاتورة معدلة', amount: 20000, expenseDate: '2026-10-01' }).amount).toBe(20000);
    const list = container.expenses.list({ dateFrom: '2026-10-01', dateTo: '2026-10-01' });
    expect(list.total).toBe(list.rows.reduce((a, r) => a + r.amount, 0));
    container.expenses.delete(admin, { id: e.id });
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM expenses WHERE id = ?', e.id).c).toBe(0);
    expect(all<{ action: string }>(db, "SELECT action FROM audit_logs WHERE action LIKE 'EXPENSE_%' ORDER BY id DESC LIMIT 3").map((r) => r.action)).toEqual(['EXPENSE_DELETED', 'EXPENSE_UPDATED', 'EXPENSE_CREATED']);
    expect(() => container.auth.authorize(1, 'expenses.manage')).not.toThrow();
  });
});

describe('shifts', () => {
  it('open -> sell -> close computes expected cash and the difference; cannot close twice', async () => {
    const { container, db } = createTestApp();
    const sara = await loginAs(container, 'sara', 3);
    expect(container.shifts.current(sara)).toBeNull();
    const sh = container.shifts.open(sara, { openingCash: 50000 });
    expect(() => container.shifts.open(sara, { openingCash: 1 })).toThrow('وردية مفتوحة');
    const id = productId(db, 'شاي');
    container.sales.create(sara, { items: [{ productId: id, quantityMilli: 2000 }], payments: cashPay(4560, 5000) }); // cash 45.60
    container.sales.create(sara, { items: [{ productId: id, quantityMilli: 1000 }], payments: [{ method: 'CARD', amount: 2280 }] });
    const live = container.shifts.current(sara)!;
    expect(live).toMatchObject({ cashSales: 4560, cardSales: 2280, totalSales: 6840, invoiceCount: 2, expectedNow: 50000 + 4560 });
    const closed = container.shifts.close(sara, { shiftId: sh.id, actualCash: 54000, notes: 'نقص بسيط' });
    expect(closed).toMatchObject({ status: 'CLOSED', expectedCash: 54560, actualCash: 54000, difference: -560 });
    expect(() => container.shifts.close(sara, { shiftId: sh.id, actualCash: 1 })).toThrow('مغلقة');
    expect(() => container.sales.create(sara, { items: [{ productId: id, quantityMilli: 1000 }], payments: cashPay(2280) })).toThrow('فتح الوردية');
  });

  it('drawer expenses and cash refunds reduce the expected cash; users only see their own shifts', async () => {
    const { container, db } = createTestApp();
    const sara = await loginAs(container, 'sara', 3);
    const admin = await loginAs(container, 'admin', 1);
    const sh = container.shifts.open(sara, { openingCash: 10000 });
    const sale = container.sales.create(sara, { items: [{ productId: productId(db, 'كوكيز شوكولاتة'), quantityMilli: 2000 }], payments: cashPay(7980) });
    container.expenses.save(admin, { categoryId: container.expenses.categories()[0]!.id, description: 'مصروف من الدرج', amount: 1500, expenseDate: '2026-10-01', paidFromDrawer: true });
    container.sales.returnItems(admin, { saleId: sale.id, reason: 'مرتجع نقدي', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 1000 }] });
    const s = container.shifts.get(sara, { shiftId: sh.id });
    expect(s).toMatchObject({ cashExpenses: 1500, cashRefunds: 3990, expectedNow: 10000 + 7980 - 1500 - 3990 });
    const cashier = await loginAs(container, 'cashier', 2);
    expect(() => container.shifts.get(cashier, { shiftId: sh.id })).toThrow(ForbiddenError);
    expect(container.shifts.list(cashier, {}).every((x) => x.userName === 'أحمد محمد')).toBe(true);
    expect(container.shifts.list(admin, {}).length).toBeGreaterThan(container.shifts.list(cashier, {}).length);
  });
});

describe('settings', () => {
  it('admin updates are validated, applied immediately and audited', async () => {
    const { container } = createTestApp();
    const admin = await loginAs(container, 'admin');
    expect(container.settings.dto()).toMatchObject({ taxEnabled: true, taxRatePercent: 14, receiptWidthMm: 80, shopName: 'مخبز وحلويات البركة' });
    container.settings.update({ taxRatePercent: 5, taxEnabled: false, receiptWidthMm: 58, allowCashierDiscount: true, cashierMaxDiscountPercent: 8, shopName: 'مخبز جديد' });
    expect(container.settings.dto()).toMatchObject({ taxEnabled: false, taxRatePercent: 5, receiptWidthMm: 58, allowCashierDiscount: true, cashierMaxDiscountPercent: 8, shopName: 'مخبز جديد' });
    const cashier = await loginAs(container, 'cashier', 2);
    expect(container.settings.posConfig(cashier)).toMatchObject({ canDiscount: true, maxDiscountPercent: 8, taxEnabled: false });
    expect(container.settings.posConfig(admin)).toMatchObject({ canDiscount: true, maxDiscountPercent: 100 });
    expect(() => container.auth.authorize(2, 'settings.manage')).toThrow(ForbiddenError);
  });
});

describe('backup & restore', () => {
  const dirs = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'albk-')); return { d, db: path.join(d, 'database', 'albaraka.db'), backups: path.join(d, 'backups') }; };

  it('creates a timestamped, verified backup and never overwrites an existing one', async () => {
    const { container } = createTestApp();
    const t = dirs();
    container.paths.backupsDir = t.backups;
    const admin = await loginAs(container, 'admin');
    const a = await container.backup.create(admin);
    const b = await container.backup.create(admin);
    expect(path.basename(a.filePath!)).toMatch(/^AlBarakaPOS_Backup_2026-10-01_213500\.db$/);
    expect(path.basename(b.filePath!)).toBe('AlBarakaPOS_Backup_2026-10-01_213500_2.db');
    expect(a.sizeBytes).toBeGreaterThan(100000);
    expect(container.backup.list()).toHaveLength(2);
    const custom = await container.backup.create(admin, path.join(t.d, 'usb'));
    expect(fs.existsSync(custom.filePath!)).toBe(true);
    fs.rmSync(t.d, { recursive: true, force: true });
  });

  it('restore: verifies the file, takes a safety backup, swaps data on next start, and the app still works', async () => {
    const { applyPendingRestore, verifyDatabaseFile } = await import('../electron/modules/backup/backup.service');
    const { openDatabase, runMigrations } = await import('../electron/database/connection');
    const { createContainer } = await import('../electron/app/container');
    const { silentLogger } = await import('../electron/core/logger');
    const t = dirs();
    // a real on-disk database that will be "the live one"
    const live = openDatabase(t.db);
    runMigrations(live);
    const { seedDatabase } = await import('../electron/database/seed/seed');
    const { NOW } = await import('./helpers');
    seedDatabase(live, { now: NOW, bcryptRounds: 4 });
    const container = createContainer({ db: live, logger: silentLogger, bcryptRounds: 4, paths: { dbPath: t.db, backupsDir: t.backups } });
    const admin = await container.auth.login({ username: 'admin', password: 'Admin@123' }, 1);
    const snapshot = await container.backup.create(admin);
    const salesAtBackup = one<{ c: number }>(live, 'SELECT COUNT(*) c FROM sales').c;
    // changes made AFTER the backup
    container.sales.create(admin, { items: [{ productId: productId(live, 'شاي'), quantityMilli: 1000 }], payments: cashPay(2280) });
    live.prepare("UPDATE settings SET value='مخبز تغيّر' WHERE key='shop_name'").run();
    expect(one<{ c: number }>(live, 'SELECT COUNT(*) c FROM sales').c).toBe(salesAtBackup + 1);

    await container.backup.stageRestore(admin, snapshot.filePath!);
    expect(container.backup.list().some((b) => b.kind === 'pre-restore')).toBe(true); // safety copy of current data
    expect(fs.existsSync(path.join(path.dirname(t.db), 'restore-pending.db'))).toBe(true);
    live.close(); // app restarts...
    expect(applyPendingRestore(t.db)).toBe(true);
    const reopened = openDatabase(t.db);
    runMigrations(reopened);
    expect(one<{ c: number }>(reopened, 'SELECT COUNT(*) c FROM sales').c).toBe(salesAtBackup);
    expect(one<{ v: string }>(reopened, "SELECT value v FROM settings WHERE key='shop_name'").v).toBe('مخبز وحلويات البركة');
    // ...and the restored application keeps working
    const c2 = createContainer({ db: reopened, logger: silentLogger, bcryptRounds: 4, paths: { dbPath: t.db, backupsDir: t.backups } });
    const a2 = await c2.auth.login({ username: 'admin', password: 'Admin@123' }, 1);
    expect(c2.sales.create(a2, { items: [{ productId: productId(reopened, 'شاي'), quantityMilli: 1000 }], payments: cashPay(2280) }).status).toBe('COMPLETED');
    expect(applyPendingRestore(t.db)).toBe(false);
    verifyDatabaseFile(t.db);
    reopened.close();
    fs.rmSync(t.d, { recursive: true, force: true });
  });

  it('rejects corrupt, empty and foreign files', async () => {
    const { verifyDatabaseFile } = await import('../electron/modules/backup/backup.service');
    const t = dirs();
    fs.mkdirSync(t.d, { recursive: true });
    const junk = path.join(t.d, 'junk.db');
    fs.writeFileSync(junk, 'this is not a database'.repeat(200));
    expect(() => verifyDatabaseFile(junk)).toThrow('ليس قاعدة بيانات');
    fs.writeFileSync(junk, '');
    expect(() => verifyDatabaseFile(junk)).toThrow();
    expect(() => verifyDatabaseFile(path.join(t.d, 'missing.db'))).toThrow();
    const Database = (await import('better-sqlite3')).default;
    const other = new Database(path.join(t.d, 'other.db'));
    other.exec('CREATE TABLE x (a); ' + 'INSERT INTO x VALUES (1);'.repeat(1) + 'CREATE TABLE pad (b TEXT);');
    other.prepare('INSERT INTO pad VALUES (?)').run('x'.repeat(5000));
    other.close();
    expect(() => verifyDatabaseFile(path.join(t.d, 'other.db'))).toThrow('ليس نسخة احتياطية');
    fs.rmSync(t.d, { recursive: true, force: true });
  });

  it('automatic backup: once per day, only when enabled, prunes only old AUTO backups', async () => {
    const { container, clock } = createTestApp();
    const t = dirs();
    container.paths.backupsDir = t.backups;
    const admin = await loginAs(container, 'admin');
    expect(await container.backup.runAutoIfDue()).toBeNull(); // disabled by default
    container.settings.update({ autoBackupEnabled: true, backupKeep: 2 });
    const manual = await container.backup.create(admin);
    expect(await container.backup.runAutoIfDue()).not.toBeNull();
    expect(await container.backup.runAutoIfDue()).toBeNull(); // already done today
    for (let i = 0; i < 3; i++) { clock.current = new Date(clock.current.getTime() + 24 * 3600_000); expect(await container.backup.runAutoIfDue()).not.toBeNull(); }
    const list = container.backup.list();
    expect(list.filter((b) => b.kind === 'auto')).toHaveLength(2); // keep = 2
    expect(fs.existsSync(manual.filePath!)).toBe(true); // manual backups are never pruned
    fs.rmSync(t.d, { recursive: true, force: true });
  });
});

describe('start fresh (delete demo data)', () => {
  it('needs the admin password, keeps a safety backup, wipes business data but keeps users/categories/settings, and the shop can then work', async () => {
    const { container, db } = createTestApp();
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'albk-reset-'));
    container.paths.backupsDir = path.join(t, 'backups');
    const admin = await loginAs(container, 'admin');
    await expect(container.system.resetDemoData(admin, { password: 'wrong-pass' })).rejects.toThrow('كلمة المرور غير صحيحة');
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c).toBeGreaterThan(0); // nothing deleted on a wrong password
    const r = await container.system.resetDemoData(admin, { password: 'Admin@123' });
    expect(r.removed.products).toBeGreaterThanOrEqual(30);
    expect(fs.existsSync(r.backupFile)).toBe(true);
    for (const tbl of ['products', 'sales', 'sale_items', 'payments', 'customers', 'expenses', 'shifts', 'inventory_movements', 'returns']) expect(one<{ c: number }>(db, `SELECT COUNT(*) c FROM ${tbl}`).c, tbl).toBe(0);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM users').c).toBe(3);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM categories').c).toBe(5);
    expect(one<{ c: number }>(db, "SELECT COUNT(*) c FROM audit_logs WHERE action='DATA_RESET'").c).toBe(1);
    // the shop can start for real: add a product, open a shift, sell, invoice numbering restarts at 0001
    const p = container.products.create(admin, newProduct({ name: 'رغيف حقيقي', unit: 'PIECE', sellingPrice: 200, costPrice: 100, initialStockMilli: 100000 }));
    const cashier = await loginAs(container, 'cashier', 2);
    container.shifts.open(cashier, { openingCash: 50000 });
    const sale = container.sales.create(cashier, { items: [{ productId: p.id, quantityMilli: 5000 }], payments: cashPay(1140) });
    expect(sale.invoiceNo).toBe('INV-20261001-0001');
    await expect(container.system.resetDemoData(cashier, { password: 'Cashier@123' })).resolves.toBeTruthy(); // authorization is enforced at the IPC layer
    expect(() => container.auth.authorize(2, 'settings.manage')).toThrow(ForbiddenError);
    fs.rmSync(t, { recursive: true, force: true });
  });
});
