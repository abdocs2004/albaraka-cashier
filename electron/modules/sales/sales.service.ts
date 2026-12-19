import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDate, localDateTime } from '../../core/clock';
import { BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from '../../core/errors';
import { calculateChange, calculateRefund, calculateTotals } from '../../core/pricing';
import { cancelSaleSchema, createSaleSchema, returnSaleSchema, saleIdSchema, salesListSchema } from '../../../shared/schemas';
import type { PaymentMethod, SaleStatus } from '../../../shared/labels';
import type { Page, PaymentDTO, ReturnDTO, SaleDetail, SaleItemDTO, SaleListRow, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { applyStockChange } from '../inventory/stock';
import { SettingsService } from '../settings/settings.service';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';
const egp = (p: number) => (p / 100).toFixed(2);

interface ProductRow { id: number; name: string; unit: string; selling_price: number; cost_price: number; is_active: number }

export class SalesService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly settings: SettingsService, private readonly clock: Clock) {}

  private viewAll(a: SessionUser) { return a.permissions.includes('sales.view_all'); }

  /**
   * Creates a sale atomically: sale, items, payments, stock decrease, movements and audit entry
   * are committed together or not at all. Prices/costs always come from the database, never from the UI.
   */
  create(actor: SessionUser, raw: unknown): SaleDetail {
    const parsed = createSaleSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError(issue(parsed.error));
    const v = parsed.data;
    const cfg = this.settings.get();
    if (cfg.requireCustomer && !v.customerId) throw new BusinessRuleError('يجب اختيار العميل لإتمام الفاتورة.');

    // merge repeated products into one line
    const qtyByProduct = new Map<number, number>();
    for (const it of v.items) qtyByProduct.set(it.productId, (qtyByProduct.get(it.productId) ?? 0) + it.quantityMilli);

    const saleId = this.db.transaction(() => {
      const now = this.clock.now();
      const at = localDateTime(now);
      const date = localDate(now);

      const openShift = this.db.prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'OPEN'").get(actor.id) as { id: number } | undefined;
      if (!openShift && actor.role === 'CASHIER') throw new BusinessRuleError('يجب فتح الوردية قبل إجراء عمليات البيع.');

      if (v.customerId && !this.db.prepare('SELECT 1 FROM customers WHERE id = ? AND is_active = 1').get(v.customerId)) throw new ValidationError('العميل غير موجود.');

      const lines = [...qtyByProduct.entries()].map(([productId, quantityMilli]) => {
        const p = this.db.prepare('SELECT id, name, unit, selling_price, cost_price, is_active FROM products WHERE id = ?').get(productId) as ProductRow | undefined;
        if (!p) throw new NotFoundError('أحد المنتجات غير موجود.');
        if (p.is_active !== 1) throw new BusinessRuleError(`المنتج "${p.name}" غير نشط ولا يمكن بيعه.`);
        if (p.unit === 'PIECE' && quantityMilli % 1000 !== 0) throw new ValidationError(`"${p.name}" يُباع بالقطعة - أدخل كمية صحيحة.`);
        return { p, quantityMilli };
      });

      // fail fast (before payment validation) with a clear message when stock is insufficient
      if (!cfg.allowNegativeStock) {
        for (const l of lines) {
          const stock = (this.db.prepare('SELECT stock_milli s FROM products WHERE id = ?').get(l.p.id) as { s: number }).s;
          if (stock < l.quantityMilli) throw new BusinessRuleError(`الكمية المتاحة من "${l.p.name}" غير كافية (المتاح ${stock / 1000}).`);
        }
      }

      const totals = calculateTotals({
        lines: lines.map((l) => ({ unitPrice: l.p.selling_price, quantityMilli: l.quantityMilli })),
        discount: v.discount, taxEnabled: cfg.taxEnabled, taxRateBp: cfg.taxRateBp,
      });
      if (totals.total <= 0) throw new ValidationError('إجمالي الفاتورة يجب أن يكون أكبر من صفر.');

      if (v.discount.type !== 'NONE' && !actor.permissions.includes('discounts.apply')) {
        if (!cfg.allowCashierDiscount) throw new ForbiddenError('ليست لديك صلاحية تطبيق الخصومات.');
        const pct = (totals.discountAmount * 100) / totals.subtotal;
        if (pct > cfg.cashierMaxDiscountPercent) throw new ForbiddenError(`الحد الأقصى للخصم المسموح لك هو ${cfg.cashierMaxDiscountPercent}%.`);
      }

      // payments must cover the total exactly (overpayment is expressed as cash "tendered", producing change)
      const methods = new Set(v.payments.map((p) => p.method));
      if (methods.size !== v.payments.length) throw new ValidationError('لا يمكن تكرار نفس طريقة الدفع.');
      const paid = v.payments.reduce((a, p) => a + p.amount, 0);
      if (paid !== totals.total) throw new ValidationError('مجموع المدفوعات لا يساوي إجمالي الفاتورة.');
      const payRows = v.payments.map((p) => {
        if (p.method !== 'CASH') return { ...p, tendered: null as number | null, change: null as number | null };
        const tendered = p.tendered ?? p.amount;
        return { ...p, tendered, change: calculateChange(p.amount, tendered) };
      });
      const method: PaymentMethod = v.payments.length === 1 ? v.payments[0]!.method : 'MIXED';

      const counter = this.db.prepare(
        'INSERT INTO invoice_counters (sale_date, last_seq) VALUES (?, 1) ON CONFLICT(sale_date) DO UPDATE SET last_seq = last_seq + 1 RETURNING last_seq',
      ).get(date) as { last_seq: number };
      const invoiceNo = `INV-${date.replaceAll('-', '')}-${String(counter.last_seq).padStart(4, '0')}`;
      const dv = v.discount.type === 'NONE' ? 0 : v.discount.value;

      const id = Number(this.db.prepare(
        `INSERT INTO sales (invoice_no, sale_date, sold_at, user_id, customer_id, shift_id, subtotal, discount_type, discount_value, discount_amount,
           tax_rate_bp, tax_amount, total, payment_method, status, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?)`,
      ).run(invoiceNo, date, at, actor.id, v.customerId ?? null, openShift?.id ?? null, totals.subtotal, v.discount.type, dv, totals.discountAmount,
        cfg.taxEnabled ? cfg.taxRateBp : 0, totals.taxAmount, totals.total, method, v.notes ?? null, at).lastInsertRowid);

      lines.forEach((l, i) => {
        this.db.prepare(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit, quantity_milli, unit_price, cost_price, line_total, discount_amount)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, l.p.id, l.p.name, l.p.unit, l.quantityMilli, l.p.selling_price, l.p.cost_price, totals.lineTotals[i], totals.allocatedDiscounts[i]);
        applyStockChange(this.db, {
          productId: l.p.id, type: 'SALE', changeMilli: -l.quantityMilli, reason: `بيع - فاتورة ${invoiceNo}`, userId: actor.id,
          refType: 'sale', refId: id, at, allowNegative: cfg.allowNegativeStock,
        });
      });
      for (const p of payRows) {
        this.db.prepare('INSERT INTO payments (sale_id, method, amount, tendered, change_given, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, p.method, p.amount, p.tendered, p.change, at);
      }
      this.audit.log({ userId: actor.id, username: actor.username, action: 'SALE_CREATED', entity: 'sale', entityId: id, details: `إنشاء الفاتورة ${invoiceNo} بإجمالي ${egp(totals.total)} جنيه` });
      return id;
    })();
    return this.detail(saleId, actor);
  }

  list(actor: SessionUser, raw: unknown): Page<SaleListRow> {
    const p = salesListSchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const f = p.data;
    const where = ['1=1'];
    const params: Record<string, string | number> = {};
    const cashier = this.viewAll(actor) ? f.cashierId : actor.id; // cashiers only ever see their own sales
    if (cashier) { where.push('s.user_id = @cashier'); params.cashier = cashier; }
    if (f.dateFrom) { where.push('s.sale_date >= @from'); params.from = f.dateFrom; }
    if (f.dateTo) { where.push('s.sale_date <= @to'); params.to = f.dateTo; }
    if (f.status) { where.push('s.status = @status'); params.status = f.status; }
    if (f.paymentMethod) { where.push('s.payment_method = @pm'); params.pm = f.paymentMethod; }
    if (f.customerId) { where.push('s.customer_id = @cust'); params.cust = f.customerId; }
    if (f.search) { where.push('(s.invoice_no LIKE @q OR c.name LIKE @q OR u.full_name LIKE @q OR s.sale_date LIKE @q)'); params.q = `%${f.search}%`; }
    const w = where.join(' AND ');
    const join = 'FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id';
    const total = (this.db.prepare(`SELECT COUNT(*) c ${join} WHERE ${w}`).get(params) as { c: number }).c;
    const rows = this.db.prepare(
      `SELECT s.id, s.invoice_no AS invoiceNo, s.sold_at AS soldAt, u.full_name AS cashier, c.name AS customer, s.total, s.payment_method AS method, s.status
       ${join} WHERE ${w} ORDER BY s.sold_at DESC, s.id DESC LIMIT @limit OFFSET @offset`,
    ).all({ ...params, limit: f.limit, offset: f.offset }) as SaleListRow[];
    return { rows, total };
  }

  get(actor: SessionUser, raw: unknown): SaleDetail {
    const p = saleIdSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    return this.detail(p.data.saleId, actor);
  }

  detail(saleId: number, actor: SessionUser): SaleDetail {
    const s = this.db.prepare(
      `SELECT s.id, s.invoice_no AS invoiceNo, s.sold_at AS soldAt, s.user_id AS cashierId, u.full_name AS cashier, s.customer_id AS customerId, c.name AS customer,
        s.subtotal, s.discount_type AS discountType, s.discount_value AS discountValue, s.discount_amount AS discountAmount, s.tax_rate_bp AS taxRateBp,
        s.tax_amount AS taxAmount, s.total, s.payment_method AS method, s.status, s.notes, s.cancel_reason AS cancelReason
       FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`,
    ).get(saleId) as Omit<SaleDetail, 'items' | 'payments' | 'returns' | 'refunded'> | undefined;
    if (!s) throw new NotFoundError('الفاتورة غير موجودة.');
    if (s.cashierId !== actor.id && !this.viewAll(actor)) throw new ForbiddenError();
    const seeCost = actor.permissions.includes('products.manage');
    const items = (this.db.prepare(
      `SELECT id, product_id AS productId, product_name AS productName, unit, quantity_milli AS quantityMilli, unit_price AS unitPrice, cost_price AS costPrice,
        line_total AS lineTotal, discount_amount AS discountAmount, returned_milli AS returnedMilli FROM sale_items WHERE sale_id = ? ORDER BY id`,
    ).all(saleId) as SaleItemDTO[]).map((i) => ({ ...i, costPrice: seeCost ? i.costPrice : null }));
    const payments = this.db.prepare('SELECT method, amount, tendered, change_given AS changeGiven FROM payments WHERE sale_id = ? ORDER BY id').all(saleId) as PaymentDTO[];
    const returnsRaw = this.db.prepare(
      `SELECT r.id, r.created_at AS createdAt, r.reason, r.refund_total AS refundTotal, u.full_name AS userName FROM returns r JOIN users u ON u.id = r.user_id WHERE r.sale_id = ? ORDER BY r.id`,
    ).all(saleId) as Omit<ReturnDTO, 'items'>[];
    const returns: ReturnDTO[] = returnsRaw.map((r) => ({
      ...r,
      items: this.db.prepare(
        `SELECT si.product_name AS productName, ri.quantity_milli AS quantityMilli, ri.refund_amount AS refundAmount FROM return_items ri JOIN sale_items si ON si.id = ri.sale_item_id WHERE ri.return_id = ?`,
      ).all(r.id) as ReturnDTO['items'],
    }));
    return { ...s, items, payments, returns, refunded: returns.reduce((a, r) => a + r.refundTotal, 0) };
  }

  cancel(actor: SessionUser, raw: unknown): SaleDetail {
    const p = cancelSaleSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const sale = this.db.prepare('SELECT invoice_no AS invoiceNo, status FROM sales WHERE id = ?').get(p.data.saleId) as { invoiceNo: string; status: SaleStatus } | undefined;
    if (!sale) throw new NotFoundError('الفاتورة غير موجودة.');
    if (sale.status === 'CANCELLED') throw new BusinessRuleError('الفاتورة ملغاة بالفعل.');
    if (sale.status !== 'COMPLETED') throw new BusinessRuleError('لا يمكن إلغاء فاتورة بها مرتجعات.');
    const at = localDateTime(this.clock.now());
    this.db.transaction(() => {
      this.db.prepare("UPDATE sales SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(at, p.data.reason, p.data.saleId);
      const items = this.db.prepare('SELECT product_id AS productId, quantity_milli AS q FROM sale_items WHERE sale_id = ?').all(p.data.saleId) as { productId: number; q: number }[];
      for (const i of items) {
        applyStockChange(this.db, { productId: i.productId, type: 'RETURN', changeMilli: i.q, reason: `إلغاء فاتورة ${sale.invoiceNo}`, userId: actor.id, refType: 'sale', refId: p.data.saleId, at, allowNegative: true });
      }
      this.audit.log({ userId: actor.id, username: actor.username, action: 'SALE_CANCELLED', entity: 'sale', entityId: p.data.saleId, details: `إلغاء الفاتورة ${sale.invoiceNo} - ${p.data.reason}` });
    })();
    return this.detail(p.data.saleId, actor);
  }

  /** Partial or full return. Never deletes the original sale; stock goes back and a return record is kept. */
  returnItems(actor: SessionUser, raw: unknown): SaleDetail {
    const p = returnSaleSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const sale = this.db.prepare('SELECT invoice_no AS invoiceNo, status, tax_rate_bp AS taxRateBp FROM sales WHERE id = ?').get(p.data.saleId) as { invoiceNo: string; status: SaleStatus; taxRateBp: number } | undefined;
    if (!sale) throw new NotFoundError('الفاتورة غير موجودة.');
    if (sale.status === 'CANCELLED') throw new BusinessRuleError('لا يمكن إرجاع منتجات من فاتورة ملغاة.');
    const at = localDateTime(this.clock.now());
    const merged = new Map<number, number>();
    for (const i of p.data.items) merged.set(i.saleItemId, (merged.get(i.saleItemId) ?? 0) + i.quantityMilli);

    this.db.transaction(() => {
      const retId = Number(this.db.prepare('INSERT INTO returns (sale_id, user_id, reason, refund_total, created_at) VALUES (?, ?, ?, 0, ?)').run(p.data.saleId, actor.id, p.data.reason, at).lastInsertRowid);
      let refundTotal = 0;
      for (const [itemId, qty] of merged) {
        const it = this.db.prepare(
          'SELECT id, product_id AS productId, product_name AS name, unit, quantity_milli AS q, returned_milli AS r, line_total AS lt, discount_amount AS d FROM sale_items WHERE id = ? AND sale_id = ?',
        ).get(itemId, p.data.saleId) as { id: number; productId: number; name: string; unit: string; q: number; r: number; lt: number; d: number } | undefined;
        if (!it) throw new ValidationError('أحد المنتجات لا يتبع هذه الفاتورة.');
        if (qty > it.q - it.r) throw new BusinessRuleError(`الكمية المرتجعة من "${it.name}" لا يمكن أن تتجاوز الكمية المباعة (المتبقي للإرجاع ${(it.q - it.r) / 1000}).`);
        if (it.unit === 'PIECE' && qty % 1000 !== 0) throw new ValidationError(`"${it.name}" يُباع بالقطعة - أدخل كمية صحيحة.`);
        const refund = calculateRefund(it.lt - it.d, it.q, qty, sale.taxRateBp);
        refundTotal += refund;
        this.db.prepare('INSERT INTO return_items (return_id, sale_item_id, product_id, quantity_milli, refund_amount) VALUES (?, ?, ?, ?, ?)').run(retId, it.id, it.productId, qty, refund);
        this.db.prepare('UPDATE sale_items SET returned_milli = returned_milli + ? WHERE id = ?').run(qty, it.id);
        applyStockChange(this.db, { productId: it.productId, type: 'RETURN', changeMilli: qty, reason: `مرتجع - فاتورة ${sale.invoiceNo}`, userId: actor.id, refType: 'return', refId: retId, at, allowNegative: true });
      }
      this.db.prepare('UPDATE returns SET refund_total = ? WHERE id = ?').run(refundTotal, retId);
      const open = (this.db.prepare('SELECT COUNT(*) c FROM sale_items WHERE sale_id = ? AND returned_milli < quantity_milli').get(p.data.saleId) as { c: number }).c;
      this.db.prepare('UPDATE sales SET status = ? WHERE id = ?').run(open === 0 ? 'RETURNED' : 'PARTIALLY_RETURNED', p.data.saleId);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'RETURN_CREATED', entity: 'sale', entityId: p.data.saleId, details: `مرتجع من الفاتورة ${sale.invoiceNo} بقيمة ${egp(refundTotal)} جنيه - ${p.data.reason}` });
    })();
    return this.detail(p.data.saleId, actor);
  }
}
