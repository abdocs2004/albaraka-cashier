import { beforeEach, describe, expect, it } from 'vitest';
import { BusinessRuleError, ForbiddenError, ValidationError } from '../electron/core/errors';
import { all, cashPay, createTestApp, loginAs, one, productId, stockOf } from './helpers';

let app: ReturnType<typeof createTestApp>;
beforeEach(() => { app = createTestApp(); });
const { } = {};

async function sellAsCashier(items: { name: string; q: number }[], extra: Record<string, unknown> = {}, total?: number, tendered?: number) {
  const { container, db } = app;
  const cashier = await loginAs(container, 'cashier', 2);
  const lines = items.map((i) => ({ productId: productId(db, i.name), quantityMilli: i.q }));
  // compute expected total via a dry sale input: total supplied by caller or derived from DB prices + 14% tax
  const subtotal = items.reduce((a, i) => a + Math.round((one<{ p: number }>(db, 'SELECT selling_price p FROM products WHERE name=?', i.name).p * i.q) / 1000), 0);
  const t = total ?? Math.round(subtotal * 1.14);
  return container.sales.create(cashier, { items: lines, payments: cashPay(t, tendered), ...extra });
}

describe('sale creation', () => {
  it('spec example: 2 x croissant = 57 EGP incl. 14% tax, paid 100, change 43', async () => {
    const before = stockOf(app.db, 'كرواسون سادة');
    const sale = await sellAsCashier([{ name: 'كرواسون سادة', q: 2000 }], {}, 5700, 10000);
    expect(sale).toMatchObject({ subtotal: 5000, taxAmount: 700, total: 5700, method: 'CASH', status: 'COMPLETED', discountAmount: 0 });
    expect(sale.payments[0]).toMatchObject({ amount: 5700, tendered: 10000, changeGiven: 4300 });
    expect(sale.invoiceNo).toBe('INV-20261001-' + sale.invoiceNo.slice(-4));
    expect(stockOf(app.db, 'كرواسون سادة')).toBe(before - 2000);
  });

  it('decreases stock, writes movements and an audit entry, linked to the open shift', async () => {
    const sale = await sellAsCashier([{ name: 'رغيف بلدي', q: 10000 }, { name: 'كنافة سادة', q: 500 }]);
    const mv = all<{ type: string; change_milli: number; previous_milli: number; new_milli: number }>(app.db, "SELECT * FROM inventory_movements WHERE ref_type='sale' AND ref_id = ?", sale.id);
    expect(mv).toHaveLength(2);
    for (const m of mv) { expect(m.type).toBe('SALE'); expect(m.new_milli).toBe(m.previous_milli + m.change_milli); }
    expect(one<{ c: number }>(app.db, "SELECT COUNT(*) c FROM audit_logs WHERE action='SALE_CREATED' AND entity_id = ?", String(sale.id)).c).toBe(1);
    expect(one<{ shift_id: number | null }>(app.db, 'SELECT shift_id FROM sales WHERE id = ?', sale.id).shift_id).not.toBeNull();
  });

  it('invoice numbers are sequential, unique and gap-free', async () => {
    const a = await sellAsCashier([{ name: 'شاي', q: 1000 }]);
    const b = await sellAsCashier([{ name: 'شاي', q: 1000 }]);
    const n = (s: string) => Number(s.slice(-4));
    expect(n(b.invoiceNo)).toBe(n(a.invoiceNo) + 1);
    expect(new Set(all<{ invoice_no: string }>(app.db, 'SELECT invoice_no FROM sales').map((r) => r.invoice_no)).size).toBe(one<{ c: number }>(app.db, 'SELECT COUNT(*) c FROM sales').c);
  });

  it('uses database prices and ignores any client-supplied price', async () => {
    const { container, db } = app;
    const cashier = await loginAs(container, 'cashier', 2);
    const sale = container.sales.create(cashier, { items: [{ productId: productId(db, 'شاي'), quantityMilli: 1000, unitPrice: 1 }], payments: cashPay(2280) });
    expect(sale.items[0]?.unitPrice).toBe(2000);
  });

  it('snapshots price and cost so later product edits never change history', async () => {
    const sale = await sellAsCashier([{ name: 'بقلاوة', q: 500 }]);
    app.db.prepare("UPDATE products SET selling_price = 99999, cost_price = 88888, name = 'اسم جديد' WHERE name = 'بقلاوة'").run();
    const admin = await loginAs(app.container, 'admin', 1);
    const again = app.container.sales.get(admin, { saleId: sale.id });
    expect(again.items[0]).toMatchObject({ productName: 'بقلاوة', unitPrice: 28000, costPrice: 19000 });
  });

  it('merges repeated products into a single line', async () => {
    const { container, db } = app;
    const cashier = await loginAs(container, 'cashier', 2);
    const id = productId(db, 'شاي');
    const sale = container.sales.create(cashier, { items: [{ productId: id, quantityMilli: 1000 }, { productId: id, quantityMilli: 2000 }], payments: cashPay(6840) });
    expect(sale.items).toHaveLength(1);
    expect(sale.items[0]?.quantityMilli).toBe(3000);
  });

  it('mixed payment (cash + card) is recorded as MIXED', async () => {
    const { container, db } = app;
    const cashier = await loginAs(container, 'cashier', 2);
    const sale = container.sales.create(cashier, {
      items: [{ productId: productId(db, 'دونات شوكولاتة'), quantityMilli: 1000 }, { productId: productId(db, 'شاي'), quantityMilli: 1000 }],
      payments: [{ method: 'CASH', amount: 3000, tendered: 5000 }, { method: 'CARD', amount: 7410 - 3000 }],
    });
    expect(sale.total).toBe(7410);
    expect(sale.method).toBe('MIXED');
    expect(sale.payments).toHaveLength(2);
  });
});

