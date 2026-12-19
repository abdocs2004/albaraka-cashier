import type { Db } from '../../database/connection';
import type { MovementType, PaymentMethod, ProductUnit, SaleStatus } from '../../../shared/labels';
import type { ReportFilters } from '../../../shared/schemas';
import type { FilterOptions, ReportSummary } from '../../../shared/types';

export interface SaleRow {
  id: number; invoiceNo: string; saleDate: string; soldAt: string; cashier: string; customer: string | null;
  subtotal: number; discount: number; tax: number; total: number; method: PaymentMethod; status: SaleStatus; refunded: number;
}
export interface SaleItemRow {
  saleId: number; invoiceNo: string; productName: string; quantityMilli: number; unitPrice: number; costPrice: number;
  discount: number; lineTotal: number; returnedMilli: number;
}
export interface MovementRow {
  createdAt: string; productName: string; type: MovementType; changeMilli: number; previousMilli: number; newMilli: number;
  user: string | null; reason: string | null;
}
export interface ExpenseRow {
  id: number; date: string; category: string; description: string; amount: number; user: string; notes: string | null;
}
export interface ProductRow {
  id: number; name: string; sku: string; barcode: string | null; category: string; unit: ProductUnit;
  costPrice: number; sellingPrice: number; stockMilli: number; minStockMilli: number; isActive: boolean;
}
export interface CategoryRow { id: number; name: string; description: string | null; isActive: boolean }
export interface CustomerRow { id: number; name: string; phone: string | null; address: string | null; isActive: boolean }
export interface EmployeeRow { id: number; name: string; username: string; roleNameAr: string; phone: string | null; isActive: boolean }

export interface ExportData {
  sales: SaleRow[];
  items: SaleItemRow[]; // items of non-cancelled sales only
  movements: MovementRow[];
  expenses: ExpenseRow[];
  products: ProductRow[];
  categories: CategoryRow[];
  customers: CustomerRow[];
  employees: EmployeeRow[];
}

export class ReportsRepository {
  constructor(private readonly db: Db) {}

  private saleWhere(f: ReportFilters): { where: string; params: Record<string, string | number> } {
    const parts = ['s.sale_date BETWEEN @from AND @to'];
    const params: Record<string, string | number> = { from: f.dateFrom, to: f.dateTo };
    if (f.cashierId) { parts.push('s.user_id = @cashier'); params.cashier = f.cashierId; }
    if (f.customerId) { parts.push('s.customer_id = @customer'); params.customer = f.customerId; }
    if (f.paymentMethod) { parts.push('s.payment_method = @method'); params.method = f.paymentMethod; }
    return { where: parts.join(' AND '), params };
  }

  filterOptions(today: string, firstSaleDate: string | null): FilterOptions {
    return {
      cashiers: (this.db.prepare('SELECT id, full_name AS name FROM users ORDER BY full_name').all() as { id: number; name: string }[]),
      customers: (this.db.prepare('SELECT id, name FROM customers ORDER BY name').all() as { id: number; name: string }[]),
      defaultDateFrom: firstSaleDate ?? today,
      defaultDateTo: today,
    };
  }

  firstSaleDate(): string | null {
    return (this.db.prepare('SELECT MIN(sale_date) AS d FROM sales').get() as { d: string | null }).d;
  }

  /** Aggregates in SQL so the summary stays fast on large histories. */
  summary(f: ReportFilters): ReportSummary {
    const { where, params } = this.saleWhere(f);
    const base = `${where} AND s.status <> 'CANCELLED'`;
    const sales = this.db.prepare(
      `SELECT COUNT(*) AS invoiceCount, COALESCE(SUM(s.total),0) AS gross,
        COALESCE(SUM((SELECT SUM(r.refund_total) FROM returns r WHERE r.sale_id = s.id)),0) AS refunds
       FROM sales s WHERE ${base}`,
    ).get(params) as { invoiceCount: number; gross: number; refunds: number };
    const items = this.db.prepare(
      `SELECT
         COALESCE(SUM(CAST(ROUND(1.0 * (i.line_total - i.discount_amount) * (i.quantity_milli - i.returned_milli) / i.quantity_milli) AS INTEGER)),0) AS revenue,
         COALESCE(SUM(CAST(ROUND(1.0 * i.cost_price * (i.quantity_milli - i.returned_milli) / 1000) AS INTEGER)),0) AS cogs
       FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${base}`,
    ).get(params) as { revenue: number; cogs: number };
    const expenses = (this.db.prepare('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE expense_date BETWEEN ? AND ?')
      .get(f.dateFrom, f.dateTo) as { v: number }).v;
    const grossProfit = items.revenue - items.cogs;
    return {
      invoiceCount: sales.invoiceCount, grossSales: sales.gross, refunds: sales.refunds, netSales: sales.gross - sales.refunds,
      expenses, costOfGoodsSold: items.cogs, grossProfit, netProfit: grossProfit - expenses,
    };
  }

