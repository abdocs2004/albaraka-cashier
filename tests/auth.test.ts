import { describe, expect, it } from 'vitest';
import { ForbiddenError, LockedError, UnauthenticatedError, ValidationError } from '../electron/core/errors';
import { LOCK_MINUTES, MAX_FAILED_ATTEMPTS } from '../electron/modules/auth/auth.service';
import { createTestApp, all, one } from './helpers';

const WIN = 1;

describe('login', () => {
  it('logs in the demo admin and cashier with their roles and permissions', async () => {
    const { container } = createTestApp();
    const admin = await container.auth.login({ username: 'admin', password: 'Admin@123' }, WIN);
    expect(admin.role).toBe('ADMIN');
    expect(admin.fullName).toBe('محمد علي');
    expect(admin.permissions).toContain('settings.manage');
    const cashier = await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    expect(cashier.role).toBe('CASHIER');
    expect(cashier.roleNameAr).toBe('كاشير');
    expect(cashier.permissions).toContain('pos.use');
    expect(cashier.permissions).not.toContain('reports.export');
  });

  it('username is case-insensitive, whitespace is trimmed', async () => {
    const { container } = createTestApp();
    await expect(container.auth.login({ username: '  ADMIN ', password: 'Admin@123' }, WIN)).resolves.toMatchObject({ username: 'admin' });
  });

  it('rejects wrong password and unknown user with the same generic message', async () => {
    const { container } = createTestApp();
    const a = await container.auth.login({ username: 'admin', password: 'nope' }, WIN).catch((e) => e);
    const b = await container.auth.login({ username: 'ghost', password: 'nope' }, WIN).catch((e) => e);
    expect(a).toBeInstanceOf(UnauthenticatedError);
    expect(b).toBeInstanceOf(UnauthenticatedError);
    expect(a.message).toBe(b.message);
  });

  it('validates required fields in Arabic', async () => {
    const { container } = createTestApp();
    await expect(container.auth.login({ username: '', password: 'x' }, WIN)).rejects.toThrow('اسم المستخدم مطلوب');
    await expect(container.auth.login({ username: 'admin', password: '' }, WIN)).rejects.toThrow('كلمة المرور مطلوبة');
    await expect(container.auth.login(null, WIN)).rejects.toBeInstanceOf(ValidationError);
  });

  it('deactivated employees cannot log in (even with the right password)', async () => {
    const { container, db } = createTestApp();
    db.prepare("UPDATE users SET is_active = 0 WHERE username = 'cashier'").run();
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, WIN)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('locks the account after repeated failures, then unlocks after the lock period', async () => {
    const { container, clock } = createTestApp();
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) {
      await expect(container.auth.login({ username: 'cashier', password: 'bad' }, WIN)).rejects.toBeInstanceOf(UnauthenticatedError);
    }
    await expect(container.auth.login({ username: 'cashier', password: 'bad' }, WIN)).rejects.toBeInstanceOf(LockedError);
    // correct password is refused while locked
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, WIN)).rejects.toBeInstanceOf(LockedError);
    clock.advanceMinutes(LOCK_MINUTES + 1);
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, WIN)).resolves.toMatchObject({ role: 'CASHIER' });
  });

  it('writes audit entries for login, failed login and logout, never a password', async () => {
    const { container, db } = createTestApp();
    await container.auth.login({ username: 'admin', password: 'wrongpass1' }, WIN).catch(() => undefined);
    await container.auth.login({ username: 'admin', password: 'Admin@123' }, WIN);
    container.auth.logout(WIN);
    const actions = all<{ action: string }>(db, "SELECT action FROM audit_logs WHERE created_at >= '2026-10-01 21:00:00' ORDER BY id").map((r) => r.action);
    expect(actions).toEqual(['LOGIN_FAILED', 'LOGIN', 'LOGOUT']);
    const dump = JSON.stringify(all(db, 'SELECT * FROM audit_logs'));
    expect(dump).not.toContain('Admin@123');
    expect(dump).not.toContain('wrongpass1');
  });
});