describe('sale validation & business rules', () => {
  it('rejects an empty cart', async () => {
    const cashier = await loginAs(app.container, 'cashier', 2);
    expect(() => app.container.sales.create(cashier, { items: [], payments: cashPay(100) })).toThrow('السلة فارغة');
  });

  it('rejects negative / zero quantities', async () => {
    const cashier = await loginAs(app.container, 'cashier', 2);
    const id = productId(app.db, 'شاي');
    for (const q of [-1000, 0]) expect(() => app.container.sales.create(cashier, { items: [{ productId: id, quantityMilli: q }], payments: cashPay(2280) })).toThrow(ValidationError);
  });

  it('rejects insufficient cash and payments that do not match the total', async () => {
    await expect(sellAsCashier([{ name: 'شاي', q: 1000 }], {}, 2280, 1000)).rejects.toThrow('المبلغ المدفوع أقل');
    const cashier = await loginAs(app.container, 'cashier', 2);
    expect(() => app.container.sales.create(cashier, { items: [{ productId: productId(app.db, 'شاي'), quantityMilli: 1000 }], payments: cashPay(100) })).toThrow('مجموع المدفوعات');
  });

  it('cannot sell more than the available stock (and the failed sale leaves nothing behind)', async () => {
    const { db, container } = app;
    const cashier = await loginAs(container, 'cashier', 2);
    const tea = productId(db, 'شاي');
    const cake = productId(db, 'تشيز كيك'); // out of stock in the seed
    const before = { sales: one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c, tea: stockOf(db, 'شاي'), mv: one<{ c: number }>(db, 'SELECT COUNT(*) c FROM inventory_movements').c };
    expect(() => container.sales.create(cashier, { items: [{ productId: tea, quantityMilli: 1000 }, { productId: cake, quantityMilli: 1000 }], payments: cashPay(7980) })).toThrow(BusinessRuleError);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c).toBe(before.sales);
    expect(stockOf(db, 'شاي')).toBe(before.tea); // first line's stock change was rolled back
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM inventory_movements').c).toBe(before.mv);
  });

  it('allows negative stock only when the admin setting is enabled', async () => {
    app.db.prepare("UPDATE settings SET value='1' WHERE key='allow_negative_stock'").run();
    const sale = await sellAsCashier([{ name: 'تشيز كيك', q: 1000 }]);
    expect(sale.status).toBe('COMPLETED');
    expect(stockOf(app.db, 'تشيز كيك')).toBe(-1000);
  });

  it('deactivated products cannot be sold', async () => {
    app.db.prepare("UPDATE products SET is_active = 0 WHERE name = 'شاي'").run();
    await expect(sellAsCashier([{ name: 'شاي', q: 1000 }])).rejects.toThrow('غير نشط');
  });

  it('piece products reject fractional quantities; kg products accept them', async () => {
    await expect(sellAsCashier([{ name: 'شاي', q: 1500 }])).rejects.toThrow('بالقطعة');
    const sale = await sellAsCashier([{ name: 'بسبوسة', q: 250 }]);
    expect(sale.items[0]?.quantityMilli).toBe(250);
  });

  it('a cashier must have an open shift; an admin does not', async () => {
    const { container, db } = app;
    const sara = await loginAs(container, 'sara', 3); // sara has no open shift today
    const id = productId(db, 'شاي');
    expect(() => container.sales.create(sara, { items: [{ productId: id, quantityMilli: 1000 }], payments: cashPay(2280) })).toThrow('فتح الوردية');
    const admin = await loginAs(container, 'admin', 1);
    expect(container.sales.create(admin, { items: [{ productId: id, quantityMilli: 1000 }], payments: cashPay(2280) }).status).toBe('COMPLETED');
  });

  it('requireCustomer setting is enforced', async () => {
    app.db.prepare("UPDATE settings SET value='1' WHERE key='require_customer'").run();
    await expect(sellAsCashier([{ name: 'شاي', q: 1000 }])).rejects.toThrow('العميل');
    const cust = one<{ id: number }>(app.db, 'SELECT id FROM customers LIMIT 1').id;
    expect((await sellAsCashier([{ name: 'شاي', q: 1000 }], { customerId: cust })).customerId).toBe(cust);
  });

  it('tax can be disabled in settings', async () => {
    app.db.prepare("UPDATE settings SET value='0' WHERE key='tax_enabled'").run();
    const sale = await sellAsCashier([{ name: 'كرواسون سادة', q: 2000 }], {}, 5000);
    expect(sale).toMatchObject({ taxAmount: 0, total: 5000 });
  });

  it('is atomic: a failure while writing the audit log rolls back sale, items, payments and stock', async () => {
    const { db, container } = app;
    db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs WHEN NEW.action = 'SALE_CREATED' BEGIN SELECT RAISE(ABORT, 'boom'); END;");
    const before = { sales: one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c, items: one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sale_items').c,
      pays: one<{ c: number }>(db, 'SELECT COUNT(*) c FROM payments').c, mv: one<{ c: number }>(db, 'SELECT COUNT(*) c FROM inventory_movements').c, tea: stockOf(db, 'شاي'),
      counter: one<{ n: number }>(db, 'SELECT COALESCE(SUM(last_seq),0) n FROM invoice_counters').n };
    await expect(sellAsCashier([{ name: 'شاي', q: 1000 }])).rejects.toThrow();
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales').c).toBe(before.sales);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sale_items').c).toBe(before.items);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM payments').c).toBe(before.pays);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM inventory_movements').c).toBe(before.mv);
    expect(stockOf(db, 'شاي')).toBe(before.tea);
    expect(one<{ n: number }>(db, 'SELECT COALESCE(SUM(last_seq),0) n FROM invoice_counters').n).toBe(before.counter); // no invoice number burned
    db.exec('DROP TRIGGER fail_audit');
    expect((await sellAsCashier([{ name: 'شاي', q: 1000 }])).status).toBe('COMPLETED');
    void container;
  });
});

