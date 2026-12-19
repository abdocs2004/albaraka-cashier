import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { ConflictError, NotFoundError, ValidationError } from '../../core/errors';
import { categorySaveSchema, categorySetActiveSchema } from '../../../shared/schemas';
import type { CategoryDTO, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';

export class CategoriesService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly clock: Clock) {}

  list(): CategoryDTO[] {
    return (this.db.prepare(
      `SELECT c.id, c.name, c.description, c.sort_order AS sortOrder, c.is_active AS isActive,
        (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS productCount
       FROM categories c ORDER BY c.sort_order, c.id`,
    ).all() as (Omit<CategoryDTO, 'isActive'> & { isActive: number })[]).map((r) => ({ ...r, isActive: r.isActive === 1 }));
  }

  save(actor: SessionUser, raw: unknown): CategoryDTO {
    const p = categorySaveSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const v = p.data;
    const at = localDateTime(this.clock.now());
    const dup = this.db.prepare('SELECT id FROM categories WHERE name = ? AND id <> ?').get(v.name, v.id ?? 0);
    if (dup) throw new ConflictError('اسم التصنيف مستخدم بالفعل.');
    let id = v.id;
    if (id) {
      if (!this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id)) throw new NotFoundError('التصنيف غير موجود.');
      this.db.prepare('UPDATE categories SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(v.name, v.description ?? null, at, id);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'CATEGORY_UPDATED', entity: 'category', entityId: id, details: `تعديل التصنيف ${v.name}` });
    } else {
      const next = (this.db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM categories').get() as { n: number }).n;
      id = Number(this.db.prepare('INSERT INTO categories (name, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(v.name, v.description ?? null, next, at, at).lastInsertRowid);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'CATEGORY_CREATED', entity: 'category', entityId: id, details: `إضافة التصنيف ${v.name}` });
    }
    return this.list().find((c) => c.id === id)!;
  }

  setActive(actor: SessionUser, raw: unknown): void {
    const p = categorySetActiveSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const c = this.db.prepare('SELECT name FROM categories WHERE id = ?').get(p.data.id) as { name: string } | undefined;
    if (!c) throw new NotFoundError('التصنيف غير موجود.');
    this.db.prepare('UPDATE categories SET is_active = ?, updated_at = ? WHERE id = ?').run(p.data.isActive ? 1 : 0, localDateTime(this.clock.now()), p.data.id);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'CATEGORY_UPDATED', entity: 'category', entityId: p.data.id, details: `${p.data.isActive ? 'تفعيل' : 'تعطيل'} التصنيف ${c.name}` });
  }
}
