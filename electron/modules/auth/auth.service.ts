import bcrypt from 'bcryptjs';
import type { Clock } from '../../core/clock';
import { localDateTime } from '../../core/clock';
import { ForbiddenError, LockedError, UnauthenticatedError, ValidationError } from '../../core/errors';
import type { Logger } from '../../core/logger';
import { changePasswordSchema, loginSchema } from '../../../shared/schemas';
import type { PermissionCode } from '../../../shared/permissions';
import type { SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { UsersRepository, type UserRecord } from '../users/users.repository';
import { SessionManager } from './session';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 5;
const BAD_CREDENTIALS = 'اسم المستخدم أو كلمة المرور غير صحيحة.';

export class AuthService {
  private dummyHash: string | null = null;

  constructor(
    private readonly users: UsersRepository,
    private readonly sessions: SessionManager,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly bcryptRounds = 10,
  ) {}

  private toSessionUser(u: UserRecord): SessionUser {
    return {
      id: u.id, username: u.username, fullName: u.fullName, role: u.role, roleNameAr: u.roleNameAr,
      permissions: this.users.permissionsForRole(u.role),
    };
  }

  async login(raw: unknown, senderId: number): Promise<SessionUser> {
    const parsed = loginSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'بيانات الدخول غير صحيحة.');
    const { username, password } = parsed.data;
    const user = this.users.findByUsername(username);
    const now = this.clock.now();

    if (!user) {
      // Equalise timing so unknown usernames are indistinguishable from wrong passwords.
      this.dummyHash ??= bcrypt.hashSync('dummy-password-for-timing', this.bcryptRounds);
      await bcrypt.compare(password, this.dummyHash);
      this.audit.log({ userId: null, username, action: 'LOGIN_FAILED', details: 'اسم مستخدم غير معروف' });
      throw new UnauthenticatedError(BAD_CREDENTIALS);
    }

    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > now.getTime()) {
      const mins = Math.ceil((new Date(user.lockedUntil).getTime() - now.getTime()) / 60000);
      throw new LockedError(`تم قفل الحساب مؤقتاً بسبب كثرة المحاولات الخاطئة. حاول مرة أخرى بعد ${mins} دقيقة.`);
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      const attempts = user.failedAttempts + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        this.users.setFailedAttempts(user.id, 0, new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString());
        this.audit.log({ userId: user.id, username: user.username, action: 'LOGIN_FAILED', details: 'تم قفل الحساب مؤقتاً' });
        throw new LockedError(`تم قفل الحساب لمدة ${LOCK_MINUTES} دقائق بسبب كثرة المحاولات الخاطئة.`);
      }
      this.users.setFailedAttempts(user.id, attempts, null);
      this.audit.log({ userId: user.id, username: user.username, action: 'LOGIN_FAILED', details: 'كلمة مرور خاطئة' });
      throw new UnauthenticatedError(BAD_CREDENTIALS);
    }

    if (!user.isActive) {
      this.audit.log({ userId: user.id, username: user.username, action: 'LOGIN_FAILED', details: 'حساب معطّل' });
      throw new ForbiddenError('هذا الحساب معطّل. يرجى مراجعة المدير.');
    }

    this.users.recordLogin(user.id, localDateTime(now));
    this.sessions.create(senderId, user);
    this.audit.log({ userId: user.id, username: user.username, action: 'LOGIN', entity: 'user', entityId: user.id, details: 'تسجيل دخول' });
    this.logger.info('login', { userId: user.id, username: user.username });
    return this.toSessionUser(user);
  }

  logout(senderId: number): void {
    const id = this.sessions.touch(senderId);
    if (id !== null) {
      const u = this.users.findById(id);
      this.audit.log({ userId: id, username: u?.username ?? null, action: 'LOGOUT', entity: 'user', entityId: id, details: 'تسجيل خروج' });
    }
    this.sessions.destroy(senderId);
  }

  /** Current user for this window, or null. Re-reads the DB so deactivation/role changes apply at once. */
  currentUser(senderId: number): SessionUser | null {
    const id = this.sessions.touch(senderId);
    if (id === null) return null;
    const u = this.users.findById(id);
    if (!u || !u.isActive) {
      this.sessions.destroy(senderId);
      return null;
    }
    return this.toSessionUser(u);
  }

  authenticate(senderId: number): SessionUser {
    const u = this.currentUser(senderId);
    if (!u) throw new UnauthenticatedError('انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.');
    return u;
  }

  /** Server-side authorization - the UI hiding a button is never the real check. */
  authorize(senderId: number, permission: PermissionCode): SessionUser {
    const u = this.authenticate(senderId);
    if (!u.permissions.includes(permission)) {
      this.audit.log({ userId: u.id, username: u.username, action: 'ACCESS_DENIED', details: `محاولة وصول غير مصرح بها: ${permission}` });
      throw new ForbiddenError();
    }
    return u;
  }

  async changeOwnPassword(senderId: number, raw: unknown): Promise<void> {
    const user = this.authenticate(senderId);
    const parsed = changePasswordSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'بيانات غير صحيحة.');
    const rec = this.users.findById(user.id)!;
    if (!(await bcrypt.compare(parsed.data.currentPassword, rec.passwordHash))) {
      throw new ValidationError('كلمة المرور الحالية غير صحيحة.', { currentPassword: 'كلمة المرور الحالية غير صحيحة.' });
    }
    this.users.setPassword(user.id, await bcrypt.hash(parsed.data.newPassword, this.bcryptRounds), localDateTime(this.clock.now()));
    this.audit.log({ userId: user.id, username: user.username, action: 'PASSWORD_CHANGED', entity: 'user', entityId: user.id, details: 'تغيير كلمة المرور' });
  }
}
