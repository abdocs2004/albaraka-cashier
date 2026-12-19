import type { ProductUnit } from '../../shared/labels';
import { UNIT_LABELS } from '../../shared/labels';

export const egp = (piasters: number): string =>
  `${(piasters / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
export const num = (n: number): string => n.toLocaleString('en-US');
/** milli-units -> "2", "0.5", "1.25" */
export const qty = (milli: number): string => String(milli / 1000);
export const qtyUnit = (milli: number, unit: ProductUnit | string): string => `${qty(milli)} ${UNIT_LABELS[unit as ProductUnit] ?? ''}`.trim();
/** "35" / "35.5" -> piasters; NaN-safe (returns null when invalid). */
export const parseEgp = (s: string): number | null => {
  const v = Number(s.replace(',', '.').trim());
  return s.trim() !== '' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
};
export const parseQty = (s: string): number | null => {
  const v = Number(s.replace(',', '.').trim());
  return s.trim() !== '' && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : null;
};
export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const shortDateTime = (s: string | null): string => (s ? s.slice(0, 16).replace(' ', '  ') : '-');
export const step = (unit: ProductUnit): number => (unit === 'PIECE' ? 1000 : unit === 'KG' ? 250 : 500);
