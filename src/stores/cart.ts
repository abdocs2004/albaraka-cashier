import { create } from 'zustand';
import type { ProductUnit } from '../../shared/labels';
import type { ProductDTO } from '../../shared/types';
import { step } from '../utils/format';

export interface CartLine { productId: number; name: string; unit: ProductUnit; unitPrice: number; qtyMilli: number; stockMilli: number }
export type CartDiscount = { type: 'NONE' } | { type: 'PERCENT'; value: number } | { type: 'FIXED'; value: number };

interface CartState {
  lines: CartLine[];
  discount: CartDiscount;
  selectedId: number | null;
  add(p: ProductDTO, qtyMilli?: number): void;
  setQty(productId: number, qtyMilli: number): void;
  bump(productId: number, dir: 1 | -1): void;
  remove(productId: number): void;
  select(productId: number | null): void;
  setDiscount(d: CartDiscount): void;
  clear(): void;
}

export const useCart = create<CartState>((set) => ({
  lines: [],
  discount: { type: 'NONE' },
  selectedId: null,
  add: (p, qtyMilli) => set((s) => {
    const q = qtyMilli ?? step(p.unit);
    const existing = s.lines.find((l) => l.productId === p.id);
    const lines = existing
      ? s.lines.map((l) => (l.productId === p.id ? { ...l, qtyMilli: l.qtyMilli + q, stockMilli: p.stockMilli, unitPrice: p.sellingPrice } : l))
      : [...s.lines, { productId: p.id, name: p.name, unit: p.unit, unitPrice: p.sellingPrice, qtyMilli: q, stockMilli: p.stockMilli }];
    return { lines, selectedId: p.id };
  }),
  setQty: (id, q) => set((s) => ({ lines: s.lines.map((l) => (l.productId === id ? { ...l, qtyMilli: Math.max(q, 0) } : l)).filter((l) => l.qtyMilli > 0) })),
  bump: (id, dir) => set((s) => ({
    lines: s.lines.map((l) => (l.productId === id ? { ...l, qtyMilli: l.qtyMilli + dir * step(l.unit) } : l)).filter((l) => l.qtyMilli > 0),
  })),
  remove: (id) => set((s) => ({ lines: s.lines.filter((l) => l.productId !== id), selectedId: s.selectedId === id ? null : s.selectedId })),
  select: (id) => set({ selectedId: id }),
  setDiscount: (discount) => set({ discount }),
  clear: () => set({ lines: [], discount: { type: 'NONE' }, selectedId: null }),
}));
