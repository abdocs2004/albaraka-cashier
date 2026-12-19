import { describe, expect, it } from 'vitest';
import { reportToCsv } from '../electron/modules/reports/report-tables';
import { renderReceiptHtml, renderReportHtml, renderShiftReportHtml, fmtMoney } from '../electron/modules/printing/templates';
import { all, cashPay, createTestApp, loginAs, one, productId } from './helpers';

const full = { dateFrom: '2026-08-01', dateTo: '2026-10-01' };

describe('dashboard', () => {
  it('matches independent SQL for today and has the demo content', async () => {
    const { container, db } = createTestApp();
    const d = container.dashboard.dashboard();
    expect(d.date).toBe('2026-10-01');
    expect(d.todaySales).toBe(one<{ t: number }>(db, "SELECT SUM(total) t FROM sales WHERE sale_date='2026-10-01' AND status<>'CANCELLED'").t);
    expect(d.todayOrders).toBe(one<{ c: number }>(db, "SELECT COUNT(*) c FROM sales WHERE sale_date='2026-10-01' AND status<>'CANCELLED'").c);
    expect(d.todayNetProfit).toBe(d.todayRevenueNet - d.todayCogs - d.todayExpenses);
    expect(d.todayProfitGross).toBeGreaterThan(0);
    expect(d.lowStock.map((p) => p.name)).toContain('تشيز كيك');
    expect(d.lowStock.find((p) => p.name === 'تشيز كيك')?.status).toBe('OUT');
    expect(d.topProducts.length).toBeGreaterThan(0);
    expect(d.payments.reduce((a, p) => a + p.total, 0)).toBe(d.todaySales);
    expect(d.recent).toHaveLength(8);
    expect(d.last7Days).toHaveLength(7);
    expect(d.last7Days[6]?.total).toBe(d.todaySales);
  });

  it('changes after a new sale and a new expense (acceptance: dashboard values change)', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const before = container.dashboard.dashboard();
    container.sales.create(admin, { items: [{ productId: productId(db, 'بقلاوة'), quantityMilli: 1000 }], payments: cashPay(31920) });
    const after = container.dashboard.dashboard();
    expect(after.todaySales).toBe(before.todaySales + 31920);
    expect(after.todayOrders).toBe(before.todayOrders + 1);
    expect(after.todayProfitGross).toBe(before.todayProfitGross + (28000 - 19000));
    container.expenses.save(admin, { categoryId: container.expenses.categories()[0]!.id, description: 'مصروف اختبار', amount: 5000, expenseDate: '2026-10-01' });
    const e = container.dashboard.dashboard();
    expect(e.todayExpenses).toBe(before.todayExpenses + 5000);
    expect(e.todayNetProfit).toBe(after.todayNetProfit - 5000);
  });
});

describe('analytics', () => {
  it('ranges resolve correctly; series reconcile with totals and reports', () => {
    const { container } = createTestApp();
    const d = container.dashboard;
    expect(d.resolveRange({ range: 'TODAY' })).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-10-01' });
    expect(d.resolveRange({ range: 'WEEK' })).toEqual({ dateFrom: '2026-09-26', dateTo: '2026-10-01' }); // Saturday start
    expect(d.resolveRange({ range: 'MONTH' })).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-10-01' });
    expect(d.resolveRange({ range: 'YEAR' }).dateFrom).toBe('2026-01-01');
    expect(() => d.resolveRange({ range: 'CUSTOM', dateFrom: '2026-10-02', dateTo: '2026-10-01' })).toThrow();
    const a = d.analytics({ range: 'CUSTOM', dateFrom: '2026-09-01', dateTo: '2026-09-30' });
    expect(a.byDay).toHaveLength(30);
    expect(a.byDay.reduce((s, p) => s + p.sales, 0)).toBe(a.totals.sales);
    expect(a.byWeek.reduce((s, p) => s + p.sales, 0)).toBe(a.totals.sales);
    expect(a.byMonth).toHaveLength(1);
    expect(a.byCategory.reduce((s, c) => s + c.total, 0)).toBeGreaterThan(0);
    expect(a.payments.reduce((s, p) => s + p.total, 0)).toBe(a.totals.sales);
    const profit = container.reports.run({ type: 'profit', filters: { dateFrom: '2026-09-01', dateTo: '2026-09-30' } });
    expect(profit.summary.find((s) => s.label === 'إجمالي الربح')?.value).toBe(a.totals.profit);
    expect(profit.summary.find((s) => s.label === 'المصروفات')?.value).toBe(a.totals.expenses);
  });
});

