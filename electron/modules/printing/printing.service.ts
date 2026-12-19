import type { Clock } from '../../core/clock';
import { localDate, localDateTime } from '../../core/clock';
import { ValidationError } from '../../core/errors';
import { PAYMENT_LABELS } from '../../../shared/labels';
import { reportRunSchema, saleIdSchema, shiftIdSchema } from '../../../shared/schemas';
import type { ReceiptData, SessionUser } from '../../../shared/types';
import { SalesService } from '../sales/sales.service';
import { ShiftsService } from '../shifts/shifts.service';
import { SettingsService } from '../settings/settings.service';
import { ReportsService } from '../reports/reports.service';
import { fmtQty, renderReceiptHtml, renderReportHtml, renderShiftReportHtml } from './templates';

export class PrintingService {
  constructor(
    private readonly sales: SalesService, private readonly shifts: ShiftsService, private readonly settings: SettingsService,
    private readonly reports: ReportsService, private readonly clock: Clock,
  ) {}

  receiptData(actor: SessionUser, saleId: number): ReceiptData {
    const s = this.sales.detail(saleId, actor); // enforces own-sales scope for cashiers
    const cfg = this.settings.get();
    const [date = '', time = ''] = s.soldAt.split(' ');
    const paid = s.payments.reduce((a, p) => a + (p.tendered ?? p.amount), 0);
    const change = s.payments.reduce((a, p) => a + (p.changeGiven ?? 0), 0);
    const hh = Number(time.slice(0, 2));
    const time12 = `${String(hh % 12 === 0 ? 12 : hh % 12).padStart(2, '0')}:${time.slice(3, 5)} ${hh >= 12 ? 'PM' : 'AM'}`;
    return {
      shopName: cfg.shopName, shopAddress: cfg.shopAddress, shopPhone: cfg.shopPhone, shopLogo: cfg.shopLogo, header: cfg.receiptHeader, footer: cfg.receiptFooter,
      invoiceNo: s.invoiceNo, date: date.split('-').reverse().join('/'), time: time12, cashier: s.cashier, customer: s.customer, status: s.status,
      items: s.items.map((i) => ({ name: i.productName, qty: fmtQty(i.quantityMilli), unitPrice: i.unitPrice, total: i.lineTotal - i.discountAmount })),
      subtotal: s.subtotal, discount: s.discountAmount, tax: s.taxAmount, taxRatePercent: s.taxRateBp / 100, total: s.total, paid, change,
      methodLabel: PAYMENT_LABELS[s.method], widthMm: cfg.receiptWidthMm, showTax: cfg.receiptShowTax, showCustomer: cfg.receiptShowCustomer, showLogo: cfg.receiptShowLogo,
    };
  }

  receiptHtml(actor: SessionUser, raw: unknown): { html: string; widthMm: 58 | 80; invoiceNo: string } {
    const p = saleIdSchema.safeParse(raw);
    if (!p.success) throw new ValidationError('بيانات غير صحيحة.');
    const d = this.receiptData(actor, p.data.saleId);
    return { html: renderReceiptHtml(d), widthMm: d.widthMm, invoiceNo: d.invoiceNo };
  }

  shiftReportHtml(actor: SessionUser, raw: unknown): string {
    const p = shiftIdSchema.safeParse(raw);
    if (!p.success) throw new ValidationError('بيانات غير صحيحة.');
    return renderShiftReportHtml(this.shifts.get(actor, p.data), this.settings.get().shopName, localDateTime(this.clock.now()));
  }

  reportHtml(raw: unknown): string {
    const p = reportRunSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(p.error.issues[0]?.message ?? 'بيانات غير صحيحة.');
    return renderReportHtml(this.reports.run(p.data), this.settings.get().shopName, localDateTime(this.clock.now()));
  }

  today(): string { return localDate(this.clock.now()); }
}
