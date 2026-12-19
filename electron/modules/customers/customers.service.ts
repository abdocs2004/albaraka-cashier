import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { ConflictError, NotFoundError, ValidationError } from '../../core/errors';
import { customerListSchema, customerSaveSchema, idSchema } from '../../../shared/schemas';
import type { CustomerDTO, CustomerDetail, SaleListRow, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';
const STATS = `(SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id AND s.status <> 'CANCELLED') AS orders,
  (SELECT COALESCE(SUM(s.total),0) FROM sales s WHERE s.customer_id = c.id AND s.status <> 'CANCELLED') AS totalSpent,
  (SELECT MAX(s.sold_at) FROM sales s WHERE s.customer_id = c.id AND s.status <> 'CANCELLED') AS lastPurchase`;

export class CustomersService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly clock: Clock) {}

  private map(r: Omit<CustomerDTO, 'isActive'> & { isActive: number }): CustomerDTO {
    return { ...r, isActive: r.isActive === 1 };
  }

  list(raw: unknown): CustomerDTO[] {
    const p = customerListSchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const s = p.data.search;
    return (this.db.prepare(
      `SELECT c.id, c.name, c.phone, c.address, c.notes, c.is_active AS isActive, ${STATS} FROM customers c
       ${s ? 'WHERE c.name LIKE @s OR c.phone LIKE @s' : ''} ORDER BY c.name`,
    ).all(s ? { s: `%${s}%` } : {}) as never[]).map((r) => this.map(r));
  }

  get(raw: unknown): CustomerDetail {
    const p = idSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const r = this.db.prepare(`SELECT c.id, c.name, c.phone, c.address, c.notes, c.is_active AS isActive, ${STATS} FROM customers c WHERE c.id = ?`).get(p.data.id);
    if (!r) throw new NotFoundError('العميل غير موجود.');
    const recent = this.db.prepare(
      `SELECT s.id, s.invoice_no AS invoiceNo, s.sold_at AS soldAt, u.full_name AS cashier, c.name AS customer, s.total, s.payment_method AS method, s.status
       FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id WHERE s.customer_id = ? ORDER BY s.sold_at DESC LIMIT 10`,
    ).all(p.data.id) as SaleListRow[];
    return { ...this.map(r as never), recent };
  }

  save(actor: SessionUser, raw: unknown): CustomerDTO {
    const p = customerSaveSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const v = p.data;
    if (v.phone && this.db.prepare('SELECT 1 FROM customers WHERE phone = ? AND id <> ?').get(v.phone, v.id ?? 0)) throw new ConflictError('رقم الهاتف مسجل لعميل آخر.');
    const at = localDateTime(this.clock.now());
    let id = v.id;
    if (id) {
      if (!this.db.prepare('SELECT 1 FROM customers WHERE id = ?').get(id)) throw new NotFoundError('العميل غير موجود.');
      this.db.prepare('UPDATE customers SET name=?, phone=?, address=?, notes=?, updated_at=? WHERE id=?').run(v.name, v.phone ?? null, v.address ?? null, v.notes ?? null, at, id);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'CUSTOMER_UPDATED', entity: 'customer', entityId: id, details: `تعديل العميل ${v.name}` });
    } else {
      id = Number(this.db.prepare('INSERT INTO customers (name, phone, address, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(v.name, v.phone ?? null, v.address ?? null, v.notes ?? null, at, at).lastInsertRowid);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'CUSTOMER_CREATED', entity: 'customer', entityId: id, details: `إضافة العميل ${v.name}` });
    }
    return this.list({}).find((c) => c.id === id)!;
  }
}
