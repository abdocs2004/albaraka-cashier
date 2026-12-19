import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from '../../core/errors';
import { closeShiftSchema, openShiftSchema, shiftIdSchema, shiftsListSchema } from '../../../shared/schemas';
import type { SessionUser, ShiftDTO, ShiftSummary } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';

const issue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';

interface Raw {
  id: number; userId: number; userName: string; openedAt: string; closedAt: string | null; status: 'OPEN' | 'CLOSED'; openingCash: number;
  expectedCash: number | null; actualCash: number | null; difference: number | null; notes: string | null;
}
const SELECT = `SELECT sh.id, sh.user_id AS userId, u.full_name AS userName, sh.opened_at AS openedAt, sh.closed_at AS closedAt, sh.status,
  sh.opening_cash AS openingCash, sh.expected_cash AS expectedCash, sh.actual_cash AS actualCash, sh.difference, sh.notes
  FROM shifts sh JOIN users u ON u.id = sh.user_id`;

export class ShiftsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly clock: Clock) {}

  private canSeeAll(a: SessionUser) { return a.permissions.includes('shifts.view_all'); }

  /** Totals for a shift, computed from sales/payments/expenses/returns (single source of truth). */
  summary(shiftId: number): ShiftSummary {
    const sh = this.db.prepare(`${SELECT} WHERE sh.id = ?`).get(shiftId) as Raw | undefined;
    if (!sh) throw new NotFoundError('الوردية غير موجودة.');
    const pay = (m: string) => (this.db.prepare(
      `SELECT COALESCE(SUM(p.amount),0) v FROM payments p JOIN sales s ON s.id = p.sale_id WHERE s.shift_id = ? AND s.status <> 'CANCELLED' AND p.method = ?`,
    ).get(shiftId, m) as { v: number }).v;
    const tot = this.db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(total),0) t FROM sales WHERE shift_id = ? AND status <> 'CANCELLED'`).get(shiftId) as { c: number; t: number };
    const cashExpenses = (this.db.prepare('SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE shift_id = ? AND paid_from_drawer = 1').get(shiftId) as { v: number }).v;
    const cashRefunds = (this.db.prepare(
      `SELECT COALESCE(SUM(r.refund_total),0) v FROM returns r JOIN sales s ON s.id = r.sale_id WHERE s.shift_id = ? AND s.payment_method = 'CASH'`,
    ).get(shiftId) as { v: number }).v;
    const cashSales = pay('CASH');
    return {
      ...sh, cashSales, cardSales: pay('CARD'), transferSales: pay('TRANSFER'), totalSales: tot.t, invoiceCount: tot.c, cashExpenses, cashRefunds,
      expectedNow: sh.openingCash + cashSales - cashExpenses - cashRefunds,
    };
  }

  current(actor: SessionUser): ShiftSummary | null {
    const r = this.db.prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'OPEN'").get(actor.id) as { id: number } | undefined;
    return r ? this.summary(r.id) : null;
  }

  open(actor: SessionUser, raw: unknown): ShiftSummary {
    const p = openShiftSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    if (this.current(actor)) throw new BusinessRuleError('لديك وردية مفتوحة بالفعل.');
    const at = localDateTime(this.clock.now());
    const id = Number(this.db.prepare("INSERT INTO shifts (user_id, opened_at, opening_cash, status) VALUES (?, ?, ?, 'OPEN')").run(actor.id, at, p.data.openingCash).lastInsertRowid);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'SHIFT_OPENED', entity: 'shift', entityId: id, details: `فتح الوردية - الرصيد الافتتاحي ${(p.data.openingCash / 100).toFixed(2)} جنيه` });
    return this.summary(id);
  }

  close(actor: SessionUser, raw: unknown): ShiftSummary {
    const p = closeShiftSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const sh = this.db.prepare('SELECT user_id AS userId, status FROM shifts WHERE id = ?').get(p.data.shiftId) as { userId: number; status: string } | undefined;
    if (!sh) throw new NotFoundError('الوردية غير موجودة.');
    if (sh.userId !== actor.id && !this.canSeeAll(actor)) throw new ForbiddenError();
    if (sh.status !== 'OPEN') throw new BusinessRuleError('الوردية مغلقة بالفعل.');
    const s = this.summary(p.data.shiftId);
    const diff = p.data.actualCash - s.expectedNow;
    this.db.prepare("UPDATE shifts SET closed_at = ?, expected_cash = ?, actual_cash = ?, difference = ?, notes = ?, status = 'CLOSED' WHERE id = ?")
      .run(localDateTime(this.clock.now()), s.expectedNow, p.data.actualCash, diff, p.data.notes ?? null, p.data.shiftId);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'SHIFT_CLOSED', entity: 'shift', entityId: p.data.shiftId,
      details: `إغلاق الوردية - المتوقع ${(s.expectedNow / 100).toFixed(2)} والفعلي ${(p.data.actualCash / 100).toFixed(2)} والفرق ${(diff / 100).toFixed(2)} جنيه` });
    return this.summary(p.data.shiftId);
  }

  list(actor: SessionUser, raw: unknown): ShiftDTO[] {
    const p = shiftsListSchema.safeParse(raw ?? {});
    if (!p.success) throw new ValidationError(issue(p.error));
    const f = p.data;
    const where = ['1=1'];
    const params: Record<string, string | number> = { limit: f.limit };
    const uid = this.canSeeAll(actor) ? f.userId : actor.id;
    if (uid) { where.push('sh.user_id = @uid'); params.uid = uid; }
    if (f.dateFrom) { where.push('substr(sh.opened_at,1,10) >= @from'); params.from = f.dateFrom; }
    if (f.dateTo) { where.push('substr(sh.opened_at,1,10) <= @to'); params.to = f.dateTo; }
    return this.db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY sh.id DESC LIMIT @limit`).all(params) as ShiftDTO[];
  }

  get(actor: SessionUser, raw: unknown): ShiftSummary {
    const p = shiftIdSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(issue(p.error));
    const s = this.summary(p.data.shiftId);
    if (s.userId !== actor.id && !this.canSeeAll(actor)) throw new ForbiddenError();
    return s;
  }
}