describe('discounts', () => {
  const item = (c: typeof app.container, db: typeof app.db) => [{ productId: productId(db, 'تشيز كيك') && productId(db, 'شاي'), quantityMilli: 5000 }];

  it('cashier cannot discount by default; admin can (percent and fixed)', async () => {
    const { container, db } = app;
    const cashier = await loginAs(container, 'cashier', 2);
    expect(() => container.sales.create(cashier, { items: item(container, db), discount: { type: 'PERCENT', value: 1000 }, payments: cashPay(9000) })).toThrow(ForbiddenError);
    const admin = await loginAs(container, 'admin', 1);
    const pct = container.sales.create(admin, { items: item(container, db), discount: { type: 'PERCENT', value: 1000 }, payments: cashPay(10260) }); // 100 - 10% = 90 + 14% = 102.60
    expect(pct).toMatchObject({ subtotal: 10000, discountAmount: 1000, taxAmount: 1260, total: 10260 });
    const fixed = container.sales.create(admin, { items: item(container, db), discount: { type: 'FIXED', value: 2000 }, payments: cashPay(9120) }); // 80 + 14% = 91.20
    expect(fixed).toMatchObject({ discountAmount: 2000, total: 9120 });
    expect(fixed.items.reduce((a, i) => a + i.discountAmount, 0)).toBe(2000);
  });

  it('cashier discount works within the configured maximum when the admin allows it', async () => {
    const { container, db } = app;
    db.prepare("UPDATE settings SET value='1' WHERE key='allow_cashier_discount'").run();
    db.prepare("UPDATE settings SET value='10' WHERE key='cashier_max_discount_percent'").run();
    const cashier = await loginAs(container, 'cashier', 2);
    expect(container.sales.create(cashier, { items: item(container, db), discount: { type: 'PERCENT', value: 1000 }, payments: cashPay(10260) }).discountAmount).toBe(1000);
    expect(() => container.sales.create(cashier, { items: item(container, db), discount: { type: 'PERCENT', value: 1500 }, payments: cashPay(9690) })).toThrow('10%');
    expect(() => container.sales.create(cashier, { items: item(container, db), discount: { type: 'FIXED', value: 2000 }, payments: cashPay(9120) })).toThrow(ForbiddenError);
  });

  it('rejects discounts above the subtotal', async () => {
    const admin = await loginAs(app.container, 'admin', 1);
    expect(() => app.container.sales.create(admin, { items: item(app.container, app.db), discount: { type: 'FIXED', value: 999999 }, payments: cashPay(100) })).toThrow(ValidationError);
  });
});

