import fs from 'node:fs';
import ExcelJS from 'exceljs';
import type { Clock } from '../../../core/clock';
import { localDateTime } from '../../../core/clock';
import { calculateItemProfit } from '../../../core/pricing';
import { PAYMENT_LABELS, MOVEMENT_LABELS, SALE_STATUS_LABELS, UNIT_LABELS, type PaymentMethod } from '../../../../shared/labels';
import type { ReportFilters } from '../../../../shared/schemas';
import { SettingsService } from '../../settings/settings.service';
import { ReportsRepository, type ExportData } from '../reports.repository';
import { ReportsService } from '../reports.service';

export const SHEET = {
  products: 'المنتجات (Products)',
  categories: 'التصنيفات (Categories)',
  customers: 'العملاء (Customers)',
  employees: 'الموظفون (Employees)',
  sales: 'المبيعات (Sales)',
  items: 'تفاصيل المبيعات (Sale Items)',
  movements: 'حركة المخزون (Inventory)',
  expenses: 'المصروفات (Expenses)',
  dashboard: 'بيانات التحليل (Dashboard)',
} as const;

const EGP_FMT = '#,##0.00 "ج.م"';
const QTY_FMT = 'General';
const FONT = 'Arial';
const BROWN = 'FF5C3A21';
const CREAM = 'FFFBF3E4';
const CANCELLED_LABEL = SALE_STATUS_LABELS.CANCELLED;

const ref = (sheet: string) => `'${sheet}'`;
const egp = (piasters: number) => piasters / 100;
const qty = (milli: number) => milli / 1000;
const utcDate = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};
const utcDateTime = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number) as [number, number, number];
  const [hh, mm, ss] = s.slice(11, 19).split(':').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d, hh, mm, ss));
};
const timeFraction = (s: string) => {
  const [hh, mm, ss] = s.slice(11, 19).split(':').map(Number) as [number, number, number];
  return (hh * 3600 + mm * 60 + ss) / 86400;
};

interface Col<T> {
  ar: string;
  en: string;
  value: (row: T, index: number) => ExcelJS.CellValue;
  fmt?: string;
  text?: boolean;
  align?: 'right' | 'center' | 'left';
}

export class ExcelExportService {
  constructor(
    private readonly repo: ReportsRepository,
    private readonly reports: ReportsService,
    private readonly settings: SettingsService,
    private readonly clock: Clock,
  ) {}

  suggestedFileName(f: ReportFilters): string {
    return `AlBarakaPOS_Report_${f.dateFrom}_${f.dateTo}.xlsx`;
  }

  async buildWorkbook(rawFilters: unknown): Promise<ExcelJS.Workbook> {
    const f = this.reports.parseFilters(rawFilters);
    const data = this.repo.exportData(f);
    const shop = this.settings.get();
    const wb = new ExcelJS.Workbook();
    wb.creator = shop.shopName;
    wb.created = this.clock.now();
    wb.title = `تقرير ${shop.shopName}`;

    this.addProducts(wb, data);
    this.addCategories(wb, data);
    this.addCustomers(wb, data);
    this.addEmployees(wb, data);
    this.addSales(wb, data);
    this.addItems(wb, data);
    this.addMovements(wb, data);
    this.addExpenses(wb, data);
    this.addDashboard(wb, data, f, shop.shopName);
    return wb;
  }

  /** Writes atomically (temp file + rename) and verifies the result exists. */
  async exportToFile(rawFilters: unknown, filePath: string): Promise<void> {
    const wb = await this.buildWorkbook(rawFilters);
    const tmp = `${filePath}.tmp`;
    try {
      await wb.xlsx.writeFile(tmp);
      fs.renameSync(tmp, filePath);
    } finally {
      if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) throw new Error('Excel export produced no file');
  }

