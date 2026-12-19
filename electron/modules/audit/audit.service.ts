import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import type { AuditAction } from '../../../shared/audit';
import type { AuditRow, Page } from '../../../shared/types';

export interface AuditEntry {
  userId: number | null;
  username: string | null;
  action: AuditAction;
  entity?: string;
  entityId?: string | number;
  details?: string;
}

export interface AuditQuery {
  search?: string; dateFrom?: string; dateTo?: string; userId?: number; action?: string; limit: number; offset: number;
}

/** Append-only audit trail. Never pass passwords or hashes in `details`. */
export class AuditService {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  log(e: AuditEntry): void {
    this.db
      .prepare('INSERT INTO audit_logs (user_id, username, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(e.userId, e.username, e.action, e.entity ?? null, e.entityId === undefined ? null : String(e.entityId), e.details ?? null, localDateTime(this.clock.now()));
  }

  list(q: AuditQuery): Page<AuditRow> {
    const where: string[] = ['1=1'];
    const p: Record<string, string | number> = {};
    if (q.dateFrom) { where.push('substr(a.created_at,1,10) >= @from'); p.from = q.dateFrom; }
    if (q.dateTo) { where.push('substr(a.created_at,1,10) <= @to'); p.to = q.dateTo; }
    if (q.userId) { where.push('a.user_id = @uid'); p.uid = q.userId; }
    if (q.action) { where.push('a.action = @action'); p.action = q.action; }
    if (q.search) { where.push('(a.details LIKE @s OR a.username LIKE @s OR u.full_name LIKE @s)'); p.s = `%${q.search}%`; }
    const w = where.join(' AND ');
    const total = (this.db.prepare(`SELECT COUNT(*) c FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id WHERE ${w}`).get(p) as { c: number }).c;
    const rows = this.db.prepare(
      `SELECT a.id, a.created_at AS createdAt, COALESCE(u.full_name, a.username) AS userName, a.action, a.entity, a.entity_id AS entityId, a.details
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id WHERE ${w} ORDER BY a.id DESC LIMIT @limit OFFSET @offset`,
    ).all({ ...p, limit: q.limit, offset: q.offset }) as AuditRow[];
    return { rows, total };
  }
}
