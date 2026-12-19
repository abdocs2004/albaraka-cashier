import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { addDays, dayOfWeek, localDate } from '../../core/clock';
import { ValidationError } from '../../core/errors';
import { analyticsSchema } from '../../../shared/schemas';
import { stockStatus, type PaymentMethod, type ProductUnit } from '../../../shared/labels';
import type { AnalyticsData, DashboardData, SaleListRow, SeriesPoint } from '../../../shared/types';

// Net (after allocated discount and returns) revenue / cost of a sale-item row, in piasters.
export const ITEM_REVENUE = 'CAST(ROUND(1.0 * (i.line_total - i.discount_amount) * (i.quantity_milli - i.returned_milli) / i.quantity_milli) AS INTEGER)';
export const ITEM_COST = 'CAST(ROUND(1.0 * i.cost_price * (i.quantity_milli - i.returned_milli) / 1000) AS INTEGER)';

export class DashboardService {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  today(): string { return localDate(this.clock.now()); }

  dashboard(): DashboardData {
    const d = this.today();
    const sales = this.db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(total),0) t FROM sales WHERE sale_date = ? AND status <> 'CANCELLED'`).get(d) as { c: number; t: number };
    const items = this.db.prepare(
      `SELECT COALESCE(SUM(${ITEM_REVENUE}),0) rev, COALESCE(SUM(${ITEM_COST}),0) cogs FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.sale_date = ? AND s.status <> 'CANCELLED'`,
    ).get(d) as { rev: number; cogs: number };
    const expenses = (this.db.prepare('SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE expense_date = ?').get(d) as { v: number }).v;
    const low = (this.db.prepare(
      `SELECT id, name, stock_milli AS stockMilli, min_stock_milli AS minStockMilli, unit FROM products WHERE is_active = 1 AND stock_milli <= min_stock_milli
       ORDER BY (1.0 * stock_milli / MAX(min_stock_milli, 1)), name LIMIT 8`,
    ).all() as { id: number; name: string; stockMilli: number; minStockMilli: number; unit: ProductUnit }[]).map((p) => ({ ...p, status: stockStatus(p.stockMilli, p.minStockMilli) }));
    const top = this.db.prepare(
      `SELECT i.product_name AS name, i.unit, SUM(i.quantity_milli - i.returned_milli) AS quantityMilli, SUM(${ITEM_REVENUE}) AS revenue
       FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.sale_date = ? AND s.status <> 'CANCELLED' GROUP BY i.product_id ORDER BY revenue DESC LIMIT 5`,
    ).all(d) as DashboardData['topProducts'];
    const payments = this.db.prepare(
      `SELECT payment_method AS method, COUNT(*) AS count, SUM(total) AS total FROM sales WHERE sale_date = ? AND status <> 'CANCELLED' GROUP BY payment_method ORDER BY total DESC`,
    ).all(d) as { method: PaymentMethod; count: number; total: number }[];
    const recent = this.db.prepare(
      `SELECT s.id, s.invoice_no AS invoiceNo, s.sold_at AS soldAt, u.full_name AS cashier, c.name AS customer, s.total, s.payment_method AS method, s.status
       FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id ORDER BY s.sold_at DESC, s.id DESC LIMIT 8`,
    ).all() as SaleListRow[];
    const from = addDays(d, -6);
    const days = new Map((this.db.prepare(`SELECT sale_date d, SUM(total) t FROM sales WHERE sale_date BETWEEN ? AND ? AND status <> 'CANCELLED' GROUP BY sale_date`).all(from, d) as { d: string; t: number }[]).map((r) => [r.d, r.t]));
    const last7Days = Array.from({ length: 7 }, (_, i) => { const x = addDays(from, i); return { date: x, total: days.get(x) ?? 0 }; });
    return {
      date: d, todaySales: sales.t, todayOrders: sales.c, todayRevenueNet: items.rev, todayCogs: items.cogs, todayProfitGross: items.rev - items.cogs,
      todayExpenses: expenses, todayNetProfit: items.rev - items.cogs - expenses, lowStock: low, topProducts: top, payments, recent, last7Days,
    };
  }

  private weekStart(date: string): string { return addDays(date, -((dayOfWeek(date) + 1) % 7)); } // weeks start on Saturday

  resolveRange(raw: unknown): { dateFrom: string; dateTo: string } {
    const p = analyticsSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(p.error.issues[0]?.message ?? 'فترة غير صحيحة.');
    const t = this.today();
    switch (p.data.range) {
      case 'TODAY': return { dateFrom: t, dateTo: t };
      case 'WEEK': return { dateFrom: this.weekStart(t), dateTo: t };
      case 'MONTH': return { dateFrom: `${t.slice(0, 8)}01`, dateTo: t };
      case 'YEAR': return { dateFrom: `${t.slice(0, 4)}-01-01`, dateTo: t };
      default: return { dateFrom: p.data.dateFrom!, dateTo: p.data.dateTo! };
    }
  }

  analytics(raw: unknown): AnalyticsData {
    const { dateFrom, dateTo } = this.resolveRange(raw);
    const days = new Map<string, SeriesPoint>();
    for (let d = dateFrom, n = 0; d <= dateTo && n < 800; d = addDays(d, 1), n++) days.set(d, { label: d, sales: 0, orders: 0, profit: 0, expenses: 0 });
    for (const r of this.db.prepare(`SELECT sale_date d, COUNT(*) c, SUM(total) t FROM sales WHERE sale_date BETWEEN ? AND ? AND status <> 'CANCELLED' GROUP BY sale_date`).all(dateFrom, dateTo) as { d: string; c: number; t: number }[]) {
      const p = days.get(r.d); if (p) { p.sales = r.t; p.orders = r.c; }
    }
    for (const r of this.db.prepare(
      `SELECT s.sale_date d, SUM(${ITEM_REVENUE}) rev, SUM(${ITEM_COST}) cogs FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE s.sale_date BETWEEN ? AND ? AND s.status <> 'CANCELLED' GROUP BY s.sale_date`,
    ).all(dateFrom, dateTo) as { d: string; rev: number; cogs: number }[]) { const p = days.get(r.d); if (p) p.profit = r.rev - r.cogs; }
    for (const r of this.db.prepare('SELECT expense_date d, SUM(amount) v FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY expense_date').all(dateFrom, dateTo) as { d: string; v: number }[]) {
      const p = days.get(r.d); if (p) p.expenses = r.v;
    }
    const byDay = [...days.values()];
    const group = (key: (d: string) => string): SeriesPoint[] => {
      const m = new Map<string, SeriesPoint>();
      for (const p of byDay) {
        const k = key(p.label);
        const g = m.get(k) ?? { label: k, sales: 0, orders: 0, profit: 0, expenses: 0 };
        g.sales += p.sales; g.orders += p.orders; g.profit += p.profit; g.expenses += p.expenses;
        m.set(k, g);
      }
      return [...m.values()];
    };
    const byCategory = this.db.prepare(
      `SELECT c.name, SUM(${ITEM_REVENUE}) total FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id JOIN categories c ON c.id = p.category_id
       WHERE s.sale_date BETWEEN ? AND ? AND s.status <> 'CANCELLED' GROUP BY c.id ORDER BY total DESC`,
    ).all(dateFrom, dateTo) as { name: string; total: number }[];
    const topProducts = this.db.prepare(
      `SELECT i.product_name AS name, SUM(i.quantity_milli - i.returned_milli) quantityMilli, SUM(${ITEM_REVENUE}) revenue FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE s.sale_date BETWEEN ? AND ? AND s.status <> 'CANCELLED' GROUP BY i.product_id ORDER BY revenue DESC LIMIT 10`,
    ).all(dateFrom, dateTo) as AnalyticsData['topProducts'];
    const payments = this.db.prepare(
      `SELECT payment_method method, COUNT(*) count, SUM(total) total FROM sales WHERE sale_date BETWEEN ? AND ? AND status <> 'CANCELLED' GROUP BY payment_method ORDER BY total DESC`,
    ).all(dateFrom, dateTo) as AnalyticsData['payments'];
    const totals = byDay.reduce((a, p) => ({ sales: a.sales + p.sales, orders: a.orders + p.orders, profit: a.profit + p.profit, expenses: a.expenses + p.expenses }), { sales: 0, orders: 0, profit: 0, expenses: 0 });
    return {
      dateFrom, dateTo, byDay, byWeek: group((d) => this.weekStart(d)), byMonth: group((d) => d.slice(0, 7)), byCategory, topProducts, payments, totals,
    };
  }
}
