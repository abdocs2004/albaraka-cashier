import bcrypt from 'bcryptjs';
import type { Db } from '../connection';
import { PERMISSION_DEFS, ROLE_NAMES_AR, ROLE_PERMISSIONS, type RoleCode } from '../../../shared/permissions';
import type { PaymentMethod } from '../../../shared/labels';
import { addDays, dayOfWeek, localDate, localDateTime } from '../../core/clock';
import { calculateRefund, calculateTotals, type Discount } from '../../core/pricing';
import { toMilli, toPiasters } from '../../core/money';
import { CATEGORIES, CUSTOMERS, DEFAULT_SETTINGS, DEMO_PASSWORDS, EXPENSE_CATEGORIES, PRODUCTS, ean13 } from './data';

export interface SeedOptions {
  now?: Date;
  days?: number; // days of sales history (default 45)
  bcryptRounds?: number; // 10 in production; tests use 4 for speed
  seed?: number; // PRNG seed (deterministic demo data)
}

const TAX_BP = 1400;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const isDatabaseSeeded = (db: Db): boolean =>
  (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c > 0;

interface ProductState {
  id: number;
  name: string;
  unit: string;
  price: number;
  cost: number;
  stockMilli: number;
  openingMilli: number;
  weight: number;
  isPiece: boolean;
  isBread: boolean;
}

interface PlannedSale {
  at: string;
  userId: number;
  customerId: number | null;
  items: { productIndex: number; qtyMilli: number }[];
  discount: Discount;
  method: PaymentMethod;
  cancel: boolean;
  // filled while applying
  saleId?: number;
  invoiceNo?: string;
  dbItems?: { id: number; productId: number; qtyMilli: number; net: number }[];
}

interface Event {
  at: string;
  seq: number;
  run: () => void;
}

/** Seeds reference data plus ~45 days of internally consistent history. Safe to call once on an empty DB. */
export function seedDatabase(db: Db, options: SeedOptions = {}): void {
  if (isDatabaseSeeded(db)) return;
  const now = options.now ?? new Date();
  const today = localDate(now);
  const nowStr = localDateTime(now);
  const days = options.days ?? 45;
  const rounds = options.bcryptRounds ?? 10;
  const rand = mulberry32(options.seed ?? 20261001);
  const randInt = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
  const chance = (p: number) => rand() < p;
  const choice = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)] as T;

  db.transaction(() => {
    const stamp = `${addDays(today, -(days + 6))} 05:00:00`;

    // ---- roles, permissions
    const insRole = db.prepare('INSERT INTO roles (code, name_ar) VALUES (?, ?)');
    const roleId: Record<string, number> = {};
    for (const code of ['ADMIN', 'CASHIER'] as RoleCode[]) roleId[code] = Number(insRole.run(code, ROLE_NAMES_AR[code]).lastInsertRowid);
    const insPerm = db.prepare('INSERT INTO permissions (code, description_ar) VALUES (?, ?)');
    const permId: Record<string, number> = {};
    for (const [code, desc] of Object.entries(PERMISSION_DEFS)) permId[code] = Number(insPerm.run(code, desc).lastInsertRowid);
    const insRp = db.prepare('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
    for (const code of Object.keys(ROLE_PERMISSIONS) as RoleCode[]) {
      for (const p of ROLE_PERMISSIONS[code]) insRp.run(roleId[code], permId[p]);
    }

    // ---- settings
    const insSetting = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v, stamp);

    // ---- users
    const insUser = db.prepare(
      `INSERT INTO users (username, password_hash, full_name, phone, role_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    const mkUser = (username: string, pw: string, name: string, phone: string, role: RoleCode) =>
      Number(insUser.run(username, bcrypt.hashSync(pw, rounds), name, phone, roleId[role], stamp, stamp).lastInsertRowid);
    const adminId = mkUser('admin', DEMO_PASSWORDS.admin, 'محمد علي', '01000000001', 'ADMIN');
    const cashierId = mkUser('cashier', DEMO_PASSWORDS.cashier, 'أحمد محمد', '01000000002', 'CASHIER');
    const saraId = mkUser('sara', DEMO_PASSWORDS.sara, 'سارة أحمد', '01000000003', 'CASHIER');

    // ---- categories, expense categories
    const insCat = db.prepare('INSERT INTO categories (name, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
    const catIds = CATEGORIES.map((c, i) => Number(insCat.run(c.name, c.description, i + 1, stamp, stamp).lastInsertRowid));
    const insExpCat = db.prepare('INSERT INTO expense_categories (name) VALUES (?)');
    const expCatId: Record<string, number> = {};
    for (const n of EXPENSE_CATEGORIES) expCatId[n] = Number(insExpCat.run(n).lastInsertRowid);

    // ---- products (stock is filled by the opening PURCHASE movements below)
    const insProduct = db.prepare(
      `INSERT INTO products (name, sku, barcode, category_id, unit, cost_price, selling_price, stock_milli, min_stock_milli,
         is_active, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?)`,
    );
    const perCat: number[] = CATEGORIES.map(() => 0);
    const products: ProductState[] = PRODUCTS.map((p, i) => {
      perCat[p.category] = (perCat[p.category] ?? 0) + 1;
      const sku = `${CATEGORIES[p.category]!.prefix}-${String(perCat[p.category]).padStart(3, '0')}`;
      const id = Number(
        insProduct.run(p.name, sku, ean13(i + 1), catIds[p.category], p.unit, toPiasters(p.cost), toPiasters(p.price), toMilli(p.min),
          p.unit === 'KG' ? 'يُباع بالكيلو' : null, stamp, stamp).lastInsertRowid,
      );
      return {
        id, name: p.name, unit: p.unit, price: toPiasters(p.price), cost: toPiasters(p.cost), stockMilli: 0,
        openingMilli: toMilli(p.stock), weight: p.weight, isPiece: p.unit === 'PIECE', isBread: p.category === 0 && p.price <= 5,
      };
    });

    // ---- customers
    const insCust = db.prepare('INSERT INTO customers (name, phone, address, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
    const customerIds = CUSTOMERS.map((c) => Number(insCust.run(c.name, c.phone, c.address, stamp, stamp).lastInsertRowid));

    // ---- prepared statements used by events
    const insMove = db.prepare(
      `INSERT INTO inventory_movements (product_id, type, change_milli, previous_milli, new_milli, reason, user_id, ref_type, ref_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const move = (p: ProductState, type: string, change: number, reason: string, userId: number, at: string, refType: string | null = null, refId: number | null = null) => {
      const prev = p.stockMilli;
      p.stockMilli = prev + change;
      insMove.run(p.id, type, change, prev, p.stockMilli, reason, userId, refType, refId, at);
    };
    const insSale = db.prepare(
      `INSERT INTO sales (invoice_no, sale_date, sold_at, user_id, customer_id, shift_id, subtotal, discount_type, discount_value,
         discount_amount, tax_rate_bp, tax_amount, total, payment_method, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?)`,
    );
    const insItem = db.prepare(
      `INSERT INTO sale_items (sale_id, product_id, product_name, unit, quantity_milli, unit_price, cost_price, line_total, discount_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insPay = db.prepare('INSERT INTO payments (sale_id, method, amount, tendered, change_given, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const insCounter = db.prepare(
      'INSERT INTO invoice_counters (sale_date, last_seq) VALUES (?, 1) ON CONFLICT(sale_date) DO UPDATE SET last_seq = last_seq + 1',
    );
    const getCounter = db.prepare('SELECT last_seq FROM invoice_counters WHERE sale_date = ?');
    const insAudit = db.prepare(
      'INSERT INTO audit_logs (user_id, username, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const usernames: Record<number, string> = { [adminId]: 'admin', [cashierId]: 'cashier', [saraId]: 'sara' };
    const audit = (userId: number, action: string, entity: string | null, entityId: string | number | null, details: string, at: string) =>
      insAudit.run(userId, usernames[userId], action, entity, entityId === null ? null : String(entityId), details, at);

    // ---- shifts: one per day for that day's cashier
    const shiftIds = new Map<string, number>();
    const insShift = db.prepare(
      'INSERT INTO shifts (user_id, opened_at, opening_cash, status) VALUES (?, ?, 50000, ?)',
    );
    const dates: string[] = [];
    const dayCashier = new Map<string, number>();
    for (let i = days - 1; i >= 0; i--) {
      const date = addDays(today, -i);
      dates.push(date);
      const cashier = i === 0 ? cashierId : (days - i) % 2 === 0 ? cashierId : saraId;
      dayCashier.set(date, cashier);
      let openedAt = `${date} 07:00:00`;
      if (openedAt > nowStr) openedAt = localDateTime(new Date(now.getTime() - 60_000));
      shiftIds.set(`${date}:${cashier}`, Number(insShift.run(cashier, openedAt, i === 0 ? 'OPEN' : 'CLOSED').lastInsertRowid));
      audit(cashier, 'LOGIN', 'user', cashier, 'تسجيل دخول', openedAt);
      audit(cashier, 'SHIFT_OPENED', 'shift', shiftIds.get(`${date}:${cashier}`)!, 'فتح الوردية - الرصيد الافتتاحي 500 جنيه', openedAt);
    }

    // ---- plan sales
    const planned: PlannedSale[] = [];
    const weightTotal = products.reduce((a, p) => a + p.weight, 0);
    const pickProducts = (k: number): number[] => {
      const chosen = new Set<number>();
      while (chosen.size < k) {
        let r = rand() * weightTotal;
        for (let i = 0; i < products.length; i++) {
          r -= products[i]!.weight;
          if (r <= 0) { chosen.add(i); break; }
        }
      }
      return [...chosen];
    };
    for (const date of dates) {
      const isToday = date === today;
      const dow = dayOfWeek(date);
      let count = randInt(14, 22) + (dow === 5 || dow === 4 ? randInt(3, 7) : 0);
      if (isToday) count = randInt(10, 16);
      const minutes = Array.from({ length: count }, () => randInt(7 * 60, 22 * 60 + 30)).sort((a, b) => a - b);
      for (const m of minutes) {
        const at = `${date} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:${String(randInt(0, 59)).padStart(2, '0')}`;
        if (at >= nowStr) continue;
        const byAdmin = !isToday && chance(0.07);
        const userId = byAdmin ? adminId : dayCashier.get(date)!;
        const items = pickProducts(chance(0.15) ? 5 : randInt(1, 4)).map((productIndex) => {
          const p = products[productIndex]!;
          let qtyMilli: number;
          if (!p.isPiece) qtyMilli = choice([250, 500, 500, 1000, 1500]);
          else if (p.isBread) qtyMilli = randInt(2, 12) * 1000;
          else qtyMilli = randInt(1, 3) * 1000;
          return { productIndex, qtyMilli };
        });
        const r = rand();
        const method: PaymentMethod = r < 0.62 ? 'CASH' : r < 0.87 ? 'CARD' : r < 0.95 ? 'TRANSFER' : 'MIXED';
        let discount: Discount = { type: 'NONE' };
        if (byAdmin && chance(0.6)) discount = chance(0.5) ? { type: 'PERCENT', value: choice([500, 1000]) } : { type: 'FIXED', value: choice([500, 1000, 2000]) };
        planned.push({
          at, userId, items, discount, method,
          customerId: chance(0.3) ? choice(customerIds) : null,
          cancel: !isToday && chance(0.02),
        });
      }
    }

    // ---- events (applied chronologically so stock history is consistent)
    const events: Event[] = [];
    let seq = 0;
    const addEvent = (at: string, run: () => void) => events.push({ at, seq: seq++, run });

    // opening stock
    const openingAt = `${addDays(today, -(days + 5))} 06:00:00`;
    for (const p of products) addEvent(openingAt, () => move(p, 'PURCHASE', p.openingMilli, 'رصيد افتتاحي - توريد أولي', adminId, openingAt));

    // products held low on purpose so the dashboard/inventory demo has warnings (stocktake done last night)
    const lowTargets: [string, number][] = [['كرواسون سادة', 4], ['تشيز كيك', 0], ['كنافة بالمكسرات', 3], ['براونيز', 7]];
    const protectedLow = new Set<number>();
    const stocktakeAt = `${addDays(today, -1)} 23:10:00`;
    for (const [name, target] of lowTargets) {
      const idx = products.findIndex((p) => p.name === name);
      protectedLow.add(idx);
      const p = products[idx]!;
      addEvent(stocktakeAt, () => {
        const targetMilli = toMilli(target);
        if (p.stockMilli !== targetMilli) move(p, 'STOCKTAKE', targetMilli - p.stockMilli, 'جرد نهاية اليوم', adminId, stocktakeAt);
        audit(adminId, 'STOCK_REMOVED', 'product', p.id, `تعديل جرد: ${p.name} → ${target}`, stocktakeAt);
      });
    }

    for (const s of planned) {
      addEvent(s.at, () => {
        const date = s.at.slice(0, 10);
        // restock batches when a product runs out (bakery restocks daily); protected low-stock items are simply skipped today
        const lines: { p: ProductState; qtyMilli: number }[] = [];
        for (const it of s.items) {
          const p = products[it.productIndex]!;
          if (p.stockMilli < it.qtyMilli) {
            if (date === today && protectedLow.has(it.productIndex)) continue;
            move(p, 'PURCHASE', Math.max(p.openingMilli, it.qtyMilli), 'توريد دفعة جديدة', adminId, s.at);
          }
          lines.push({ p, qtyMilli: it.qtyMilli });
        }
        if (lines.length === 0) return;
        const totals = calculateTotals({
          lines: lines.map((l) => ({ unitPrice: l.p.price, quantityMilli: l.qtyMilli })),
          discount: s.discount, taxEnabled: true, taxRateBp: TAX_BP,
        });
        insCounter.run(date);
        const seqNo = (getCounter.get(date) as { last_seq: number }).last_seq;
        const invoiceNo = `INV-${date.replaceAll('-', '')}-${String(seqNo).padStart(4, '0')}`;
        const shiftId = s.userId === adminId ? null : shiftIds.get(`${date}:${s.userId}`) ?? null;
        const dv = s.discount.type === 'NONE' ? 0 : s.discount.value;
        const saleId = Number(
          insSale.run(invoiceNo, date, s.at, s.userId, s.customerId, shiftId, totals.subtotal, s.discount.type, dv, totals.discountAmount,
            TAX_BP, totals.taxAmount, totals.total, s.method, s.at).lastInsertRowid,
        );
        s.saleId = saleId;
        s.invoiceNo = invoiceNo;
        s.dbItems = lines.map((l, i) => {
          const id = Number(insItem.run(saleId, l.p.id, l.p.name, l.p.unit, l.qtyMilli, l.p.price, l.p.cost, totals.lineTotals[i], totals.allocatedDiscounts[i]).lastInsertRowid);
          move(l.p, 'SALE', -l.qtyMilli, `بيع - فاتورة ${invoiceNo}`, s.userId, s.at, 'sale', saleId);
          return { id, productId: l.p.id, qtyMilli: l.qtyMilli, net: totals.lineTotals[i]! - totals.allocatedDiscounts[i]! };
        });

        // payments
        const total = totals.total;
        const roundUp = (v: number, unit: number) => Math.ceil(v / unit) * unit;
        if (s.method === 'CASH') {
          const tendered = roundUp(total, choice([500, 1000, 5000, 10000]));
          insPay.run(saleId, 'CASH', total, tendered, tendered - total, s.at);
        } else if (s.method === 'MIXED' && total >= 1000) {
          const cash = Math.min(Math.max(roundUp(Math.round(total * 0.4), 500), 500), total - 100);
          insPay.run(saleId, 'CASH', cash, cash, 0, s.at);
          insPay.run(saleId, 'CARD', total - cash, null, null, s.at);
        } else if (s.method === 'MIXED') {
          db.prepare("UPDATE sales SET payment_method = 'CASH' WHERE id = ?").run(saleId);
          s.method = 'CASH';
          insPay.run(saleId, 'CASH', total, total, 0, s.at);
        } else {
          insPay.run(saleId, s.method, total, null, null, s.at);
        }
        audit(s.userId, 'SALE_CREATED', 'sale', saleId, `إنشاء الفاتورة ${invoiceNo} بإجمالي ${(total / 100).toFixed(2)} جنيه`, s.at);

        if (s.cancel) {
          const cancelAt = localDateTime(new Date(new Date(s.at.replace(' ', 'T')).getTime() + 8 * 60_000));
          addEvent(cancelAt, () => {
            db.prepare("UPDATE sales SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ? WHERE id = ?")
              .run(cancelAt, 'إلغاء بناءً على طلب العميل', saleId);
            for (const l of lines) move(l.p, 'RETURN', l.qtyMilli, `إلغاء فاتورة ${invoiceNo}`, adminId, cancelAt, 'sale', saleId);
            audit(adminId, 'SALE_CANCELLED', 'sale', saleId, `إلغاء الفاتورة ${invoiceNo}`, cancelAt);
          });
        }
      });

      // returns (admin, same day, later in the evening)
      if (!s.cancel && !s.at.startsWith(today) && chance(0.02)) {
        const base = new Date(s.at.replace(' ', 'T')).getTime();
        let retAt = localDateTime(new Date(base + randInt(60, 300) * 60_000));
        if (retAt.slice(0, 10) !== s.at.slice(0, 10)) retAt = localDateTime(new Date(base + 30 * 60_000));
        addEvent(retAt, () => {
          if (!s.saleId || !s.dbItems) return;
          const full = chance(0.25);
          const targets = full ? s.dbItems : [choice(s.dbItems)];
          const reason = choice(['المنتج غير مطابق لطلب العميل', 'العميل غير راضٍ عن الجودة', 'خطأ في الطلب']);
          const retId = Number(db.prepare('INSERT INTO returns (sale_id, user_id, reason, refund_total, created_at) VALUES (?, ?, ?, 0, ?)')
            .run(s.saleId, adminId, reason, retAt).lastInsertRowid);
          let refundTotal = 0;
          for (const it of targets) {
            const qty = full ? it.qtyMilli : it.qtyMilli >= 2000 ? 1000 : it.qtyMilli >= 1000 ? 1000 : it.qtyMilli;
            const refund = calculateRefund(it.net, it.qtyMilli, qty, TAX_BP);
            refundTotal += refund;
            db.prepare('INSERT INTO return_items (return_id, sale_item_id, product_id, quantity_milli, refund_amount) VALUES (?, ?, ?, ?, ?)')
              .run(retId, it.id, it.productId, qty, refund);
            db.prepare('UPDATE sale_items SET returned_milli = returned_milli + ? WHERE id = ?').run(qty, it.id);
            move(products.find((p) => p.id === it.productId)!, 'RETURN', qty, `مرتجع - فاتورة ${s.invoiceNo}`, adminId, retAt, 'return', retId);
          }
          db.prepare('UPDATE returns SET refund_total = ? WHERE id = ?').run(refundTotal, retId);
          const open = db.prepare('SELECT COUNT(*) AS c FROM sale_items WHERE sale_id = ? AND returned_milli < quantity_milli').get(s.saleId) as { c: number };
          db.prepare('UPDATE sales SET status = ? WHERE id = ?').run(open.c === 0 ? 'RETURNED' : 'PARTIALLY_RETURNED', s.saleId);
          audit(adminId, 'RETURN_CREATED', 'sale', s.saleId, `مرتجع من الفاتورة ${s.invoiceNo} بقيمة ${(refundTotal / 100).toFixed(2)} جنيه`, retAt);
        });
      }
    }

    // spoilage on perishable items
    for (let i = 0; i < 10; i++) {
      const date = addDays(today, -randInt(1, days - 2));
      const at = `${date} 22:45:00`;
      const perishable = products.filter((p) => p.isPiece && p.price >= 2500 && p.price <= 9500);
      const p = choice(perishable);
      const qty = randInt(1, 3) * 1000;
      addEvent(at, () => {
        if (p.stockMilli < qty) return;
        move(p, 'WASTE', -qty, 'تالف - انتهاء الصلاحية', adminId, at);
        audit(adminId, 'STOCK_REMOVED', 'product', p.id, `تالف: ${p.name} × ${qty / 1000}`, at);
      });
    }
    // one manual correction
    const manualAt = `${addDays(today, -9)} 10:30:00`;
    const manualProduct = products.find((p) => p.name === 'قهوة')!;
    addEvent(manualAt, () => {
      move(manualProduct, 'MANUAL', 20000, 'تصحيح رصيد بعد جرد جزئي', adminId, manualAt);
      audit(adminId, 'STOCK_ADDED', 'product', manualProduct.id, `إضافة مخزون: ${manualProduct.name} × 20`, manualAt);
    });

    // apply events in order (events may add new events while running; loop until the queue is drained)
    let cursor = 0;
    for (;;) {
      events.sort((a, b) => (a.at === b.at ? a.seq - b.seq : a.at < b.at ? -1 : 1));
      if (cursor >= events.length) break;
      const next = events[cursor++]!;
      next.run();
    }
    const updStock = db.prepare('UPDATE products SET stock_milli = ? WHERE id = ?');
    for (const p of products) updStock.run(p.stockMilli, p.id);

    // ---- expenses
    const insExp = db.prepare(
      `INSERT INTO expenses (category_id, description, amount, expense_date, user_id, shift_id, paid_from_drawer, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const expense = (cat: string, desc: string, egp: number, date: string, userId: number, drawer: boolean, notes: string | null = null) => {
      const at = `${date} ${drawer ? '12:00:00' : '09:30:00'}`;
      const id = Number(insExp.run(expCatId[cat], desc, toPiasters(egp), date, userId, drawer ? shiftIds.get(`${date}:${userId}`) ?? null : null, drawer ? 1 : 0, notes, at, at).lastInsertRowid);
      audit(userId, 'EXPENSE_CREATED', 'expense', id, `${desc} - ${egp} جنيه`, at);
    };
    const monthStart = `${addDays(today, -(days + 5))}`;
    for (let d = addDays(monthStart, 0), i = 0; d <= today; d = addDays(d, 1), i++) {
      const dom = Number(d.slice(8, 10));
      if (d < dates[0]!) continue;
      if (dom === 1) expense('إيجار', 'إيجار المحل', 6000, d, adminId, false, 'إيجار شهري');
      if (dom === 5) expense('كهرباء', 'فاتورة الكهرباء', randInt(1700, 2300), d, adminId, false);
      if (dom === 7) expense('مياه', 'فاتورة المياه', randInt(280, 420), d, adminId, false);
      if (dom === 28) expense('رواتب', 'رواتب العاملين', 9500, d, adminId, false, 'رواتب الشهر');
      if (i % 3 === 0) expense('مواد خام', choice(['دقيق وسكر وزبدة', 'مكسرات وفواكه مجففة', 'جبنة وحشو المعجنات', 'شيكولاتة وكريمة']), randInt(800, 2800), d, adminId, false);
      if (i % 4 === 1) {
        const c = choice(['نقل', 'أخرى', 'صيانة']);
        const desc = c === 'نقل' ? 'توصيل بضاعة' : c === 'صيانة' ? 'صيانة بسيطة للفرن' : 'مستلزمات تغليف ونظافة';
        expense(c, desc, randInt(100, 400), d, dayCashier.get(d)!, true);
      }
    }

    // ---- close past shifts with a computed cash drawer
    const shiftRows = db.prepare("SELECT id, user_id, opened_at, opening_cash FROM shifts WHERE status = 'CLOSED' AND closed_at IS NULL").all() as
      { id: number; user_id: number; opened_at: string; opening_cash: number }[];
    for (const sh of shiftRows) {
      const date = sh.opened_at.slice(0, 10);
      const cash = (db.prepare(
        `SELECT COALESCE(SUM(p.amount),0) AS v FROM payments p JOIN sales s ON s.id = p.sale_id
         WHERE s.shift_id = ? AND s.status <> 'CANCELLED' AND p.method = 'CASH'`).get(sh.id) as { v: number }).v;
      const expenses = (db.prepare('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE shift_id = ? AND paid_from_drawer = 1').get(sh.id) as { v: number }).v;
      const refunds = (db.prepare(
        `SELECT COALESCE(SUM(r.refund_total),0) AS v FROM returns r JOIN sales s ON s.id = r.sale_id
         WHERE s.shift_id = ? AND s.payment_method = 'CASH'`).get(sh.id) as { v: number }).v;
      const expected = sh.opening_cash + cash - expenses - refunds;
      const diff = choice([0, 0, 0, 0, 0, 0, 0, -500, 500, -1000, 2000]);
      const closedAt = `${date} 23:00:00`;
      db.prepare("UPDATE shifts SET closed_at = ?, expected_cash = ?, actual_cash = ?, difference = ?, status = 'CLOSED' WHERE id = ?")
        .run(closedAt, expected, expected + diff, diff, sh.id);
      audit(sh.user_id, 'SHIFT_CLOSED', 'shift', sh.id, `إغلاق الوردية - الفرق ${(diff / 100).toFixed(2)} جنيه`, closedAt);
    }

    audit(adminId, 'SYSTEM_SEEDED', null, null, 'تهيئة بيانات النظام التجريبية', stamp);
  })();
}