describe('reports', () => {
  it('sales report: totals match the database and respect filters', async () => {
    const { container, db } = createTestApp();
    const t = container.reports.run({ type: 'sales', filters: full });
    const sql = one<{ c: number; s: number; d: number; x: number; t: number }>(db, "SELECT COUNT(*) c, SUM(subtotal) s, SUM(discount_amount) d, SUM(tax_amount) x, SUM(total) t FROM sales WHERE status<>'CANCELLED'");
    const v = (l: string) => t.summary.find((s) => s.label.startsWith(l))!.value;
    expect(v('عدد الفواتير')).toBe(sql.c);
    expect(v('إجمالي المبيعات')).toBe(sql.s);
    expect(v('الخصومات')).toBe(sql.d);
    expect(v('الضريبة')).toBe(sql.x);
    expect(t.rows).toHaveLength(sql.c);
    const sara = one<{ id: number }>(db, "SELECT id FROM users WHERE username='sara'").id;
    const f = container.reports.run({ type: 'sales', filters: { ...full, cashierId: sara, paymentMethod: 'CARD' } });
    expect(f.rows.every((r) => r.cashier === 'سارة أحمد' && r.method === 'بطاقة بنكية')).toBe(true);
    expect(f.rows.length).toBe(one<{ c: number }>(db, "SELECT COUNT(*) c FROM sales WHERE user_id = ? AND payment_method='CARD' AND status<>'CANCELLED'", sara).c);
  });

  it('summary == profit report == analytics (one definition of profit)', () => {
    const { container } = createTestApp();
    const s = container.reports.summary(full);
    const p = container.reports.run({ type: 'profit', filters: full });
    const g = (l: string) => p.summary.find((x) => x.label === l)!.value;
    expect(g('الإيرادات')).toBe(s.grossProfit + s.costOfGoodsSold);
    expect(g('التكلفة')).toBe(s.costOfGoodsSold);
    expect(g('صافي الربح')).toBe(s.netProfit);
    expect(s.netProfit).toBe(s.grossProfit - s.expenses);
  });

  it('inventory report: value = sum(stock x cost); employees report lists everyone', () => {
    const { container, db } = createTestApp();
    const inv = container.reports.run({ type: 'inventory', filters: full });
    expect(inv.summary.find((s) => s.label === 'قيمة المخزون')?.value).toBe(container.inventory.list({}).totalValue);
    expect(inv.rows).toHaveLength(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM products').c);
    const emp = container.reports.run({ type: 'employees', filters: full });
    expect(emp.rows).toHaveLength(3);
    expect(emp.summary.find((s) => s.label === 'عدد الفواتير')?.value).toBe(one<{ c: number }>(db, "SELECT COUNT(*) c FROM sales WHERE status<>'CANCELLED'").c);
    const cashierOnly = container.reports.run({ type: 'employees', filters: { ...full, cashierId: 2 } });
    expect(cashierOnly.rows).toHaveLength(3);
  });

  it('a new sale and an expense change the profit report (acceptance: profit changes)', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const before = container.reports.summary(full);
    container.sales.create(admin, { items: [{ productId: productId(db, 'بقلاوة'), quantityMilli: 1000 }], payments: cashPay(31920) });
    container.expenses.save(admin, { categoryId: container.expenses.categories()[0]!.id, description: 'مصروف', amount: 7000, expenseDate: '2026-10-01' });
    const after = container.reports.summary(full);
    expect(after.invoiceCount).toBe(before.invoiceCount + 1);
    expect(after.grossProfit).toBe(before.grossProfit + 9000);
    expect(after.netProfit).toBe(before.netProfit + 9000 - 7000);
  });

  it('CSV: UTF-8 BOM, Arabic, quoting and formula-injection protection', () => {
    const csv = reportToCsv({
      type: 't', title: 'تقرير', subtitle: 'فترة', summary: [{ label: 'الإجمالي', value: 12345, kind: 'money' }],
      columns: [{ key: 'a', label: 'الاسم', kind: 'text' }, { key: 'm', label: 'المبلغ', kind: 'money' }, { key: 'q', label: 'الكمية', kind: 'qty' }],
      rows: [{ a: '=HYPERLINK("x")', m: 2520, q: 1500 }, { a: 'اسم, بفاصلة', m: 5, q: 0 }],
    });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('الإجمالي,123.45');
    expect(csv).toContain(`"'=HYPERLINK(""x"")",25.20,1.5`);
    expect(csv).toContain('"اسم, بفاصلة",0.05,0');
    expect(csv.split('\r\n').length).toBeGreaterThan(6);
    const real = createTestApp().container.reports.csv({ type: 'sales', filters: full });
    expect(real.fileName).toBe('AlBarakaPOS_sales_2026-08-01_2026-10-01.csv');
    expect(real.csv).toContain('رقم الفاتورة');
  });
});

