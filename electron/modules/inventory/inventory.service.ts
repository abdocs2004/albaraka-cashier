import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { NotFoundError, ValidationError } from '../../core/errors';
import { adjustStockSchema, inventoryListSchema, movementsQuerySchema } from '../../../shared/schemas';
import { stockStatus } from '../../../shared/labels';
import type { InventoryList, InventoryRow, MovementDTO, Page, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { applyStockChange } from './stock';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';

export class InventoryService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly clock: Clock) {}

  list(raw: unknown): InventoryList {
    const p = inventoryListSchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const f = p.data;
    const where = ['1=1'];
    const params: Record<string, string | number> = {};
    if (f.search) { where.push('(p.name LIKE @s OR p.sku LIKE @s OR p.barcode LIKE @s)'); params.s = `%${f.search}%`; }
    if (f.categoryId) { where.push('p.category_id = @cat'); params.cat = f.categoryId; }
    const raw2 = this.db.prepare(
      `SELECT p.id, p.name, p.sku, c.name AS categoryName, p.unit, p.stock_milli AS stockMilli, p.min_stock_milli AS minStockMilli,
        p.cost_price AS costPrice, p.selling_price AS sellingPrice, p.is_active AS isActive
       FROM products p JOIN categories c ON c.id = p.category_id WHERE ${where.join(' AND ')} ORDER BY p.name`,
    ).all(params) as (Omit<InventoryRow, 'status' | 'stockValue' | 'isActive'> & { isActive: number })[];
    let rows: InventoryRow[] = raw2.map((r) => ({
      ...r, isActive: r.isActive === 1, status: stockStatus(r.stockMilli, r.minStockMilli),
      stockValue: Math.round((r.costPrice * Math.max(r.stockMilli, 0)) / 1000),
    }));
    const all = rows;
    if (f.status !== 'ALL') rows = rows.filter((r) => r.status === f.status);
    return {
      rows,
      totalValue: all.reduce((a, r) => a + r.stockValue, 0),
      lowCount: all.filter((r) => r.isActive && r.status === 'LOW').length,
      outCount: all.filter((r) => r.isActive && r.status === 'OUT').length,
    };
  }

  /** ADD (purchase), REMOVE (manual), SET (stocktake to counted quantity), WASTE (spoilage). */
  adjust(actor: SessionUser, raw: unknown, allowNegative: boolean) {
    const p = adjustStockSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const v = p.data;
    const prod = this.db.prepare('SELECT name, unit, stock_milli AS stock FROM products WHERE id = ?').get(v.productId) as { name: string; unit: string; stock: number } | undefined;
    if (!prod) throw new NotFoundError('المنتج غير موجود.');
    if (prod.unit === 'PIECE' && v.quantityMilli % 1000 !== 0) throw new ValidationError('المنتجات التي تُباع بالقطعة تقبل كميات صحيحة فقط.');
    if (v.mode !== 'SET' && v.quantityMilli === 0) throw new ValidationError('الكمية يجب أن تكون أكبر من صفر.');
    const at = localDateTime(this.clock.now());
    const type = v.mode === 'ADD' ? 'PURCHASE' : v.mode === 'SET' ? 'STOCKTAKE' : v.mode === 'WASTE' ? 'WASTE' : 'MANUAL';
    const change = v.mode === 'ADD' ? v.quantityMilli : v.mode === 'SET' ? v.quantityMilli - prod.stock : -v.quantityMilli;
    if (change === 0) throw new ValidationError('الكمية الجديدة مطابقة للرصيد الحالي.');
    return this.db.transaction(() => {
      const r = applyStockChange(this.db, { productId: v.productId, type, changeMilli: change, reason: v.reason, userId: actor.id, at, allowNegative });
      if (v.mode === 'ADD' && v.unitCost !== undefined) this.db.prepare('UPDATE products SET cost_price = ?, updated_at = ? WHERE id = ?').run(v.unitCost, at, v.productId);
      this.audit.log({
        userId: actor.id, username: actor.username, action: change > 0 ? 'STOCK_ADDED' : v.mode === 'SET' ? 'STOCK_ADJUSTED' : 'STOCK_REMOVED', entity: 'product', entityId: v.productId,
        details: `${prod.name}: ${r.previous / 1000} → ${r.next / 1000} (${v.reason})`,
      });
      return { previous: r.previous, next: r.next };
    })();
  }

  movements(raw: unknown): Page<MovementDTO> {
    const p = movementsQuerySchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const f = p.data;
    const where = ['1=1'];
    const params: Record<string, string | number> = {};
    if (f.productId) { where.push('m.product_id = @pid'); params.pid = f.productId; }
    if (f.type) { where.push('m.type = @type'); params.type = f.type; }
    if (f.dateFrom) { where.push('substr(m.created_at,1,10) >= @from'); params.from = f.dateFrom; }
    if (f.dateTo) { where.push('substr(m.created_at,1,10) <= @to'); params.to = f.dateTo; }
    const w = where.join(' AND ');
    const total = (this.db.prepare(`SELECT COUNT(*) c FROM inventory_movements m WHERE ${w}`).get(params) as { c: number }).c;
    const rows = this.db.prepare(
      `SELECT m.id, m.created_at AS createdAt, m.product_id AS productId, p.name AS productName, m.type, m.change_milli AS changeMilli,
        m.previous_milli AS previousMilli, m.new_milli AS newMilli, m.reason, u.full_name AS userName
       FROM inventory_movements m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.user_id
       WHERE ${w} ORDER BY m.id DESC LIMIT @limit OFFSET @offset`,
    ).all({ ...params, limit: f.limit, offset: f.offset }) as MovementDTO[];
    return { rows, total };
  }
}
