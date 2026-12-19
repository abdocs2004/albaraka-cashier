import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import type { SessionUser, AppSettingsDTO, PosConfig } from '../../../shared/types';
import type { SettingsUpdate } from '../../../shared/schemas';
import { SettingsRepository } from './settings.repository';

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : fallback;
};
const bool = (v: string | undefined, fallback = false) => (v === undefined ? fallback : v === '1');
const flag = (b: boolean) => (b ? '1' : '0');

export interface AppSettings extends Omit<AppSettingsDTO, 'taxRatePercent' | 'lowStockDefault'> {
  taxRateBp: number;
  lowStockDefaultMilli: number;
  firstRunDone: boolean;
}

export class SettingsService {
  constructor(private readonly repo: SettingsRepository, private readonly clock: Clock) {}

  /** Reads fresh from the database each time so admin changes apply immediately. */
  get(): AppSettings {
    const s = this.repo.getAll();
    const width = num(s.receipt_width_mm, 80) === 58 ? 58 : 80;
    const pay = (['CASH', 'CARD', 'TRANSFER'] as const).find((m) => m === s.pos_default_payment) ?? 'CASH';
    return {
      shopName: s.shop_name ?? 'مخبز وحلويات البركة', shopAddress: s.shop_address ?? '', shopPhone: s.shop_phone ?? '', shopEmail: s.shop_email ?? '',
      shopLogo: s.shop_logo ? s.shop_logo : null, currency: s.currency ?? 'EGP',
      taxEnabled: bool(s.tax_enabled, true), taxRateBp: num(s.tax_rate_bp, 1400),
      receiptWidthMm: width, receiptHeader: s.receipt_header ?? '', receiptFooter: s.receipt_footer ?? '',
      receiptShowLogo: bool(s.receipt_show_logo), receiptShowTax: bool(s.receipt_show_tax, true), receiptShowCustomer: bool(s.receipt_show_customer, true),
      defaultPayment: pay, allowCashierDiscount: bool(s.allow_cashier_discount), cashierMaxDiscountPercent: num(s.cashier_max_discount_percent, 5),
      allowNegativeStock: bool(s.allow_negative_stock), requireCustomer: bool(s.require_customer),
      lowStockDefaultMilli: num(s.low_stock_default_milli, 10000), sessionTimeoutMin: Math.max(1, num(s.session_timeout_min, 30)),
      autoBackupEnabled: bool(s.auto_backup_enabled), backupKeep: Math.max(1, num(s.backup_keep, 7)), autoLaunch: bool(s.auto_launch),
      printSilent: bool(s.print_silent), firstRunDone: bool(s.first_run_done),
    };
  }

  dto(): AppSettingsDTO {
    const { taxRateBp, lowStockDefaultMilli, firstRunDone: _f, ...rest } = this.get();
    return { ...rest, taxRatePercent: taxRateBp / 100, lowStockDefault: lowStockDefaultMilli / 1000 };
  }

  posConfig(user: SessionUser): PosConfig {
    const s = this.get();
    const admin = user.permissions.includes('discounts.apply');
    return {
      shopName: s.shopName, taxEnabled: s.taxEnabled, taxRateBp: s.taxRateBp, allowCashierDiscount: s.allowCashierDiscount,
      cashierMaxDiscountPercent: s.cashierMaxDiscountPercent, requireCustomer: s.requireCustomer, allowNegativeStock: s.allowNegativeStock,
      defaultPayment: s.defaultPayment, receiptWidthMm: s.receiptWidthMm,
      canDiscount: admin || s.allowCashierDiscount, maxDiscountPercent: admin ? 100 : s.cashierMaxDiscountPercent,
    };
  }

  /** Applies a validated partial update; returns the keys that changed (for the audit log). */
  update(u: SettingsUpdate): string[] {
    const at = localDateTime(this.clock.now());
    const map: [keyof SettingsUpdate, string, (v: never) => string][] = [
      ['shopName', 'shop_name', (v) => String(v)], ['shopAddress', 'shop_address', (v) => String(v)], ['shopPhone', 'shop_phone', (v) => String(v)],
      ['shopEmail', 'shop_email', (v) => String(v)], ['taxEnabled', 'tax_enabled', (v) => flag(v as boolean)],
      ['taxRatePercent', 'tax_rate_bp', (v) => String(Math.round((v as number) * 100))], ['receiptWidthMm', 'receipt_width_mm', (v) => String(v)],
      ['receiptHeader', 'receipt_header', (v) => String(v)], ['receiptFooter', 'receipt_footer', (v) => String(v)],
      ['receiptShowLogo', 'receipt_show_logo', (v) => flag(v as boolean)], ['receiptShowTax', 'receipt_show_tax', (v) => flag(v as boolean)],
      ['receiptShowCustomer', 'receipt_show_customer', (v) => flag(v as boolean)], ['defaultPayment', 'pos_default_payment', (v) => String(v)],
      ['allowCashierDiscount', 'allow_cashier_discount', (v) => flag(v as boolean)], ['cashierMaxDiscountPercent', 'cashier_max_discount_percent', (v) => String(v)],
      ['allowNegativeStock', 'allow_negative_stock', (v) => flag(v as boolean)], ['requireCustomer', 'require_customer', (v) => flag(v as boolean)],
      ['lowStockDefault', 'low_stock_default_milli', (v) => String(Math.round((v as number) * 1000))], ['sessionTimeoutMin', 'session_timeout_min', (v) => String(v)],
      ['autoBackupEnabled', 'auto_backup_enabled', (v) => flag(v as boolean)], ['backupKeep', 'backup_keep', (v) => String(v)],
      ['autoLaunch', 'auto_launch', (v) => flag(v as boolean)], ['printSilent', 'print_silent', (v) => flag(v as boolean)],
    ];
    const changed: string[] = [];
    for (const [field, key, conv] of map) {
      if (u[field] === undefined) continue;
      this.repo.set(key, conv(u[field] as never), at);
      changed.push(field);
    }
    return changed;
  }

  setLogo(dataUrl: string): void {
    this.repo.set('shop_logo', dataUrl, localDateTime(this.clock.now()));
  }

  completeWelcome(): void {
    this.repo.set('first_run_done', '1', localDateTime(this.clock.now()));
  }

  setKey(key: string, value: string): void {
    this.repo.set(key, value, localDateTime(this.clock.now()));
  }
}
