import type { Db } from '../../database/connection';
import { BusinessRuleError, NotFoundError } from '../../core/errors';
import type { MovementType } from '../../../shared/labels';

export interface StockChange {
  productId: number;
  type: MovementType;
  changeMilli: number;
  reason: string;
  userId: number | null;
  refType?: string;
  refId?: number;
  at: string;
  allowNegative: boolean;
}

/**
 * The ONLY code path that changes product stock. Always writes a movement row with previous/new balances.
 * Must be called inside a transaction when combined with other writes.
 */
export function applyStockChange(db: Db, c: StockChange): { previous: number; next: number } {
  const row = db.prepare('SELECT stock_milli AS stock, name FROM products WHERE id = ?').get(c.productId) as { stock: number; name: string } | undefined;
  if (!row) throw new NotFoundError('المنتج غير موجود.');
  const next = row.stock + c.changeMilli;
  if (next < 0 && !c.allowNegative) {
    throw new BusinessRuleError(`الكمية المتاحة من "${row.name}" غير كافية (المتاح ${row.stock / 1000}).`);
  }
  db.prepare('UPDATE products SET stock_milli = ?, updated_at = ? WHERE id = ?').run(next, c.at, c.productId);
  db.prepare(
    `INSERT INTO inventory_movements (product_id, type, change_milli, previous_milli, new_milli, reason, user_id, ref_type, ref_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(c.productId, c.type, c.changeMilli, row.stock, next, c.reason, c.userId, c.refType ?? null, c.refId ?? null, c.at);
  return { previous: row.stock, next };
}
