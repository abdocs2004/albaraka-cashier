import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../core/errors';
import { idSchema, productCreateSchema, productListSchema, productSetActiveSchema, productUpdateSchema } from '../../../shared/schemas';
import type { ProductDTO, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { applyStockChange } from '../inventory/stock';
import { SettingsService } from '../settings/settings.service';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';

interface Raw {
  id: number; name: string; sku: string; barcode: string | null; category_id: number; categoryName: string; unit: ProductDTO['unit'];
  cost_price: number; selling_price: number; stock_milli: number; min_stock_milli: number; is_active: number; image_path: string | null; description: string | null;
}
const SELECT = `SELECT p.id, p.name, p.sku, p.barcode, p.category_id, c.name AS categoryName, p.unit, p.cost_price, p.selling_price,
  p.stock_milli, p.min_stock_milli, p.is_active, p.image_path, p.description FROM products p JOIN categories c ON c.id = p.category_id`;

export class ProductsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly settings: SettingsService, private readonly clock: Clock) {}

  private dto(r: Raw, canSeeCost: boolean): ProductDTO {
    return {
      id: r.id, name: r.name, sku: r.sku, barcode: r.barcode, categoryId: r.category_id, categoryName: r.categoryName, unit: r.unit,
      costPrice: canSeeCost ? r.cost_price : null, sellingPrice: r.selling_price, stockMilli: r.stock_milli, minStockMilli: r.min_stock_milli,
      isActive: r.is_active === 1, imagePath: r.image_path, description: r.description,
    };
  }

  /** Cashiers never see purchase cost. */
  list(actor: SessionUser, raw: unknown): ProductDTO[] {
    const p = productListSchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const f = p.data;
    const where = ['1=1'];
    const params: Record<string, string | number> = {};
    if (f.search) { where.push('(p.name LIKE @s OR p.sku LIKE @s OR p.barcode LIKE @s)'); params.s = `%${f.search}%`; }
    if (f.categoryId) { where.push('p.category_id = @cat'); params.cat = f.categoryId; }
    if (f.status === 'ACTIVE') where.push('p.is_active = 1');
    if (f.status === 'INACTIVE') where.push('p.is_active = 0');
    const canCost = actor.permissions.includes('products.manage');
    return (this.db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY c.sort_order, p.name`).all(params) as Raw[]).map((r) => this.dto(r, canCost));
  }

  private get(id: number): Raw {
    const r = this.db.prepare(`${SELECT} WHERE p.id = ?`).get(id) as Raw | undefined;
    if (!r) throw new NotFoundError('المنتج غير موجود.');
    return r;
  }

  private ensureUnique(sku: string | undefined, barcode: string | undefined, ignoreId: number) {
    if (barcode && this.db.prepare('SELECT 1 FROM products WHERE barcode = ? AND id <> ?').get(barcode, ignoreId)) throw new ConflictError('الباركود مستخدم بالفعل لمنتج آخر.');
    if (sku && this.db.prepare('SELECT 1 FROM products WHERE sku = ? AND id <> ?').get(sku, ignoreId)) throw new ConflictError('رمز SKU مستخدم بالفعل.');
  }

  private checkCategory(id: number) {
    if (!this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id)) throw new ValidationError('التصنيف غير موجود.');
  }

  private checkUnitQty(unit: string, qty: number) {
    if (unit === 'PIECE' && qty % 1000 !== 0) throw new ValidationError('المنتجات التي تُباع بالقطعة تقبل كميات صحيحة فقط.');
  }

  create(actor: SessionUser, raw: unknown): ProductDTO {
    const p = productCreateSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const v = p.data;
    this.checkCategory(v.categoryId);
    this.checkUnitQty(v.unit, v.initialStockMilli);
    const at = localDateTime(this.clock.now());
    const id = this.db.transaction(() => {
      const sku = v.sku || `PRD-${String((this.db.prepare('SELECT COALESCE(MAX(id),0)+1 AS n FROM products').get() as { n: number }).n).padStart(5, '0')}`;
      this.ensureUnique(sku, v.barcode, 0);
      const newId = Number(this.db.prepare(
        `INSERT INTO products (name, sku, barcode, category_id, unit, cost_price, selling_price, stock_milli, min_stock_milli, is_active, image_path, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?, ?)`,
      ).run(v.name, sku, v.barcode ?? null, v.categoryId, v.unit, v.costPrice, v.sellingPrice, v.minStockMilli, v.imagePath ?? null, v.description ?? null, at, at).lastInsertRowid);
      if (v.initialStockMilli > 0) {
        applyStockChange(this.db, { productId: newId, type: 'PURCHASE', changeMilli: v.initialStockMilli, reason: 'رصيد افتتاحي عند إضافة المنتج', userId: actor.id, at, allowNegative: false });
      }
      this.audit.log({ userId: actor.id, username: actor.username, action: 'PRODUCT_CREATED', entity: 'product', entityId: newId, details: `إضافة المنتج ${v.name} بسعر ${(v.sellingPrice / 100).toFixed(2)} جنيه` });
      return newId;
    })();
    return this.dto(this.get(id), true);
  }

  update(actor: SessionUser, raw: unknown): ProductDTO {
    const p = productUpdateSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const v = p.data;
    const old = this.get(v.id);
    this.checkCategory(v.categoryId);
    const priceChanged = old.selling_price !== v.sellingPrice || old.cost_price !== v.costPrice;
    if (priceChanged && !actor.permissions.includes('products.price')) throw new ForbiddenError('ليست لديك صلاحية تغيير الأسعار.');
    this.ensureUnique(v.sku || old.sku, v.barcode, v.id);
    if (v.unit !== old.unit && v.unit === 'PIECE' && old.stock_milli % 1000 !== 0) throw new ValidationError('لا يمكن تحويل الوحدة إلى قطعة والمخزون كسري.');
    const at = localDateTime(this.clock.now());
    this.db.transaction(() => {
      this.db.prepare(
        `UPDATE products SET name=?, sku=?, barcode=?, category_id=?, unit=?, cost_price=?, selling_price=?, min_stock_milli=?, description=?, image_path=?, updated_at=? WHERE id=?`,
      ).run(v.name, v.sku || old.sku, v.barcode ?? null, v.categoryId, v.unit, v.costPrice, v.sellingPrice, v.minStockMilli, v.description ?? null,
        v.imagePath === undefined ? old.image_path : v.imagePath, at, v.id);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'PRODUCT_UPDATED', entity: 'product', entityId: v.id, details: `تعديل المنتج ${v.name}` });
      if (old.selling_price !== v.sellingPrice) {
        this.audit.log({ userId: actor.id, username: actor.username, action: 'PRICE_CHANGED', entity: 'product', entityId: v.id,
          details: `${v.name}: سعر البيع من ${(old.selling_price / 100).toFixed(2)} إلى ${(v.sellingPrice / 100).toFixed(2)} جنيه` });
      }
      if (old.cost_price !== v.costPrice) {
        this.audit.log({ userId: actor.id, username: actor.username, action: 'PRICE_CHANGED', entity: 'product', entityId: v.id,
          details: `${v.name}: سعر الشراء من ${(old.cost_price / 100).toFixed(2)} إلى ${(v.costPrice / 100).toFixed(2)} جنيه` });
      }
    })();
    return this.dto(this.get(v.id), true);
  }

  setActive(actor: SessionUser, raw: unknown): void {
    const p = productSetActiveSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const { id, isActive } = p.data;
    const old = this.get(id);
    this.db.prepare('UPDATE products SET is_active = ?, updated_at = ? WHERE id = ?').run(isActive ? 1 : 0, localDateTime(this.clock.now()), id);
    this.audit.log({ userId: actor.id, username: actor.username, action: isActive ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED', entity: 'product', entityId: id, details: `${isActive ? 'تفعيل' : 'تعطيل'} المنتج ${old.name}` });
  }

  /** Only products that were never sold can be deleted; otherwise deactivate instead. */
  delete(actor: SessionUser, raw: unknown): void {
    const p = idSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const old = this.get(p.data.id);
    const used = this.db.prepare('SELECT 1 FROM sale_items WHERE product_id = ? UNION SELECT 1 FROM return_items WHERE product_id = ? LIMIT 1').get(p.data.id, p.data.id);
    if (used) throw new BusinessRuleError('لا يمكن حذف منتج مرتبط بمبيعات سابقة. يمكنك تعطيله بدلاً من ذلك.');
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM inventory_movements WHERE product_id = ?').run(p.data.id);
      this.db.prepare('DELETE FROM products WHERE id = ?').run(p.data.id);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'PRODUCT_DELETED', entity: 'product', entityId: p.data.id, details: `حذف المنتج ${old.name}` });
    })();
  }
}
