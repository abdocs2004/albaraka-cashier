import { beforeAll, describe, expect, it } from 'vitest';
import { calculateRefund } from '../electron/core/pricing';
import { localDateTime } from '../electron/core/clock';
import { isDatabaseSeeded, seedDatabase } from '../electron/database/seed/seed';
import { createTestApp, all, one, NOW } from './helpers';

const { db } = createTestApp();
const count = (t: string) => one<{ c: number }>(db, `SELECT COUNT(*) c FROM ${t}`).c;

describe('seed volume & realism', () => {
  it('creates the required reference data', () => {
    expect(count('products')).toBeGreaterThanOrEqual(30);
    expect(count('categories')).toBe(5);
    expect(count('customers')).toBe(10);
    expect(count('users')).toBe(3);
    expect(count('expense_categories')).toBe(8);
    expect(count('sales')).toBeGreaterThan(500);
    expect(count('expenses')).toBeGreaterThan(10);
    expect(count('returns')).toBeGreaterThan(0);
  });

  it('uses the shop price list', () => {
    const price = (n: string) => one<{ selling_price: number }>(db, 'SELECT selling_price FROM products WHERE name = ?', n).selling_price;
    expect(price('رغيف بلدي')).toBe(200);
    expect(price('كرواسون سادة')).toBe(2500);
    expect(price('كنافة سادة')).toBe(18000);
    expect(price('بقلاوة')).toBe(28000);
    expect(price('نسكافيه')).toBe(4000);
    expect(one<{ unit: string }>(db, "SELECT unit FROM products WHERE name='بسبوسة'").unit).toBe('KG');
  });

  it('is idempotent and never re-seeds a populated database', () => {
    expect(isDatabaseSeeded(db)).toBe(true);
    const before = count('sales');
    seedDatabase(db, { now: NOW, bcryptRounds: 4 });
    expect(count('sales')).toBe(before);
  });

  it('has valid, unique EAN-13 barcodes', () => {
    const codes = all<{ barcode: string }>(db, 'SELECT barcode FROM products').map((r) => r.barcode);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) {
      expect(c).toMatch(/^\d{13}$/);
      const sum = [...c.slice(0, 12)].reduce((a, ch, i) => a + Number(ch) * (i % 2 === 0 ? 1 : 3), 0);
      expect(Number(c[12])).toBe((10 - (sum % 10)) % 10);
    }
  });

  it('never stores plaintext passwords', () => {
    for (const u of all<{ password_hash: string }>(db, 'SELECT password_hash FROM users')) {
      expect(u.password_hash).toMatch(/^\$2[aby]\$/);
      expect(['Admin@123', 'Cashier@123', 'Sara@12345']).not.toContain(u.password_hash);
    }
  });
});

