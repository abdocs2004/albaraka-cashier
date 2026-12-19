import bcrypt from 'bcryptjs';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../../core/errors';
import { createUserSchema, resetPasswordSchema, setActiveSchema, updateUserSchema } from '../../../shared/schemas';
import type { SessionUser, UserRow } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { SessionManager } from '../auth/session';
import { UsersRepository } from './users.repository';

const firstIssue = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? 'بيانات غير صحيحة.';

/** Callers must already have been authorised (employees.manage) by the IPC layer. */
export class UsersService {
  constructor(
    private readonly repo: UsersRepository,
    private readonly sessions: SessionManager,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly bcryptRounds = 10,
  ) {}

  list(): UserRow[] {
    return this.repo.list();
  }

  async create(actor: SessionUser, raw: unknown): Promise<UserRow> {
    const p = createUserSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(firstIssue(p.error));
    const v = p.data;
    if (this.repo.findByUsername(v.username)) throw new ConflictError('اسم المستخدم مستخدم بالفعل.');
    const id = this.repo.insert({
      username: v.username, passwordHash: await bcrypt.hash(v.password, this.bcryptRounds), fullName: v.fullName,
      phone: v.phone ?? null, role: v.role, at: localDateTime(this.clock.now()),
    });
    this.audit.log({ userId: actor.id, username: actor.username, action: 'USER_CREATED', entity: 'user', entityId: id, details: `إضافة الموظف ${v.fullName} (${v.username}) بدور ${v.role}` });
    return this.repo.list().find((u) => u.id === id)!;
  }

  update(actor: SessionUser, raw: unknown): UserRow {
    const p = updateUserSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(firstIssue(p.error));
    const target = this.repo.findById(p.data.userId);
    if (!target) throw new NotFoundError('الموظف غير موجود.');
    const roleChanged = target.role !== p.data.role;
    if (roleChanged) {
      if (target.id === actor.id) throw new BusinessRuleError('لا يمكنك تغيير دورك بنفسك.');
      if (target.role === 'ADMIN' && target.isActive && this.repo.countActiveAdmins() <= 1) throw new BusinessRuleError('لا يمكن تغيير دور آخر مدير في النظام.');
    }
    this.repo.update(target.id, { fullName: p.data.fullName, phone: p.data.phone ?? null, role: p.data.role, at: localDateTime(this.clock.now()) });
    this.audit.log({ userId: actor.id, username: actor.username, action: 'USER_UPDATED', entity: 'user', entityId: target.id, details: `تعديل بيانات الموظف ${p.data.fullName}` });
    if (roleChanged) {
      this.sessions.destroyForUser(target.id);
      this.audit.log({ userId: actor.id, username: actor.username, action: 'ROLE_CHANGED', entity: 'user', entityId: target.id, details: `تغيير دور ${p.data.fullName} من ${target.role} إلى ${p.data.role}` });
    }
    return this.repo.list().find((u) => u.id === target.id)!;
  }

  setActive(actor: SessionUser, raw: unknown): void {
    const p = setActiveSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(firstIssue(p.error));
    const target = this.repo.findById(p.data.userId);
    if (!target) throw new NotFoundError('الموظف غير موجود.');
    if (!p.data.isActive) {
      if (target.id === actor.id) throw new BusinessRuleError('لا يمكنك تعطيل حسابك الحالي.');
      if (target.role === 'ADMIN' && target.isActive && this.repo.countActiveAdmins() <= 1) {
        throw new BusinessRuleError('لا يمكن تعطيل آخر مدير في النظام.');
      }
    }
    this.repo.setActive(target.id, p.data.isActive, localDateTime(this.clock.now()));
    if (!p.data.isActive) this.sessions.destroyForUser(target.id);
    this.audit.log({
      userId: actor.id, username: actor.username, action: p.data.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entity: 'user', entityId: target.id, details: `${p.data.isActive ? 'تفعيل' : 'تعطيل'} الموظف ${target.fullName}`,
    });
  }

  async resetPassword(actor: SessionUser, raw: unknown): Promise<void> {
    const p = resetPasswordSchema.safeParse(raw);
    if (!p.success) throw new ValidationError(firstIssue(p.error));
    const target = this.repo.findById(p.data.userId);
    if (!target) throw new NotFoundError('الموظف غير موجود.');
    this.repo.setPassword(target.id, await bcrypt.hash(p.data.newPassword, this.bcryptRounds), localDateTime(this.clock.now()));
    this.sessions.destroyForUser(target.id);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'PASSWORD_RESET', entity: 'user', entityId: target.id, details: `إعادة تعيين كلمة مرور ${target.fullName}` });
  }
}