  exportData(f: ReportFilters): ExportData {
    const { where, params } = this.saleWhere(f);
    const sales = (this.db.prepare(
      `SELECT s.id, s.invoice_no AS invoiceNo, s.sale_date AS saleDate, s.sold_at AS soldAt, u.full_name AS cashier, c.name AS customer,
         s.subtotal, s.discount_amount AS discount, s.tax_amount AS tax, s.total, s.payment_method AS method, s.status,
         COALESCE((SELECT SUM(r.refund_total) FROM returns r WHERE r.sale_id = s.id), 0) AS refunded
       FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id
       WHERE ${where} ORDER BY s.sold_at, s.id`,
    ).all(params) as SaleRow[]);
    const items = this.db.prepare(
      `SELECT i.sale_id AS saleId, s.invoice_no AS invoiceNo, i.product_name AS productName, i.quantity_milli AS quantityMilli,
         i.unit_price AS unitPrice, i.cost_price AS costPrice, i.discount_amount AS discount, i.line_total AS lineTotal,
         i.returned_milli AS returnedMilli
       FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE ${where} AND s.status <> 'CANCELLED' ORDER BY s.sold_at, s.id, i.id`,
    ).all(params) as SaleItemRow[];
    const movements = this.db.prepare(
      `SELECT m.created_at AS createdAt, p.name AS productName, m.type, m.change_milli AS changeMilli, m.previous_milli AS previousMilli,
         m.new_milli AS newMilli, u.full_name AS user, m.reason
       FROM inventory_movements m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.user_id
       WHERE substr(m.created_at, 1, 10) BETWEEN ? AND ? ORDER BY m.created_at, m.id`,
    ).all(f.dateFrom, f.dateTo) as MovementRow[];
    const expenses = this.db.prepare(
      `SELECT e.id, e.expense_date AS date, c.name AS category, e.description, e.amount, u.full_name AS user, e.notes
       FROM expenses e JOIN expense_categories c ON c.id = e.category_id JOIN users u ON u.id = e.user_id
       WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date, e.id`,
    ).all(f.dateFrom, f.dateTo) as ExpenseRow[];
    const products = (this.db.prepare(
      `SELECT p.id, p.name, p.sku, p.barcode, c.name AS category, p.unit, p.cost_price AS costPrice, p.selling_price AS sellingPrice,
         p.stock_milli AS stockMilli, p.min_stock_milli AS minStockMilli, p.is_active AS isActive
       FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.id`,
    ).all() as (Omit<ProductRow, 'isActive'> & { isActive: number })[]).map((r) => ({ ...r, isActive: r.isActive === 1 }));
    const categories = (this.db.prepare('SELECT id, name, description, is_active AS isActive FROM categories ORDER BY sort_order, id')
      .all() as (Omit<CategoryRow, 'isActive'> & { isActive: number })[]).map((r) => ({ ...r, isActive: r.isActive === 1 }));
    const customers = (this.db.prepare('SELECT id, name, phone, address, is_active AS isActive FROM customers ORDER BY id')
      .all() as (Omit<CustomerRow, 'isActive'> & { isActive: number })[]).map((r) => ({ ...r, isActive: r.isActive === 1 }));
    const employees = (this.db.prepare(
      `SELECT u.id, u.full_name AS name, u.username, r.name_ar AS roleNameAr, u.phone, u.is_active AS isActive
       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.id`,
    ).all() as (Omit<EmployeeRow, 'isActive'> & { isActive: number })[]).map((r) => ({ ...r, isActive: r.isActive === 1 }));
    return { sales, items, movements, expenses, products, categories, customers, employees };
  }

  counts(): { products: number; customers: number; invoices: number } {
    const c = (t: string) => (this.db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c;
    return { products: c('products'), customers: c('customers'), invoices: c('sales') };
  }
}