  // ---------------------------------------------------------------- generic table sheet
  private table<T>(wb: ExcelJS.Workbook, name: string, tab: string, cols: Col<T>[], rows: T[]): ExcelJS.Worksheet {
    const ws = wb.addWorksheet(name, {
      views: [{ rightToLeft: true, state: 'frozen', ySplit: 1, showGridLines: true }],
      properties: { tabColor: { argb: tab } },
    });
    const header = ws.addRow(cols.map((c) => `${c.ar}\n${c.en}`));
    header.height = 36;
    header.eachCell((cell) => {
      cell.font = { name: FONT, bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BROWN } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });
    const widths = cols.map((c) => Math.max(c.ar.length, c.en.length) * 1.1 + 4);
    rows.forEach((row, i) => {
      const r = ws.addRow(cols.map((c) => c.value(row, i)));
      r.eachCell({ includeEmpty: true }, (cell, n) => {
        const c = cols[n - 1]!;
        cell.font = { name: FONT, size: 10 };
        cell.border = { bottom: { style: 'hair', color: { argb: 'FFD9C9B0' } } };
        if (c.fmt) cell.numFmt = c.fmt;
        if (c.text) cell.numFmt = '@';
        if (c.align) cell.alignment = { horizontal: c.align, vertical: 'middle' };
        const v = cell.value;
        const len = v === null || v === undefined ? 0 : typeof v === 'object' ? ('formula' in v ? 12 : 16) : String(v).length;
        widths[n - 1] = Math.max(widths[n - 1]!, len * 1.15 + 3);
      });
    });
    cols.forEach((_, i) => { ws.getColumn(i + 1).width = Math.min(Math.max(widths[i]!, 11), 48); });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return ws;
  }

