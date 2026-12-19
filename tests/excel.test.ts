import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SHEET } from '../electron/modules/reports/excel/export.service';
import { createTestApp, one } from './helpers';

const { db, container } = createTestApp();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albaraka-'));
const full = { dateFrom: '2026-08-01', dateTo: '2026-10-01' };
const file = path.join(tmp, 'report.xlsx');
let wb: ExcelJS.Workbook;
const rows = (name: string) => wb.getWorksheet(name)!.rowCount - 1;
const egp = (p: number) => p / 100;

beforeAll(async () => {
  await container.excel.exportToFile(full, file);
  wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('Excel export - structure', () => {
  it('creates a real, non-empty .xlsx with all nine sheets in order', () => {
    expect(fs.statSync(file).size).toBeGreaterThan(10_000);
    expect(wb.worksheets.map((w) => w.name)).toEqual(Object.values(SHEET));
    for (const n of Object.values(SHEET)) expect(n.length).toBeLessThanOrEqual(31);
  });

  it('uses RTL views, frozen headers, filters and Arial', () => {
    for (const n of Object.values(SHEET)) {
      const ws = wb.getWorksheet(n)!;
      expect(ws.views[0]?.rightToLeft, n).toBe(true);
      if (n !== SHEET.dashboard) {
        expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
        expect(ws.autoFilter, n).toBeTruthy();
        expect(ws.getCell('A1').font?.name).toBe('Arial');
        expect(ws.getCell('A1').font?.bold).toBe(true);
      }
    }
  });

  it('has the requested columns (Arabic + English headers)', () => {
    const headers = (n: string) => (wb.getWorksheet(n)!.getRow(1).values as string[]).slice(1).map((h) => String(h).split('\n')[1]);
    expect(headers(SHEET.products)).toEqual(['Product ID', 'Product name', 'SKU', 'Barcode', 'Category', 'Unit', 'Cost price', 'Selling price', 'Current stock', 'Minimum stock', 'Status']);
    expect(headers(SHEET.categories)).toEqual(['Category ID', 'Category name', 'Description', 'Status']);
    expect(headers(SHEET.customers)).toEqual(['Customer ID', 'Name', 'Phone', 'Address', 'Total purchases', 'Number of orders', 'Status']);
    expect(headers(SHEET.employees)).toEqual(['Employee ID', 'Name', 'Username', 'Role', 'Phone', 'Status']);
    expect(headers(SHEET.sales).slice(0, 11)).toEqual(['Invoice number', 'Date', 'Time', 'Cashier', 'Customer', 'Subtotal', 'Discount', 'Tax', 'Total', 'Payment method', 'Status']);
    expect(headers(SHEET.items).slice(0, 7)).toEqual(['Invoice number', 'Product', 'Quantity', 'Unit price', 'Cost price', 'Discount', 'Total']);
    expect(headers(SHEET.movements)).toEqual(['Date', 'Product', 'Movement type', 'Quantity', 'Previous stock', 'New stock', 'User', 'Reason']);
    expect(headers(SHEET.expenses)).toEqual(['Date', 'Category', 'Description', 'Amount', 'User', 'Notes']);
  });

  it('formats money as EGP and dates as real Excel dates', () => {
    const sales = wb.getWorksheet(SHEET.sales)!;
    expect(sales.getCell('I2').numFmt).toContain('ج.م');
    expect(sales.getCell('B2').numFmt).toBe('yyyy-mm-dd');
    expect(sales.getCell('B2').value).toBeInstanceOf(Date);
    expect(wb.getWorksheet(SHEET.products)!.getCell('D2').numFmt).toBe('@'); // barcodes stay text
    expect(String(wb.getWorksheet(SHEET.products)!.getCell('D2').value)).toMatch(/^622\d{10}$/);
  });

  it('column widths are readable', () => {
    for (const n of Object.values(SHEET)) for (const col of wb.getWorksheet(n)!.columns) expect(col.width ?? 0).toBeGreaterThanOrEqual(10);
  });
});

describe('Excel export - data comes from the database', () => {
  it('row counts match the database', () => {
    const c = (sql: string, ...p: unknown[]) => one<{ c: number }>(db, sql, ...p).c;
    expect(rows(SHEET.products)).toBe(c('SELECT COUNT(*) c FROM products'));
    expect(rows(SHEET.categories)).toBe(5);
    expect(rows(SHEET.customers)).toBe(10);
    expect(rows(SHEET.employees)).toBe(3);
    expect(rows(SHEET.sales)).toBe(c('SELECT COUNT(*) c FROM sales WHERE sale_date BETWEEN ? AND ?', full.dateFrom, full.dateTo));
    expect(rows(SHEET.items)).toBe(c("SELECT COUNT(*) c FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE s.status<>'CANCELLED'"));
    expect(rows(SHEET.expenses)).toBe(c('SELECT COUNT(*) c FROM expenses'));
    expect(rows(SHEET.movements)).toBe(c('SELECT COUNT(*) c FROM inventory_movements'));
  });

  it('product prices and stock match', () => {
    const ws = wb.getWorksheet(SHEET.products)!;
    for (let r = 2; r <= ws.rowCount; r++) {
      const p = one<{ selling_price: number; cost_price: number; stock_milli: number; name: string }>(db, 'SELECT * FROM products WHERE id = ?', ws.getCell(r, 1).value);
      expect(ws.getCell(r, 2).value).toBe(p.name);
      expect(ws.getCell(r, 8).value).toBe(egp(p.selling_price));
      expect(ws.getCell(r, 7).value).toBe(egp(p.cost_price));
      expect(ws.getCell(r, 9).value).toBe(p.stock_milli / 1000);
    }
  });

  it('cancelled sales are listed but excluded from sale items', () => {
    const sales = wb.getWorksheet(SHEET.sales)!;
    const cancelled = new Set<string>();
    sales.eachRow((row, n) => { if (n > 1 && row.getCell(11).value === 'ملغاة') cancelled.add(String(row.getCell(1).value)); });
    expect(cancelled.size).toBeGreaterThan(0);
    wb.getWorksheet(SHEET.items)!.eachRow((row, n) => { if (n > 1) expect(cancelled.has(String(row.getCell(1).value))).toBe(false); });
  });
});

describe('Excel export - dashboard sheet formulas', () => {
  const kpi = (label: string) => {
    const ws = wb.getWorksheet(SHEET.dashboard)!;
    for (let r = 1; r <= ws.rowCount; r++) if (ws.getCell(r, 1).value === label) return ws.getCell(r, 2).value as ExcelJS.CellFormulaValue;
    throw new Error(`KPI not found: ${label}`);
  };
  const summary = () => container.reports.summary(full);

  it('KPIs are live formulas whose cached values equal the SQL aggregates', () => {
    const s = summary();
    expect(kpi('عدد الفواتير').formula).toMatch(/^COUNTIFS/);
    expect(kpi('عدد الفواتير').result).toBe(s.invoiceCount);
    expect(kpi('إجمالي المبيعات (شامل الضريبة)').result).toBeCloseTo(egp(s.grossSales), 2);
    expect(kpi('قيمة المرتجعات').result).toBeCloseTo(egp(s.refunds), 2);
    expect(kpi('صافي المبيعات').result).toBeCloseTo(egp(s.netSales), 2);
    expect(kpi('تكلفة البضاعة المباعة').result).toBeCloseTo(egp(s.costOfGoodsSold), 2);
    expect(kpi('إجمالي الربح').result).toBeCloseTo(egp(s.grossProfit), 2);
    expect(kpi('إجمالي المصروفات').result).toBeCloseTo(egp(s.expenses), 2);
    expect(kpi('صافي الربح').result).toBeCloseTo(egp(s.netProfit), 2);
  });

  it('net profit = revenue - cost of goods - expenses', () => {
    const s = summary();
    expect(s.netProfit).toBe(s.grossProfit - s.expenses);
    expect(s.grossProfit).toBeGreaterThan(0);
    expect(s.netSales).toBe(s.grossSales - s.refunds);
  });

  it('lists payment methods, top products and low-stock items', () => {
    const ws = wb.getWorksheet(SHEET.dashboard)!;
    const col = (c: number) => Array.from({ length: ws.rowCount }, (_, i) => {
      const v = ws.getCell(i + 1, c).value;
      return v && typeof v === 'object' && 'result' in v ? v.result : v;
    });
    for (const m of ['نقدي', 'بطاقة بنكية', 'تحويل', 'دفع مختلط']) expect(col(1)).toContain(m);
    expect(col(1)).toContain('أفضل المنتجات مبيعاً');
    expect(col(1)).toContain('تشيز كيك'); // out of stock in the seed -> low-stock table
    expect(col(4)).toContain('نفد المخزون');
  });
});

describe('Excel export - filters', () => {
  it('cashier filter narrows sales, items and totals', async () => {
    const saraId = one<{ id: number }>(db, "SELECT id FROM users WHERE username='sara'").id;
    const f = { ...full, cashierId: saraId };
    const w2 = await container.excel.buildWorkbook(f);
    const sales = w2.getWorksheet(SHEET.sales)!;
    expect(sales.rowCount - 1).toBe(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM sales WHERE user_id = ? AND sale_date BETWEEN ? AND ?', saraId, f.dateFrom, f.dateTo).c);
    sales.eachRow((row, n) => { if (n > 1) expect(row.getCell(4).value).toBe('سارة أحمد'); });
    expect(sales.rowCount).toBeLessThan(wb.getWorksheet(SHEET.sales)!.rowCount);
  });

  it('payment-method, customer and date filters work together', async () => {
    const cust = one<{ id: number }>(db, 'SELECT customer_id id FROM sales WHERE customer_id IS NOT NULL GROUP BY customer_id ORDER BY COUNT(*) DESC LIMIT 1').id;
    const f = { dateFrom: '2026-09-15', dateTo: '2026-09-30', paymentMethod: 'CASH' as const, customerId: cust };
    const w2 = await container.excel.buildWorkbook(f);
    const sales = w2.getWorksheet(SHEET.sales)!;
    sales.eachRow((row, n) => {
      if (n === 1) return;
      expect(row.getCell(10).value).toBe('نقدي');
      const d = row.getCell(2).value as Date;
      expect(d.toISOString().slice(0, 10) >= f.dateFrom && d.toISOString().slice(0, 10) <= f.dateTo).toBe(true);
    });
    expect(w2.getWorksheet(SHEET.expenses)!.rowCount - 1).toBe(one<{ c: number }>(db, 'SELECT COUNT(*) c FROM expenses WHERE expense_date BETWEEN ? AND ?', f.dateFrom, f.dateTo).c);
  });

  it('an empty period still produces a valid workbook with friendly messages', async () => {
    const w2 = await container.excel.buildWorkbook({ dateFrom: '2020-01-01', dateTo: '2020-01-02' });
    expect(w2.worksheets).toHaveLength(9);
    expect(w2.getWorksheet(SHEET.sales)!.rowCount).toBe(1);
    const ws = w2.getWorksheet(SHEET.dashboard)!;
    expect(JSON.stringify(ws.getSheetValues())).toContain('لا توجد مبيعات في هذه الفترة');
    const tmpFile = path.join(tmp, 'empty.xlsx');
    await container.excel.exportToFile({ dateFrom: '2020-01-01', dateTo: '2020-01-02' }, tmpFile);
    expect(fs.existsSync(tmpFile)).toBe(true);
  });

  it('rejects invalid filters and leaves no temp file behind', async () => {
    await expect(container.excel.buildWorkbook({ dateFrom: 'bad', dateTo: '2026-01-01' })).rejects.toThrow('صيغة التاريخ');
    expect(fs.readdirSync(tmp).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});
