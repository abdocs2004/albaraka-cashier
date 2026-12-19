import type { Db } from '../../database/connection';
import { PAYMENT_LABELS, SALE_STATUS_LABELS, stockStatus, STOCK_STATUS_LABELS } from '../../../shared/labels';
import type { ReportFilters, ReportType } from '../../../shared/schemas';
import type { ReportTable } from '../../../shared/types';
import { ITEM_COST, ITEM_REVENUE } from '../dashboard/dashboard.service';

interface Where { where: string; params: Record<string, string | number> }
function salesWhere(f: ReportFilters, includeCancelled = false): Where {
  const parts = ['s.sale_date BETWEEN @from AND @to'];
  const params: Record<string, string | number> = { from: f.dateFrom, to: f.dateTo };
  if (!includeCancelled) parts.push("s.status <> 'CANCELLED'");
  if (f.cashierId) { parts.push('s.user_id = @cashier'); params.cashier = f.cashierId; }
  if (f.customerId) { parts.push('s.customer_id = @customer'); params.customer = f.customerId; }
  if (f.paymentMethod) { parts.push('s.payment_method = @method'); params.method = f.paymentMethod; }
  return { where: parts.join(' AND '), params };
}
const subtitle = (f: ReportFilters) => `الفترة: من ${f.dateFrom} إلى ${f.dateTo}`;

export function buildReport(db: Db, type: ReportType, f: ReportFilters): ReportTable {
  switch (type) {
    case 'sales': return salesReport(db, f);
    case 'profit': return profitReport(db, f);
    case 'inventory': return inventoryReport(db);
    default: return employeesReport(db, f);
  }
}

function salesReport(db: Db, f: ReportFilters): ReportTable {
  const { where, params } = salesWhere(f);
  const rows = db.prepare(
    `SELECT s.invoice_no AS invoiceNo, s.sold_at AS soldAt, u.full_name AS cashier, COALESCE(c.name,'') AS customer, s.subtotal, s.discount_amount AS discount, s.tax_amount AS tax,
      s.total, s.payment_method AS method, s.status, COALESCE((SELECT SUM(r.refund_total) FROM returns r WHERE r.sale_id = s.id),0) AS refunded
     FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id WHERE ${where} ORDER BY s.sold_at, s.id`,
  ).all(params) as { invoiceNo: string; soldAt: string; cashier: string; customer: string; subtotal: number; discount: number; tax: number; total: number; method: keyof typeof PAYMENT_LABELS; status: keyof typeof SALE_STATUS_LABELS; refunded: number }[];
  const sum = (k: 'subtotal' | 'discount' | 'tax' | 'total' | 'refunded') => rows.reduce((a, r) => a + r[k], 0);
  return {
    type: 'sales', title: 'تقرير المبيعات', subtitle: subtitle(f),
    summary: [
      { label: 'عدد الفواتير', value: rows.length, kind: 'int' }, { label: 'إجمالي المبيعات (قبل الخصم)', value: sum('subtotal'), kind: 'money' },
      { label: 'الخصومات', value: sum('discount'), kind: 'money' }, { label: 'الضريبة', value: sum('tax'), kind: 'money' },
      { label: 'المرتجعات', value: sum('refunded'), kind: 'money' }, { label: 'صافي المبيعات (شامل الضريبة)', value: sum('total') - sum('refunded'), kind: 'money' },
    ],
    columns: [
      { key: 'invoiceNo', label: 'رقم الفاتورة', kind: 'text' }, { key: 'soldAt', label: 'التاريخ والوقت', kind: 'text' }, { key: 'cashier', label: 'الكاشير', kind: 'text' },
      { key: 'customer', label: 'العميل', kind: 'text' }, { key: 'subtotal', label: 'المجموع الفرعي', kind: 'money' }, { key: 'discount', label: 'الخصم', kind: 'money' },
      { key: 'tax', label: 'الضريبة', kind: 'money' }, { key: 'total', label: 'الإجمالي', kind: 'money' }, { key: 'method', label: 'طريقة الدفع', kind: 'text' }, { key: 'status', label: 'الحالة', kind: 'text' },
    ],
    rows: rows.map((r) => ({ ...r, method: PAYMENT_LABELS[r.method], status: SALE_STATUS_LABELS[r.status] })),
  };
}

