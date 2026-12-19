import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPendingRestore } from '../electron/modules/backup/backup.service';
import { openDatabase, runMigrations } from '../electron/database/connection';
import { createContainer } from '../electron/app/container';
import { silentLogger } from '../electron/core/logger';
import { seedDatabase } from '../electron/database/seed/seed';
import { NOW, TestClock, loginAs, one, productId, stockOf } from './helpers';

/** The 30-step acceptance scenario from the spec, executed against the service layer on a real on-disk database. */
describe('final acceptance scenario', () => {
  it('runs the full cashier/admin day end to end', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albk-acc-'));
    const dbPath = path.join(dir, 'database', 'albaraka.db');
    const db = openDatabase(dbPath);
    runMigrations(db);
    seedDatabase(db, { now: NOW, bcryptRounds: 4 });
    const c = createContainer({ db, logger: silentLogger, clock: new TestClock(NOW), bcryptRounds: 4, paths: { dbPath, backupsDir: path.join(dir, 'backups') } });

    // 1-3 login as admin, view dashboard
    const admin = await loginAs(c, 'admin', 1);
    const dash0 = c.dashboard.dashboard();
    expect(dash0.todaySales).toBeGreaterThan(0);

    // 4-5 create a product and add inventory
    const prod = c.products.create(admin, { name: 'كيكة القبول', categoryId: 3, unit: 'PIECE', costPrice: 3000, sellingPrice: 5000, minStockMilli: 2000, barcode: '6228888000011' });
    c.inventory.adjust(admin, { productId: prod.id, mode: 'ADD', quantityMilli: 10000, reason: 'توريد' }, false);
    expect(stockOf(db, 'كيكة القبول')).toBe(10000);

    // 6-7 logout, login as cashier
    c.auth.logout(1);
    expect(c.auth.currentUser(1)).toBeNull();
    const cashier = await loginAs(c, 'cashier', 2);

    // 8-11 POS: search, add, change quantity
    const found = c.products.list(cashier, { search: 'كيكة القبول' });
    expect(found).toHaveLength(1);
    expect(found[0]?.costPrice).toBeNull();
    const items = [{ productId: found[0]!.id, quantityMilli: 2000 }];

    // 12-14 checkout with cash 200: total 100 + 14% = 114, change 86
    const sale = c.sales.create(cashier, { items, payments: [{ method: 'CASH', amount: 11400, tendered: 20000 }] });
    expect(sale.total).toBe(11400);
    expect(sale.payments[0]?.changeGiven).toBe(8600);

    // 15 print receipt (HTML that goes to the printer)
    expect(c.printing.receiptHtml(cashier, { saleId: sale.id }).html).toContain(sale.invoiceNo);

    // 16-17 inventory decreased, sale listed
    expect(stockOf(db, 'كيكة القبول')).toBe(8000);
    expect(c.sales.list(cashier, { search: sale.invoiceNo }).rows).toHaveLength(1);

    // 18 dashboard changed
    const dash1 = c.dashboard.dashboard();
    expect(dash1.todaySales).toBe(dash0.todaySales + 11400);
    expect(dash1.todayOrders).toBe(dash0.todayOrders + 1);
    c.auth.logout(2);

    // 20-22 admin reports show the sale
    await loginAs(c, 'admin', 1);
    const f = { dateFrom: '2026-09-01', dateTo: '2026-10-01' };
    const rep = c.reports.run({ type: 'sales', filters: f });
    expect(rep.rows.some((r) => r.invoiceNo === sale.invoiceNo)).toBe(true);
    const profit0 = c.reports.summary(f).netProfit;

    // 23-24 expense lowers profit by exactly its amount
    c.expenses.save(admin, { categoryId: c.expenses.categories()[0]!.id, description: 'مصروف القبول', amount: 4000, expenseDate: '2026-10-01' });
    expect(c.reports.summary(f).netProfit).toBe(profit0 - 4000);

    // 25-26 return 1 of 2: inventory increases
    const ret = c.sales.returnItems(admin, { saleId: sale.id, reason: 'خطأ في الطلب', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 1000 }] });
    expect(ret.status).toBe('PARTIALLY_RETURNED');
    expect(stockOf(db, 'كيكة القبول')).toBe(9000);

    // 27-28 backup + verify file
    const bk = await c.backup.create(admin);
    expect(fs.existsSync(bk.filePath!)).toBe(true);
    const salesAtBackup = one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c;

    // 29-30 more activity, restore, application still works
    c.sales.create(admin, { items: [{ productId: productId(db, 'شاي'), quantityMilli: 1000 }], payments: [{ method: 'CASH', amount: 2280 }] });
    await c.backup.stageRestore(admin, bk.filePath!);
    db.close();
    expect(applyPendingRestore(dbPath)).toBe(true);
    const db2 = openDatabase(dbPath);
    runMigrations(db2);
    expect(one<{ c: number }>(db2, 'SELECT COUNT(*) c FROM sales').c).toBe(salesAtBackup);
    const c2 = createContainer({ db: db2, logger: silentLogger, clock: new TestClock(NOW), bcryptRounds: 4, paths: { dbPath, backupsDir: path.join(dir, 'backups') } });
    const a2 = await loginAs(c2, 'admin', 1);
    expect(c2.sales.create(a2, { items: [{ productId: productId(db2, 'شاي'), quantityMilli: 1000 }], payments: [{ method: 'CASH', amount: 2280 }] }).status).toBe('COMPLETED');
    db2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