describe('returns, cancellation and history', () => {
  it('partial return restores stock, records the return, never deletes the sale; spec example 3 -> return 1', async () => {
    const sale = await sellAsCashier([{ name: 'كوكيز شوكولاتة', q: 3000 }]);
    const afterSale = stockOf(app.db, 'كوكيز شوكولاتة');
    const admin = await loginAs(app.container, 'admin', 1);
    const r = app.container.sales.returnItems(admin, { saleId: sale.id, reason: 'العميل غير راضٍ', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 1000 }] });
    expect(stockOf(app.db, 'كوكيز شوكولاتة')).toBe(afterSale + 1000);
    expect(r.status).toBe('PARTIALLY_RETURNED');
    expect(r.returns[0]).toMatchObject({ refundTotal: 3990, reason: 'العميل غير راضٍ' }); // 35 + 14% tax
    expect(one<{ c: number }>(app.db, 'SELECT COUNT(*) c FROM sales WHERE id = ?', sale.id).c).toBe(1);
    expect(one<{ type: string }>(app.db, "SELECT type FROM inventory_movements WHERE ref_type='return' ORDER BY id DESC LIMIT 1").type).toBe('RETURN');
    const full = app.container.sales.returnItems(admin, { saleId: sale.id, reason: 'إرجاع الباقي', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 2000 }] });
    expect(full.status).toBe('RETURNED');
    expect(full.refunded).toBe(11970);
  });

  it('returned quantity cannot exceed the sold quantity', async () => {
    const sale = await sellAsCashier([{ name: 'كوكيز شوكولاتة', q: 2000 }]);
    const admin = await loginAs(app.container, 'admin', 1);
    const bad = { saleId: sale.id, reason: 'تجربة', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 3000 }] };
    expect(() => app.container.sales.returnItems(admin, bad)).toThrow('لا يمكن أن تتجاوز');
    app.container.sales.returnItems(admin, { ...bad, items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 2000 }] });
    expect(() => app.container.sales.returnItems(admin, { ...bad, items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 1000 }] })).toThrow(BusinessRuleError);
  });

  it('cancel restores all stock and blocks a second cancel / any return', async () => {
    const before = stockOf(app.db, 'شاي');
    const sale = await sellAsCashier([{ name: 'شاي', q: 4000 }]);
    const admin = await loginAs(app.container, 'admin', 1);
    const c = app.container.sales.cancel(admin, { saleId: sale.id, reason: 'خطأ في الإدخال' });
    expect(c.status).toBe('CANCELLED');
    expect(stockOf(app.db, 'شاي')).toBe(before);
    expect(() => app.container.sales.cancel(admin, { saleId: sale.id, reason: 'مرة أخرى' })).toThrow('ملغاة بالفعل');
    expect(() => app.container.sales.returnItems(admin, { saleId: sale.id, reason: 'xxx', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 1000 }] })).toThrow('ملغاة');
  });

  it('a sale with returns cannot be cancelled', async () => {
    const sale = await sellAsCashier([{ name: 'كوكيز شوكولاتة', q: 2000 }]);
    const admin = await loginAs(app.container, 'admin', 1);
    app.container.sales.returnItems(admin, { saleId: sale.id, reason: 'تجربة', items: [{ saleItemId: sale.items[0]!.id, quantityMilli: 1000 }] });
    expect(() => app.container.sales.cancel(admin, { saleId: sale.id, reason: 'تجربة إلغاء' })).toThrow('مرتجعات');
  });

  it('cashiers cannot return or cancel (permission) and only see their own sales', async () => {
    const { container } = app;
    const cashier = await loginAs(container, 'cashier', 2);
    const sara = await loginAs(container, 'sara', 3);
    expect(() => container.auth.authorize(2, 'sales.refund')).toThrow(ForbiddenError);
    expect(() => container.auth.authorize(2, 'sales.cancel')).toThrow(ForbiddenError);
    const mine = container.sales.list(cashier, { limit: 500 });
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(mine.rows.every((r) => r.cashier === 'أحمد محمد')).toBe(true);
    const saraSale = one<{ id: number }>(app.db, "SELECT s.id FROM sales s JOIN users u ON u.id=s.user_id WHERE u.username='sara' LIMIT 1").id;
    expect(() => container.sales.get(cashier, { saleId: saraSale })).toThrow(ForbiddenError);
    expect(container.sales.get(sara, { saleId: saraSale }).id).toBe(saraSale);
    const cost = container.sales.get(cashier, { saleId: mine.rows[0]!.id }).items[0]!.costPrice;
    expect(cost).toBeNull(); // cashiers never see purchase cost
  });

  it('search finds sales by invoice number, customer and cashier', async () => {
    const admin = await loginAs(app.container, 'admin', 1);
    const some = app.container.sales.list(admin, { limit: 1 }).rows[0]!;
    expect(app.container.sales.list(admin, { search: some.invoiceNo }).rows.map((r) => r.invoiceNo)).toContain(some.invoiceNo);
    expect(app.container.sales.list(admin, { search: 'سارة' }).total).toBeGreaterThan(0);
    expect(app.container.sales.list(admin, { status: 'CANCELLED' }).rows.every((r) => r.status === 'CANCELLED')).toBe(true);
  });
});
