import bcrypt from 'bcryptjs';
import type { Db } from '../../database/connection';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { UnauthenticatedError, ValidationError } from '../../core/errors';
import { resetDemoSchema } from '../../../shared/schemas';
import type { SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { BackupService } from '../backup/backup.service';
import { UsersRepository } from '../users/users.repository';

export interface ResetResult { backupFile: string; removed: { products: number; sales: number; customers: number } }

/** Wipes the demo business data so the shop can start with its real products. Users, categories and settings are kept. */
export class SystemService {
  constructor(private readonly db: Db, private readonly users: UsersRepository, private readonly backup: BackupService, private readonly audit: AuditService, private readonly clock: Clock) {}

  async resetDemoData(actor: SessionUser, raw: unknown): Promise<ResetResult> {
    const p = resetDemoSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(p.error.issues[0]?.message ?? 'بيانات غير صحيحة.');
    const me = this.users.findById(actor.id);
    if (!me || !(await bcrypt.compare(p.data.password, me.passwordHash))) throw new UnauthenticatedError('كلمة المرور غير صحيحة.');
    const backupFile = await this.backup.safetyCopy(); // always keep a way back
    const count = (t: string) => (this.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;
    const removed = { products: count('products'), sales: count('sales'), customers: count('customers') };
    this.db.transaction(() => {
      for (const t of ['return_items', 'returns', 'payments', 'sale_items', 'sales', 'invoice_counters', 'inventory_movements', 'expenses', 'shifts', 'products', 'customers', 'audit_logs']) {
        this.db.prepare(`DELETE FROM ${t}`).run();
      }
      this.audit.log({ userId: actor.id, username: actor.username, action: 'DATA_RESET', entity: 'system', details: `حذف البيانات التجريبية (${removed.products} منتج، ${removed.sales} فاتورة، ${removed.customers} عميل) - نسخة الأمان: ${backupFile.split(/[\\/]/).pop()}` });
    })();
    void localDateTime(this.clock.now());
    return { backupFile, removed };
  }
}
