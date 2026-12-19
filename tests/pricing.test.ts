import { describe, expect, it } from 'vitest';
import { allocateDiscount, calculateChange, calculateItemProfit, calculateRefund, calculateTotals } from '../electron/core/pricing';
import { lineTotal, toMilli, toPiasters } from '../electron/core/money';
import { ValidationError } from '../electron/core/errors';

const base = { taxEnabled: true, taxRateBp: 1400 };

describe('tax & totals', () => {
  it('spec example: 2 x 25 EGP + 14% tax = 57 EGP', () => {
    const t = calculateTotals({ ...base, discount: { type: 'NONE' }, lines: [{ unitPrice: 2500, quantityMilli: 2000 }] });
    expect(t.subtotal).toBe(5000);
    expect(t.taxAmount).toBe(700);
    expect(t.total).toBe(5700);
  });

  it('receipt example: 180 EGP subtotal -> 25.20 tax -> 205.20 total', () => {
    const t = calculateTotals({
      ...base, discount: { type: 'NONE' },
      lines: [
        { unitPrice: 2500, quantityMilli: 2000 }, // croissant x2 = 50
        { unitPrice: 18000, quantityMilli: 500 }, // kunafa 0.5 kg = 90
        { unitPrice: 4000, quantityMilli: 1000 }, // mango juice = 40
      ],
    });
    expect(t.subtotal).toBe(18000);
    expect(t.taxAmount).toBe(2520);
    expect(t.total).toBe(20520);
  });

  it('tax can be disabled', () => {
    const t = calculateTotals({ taxEnabled: false, taxRateBp: 1400, discount: { type: 'NONE' }, lines: [{ unitPrice: 2500, quantityMilli: 2000 }] });
    expect(t.taxAmount).toBe(0);
    expect(t.total).toBe(5000);
  });

  it('has no floating point money errors', () => {
    // 19.99 * 3 and 0.1 + 0.2 style traps
    expect(lineTotal(toPiasters(19.99), toMilli(3))).toBe(5997);
    expect(toPiasters(0.1) + toPiasters(0.2)).toBe(30);
    const t = calculateTotals({ ...base, discount: { type: 'NONE' }, lines: Array.from({ length: 10 }, () => ({ unitPrice: 10, quantityMilli: 1000 })) });
    expect(t.subtotal).toBe(100);
    expect(Number.isInteger(t.total)).toBe(true);
  });

  it('rejects empty carts, negative quantities and negative prices', () => {
    expect(() => calculateTotals({ ...base, discount: { type: 'NONE' }, lines: [] })).toThrow(ValidationError);
    expect(() => calculateTotals({ ...base, discount: { type: 'NONE' }, lines: [{ unitPrice: 100, quantityMilli: -1000 }] })).toThrow(ValidationError);
    expect(() => calculateTotals({ ...base, discount: { type: 'NONE' }, lines: [{ unitPrice: -100, quantityMilli: 1000 }] })).toThrow(ValidationError);
  });
});

describe('discounts', () => {
  const lines = [{ unitPrice: 10000, quantityMilli: 1000 }, { unitPrice: 5000, quantityMilli: 1000 }];
  it('percentage discount applies before tax', () => {
    const t = calculateTotals({ ...base, discount: { type: 'PERCENT', value: 1000 }, lines }); // 10%
    expect(t.discountAmount).toBe(1500);
    expect(t.taxableAmount).toBe(13500);
    expect(t.taxAmount).toBe(1890);
    expect(t.total).toBe(15390);
  });
  it('fixed discount (20 EGP)', () => {
    const t = calculateTotals({ ...base, discount: { type: 'FIXED', value: 2000 }, lines });
    expect(t.discountAmount).toBe(2000);
    expect(t.total).toBe(Math.round(13000 * 1.14));
  });
  it('rejects discounts larger than the subtotal', () => {
    expect(() => calculateTotals({ ...base, discount: { type: 'FIXED', value: 20000 }, lines })).toThrow(ValidationError);
    expect(() => calculateTotals({ ...base, discount: { type: 'PERCENT', value: 10001 }, lines })).toThrow(ValidationError);
  });
  it('allocates the discount across lines without losing a piaster', () => {
    for (const [lt, d] of [[[333, 333, 334], 100], [[1, 1, 1], 2], [[10000, 5000, 2500, 1], 777]] as [number[], number][]) {
      const shares = allocateDiscount(lt, d);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(d);
      shares.forEach((s, i) => expect(s).toBeLessThanOrEqual(lt[i]!));
    }
  });
});

describe('cash change', () => {
  it('200 paid for 165 -> change 35', () => expect(calculateChange(16500, 20000)).toBe(3500));
  it('receipt example: 210 paid for 205.20 -> 4.80', () => expect(calculateChange(20520, 21000)).toBe(480));
  it('exact payment -> 0', () => expect(calculateChange(5700, 5700)).toBe(0));
  it('insufficient cash is rejected', () => expect(() => calculateChange(5700, 5000)).toThrow(ValidationError));
});

describe('profit & refunds', () => {
  it('profit uses the historical cost price', () => {
    // 3 croissants sold at 25 (net 75), cost 14 each
    const p = calculateItemProfit({ netLineTotal: 7500, costPrice: 1400, quantityMilli: 3000, returnedMilli: 0 });
    expect(p).toEqual({ revenue: 7500, cost: 4200, profit: 3300 });
  });
  it('returned quantity removes revenue and cost', () => {
    const p = calculateItemProfit({ netLineTotal: 7500, costPrice: 1400, quantityMilli: 3000, returnedMilli: 1000 });
    expect(p).toEqual({ revenue: 5000, cost: 2800, profit: 2200 });
  });
  it('fractional quantities (0.5 kg)', () => {
    const p = calculateItemProfit({ netLineTotal: 9000, costPrice: 11500, quantityMilli: 500, returnedMilli: 0 });
    expect(p.cost).toBe(5750);
    expect(p.profit).toBe(3250);
  });
  it('refund includes proportional tax; cannot exceed sold quantity', () => {
    expect(calculateRefund(7500, 3000, 1000, 1400)).toBe(2850); // 25 + 14%
    expect(() => calculateRefund(7500, 3000, 4000, 1400)).toThrow(ValidationError);
    expect(() => calculateItemProfit({ netLineTotal: 100, costPrice: 1, quantityMilli: 1000, returnedMilli: 2000 })).toThrow(ValidationError);
  });
});
