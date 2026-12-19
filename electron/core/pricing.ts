import { ValidationError } from './errors';
import { lineTotal } from './money';

/** Percent discounts are expressed in basis points (10% = 1000); fixed discounts in piasters. */
export type Discount =
  | { type: 'NONE' }
  | { type: 'PERCENT'; value: number }
  | { type: 'FIXED'; value: number };

export interface PricingLine {
  unitPrice: number; // piasters
  quantityMilli: number;
}

export interface TotalsInput {
  lines: PricingLine[];
  discount: Discount;
  taxEnabled: boolean;
  taxRateBp: number; // 1400 = 14%
}

export interface Totals {
  lineTotals: number[];
  allocatedDiscounts: number[]; // per-line share of the invoice discount (sums to discountAmount)
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  total: number;
}

export function computeDiscountAmount(subtotal: number, discount: Discount): number {
  if (discount.type === 'NONE') return 0;
  if (!Number.isInteger(discount.value) || discount.value < 0) {
    throw new ValidationError('قيمة الخصم غير صحيحة.');
  }
  if (discount.type === 'PERCENT') {
    if (discount.value > 10000) throw new ValidationError('نسبة الخصم لا يمكن أن تتجاوز 100%.');
    return Math.round((subtotal * discount.value) / 10000);
  }
  if (discount.value > subtotal) throw new ValidationError('الخصم لا يمكن أن يتجاوز المجموع الفرعي.');
  return discount.value;
}

/** Splits an invoice discount across lines proportionally using the largest-remainder method. */
export function allocateDiscount(lineTotals: number[], discountAmount: number): number[] {
  const subtotal = lineTotals.reduce((a, b) => a + b, 0);
  if (discountAmount === 0 || subtotal === 0) return lineTotals.map(() => 0);
  const d = BigInt(discountAmount);
  const s = BigInt(subtotal);
  const shares = lineTotals.map((lt, index) => {
    const num = d * BigInt(lt);
    return { index, floor: Number(num / s), rem: num % s };
  });
  let leftover = discountAmount - shares.reduce((a, x) => a + x.floor, 0);
  const byRemainder = [...shares].sort((a, b) => (a.rem === b.rem ? a.index - b.index : a.rem > b.rem ? -1 : 1));
  const result = shares.map((x) => x.floor);
  for (const item of byRemainder) {
    if (leftover <= 0) break;
    result[item.index] = (result[item.index] ?? 0) + 1;
    leftover -= 1;
  }
  return result;
}

export function calculateTotals(input: TotalsInput): Totals {
  if (input.lines.length === 0) throw new ValidationError('السلة فارغة.');
  const lineTotals = input.lines.map((l) => {
    if (!Number.isInteger(l.unitPrice) || l.unitPrice < 0) throw new ValidationError('سعر الوحدة غير صحيح.');
    if (!Number.isInteger(l.quantityMilli) || l.quantityMilli <= 0) throw new ValidationError('الكمية يجب أن تكون أكبر من صفر.');
    return lineTotal(l.unitPrice, l.quantityMilli);
  });
  const subtotal = lineTotals.reduce((a, b) => a + b, 0);
  const discountAmount = computeDiscountAmount(subtotal, input.discount);
  const taxableAmount = subtotal - discountAmount;
  const taxAmount = input.taxEnabled ? Math.round((taxableAmount * input.taxRateBp) / 10000) : 0;
  return {
    lineTotals,
    allocatedDiscounts: allocateDiscount(lineTotals, discountAmount),
    subtotal,
    discountAmount,
    taxableAmount,
    taxAmount,
    total: taxableAmount + taxAmount,
  };
}

/** Change due for a cash payment; throws when the amount received is insufficient. */
export function calculateChange(total: number, received: number): number {
  if (!Number.isInteger(received) || received < 0) throw new ValidationError('المبلغ المدفوع غير صحيح.');
  if (received < total) throw new ValidationError('المبلغ المدفوع أقل من إجمالي الفاتورة.');
  return received - total;
}

export interface ItemProfitInput {
  netLineTotal: number; // line total after allocated discount, before tax (piasters)
  costPrice: number; // per unit (piasters)
  quantityMilli: number;
  returnedMilli: number;
}
export interface ItemProfit {
  revenue: number;
  cost: number;
  profit: number;
}

/** Profit of one sold line using the historical cost, net of returned quantity. */
export function calculateItemProfit(i: ItemProfitInput): ItemProfit {
  const keptMilli = i.quantityMilli - i.returnedMilli;
  if (keptMilli < 0) throw new ValidationError('الكمية المرتجعة أكبر من الكمية المباعة.');
  const revenue = Math.round((i.netLineTotal * keptMilli) / i.quantityMilli);
  const cost = Math.round((i.costPrice * keptMilli) / 1000);
  return { revenue, cost, profit: revenue - cost };
}

/** Refund (including proportional tax) for returning part of a sold line. */
export function calculateRefund(netLineTotal: number, quantityMilli: number, returnMilli: number, taxRateBp: number): number {
  if (returnMilli <= 0 || returnMilli > quantityMilli) throw new ValidationError('الكمية المرتجعة غير صحيحة.');
  const net = Math.round((netLineTotal * returnMilli) / quantityMilli);
  return net + Math.round((net * taxRateBp) / 10000);
}