function profitReport(db: Db, f: ReportFilters): ReportTable {
  const { where, params } = salesWhere(f);
  const byDay = new Map<string, { date: string; revenue: number; cost: number; expenses: number }>();
  const get = (d: string) => { let x = byDay.get(d); if (!x) { x = { date: d, revenue: 0, cost: 0, expenses: 0 }; byDay.set(d, x); } return x; };
  for (const r of db.prepare(
    `SELECT s.sale_date d, SUM(${ITEM_REVENUE}) rev, SUM(${ITEM_COST}) cogs FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${where} GROUP BY s.sale_date`,
  ).all(params) as { d: string; rev: number; cogs: number }[]) { const x = get(r.d); x.revenue = r.rev; x.cost = r.cogs; }
  for (const r of db.prepare('SELECT expense_date d, SUM(amount) v FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY expense_date').all(f.dateFrom, f.dateTo) as { d: string; v: number }[]) get(r.d).expenses = r.v;
  const rows = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).map((x) => ({ ...x, gross: x.revenue - x.cost, net: x.revenue - x.cost - x.expenses }));
  const t = rows.reduce((a, r) => ({ revenue: a.revenue + r.revenue, cost: a.cost + r.cost, expenses: a.expenses + r.expenses }), { revenue: 0, cost: 0, expenses: 0 });
  return {
    type: 'profit', title: 'تقرير الأرباح', subtitle: `${subtitle(f)} - الإيراد بدون ضريبة وبعد الخصم والمرتجعات`,
    summary: [
      { label: 'الإيرادات', value: t.revenue, kind: 'money' }, { label: 'التكلفة', value: t.cost, kind: 'money' }, { label: 'إجمالي الربح', value: t.revenue - t.cost, kind: 'money' },
      { label: 'المصروفات', value: t.expenses, kind: 'money' }, { label: 'صافي الربح', value: t.revenue - t.cost - t.expenses, kind: 'money' },
    ],
    columns: [
      { key: 'date', label: 'التاريخ', kind: 'text' }, { key: 'revenue', label: 'الإيراد', kind: 'money' }, { key: 'cost', label: 'التكلفة', kind: 'money' },
      { key: 'gross', label: 'إجمالي الربح', kind: 'money' }, { key: 'expenses', label: 'المصروفات', kind: 'money' }, { key: 'net', label: 'صافي الربح', kind: 'money' },
    ],
    rows,
  };
}

function inventoryReport(db: Db): ReportTable {
  const rows = (db.prepare(
    `SELECT p.name, c.name AS category, p.stock_milli AS stock, p.min_stock_milli AS min, p.cost_price AS cost, p.is_active AS active
     FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.name`,
  ).all() as { name: string; category: string; stock: number; min: number; cost: number; active: number }[]).map((r) => ({
    name: r.name, category: r.category, stock: r.stock, min: r.min, cost: r.cost, value: Math.round((r.cost * Math.max(r.stock, 0)) / 1000),
    status: STOCK_STATUS_LABELS[stockStatus(r.stock, r.min)],
  }));
  return {
    type: 'inventory', title: 'تقرير المخزون', subtitle: 'الرصيد الحالي وقيمة المخزون بسعر الشراء',
    summary: [
      { label: 'عدد المنتجات', value: rows.length, kind: 'int' },
      { label: 'قيمة المخزون', value: rows.reduce((a, r) => a + r.value, 0), kind: 'money' },
      { label: 'منتجات منخفضة أو نافدة', value: rows.filter((r) => r.status !== STOCK_STATUS_LABELS.IN_STOCK).length, kind: 'int' },
    ],
    columns: [
      { key: 'name', label: 'المنتج', kind: 'text' }, { key: 'category', label: 'التصنيف', kind: 'text' }, { key: 'stock', label: 'المخزون الحالي', kind: 'qty' },
      { key: 'min', label: 'الحد الأدنى', kind: 'qty' }, { key: 'cost', label: 'سعر الشراء', kind: 'money' }, { key: 'value', label: 'قيمة المخزون', kind: 'money' }, { key: 'status', label: 'الحالة', kind: 'text' },
    ],
    rows,
  };
}

function employeesReport(db: Db, f: ReportFilters): ReportTable {
  const { where, params } = salesWhere(f);
  const rows = db.prepare(
    `SELECT u.full_name AS name, r.name_ar AS role, COUNT(s.id) AS invoices, COALESCE(SUM(s.total),0) AS sales
     FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN sales s ON s.user_id = u.id AND ${where.replace('s.user_id = @cashier', '1=1')}
     GROUP BY u.id ORDER BY sales DESC, u.full_name`,
  ).all(params) as { name: string; role: string; invoices: number; sales: number }[];
  const out = rows.map((r) => ({ ...r, avg: r.invoices ? Math.round(r.sales / r.invoices) : 0 }));
  return {
    type: 'employees', title: 'تقرير الموظفين', subtitle: subtitle(f),
    summary: [{ label: 'عدد الفواتير', value: out.reduce((a, r) => a + r.invoices, 0), kind: 'int' }, { label: 'إجمالي المبيعات', value: out.reduce((a, r) => a + r.sales, 0), kind: 'money' }],
    columns: [
      { key: 'name', label: 'الموظف', kind: 'text' }, { key: 'role', label: 'الدور', kind: 'text' }, { key: 'invoices', label: 'عدد الفواتير', kind: 'int' },
      { key: 'sales', label: 'قيمة المبيعات', kind: 'money' }, { key: 'avg', label: 'متوسط الفاتورة', kind: 'money' },
    ],
    rows: out,
  };
}

/** CSV with UTF-8 BOM (Excel-friendly Arabic), CRLF line ends and formula-injection protection. */
export function reportToCsv(t: ReportTable): string {
  const esc = (v: string | number | null): string => {
    let s = v === null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cell = (v: string | number | null, kind: ReportTable['columns'][number]['kind'] | 'int'): string => {
    if (typeof v !== 'number') return esc(v);
    if (kind === 'money') return (v / 100).toFixed(2);
    if (kind === 'qty') return String(v / 1000);
    return String(v);
  };
  const lines = [esc(t.title), esc(t.subtitle), ...t.summary.map((s) => `${esc(s.label)},${s.kind === 'money' ? (s.value / 100).toFixed(2) : s.value}`), '', t.columns.map((c) => esc(c.label)).join(',')];
  for (const r of t.rows) lines.push(t.columns.map((c) => cell(r[c.key] ?? null, c.kind)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