describe('receipt & printing templates', () => {
  it('receipt data/HTML follow the spec: totals, change, 12h time, method, footer; 58mm vs 80mm', async () => {
    const { container, db } = createTestApp();
    const cashier = await loginAs(container, 'cashier', 2);
    const sale = container.sales.create(cashier, {
      items: [{ productId: productId(db, 'كرواسون سادة') && productId(db, 'دونات شوكولاتة'), quantityMilli: 1000 }, { productId: productId(db, 'كنافة سادة'), quantityMilli: 500 }, { productId: productId(db, 'عصير مانجو'), quantityMilli: 1000 }],
      payments: cashPay(Math.round((4500 + 9000 + 4000) * 1.14), 21000),
    });
    const d = container.printing.receiptData(cashier, sale.id);
    expect(d).toMatchObject({ subtotal: 17500, tax: 2450, total: 19950, paid: 21000, change: 1050, methodLabel: 'نقدي', cashier: 'أحمد محمد', widthMm: 80 });
    expect(d.time).toMatch(/^\d{2}:\d{2} (AM|PM)$/);
    expect(d.date).toBe('01/10/2026');
    const html = renderReceiptHtml(d);
    for (const s of ['مخبز وحلويات البركة', sale.invoiceNo, 'المجموع الفرعي', '24.50'.replace('24.50', '24.50'), '199.50', 'الباقي', '10.50', 'نقدي', 'شكراً لزيارتكم', 'dir="rtl"', 'size: 80mm auto']) expect(html).toContain(s);
    expect(html).toContain('<th class="n">السعر</th>');
    container.settings.update({ receiptWidthMm: 58 });
    const narrow = renderReceiptHtml(container.printing.receiptData(cashier, sale.id));
    expect(narrow).toContain('size: 58mm auto');
    expect(narrow).not.toContain('<th class="n">السعر</th>');
    expect(container.printing.receiptHtml(cashier, { saleId: sale.id }).widthMm).toBe(58);
  });

  it('formats money like the spec and escapes HTML', () => {
    expect(fmtMoney(18000)).toBe('180');
    expect(fmtMoney(2520)).toBe('25.20');
    expect(fmtMoney(0)).toBe('0');
    const html = renderReportHtml({ type: 'x', title: '<script>alert(1)</script>', subtitle: '', summary: [], columns: [{ key: 'a', label: 'a', kind: 'text' }], rows: [{ a: '<img src=x onerror=alert(1)>' }] }, 'محل', 'الآن');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });

  it("a cashier can't print another cashier's receipt", async () => {
    const { container, db } = createTestApp();
    const cashier = await loginAs(container, 'cashier', 2);
    const other = one<{ id: number }>(db, "SELECT s.id FROM sales s JOIN users u ON u.id=s.user_id WHERE u.username='sara' LIMIT 1").id;
    expect(() => container.printing.receiptHtml(cashier, { saleId: other })).toThrow('صلاحية');
  });

  it('shift report contains every required line', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    const closed = one<{ id: number }>(db, "SELECT id FROM shifts WHERE status='CLOSED' LIMIT 1").id;
    const html = container.printing.shiftReportHtml(admin, { shiftId: closed });
    for (const s of ['تقرير إغلاق الوردية', 'الكاشير', 'الرصيد الافتتاحي', 'إجمالي المبيعات', 'المبيعات النقدية', 'المبيعات بالبطاقة', 'المصروفات النقدية', 'المبلغ المتوقع', 'المبلغ الفعلي', 'الفرق']) expect(html).toContain(s);
    void renderShiftReportHtml;
  });
});

describe('audit log', () => {
  it('records the important actions and is filterable', async () => {
    const { container, db } = createTestApp();
    const admin = await loginAs(container, 'admin');
    container.sales.create(admin, { items: [{ productId: productId(db, 'شاي'), quantityMilli: 1000 }], payments: cashPay(2280) });
    const page = container.audit.list({ limit: 50, offset: 0 });
    expect(page.total).toBeGreaterThan(100);
    expect(page.rows).toHaveLength(50);
    expect(page.rows[0]?.action).toBe('SALE_CREATED');
    expect(container.audit.list({ action: 'LOGIN', limit: 10, offset: 0 }).rows.every((r) => r.action === 'LOGIN')).toBe(true);
    expect(container.audit.list({ search: 'INV-', limit: 5, offset: 0 }).rows.length).toBeGreaterThan(0);
    const actions = new Set(all<{ action: string }>(db, 'SELECT DISTINCT action FROM audit_logs').map((r) => r.action));
    for (const a of ['LOGIN', 'SALE_CREATED', 'SALE_CANCELLED', 'RETURN_CREATED', 'EXPENSE_CREATED', 'SHIFT_OPENED', 'SHIFT_CLOSED', 'STOCK_ADDED']) expect(actions.has(a)).toBe(true);
  });
});