describe('sessions', () => {
  it('requires authentication before anything protected', () => {
    const { container } = createTestApp();
    expect(() => container.auth.authenticate(WIN)).toThrow(UnauthenticatedError);
    expect(container.auth.currentUser(WIN)).toBeNull();
  });

  it('logout destroys the session', async () => {
    const { container } = createTestApp();
    await container.auth.login({ username: 'admin', password: 'Admin@123' }, WIN);
    expect(container.auth.currentUser(WIN)?.username).toBe('admin');
    container.auth.logout(WIN);
    expect(container.auth.currentUser(WIN)).toBeNull();
    expect(() => container.auth.authenticate(WIN)).toThrow(UnauthenticatedError);
  });

  it('sessions are isolated per window', async () => {
    const { container } = createTestApp();
    await container.auth.login({ username: 'admin', password: 'Admin@123' }, 1);
    expect(container.auth.currentUser(2)).toBeNull();
  });

  it('expires after the idle timeout and slides while active', async () => {
    const { container, clock } = createTestApp();
    await container.auth.login({ username: 'admin', password: 'Admin@123' }, WIN);
    clock.advanceMinutes(20);
    expect(container.auth.currentUser(WIN)).not.toBeNull(); // activity resets the timer
    clock.advanceMinutes(20);
    expect(container.auth.currentUser(WIN)).not.toBeNull();
    clock.advanceMinutes(31);
    expect(container.auth.currentUser(WIN)).toBeNull();
  });

  it('deactivating a user ends their live session immediately', async () => {
    const { container, db } = createTestApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, WIN);
    db.prepare("UPDATE users SET is_active = 0 WHERE username = 'cashier'").run();
    expect(container.auth.currentUser(WIN)).toBeNull();
  });
});

describe('role-based authorization (enforced in the service layer)', () => {
  it('admin has every permission', async () => {
    const { container } = createTestApp();
    await container.auth.login({ username: 'admin', password: 'Admin@123' }, 1);
    for (const p of ['employees.manage', 'reports.export', 'settings.manage', 'backup.manage', 'sales.refund', 'products.price'] as const) {
      expect(() => container.auth.authorize(1, p)).not.toThrow();
    }
  });

  it('cashier can sell but cannot manage products, staff, settings, backups or reports', async () => {
    const { container } = createTestApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    for (const p of ['pos.use', 'products.view', 'sales.view_own', 'shifts.manage_own'] as const) {
      expect(() => container.auth.authorize(2, p)).not.toThrow();
    }
    for (const p of ['products.manage', 'products.price', 'employees.manage', 'settings.manage', 'backup.manage', 'reports.view', 'reports.export', 'sales.view_all', 'sales.refund', 'sales.cancel', 'audit.view', 'expenses.manage', 'discounts.apply'] as const) {
      expect(() => container.auth.authorize(2, p), p).toThrow(ForbiddenError);
    }
  });

  it('permissions are read from the database every time (role changes apply at once)', async () => {
    const { container, db } = createTestApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    expect(() => container.auth.authorize(2, 'reports.view')).toThrow(ForbiddenError);
    db.prepare(`INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r, permissions p WHERE r.code='CASHIER' AND p.code='reports.view'`).run();
    expect(() => container.auth.authorize(2, 'reports.view')).not.toThrow();
  });

  it('records denied attempts in the audit log', async () => {
    const { container, db } = createTestApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    try { container.auth.authorize(2, 'settings.manage'); } catch { /* expected */ }
    expect(one<{ c: number }>(db, "SELECT COUNT(*) c FROM audit_logs WHERE action = 'ACCESS_DENIED'").c).toBe(1);
  });
});

describe('changing your own password', () => {
  it('requires the current password and enforces the policy', async () => {
    const { container } = createTestApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    await expect(container.auth.changeOwnPassword(2, { currentPassword: 'wrong', newPassword: 'NewPass123' })).rejects.toThrow('كلمة المرور الحالية غير صحيحة');
    await expect(container.auth.changeOwnPassword(2, { currentPassword: 'Cashier@123', newPassword: 'short1' })).rejects.toThrow('8 أحرف');
    await expect(container.auth.changeOwnPassword(2, { currentPassword: 'Cashier@123', newPassword: 'onlyletters' })).rejects.toThrow('رقم');
    await container.auth.changeOwnPassword(2, { currentPassword: 'Cashier@123', newPassword: 'NewPass123' });
    container.auth.logout(2);
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2)).rejects.toBeInstanceOf(UnauthenticatedError);
    await expect(container.auth.login({ username: 'cashier', password: 'NewPass123' }, 2)).resolves.toBeTruthy();
  });
});
