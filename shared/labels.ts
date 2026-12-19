export type PaymentMethod = 'CASH' | 'CARD' | 'TRANSFER' | 'MIXED';
export type SaleStatus = 'COMPLETED' | 'CANCELLED' | 'PARTIALLY_RETURNED' | 'RETURNED';
export type MovementType = 'SALE' | 'RETURN' | 'PURCHASE' | 'STOCKTAKE' | 'MANUAL' | 'WASTE';
export type ProductUnit = 'PIECE' | 'KG' | 'HALF_KG';
export type StockStatus = 'IN_STOCK' | 'LOW' | 'OUT';

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'نقدي',
  CARD: 'بطاقة بنكية',
  TRANSFER: 'تحويل',
  MIXED: 'دفع مختلط',
};
export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  COMPLETED: 'مكتملة',
  CANCELLED: 'ملغاة',
  PARTIALLY_RETURNED: 'مسترجعة جزئياً',
  RETURNED: 'مسترجعة بالكامل',
};
export const MOVEMENT_LABELS: Record<MovementType, string> = {
  SALE: 'بيع',
  RETURN: 'مرتجع',
  PURCHASE: 'شراء',
  STOCKTAKE: 'جرد',
  MANUAL: 'تعديل يدوي',
  WASTE: 'تالف',
};
export const UNIT_LABELS: Record<ProductUnit, string> = {
  PIECE: 'القطعة',
  KG: 'الكيلو',
  HALF_KG: 'النصف كيلو',
};
export const STOCK_STATUS_LABELS: Record<StockStatus, string> = {
  IN_STOCK: 'متوفر',
  LOW: 'مخزون منخفض',
  OUT: 'نفد المخزون',
};

export const stockStatus = (stockMilli: number, minMilli: number): StockStatus =>
  stockMilli <= 0 ? 'OUT' : stockMilli <= minMilli ? 'LOW' : 'IN_STOCK';

/** Arabic-insensitive text for searching (ي/ى، أ/إ/آ/ا، ة/ه، تشكيل). */
export const normalizeArabic = (s: string): string =>
  s.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();