  // ---------------------------------------------------------------- sheets
  private addProducts(wb: ExcelJS.Workbook, d: ExportData) {
    const ws = this.table(wb, SHEET.products, 'FFB45F06', [
      { ar: 'رقم المنتج', en: 'Product ID', value: (p) => p.id, align: 'center' },
      { ar: 'اسم المنتج', en: 'Product name', value: (p) => p.name },
      { ar: 'SKU', en: 'SKU', value: (p) => p.sku, align: 'center' },
      { ar: 'الباركود', en: 'Barcode', value: (p) => p.barcode ?? '', text: true, align: 'center' },
      { ar: 'التصنيف', en: 'Category', value: (p) => p.category },
      { ar: 'الوحدة', en: 'Unit', value: (p) => UNIT_LABELS[p.unit], align: 'center' },
      { ar: 'سعر الشراء', en: 'Cost price', value: (p) => egp(p.costPrice), fmt: EGP_FMT },
      { ar: 'سعر البيع', en: 'Selling price', value: (p) => egp(p.sellingPrice), fmt: EGP_FMT },
      { ar: 'المخزون الحالي', en: 'Current stock', value: (p) => qty(p.stockMilli), fmt: QTY_FMT, align: 'center' },
      { ar: 'الحد الأدنى', en: 'Minimum stock', value: (p) => qty(p.minStockMilli), fmt: QTY_FMT, align: 'center' },
      { ar: 'الحالة', en: 'Status', value: (p) => (p.isActive ? 'نشط' : 'غير نشط'), align: 'center' },
    ], d.products);
    if (d.products.length > 0) {
      ws.addConditionalFormatting({
        ref: `A2:K${d.products.length + 1}`,
        rules: [{ type: 'expression', priority: 1, formulae: ['AND($K2="نشط",$I2<=$J2)'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFAD4D4' } } } }],
      });
    }
  }

  private addCategories(wb: ExcelJS.Workbook, d: ExportData) {
    this.table(wb, SHEET.categories, 'FFB45F06', [
      { ar: 'رقم التصنيف', en: 'Category ID', value: (c) => c.id, align: 'center' },
      { ar: 'اسم التصنيف', en: 'Category name', value: (c) => c.name },
      { ar: 'الوصف', en: 'Description', value: (c) => c.description ?? '' },
      { ar: 'الحالة', en: 'Status', value: (c) => (c.isActive ? 'نشط' : 'غير نشط'), align: 'center' },
    ], d.categories);
  }

  private addCustomers(wb: ExcelJS.Workbook, d: ExportData) {
    const totals = new Map<string, { total: number; orders: number }>();
    for (const s of d.sales) {
      if (s.status === 'CANCELLED' || !s.customer) continue;
      const t = totals.get(s.customer) ?? { total: 0, orders: 0 };
      t.total += s.total;
      t.orders += 1;
      totals.set(s.customer, t);
    }
    this.table(wb, SHEET.customers, 'FF38761D', [
      { ar: 'رقم العميل', en: 'Customer ID', value: (c) => c.id, align: 'center' },
      { ar: 'الاسم', en: 'Name', value: (c) => c.name },
      { ar: 'الهاتف', en: 'Phone', value: (c) => c.phone ?? '', text: true, align: 'center' },
      { ar: 'العنوان', en: 'Address', value: (c) => c.address ?? '' },
      { ar: 'إجمالي المشتريات (خلال الفترة)', en: 'Total purchases', value: (c) => egp(totals.get(c.name)?.total ?? 0), fmt: EGP_FMT },
      { ar: 'عدد الطلبات (خلال الفترة)', en: 'Number of orders', value: (c) => totals.get(c.name)?.orders ?? 0, align: 'center' },
      { ar: 'الحالة', en: 'Status', value: (c) => (c.isActive ? 'نشط' : 'غير نشط'), align: 'center' },
    ], d.customers);
  }

  private addEmployees(wb: ExcelJS.Workbook, d: ExportData) {
    this.table(wb, SHEET.employees, 'FF38761D', [
      { ar: 'رقم الموظف', en: 'Employee ID', value: (e) => e.id, align: 'center' },
      { ar: 'الاسم', en: 'Name', value: (e) => e.name },
      { ar: 'اسم المستخدم', en: 'Username', value: (e) => e.username, align: 'center' },
      { ar: 'الدور', en: 'Role', value: (e) => e.roleNameAr, align: 'center' },
      { ar: 'الهاتف', en: 'Phone', value: (e) => e.phone ?? '', text: true, align: 'center' },
      { ar: 'الحالة', en: 'Status', value: (e) => (e.isActive ? 'نشط' : 'غير نشط'), align: 'center' },
    ], d.employees);
  }

  private addSales(wb: ExcelJS.Workbook, d: ExportData) {
    const ws = this.table(wb, SHEET.sales, 'FF1155CC', [
      { ar: 'رقم الفاتورة', en: 'Invoice number', value: (s) => s.invoiceNo, align: 'center' },
      { ar: 'التاريخ', en: 'Date', value: (s) => utcDate(s.saleDate), fmt: 'yyyy-mm-dd', align: 'center' },
      { ar: 'الوقت', en: 'Time', value: (s) => timeFraction(s.soldAt), fmt: 'hh:mm:ss', align: 'center' },
      { ar: 'الكاشير', en: 'Cashier', value: (s) => s.cashier },
      { ar: 'العميل', en: 'Customer', value: (s) => s.customer ?? '' },
      { ar: 'المجموع الفرعي', en: 'Subtotal', value: (s) => egp(s.subtotal), fmt: EGP_FMT },
      { ar: 'الخصم', en: 'Discount', value: (s) => egp(s.discount), fmt: EGP_FMT },
      { ar: 'الضريبة', en: 'Tax', value: (s) => egp(s.tax), fmt: EGP_FMT },
      { ar: 'الإجمالي', en: 'Total', value: (s) => egp(s.total), fmt: EGP_FMT },
      { ar: 'طريقة الدفع', en: 'Payment method', value: (s) => PAYMENT_LABELS[s.method], align: 'center' },
      { ar: 'الحالة', en: 'Status', value: (s) => SALE_STATUS_LABELS[s.status], align: 'center' },
      { ar: 'قيمة المرتجعات', en: 'Refunded', value: (s) => egp(s.refunded), fmt: EGP_FMT },
    ], d.sales);
    if (d.sales.length > 0) {
      ws.addConditionalFormatting({
        ref: `A2:L${d.sales.length + 1}`,
        rules: [{ type: 'expression', priority: 1, formulae: [`$K2="${CANCELLED_LABEL}"`], style: { font: { color: { argb: 'FF888888' }, strike: true } } }],
      });
    }
  }

  private addItems(wb: ExcelJS.Workbook, d: ExportData) {
    this.table(wb, SHEET.items, 'FF1155CC', [
      { ar: 'رقم الفاتورة', en: 'Invoice number', value: (i) => i.invoiceNo, align: 'center' },
      { ar: 'المنتج', en: 'Product', value: (i) => i.productName },
      { ar: 'الكمية', en: 'Quantity', value: (i) => qty(i.quantityMilli), fmt: QTY_FMT, align: 'center' },
      { ar: 'سعر الوحدة', en: 'Unit price', value: (i) => egp(i.unitPrice), fmt: EGP_FMT },
      { ar: 'سعر التكلفة', en: 'Cost price', value: (i) => egp(i.costPrice), fmt: EGP_FMT },
      { ar: 'الخصم', en: 'Discount', value: (i) => egp(i.discount), fmt: EGP_FMT },
      { ar: 'الإجمالي بعد الخصم', en: 'Total', value: (i) => egp(i.lineTotal - i.discount), fmt: EGP_FMT },
      { ar: 'الكمية المرتجعة', en: 'Returned qty', value: (i) => qty(i.returnedMilli), fmt: QTY_FMT, align: 'center' },
      {
        ar: 'الإيراد الصافي', en: 'Net revenue',
        value: (i, n) => ({ formula: `ROUND(G${n + 2}*(C${n + 2}-H${n + 2})/C${n + 2},2)`, result: egp(this.itemProfit(i).revenue) }),
        fmt: EGP_FMT,
      },
      {
        ar: 'التكلفة', en: 'Cost of goods',
        value: (i, n) => ({ formula: `ROUND(E${n + 2}*(C${n + 2}-H${n + 2}),2)`, result: egp(this.itemProfit(i).cost) }),
        fmt: EGP_FMT,
      },
      {
        ar: 'الربح', en: 'Profit',
        value: (i, n) => ({ formula: `I${n + 2}-J${n + 2}`, result: egp(this.itemProfit(i).profit) }),
        fmt: EGP_FMT,
      },
    ], d.items);
  }

  private itemProfit(i: ExportData['items'][number]) {
    return calculateItemProfit({ netLineTotal: i.lineTotal - i.discount, costPrice: i.costPrice, quantityMilli: i.quantityMilli, returnedMilli: i.returnedMilli });
  }

  private addMovements(wb: ExcelJS.Workbook, d: ExportData) {
    this.table(wb, SHEET.movements, 'FF7F6000', [
      { ar: 'التاريخ', en: 'Date', value: (m) => utcDateTime(m.createdAt), fmt: 'yyyy-mm-dd hh:mm', align: 'center' },
      { ar: 'المنتج', en: 'Product', value: (m) => m.productName },
      { ar: 'نوع الحركة', en: 'Movement type', value: (m) => MOVEMENT_LABELS[m.type], align: 'center' },
      { ar: 'الكمية', en: 'Quantity', value: (m) => qty(m.changeMilli), fmt: QTY_FMT, align: 'center' },
      { ar: 'الرصيد السابق', en: 'Previous stock', value: (m) => qty(m.previousMilli), fmt: QTY_FMT, align: 'center' },
      { ar: 'الرصيد الجديد', en: 'New stock', value: (m) => qty(m.newMilli), fmt: QTY_FMT, align: 'center' },
      { ar: 'المستخدم', en: 'User', value: (m) => m.user ?? '' },
      { ar: 'السبب', en: 'Reason', value: (m) => m.reason ?? '' },
    ], d.movements);
  }

  private addExpenses(wb: ExcelJS.Workbook, d: ExportData) {
    this.table(wb, SHEET.expenses, 'FFCC0000', [
      { ar: 'التاريخ', en: 'Date', value: (e) => utcDate(e.date), fmt: 'yyyy-mm-dd', align: 'center' },
      { ar: 'التصنيف', en: 'Category', value: (e) => e.category },
      { ar: 'الوصف', en: 'Description', value: (e) => e.description },
      { ar: 'المبلغ', en: 'Amount', value: (e) => egp(e.amount), fmt: EGP_FMT },
      { ar: 'المستخدم', en: 'User', value: (e) => e.user },
      { ar: 'ملاحظات', en: 'Notes', value: (e) => e.notes ?? '' },
    ], d.expenses);
  }

  // ---------------------------------------------------------------- dashboard sheet (formulas over the other sheets)
  private addDashboard(wb: ExcelJS.Workbook, d: ExportData, f: ReportFilters, shopName: string) {
    const ws = wb.addWorksheet(SHEET.dashboard, {
      views: [{ rightToLeft: true, showGridLines: false }],
      properties: { tabColor: { argb: 'FF6AA84F' } },
    });
    ws.columns = [{ width: 42 }, { width: 24 }, { width: 24 }, { width: 24 }];

    const S = ref(SHEET.sales), I = ref(SHEET.items), E = ref(SHEET.expenses), P = ref(SHEET.products);
    const sEnd = Math.max(d.sales.length + 1, 2), iEnd = Math.max(d.items.length + 1, 2);
    const eEnd = Math.max(d.expenses.length + 1, 2), pEnd = Math.max(d.products.length + 1, 2);
    const rng = (sheet: string, col: string, end: number) => `${sheet}!$${col}$2:$${col}$${end}`;
    const notCancelled = `${rng(S, 'K', sEnd)},"<>${CANCELLED_LABEL}"`;

    const base = (cell: ExcelJS.Cell, bold = false, size = 11) => { cell.font = { name: FONT, size, bold }; };
    const sectionHeader = (row: number, labels: string[]) => {
      labels.forEach((l, i) => {
        const c = ws.getCell(row, i + 1);
        c.value = l;
        c.font = { name: FONT, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BROWN } };
        c.alignment = { horizontal: 'center', vertical: 'middle' };
      });
      ws.getRow(row).height = 24;
    };

    ws.mergeCells('A1:D1');
    const title = ws.getCell('A1');
    title.value = `بيانات التحليل - ${shopName}`;
    title.font = { name: FONT, size: 16, bold: true, color: { argb: BROWN } };
    title.alignment = { horizontal: 'center' };
    ws.getRow(1).height = 30;

    const meta: [string, string][] = [
      ['الفترة', `من ${f.dateFrom} إلى ${f.dateTo}`],
      ['التصفية', [
        f.cashierId ? 'كاشير محدد' : 'كل الكاشير',
        f.paymentMethod ? PAYMENT_LABELS[f.paymentMethod] : 'كل طرق الدفع',
        f.customerId ? 'عميل محدد' : 'كل العملاء',
      ].join(' / ')],
      ['تاريخ التصدير', localDateTime(this.clock.now())],
    ];
    meta.forEach(([k, v], i) => {
      const r = 2 + i;
      ws.getCell(r, 1).value = k; base(ws.getCell(r, 1), true);
      ws.getCell(r, 2).value = v; base(ws.getCell(r, 2));
      ws.mergeCells(r, 2, r, 4);
    });

    // ---- pre-compute cached results (exact, from integer piasters) so previewers show values before recalculation
    const live = d.sales.filter((s) => s.status !== 'CANCELLED');
    const gross = live.reduce((a, s) => a + s.total, 0);
    const discounts = live.reduce((a, s) => a + s.discount, 0);
    const tax = live.reduce((a, s) => a + s.tax, 0);
    const refunds = live.reduce((a, s) => a + s.refunded, 0);
    let revenue = 0, cogs = 0;
    for (const it of d.items) { const p = this.itemProfit(it); revenue += p.revenue; cogs += p.cost; }
    const expenses = d.expenses.reduce((a, e) => a + e.amount, 0);

    // ---- KPI block
    let row = 6;
    sectionHeader(row, ['المؤشر', 'القيمة', 'ملاحظة', '']);
    ws.mergeCells(row, 3, row, 4);
    const kpiRows: Record<string, number> = {};
    const kpis: { key: string; label: string; formula: string; result: number; money: boolean; note: string }[] = [
      { key: 'count', label: 'عدد الفواتير', formula: `COUNTIFS(${notCancelled})`, result: live.length, money: false, note: 'بدون الفواتير الملغاة' },
      { key: 'gross', label: 'إجمالي المبيعات (شامل الضريبة)', formula: `SUMIFS(${rng(S, 'I', sEnd)},${notCancelled})`, result: egp(gross), money: true, note: 'قبل خصم المرتجعات' },
      { key: 'disc', label: 'إجمالي الخصومات', formula: `SUMIFS(${rng(S, 'G', sEnd)},${notCancelled})`, result: egp(discounts), money: true, note: '' },
      { key: 'tax', label: 'الضريبة المحصلة', formula: `SUMIFS(${rng(S, 'H', sEnd)},${notCancelled})`, result: egp(tax), money: true, note: '' },
      { key: 'refunds', label: 'قيمة المرتجعات', formula: `SUMIFS(${rng(S, 'L', sEnd)},${notCancelled})`, result: egp(refunds), money: true, note: 'شاملة الضريبة' },
      { key: 'net', label: 'صافي المبيعات', formula: '', result: egp(gross - refunds), money: true, note: 'الإجمالي - المرتجعات' },
      { key: 'revenue', label: 'صافي الإيراد (بدون ضريبة)', formula: `SUM(${rng(I, 'I', iEnd)})`, result: egp(revenue), money: true, note: 'بعد الخصم والمرتجعات' },
      { key: 'cogs', label: 'تكلفة البضاعة المباعة', formula: `SUM(${rng(I, 'J', iEnd)})`, result: egp(cogs), money: true, note: 'بتكلفة المنتج وقت البيع' },
      { key: 'gp', label: 'إجمالي الربح', formula: '', result: egp(revenue - cogs), money: true, note: 'الإيراد - التكلفة' },
      { key: 'exp', label: 'إجمالي المصروفات', formula: `SUM(${rng(E, 'D', eEnd)})`, result: egp(expenses), money: true, note: 'خلال الفترة' },
      { key: 'np', label: 'صافي الربح', formula: '', result: egp(revenue - cogs - expenses), money: true, note: 'إجمالي الربح - المصروفات' },
    ];
    kpis.forEach((k, i) => { kpiRows[k.key] = row + 1 + i; });
    const derived: Record<string, string> = {
      net: `B${kpiRows.gross}-B${kpiRows.refunds}`,
      gp: `B${kpiRows.revenue}-B${kpiRows.cogs}`,
      np: `B${kpiRows.gp}-B${kpiRows.exp}`,
    };
    for (const k of kpis) {
      row += 1;
      const a = ws.getCell(row, 1), b = ws.getCell(row, 2), c = ws.getCell(row, 3);
      a.value = k.label; base(a, k.key === 'np' || k.key === 'gp');
      b.value = { formula: k.formula || derived[k.key]!, result: k.result };
      base(b, true);
      if (k.money) b.numFmt = EGP_FMT;
      b.alignment = { horizontal: 'center' };
      c.value = k.note; c.font = { name: FONT, size: 9, color: { argb: 'FF7A7A7A' } };
      ws.mergeCells(row, 3, row, 4);
      if (k.key === 'np') for (const cell of [a, b]) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } };
    }

    // ---- payment methods
    row += 2;
    sectionHeader(row, ['طريقة الدفع', 'عدد الفواتير', 'إجمالي المبيعات', '']);
    for (const m of ['CASH', 'CARD', 'TRANSFER', 'MIXED'] as PaymentMethod[]) {
      row += 1;
      const rows = live.filter((s) => s.method === m);
      const a = ws.getCell(row, 1), b = ws.getCell(row, 2), c = ws.getCell(row, 3);
      a.value = PAYMENT_LABELS[m]; base(a);
      b.value = { formula: `COUNTIFS(${rng(S, 'J', sEnd)},A${row},${notCancelled})`, result: rows.length };
      c.value = { formula: `SUMIFS(${rng(S, 'I', sEnd)},${rng(S, 'J', sEnd)},A${row},${notCancelled})`, result: egp(rows.reduce((x, s) => x + s.total, 0)) };
      base(b); base(c); b.alignment = { horizontal: 'center' }; c.numFmt = EGP_FMT; c.alignment = { horizontal: 'center' };
    }

    // ---- top-selling products (ranking is computed from the DB; figures are live formulas)
    const byProduct = new Map<string, { qty: number; revenue: number }>();
    for (const it of d.items) {
      const cur = byProduct.get(it.productName) ?? { qty: 0, revenue: 0 };
      cur.qty += it.quantityMilli - it.returnedMilli;
      cur.revenue += this.itemProfit(it).revenue;
      byProduct.set(it.productName, cur);
    }
    const top = [...byProduct.entries()].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 10);
    row += 2;
    sectionHeader(row, ['أفضل المنتجات مبيعاً', 'الكمية (صافي)', 'الإيراد (صافي)', '']);
    if (top.length === 0) { row += 1; ws.getCell(row, 1).value = 'لا توجد مبيعات في هذه الفترة'; base(ws.getCell(row, 1)); }
    for (const [name, v] of top) {
      row += 1;
      const a = ws.getCell(row, 1), b = ws.getCell(row, 2), c = ws.getCell(row, 3);
      a.value = name; base(a);
      b.value = { formula: `SUMIFS(${rng(I, 'C', iEnd)},${rng(I, 'B', iEnd)},A${row})-SUMIFS(${rng(I, 'H', iEnd)},${rng(I, 'B', iEnd)},A${row})`, result: qty(v.qty) };
      c.value = { formula: `SUMIFS(${rng(I, 'I', iEnd)},${rng(I, 'B', iEnd)},A${row})`, result: egp(v.revenue) };
      base(b); base(c); b.alignment = { horizontal: 'center' }; c.numFmt = EGP_FMT; c.alignment = { horizontal: 'center' };
    }

