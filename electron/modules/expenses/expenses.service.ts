import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { BusinessRuleError, NotFoundError, ValidationError } from '../../core/errors';
import { expenseSaveSchema, expensesListSchema, idSchema } from '../../../shared/schemas';
import type { ExpenseDTO, ExpenseList, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';
const SELECT = `SELECT e.id, e.category_id AS categoryId, c.name AS categoryName, e.description, e.amount, e.expense_date AS expenseDate,
  u.full_name AS userName, e.notes, e.paid_from_drawer AS paidFromDrawer FROM expenses e
  JOIN expense_categories c ON c.id = e.category_id JOIN users u ON u.id = e.user_id`;

type Raw = Omit<ExpenseDTO, 'paidFromDrawer'> & { paidFromDrawer: number };
const map = (r: Raw): ExpenseDTO => ({ ...r, paidFromDrawer: r.paidFromDrawer === 1 });

export class ExpensesService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly clock: Clock) {}

  categories() {
    return this.db.prepare('SELECT id, name FROM expense_categories WHERE is_active = 1 ORDER BY id').all() as { id: number; name: string }[];
  }

  list(raw: unknown): ExpenseList {
    const p = expensesListSchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const f = p.data;
    const where = ['1=1'];
    const params: Record<string, string | number> = {};
    if (f.dateFrom) { where.push('e.expense_date >= @from'); params.from = f.dateFrom; }
    if (f.dateTo) { where.push('e.expense_date <= @to'); params.to = f.dateTo; }
    if (f.categoryId) { where.push('e.category_id = @cat'); params.cat = f.categoryId; }
    const rows = (this.db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY e.expense_date DESC, e.id DESC`).all(params) as Raw[]).map(map);
    return { rows, total: rows.reduce((a, r) => a + r.amount, 0) };
  }

  save(actor: SessionUser, raw: unknown): ExpenseDTO {
    const p = expenseSaveSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const v = p.data;
    if (!this.db.prepare('SELECT 1 FROM expense_categories WHERE id = ?').get(v.categoryId)) throw new ValidationError('تصنيف المصروف غير موجود.');
    const at = localDateTime(this.clock.now());
    let shiftId: number | null = null;
    if (v.paidFromDrawer) {
      const open = this.db.prepare("SELECT id FROM shifts WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1").get() as { id: number } | undefined;
      if (!open) throw new BusinessRuleError('لا توجد وردية مفتوحة لتسجيل مصروف من الدرج.');
      shiftId = open.id;
    }
    let id = v.id;
    if (id) {
      const old = this.db.prepare('SELECT shift_id AS shiftId FROM expenses WHERE id = ?').get(id) as { shiftId: number | null } | undefined;
      if (!old) throw new NotFoundError('المصروف غير موجود.');
      if (old.shiftId) {
        const sh = this.db.prepare('SELECT status FROM shifts WHERE id = ?').get(old.shiftId) as { status: string };
        if (sh.status === 'CLOSED') throw new BusinessRuleError('لا يمكن تعديل مصروف مرتبط بوردية مغلقة.');
      }
      this.db.prepare(
        'UPDATE expenses SET category_id=?, description=?, amount=?, expense_date=?, notes=?, paid_from_drawer=?, shift_id=?, updated_at=? WHERE id=?',
      ).run(v.categoryId, v.description, v.amount, v.expenseDate, v.notes ?? null, v.paidFromDrawer ? 1 : 0, shiftId, at, id);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'EXPENSE_UPDATED', entity: 'expense', entityId: id, details: `${v.description} - ${(v.amount / 100).toFixed(2)} جنيه` });
    } else {
      id = Number(this.db.prepare(
        `INSERT INTO expenses (category_id, description, amount, expense_date, user_id, shift_id, paid_from_drawer, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(v.categoryId, v.description, v.amount, v.expenseDate, actor.id, shiftId, v.paidFromDrawer ? 1 : 0, v.notes ?? null, at, at).lastInsertRowid);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'EXPENSE_CREATED', entity: 'expense', entityId: id, details: `${v.description} - ${(v.amount / 100).toFixed(2)} جنيه` });
    }
    return map(this.db.prepare(`${SELECT} WHERE e.id = ?`).get(id) as Raw);
  }

  delete(actor: SessionUser, raw: unknown): void {
    const p = idSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const e = this.db.prepare('SELECT description, amount, shift_id AS shiftId FROM expenses WHERE id = ?').get(p.data.id) as { description: string; amount: number; shiftId: number | null } | undefined;
    if (!e) throw new NotFoundError('المصروف غير موجود.');
    if (e.shiftId && (this.db.prepare('SELECT status FROM shifts WHERE id = ?').get(e.shiftId) as { status: string }).status === 'CLOSED') {
      throw new BusinessRuleError('لا يمكن حذف مصروف مرتبط بوردية مغلقة.');
    }
    this.db.prepare('DELETE FROM expenses WHERE id = ?').run(p.data.id);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'EXPENSE_DELETED', entity: 'expense', entityId: p.data.id, details: `حذف مصروف: ${e.description} - ${(e.amount / 100).toFixed(2)} جنيه` });
  }
}