describe('seed consistency (sales, inventory, returns, shifts)', () => {
  it('every product has a gap-free movement chain ending at its current stock', () => {
    for (const p of all<{ id: number; stock_milli: number }>(db, 'SELECT id, stock_milli FROM products')) {
      const moves = all<{ change_milli: number; previous_milli: number; new_milli: number }>(
        db, 'SELECT change_milli, previous_milli, new_milli FROM inventory_movements WHERE product_id = ? ORDER BY id', p.id);
      expect(moves.length).toBeGreaterThan(0);
      let running = 0;
      for (const m of moves) {
        expect(m.previous_milli).toBe(running);
        running += m.change_milli;
        expect(m.new_milli).toBe(running);
        expect(running).toBeGreaterThanOrEqual(0); // no negative stock ever
      }
      expect(running).toBe(p.stock_milli);
    }
  });

  it('sale totals reconcile: subtotal, discount, tax and payments', () => {
    const bad = all(db, `SELECT s.invoice_no FROM sales s WHERE
      s.subtotal <> (SELECT SUM(line_total) FROM sale_items WHERE sale_id = s.id)
      OR s.discount_amount <> (SELECT SUM(discount_amount) FROM sale_items WHERE sale_id = s.id)
      OR s.tax_amount <> CAST(ROUND(1.0 * (s.subtotal - s.discount_amount) * s.tax_rate_bp / 10000) AS INTEGER)
      OR s.total <> (SELECT SUM(amount) FROM payments WHERE sale_id = s.id)`);
    expect(bad).toEqual([]);
  });

  it('each sale deducted exactly the quantities it contains', () => {
    const bad = all(db, `SELECT s.invoice_no FROM sales s WHERE
      (SELECT SUM(quantity_milli) FROM sale_items WHERE sale_id = s.id) <>
      (SELECT -SUM(change_milli) FROM inventory_movements WHERE type = 'SALE' AND ref_type = 'sale' AND ref_id = s.id)`);
    expect(bad).toEqual([]);
  });

  it('invoice numbers are unique, formatted and gap-free per day', () => {
    const rows = all<{ sale_date: string; invoice_no: string }>(db, 'SELECT sale_date, invoice_no FROM sales ORDER BY sold_at, id');
    const seq = new Map<string, number>();
    for (const r of rows) {
      const n = (seq.get(r.sale_date) ?? 0) + 1;
      seq.set(r.sale_date, n);
      expect(r.invoice_no).toBe(`INV-${r.sale_date.replaceAll('-', '')}-${String(n).padStart(4, '0')}`);
    }
    for (const c of all<{ sale_date: string; last_seq: number }>(db, 'SELECT * FROM invoice_counters')) expect(seq.get(c.sale_date)).toBe(c.last_seq);
  });

  it('returns never exceed sold quantity and statuses match', () => {
    expect(all(db, 'SELECT id FROM sale_items WHERE returned_milli > quantity_milli')).toEqual([]);
    expect(all(db, `SELECT i.id FROM sale_items i WHERE i.returned_milli <> COALESCE((SELECT SUM(quantity_milli) FROM return_items WHERE sale_item_id = i.id), 0)`)).toEqual([]);
    for (const s of all<{ id: number; status: string }>(db, "SELECT id, status FROM sales WHERE status IN ('RETURNED','PARTIALLY_RETURNED')")) {
      const open = one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sale_items WHERE sale_id = ? AND returned_milli < quantity_milli', s.id).c;
      expect(s.status).toBe(open === 0 ? 'RETURNED' : 'PARTIALLY_RETURNED');
    }
    for (const r of all<{ id: number; refund_total: number }>(db, 'SELECT id, refund_total FROM returns')) {
      const sum = one<{ v: number }>(db, 'SELECT SUM(refund_amount) v FROM return_items WHERE return_id = ?', r.id).v;
      expect(sum).toBe(r.refund_total);
    }
  });

  it('refund amounts follow the refund formula (net line + proportional tax)', () => {
    const items = all<{ qty: number; refund_amount: number; line_total: number; discount_amount: number; quantity_milli: number }>(db,
      `SELECT ri.quantity_milli qty, ri.refund_amount, si.line_total, si.discount_amount, si.quantity_milli FROM return_items ri JOIN sale_items si ON si.id = ri.sale_item_id`);
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.refund_amount).toBe(calculateRefund(i.line_total - i.discount_amount, i.quantity_milli, i.qty, 1400));
  });

  it('cancelled sales restored their stock', () => {
    const cancelled = all<{ id: number }>(db, "SELECT id FROM sales WHERE status = 'CANCELLED'");
    expect(cancelled.length).toBeGreaterThan(0);
    for (const s of cancelled) {
      const net = one<{ v: number }>(db, "SELECT SUM(change_milli) v FROM inventory_movements WHERE ref_type = 'sale' AND ref_id = ?", s.id).v;
      expect(net).toBe(0);
    }
  });

  it('nothing is dated in the future and today has data', () => {
    expect(one<{ m: string }>(db, 'SELECT MAX(sold_at) m FROM sales').m <= localDateTime(NOW)).toBe(true);
    expect(one<{ m: string }>(db, 'SELECT MAX(created_at) m FROM inventory_movements').m <= localDateTime(NOW)).toBe(true);
    expect(one<{ c: number }>(db, "SELECT COUNT(*) c FROM sales WHERE sale_date = '2026-10-01'").c).toBeGreaterThan(0);
  });

  it('closed shifts reconcile their cash drawer; exactly one shift is open', () => {
    expect(one<{ c: number }>(db, "SELECT COUNT(*) c FROM shifts WHERE status='OPEN'").c).toBe(1);
    const closed = all<{ id: number; opening_cash: number; expected_cash: number; actual_cash: number; difference: number }>(db, "SELECT * FROM shifts WHERE status='CLOSED'");
    expect(closed.length).toBeGreaterThan(30);
    for (const s of closed) {
      const cash = one<{ v: number }>(db, `SELECT COALESCE(SUM(p.amount),0) v FROM payments p JOIN sales x ON x.id = p.sale_id WHERE x.shift_id = ? AND x.status <> 'CANCELLED' AND p.method = 'CASH'`, s.id).v;
      const exp = one<{ v: number }>(db, 'SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE shift_id = ? AND paid_from_drawer = 1', s.id).v;
      const ref = one<{ v: number }>(db, `SELECT COALESCE(SUM(r.refund_total),0) v FROM returns r JOIN sales x ON x.id = r.sale_id WHERE x.shift_id = ? AND x.payment_method = 'CASH'`, s.id).v;
      expect(s.expected_cash).toBe(s.opening_cash + cash - exp - ref);
      expect(s.difference).toBe(s.actual_cash - s.expected_cash);
    }
  });

  it('demo shows low-stock and out-of-stock products and several payment methods', () => {
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM products WHERE stock_milli <= min_stock_milli AND stock_milli > 0').c).toBeGreaterThan(0);
    expect(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM products WHERE stock_milli = 0').c).toBeGreaterThan(0);
    const methods = all<{ payment_method: string }>(db, 'SELECT DISTINCT payment_method FROM sales').map((r) => r.payment_method).sort();
    expect(methods).toEqual(['CARD', 'CASH', 'MIXED', 'TRANSFER']);
  });

  it('item snapshots keep the price/cost at time of sale', () => {
    expect(all(db, 'SELECT i.id FROM sale_items i JOIN products p ON p.id = i.product_id WHERE i.unit_price <> p.selling_price OR i.cost_price <> p.cost_price')).toEqual([]);
  });
});