    // ---- low stock
    const low = d.products
      .filter((p) => p.isActive && p.stockMilli <= p.minStockMilli)
      .sort((a, b) => a.stockMilli / Math.max(a.minStockMilli, 1) - b.stockMilli / Math.max(b.minStockMilli, 1));
    row += 2;
    sectionHeader(row, ['منتجات منخفضة المخزون', 'المخزون الحالي', 'الحد الأدنى', 'الحالة']);
    if (low.length === 0) { row += 1; ws.getCell(row, 1).value = 'لا توجد منتجات منخفضة المخزون'; base(ws.getCell(row, 1)); }
    for (const p of low) {
      row += 1;
      const a = ws.getCell(row, 1), b = ws.getCell(row, 2), c = ws.getCell(row, 3), s = ws.getCell(row, 4);
      a.value = p.name; base(a);
      b.value = { formula: `INDEX(${rng(P, 'I', pEnd)},MATCH(A${row},${rng(P, 'B', pEnd)},0))`, result: qty(p.stockMilli) };
      c.value = { formula: `INDEX(${rng(P, 'J', pEnd)},MATCH(A${row},${rng(P, 'B', pEnd)},0))`, result: qty(p.minStockMilli) };
      s.value = { formula: `IF(B${row}<=0,"نفد المخزون","مخزون منخفض")`, result: p.stockMilli <= 0 ? 'نفد المخزون' : 'مخزون منخفض' };
      for (const cell of [b, c, s]) { base(cell); cell.alignment = { horizontal: 'center' }; }
    }

    // ---- notes
    row += 2;
    const notes = [
      'ملاحظات:',
      '• جميع المبالغ بالجنيه المصري (EGP).',
      '• الفواتير الملغاة تظهر في ورقة المبيعات لكنها لا تدخل في المؤشرات ولا في تفاصيل المبيعات.',
      '• الإيراد والتكلفة محسوبان بالسعر وتكلفة المنتج وقت البيع، بعد خصم الكميات المرتجعة.',
      '• أعمدة العملاء (إجمالي المشتريات وعدد الطلبات) تخص الفترة المحددة فقط.',
      '• القيم في هذه الورقة معادلات حية؛ عدّل أي ورقة وستتحدث المؤشرات تلقائياً.',
    ];
    notes.forEach((n, i) => {
      const c = ws.getCell(row + i, 1);
      c.value = n;
      c.font = { name: FONT, size: 9, bold: i === 0, color: { argb: 'FF7A7A7A' } };
      ws.mergeCells(row + i, 1, row + i, 4);
    });
  }
}
