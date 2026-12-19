import { describe, expect, it } from 'vitest';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../electron/core/errors';
import { createTestApp, all, one } from './helpers';

async function adminApp() {
  const app = createTestApp();
  const admin = await app.container.auth.login({ username: 'admin', password: 'Admin@123' }, 1);
  return { ...app, admin };
}

describe('employee management', () => {
  it('lists employees with Arabic role names and no password data', async () => {
    const { container } = await adminApp();
    const users = container.users.list();
    expect(users).toHaveLength(3);
    expect(users.find((u) => u.username === 'admin')?.roleNameAr).toBe('مدير');
    expect(JSON.stringify(users)).not.toMatch(/hash|\$2[aby]\$/i);
  });

  it('creates an employee who can log in, with a hashed password', async () => {
    const { container, db, admin } = await adminApp();
    const row = await container.users.create(admin, { username: 'mona', fullName: 'منى حسن', phone: '01011112222', role: 'CASHIER', password: 'Mona12345' });
    expect(row).toMatchObject({ username: 'mona', role: 'CASHIER', isActive: true });
    const stored = one<{ password_hash: string }>(db, "SELECT password_hash FROM users WHERE username='mona'").password_hash;
    expect(stored).not.toContain('Mona12345');
    expect(stored).toMatch(/^\$2/);
    await expect(container.auth.login({ username: 'mona', password: 'Mona12345' }, 5)).resolves.toMatchObject({ fullName: 'منى حسن' });
  });

  it('rejects duplicate usernames (case-insensitive) and invalid input', async () => {
    const { container, admin } = await adminApp();
    await expect(container.users.create(admin, { username: 'ADMIN', fullName: 'x y', role: 'CASHIER', password: 'Abcdef123' })).rejects.toBeInstanceOf(ConflictError);
    await expect(container.users.create(admin, { username: 'ab', fullName: 'x y', role: 'CASHIER', password: 'Abcdef123' })).rejects.toBeInstanceOf(ValidationError);
    await expect(container.users.create(admin, { username: 'newuser', fullName: 'x y', role: 'ROOT', password: 'Abcdef123' })).rejects.toThrow('الدور غير صحيح');
    await expect(container.users.create(admin, { username: 'newuser', fullName: 'x y', role: 'CASHIER', password: 'weak' })).rejects.toThrow('8 أحرف');
  });

  it('deactivation blocks login and kills the live session; reactivation restores access', async () => {
    const { container, admin } = await adminApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    const id = container.users.list().find((u) => u.username === 'cashier')!.id;
    container.users.setActive(admin, { userId: id, isActive: false });
    expect(container.auth.currentUser(2)).toBeNull();
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2)).rejects.toThrow('معطّل');
    container.users.setActive(admin, { userId: id, isActive: true });
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2)).resolves.toBeTruthy();
  });

  it('protects against locking yourself or the last admin out', async () => {
    const { container, admin } = await adminApp();
    expect(() => container.users.setActive(admin, { userId: admin.id, isActive: false })).toThrow(BusinessRuleError);
    const second = await container.users.create(admin, { username: 'boss2', fullName: 'مدير ثان', role: 'ADMIN', password: 'Boss12345' });
    const asSecond = await container.auth.login({ username: 'boss2', password: 'Boss12345' }, 9);
    container.users.setActive(asSecond, { userId: admin.id, isActive: false }); // allowed: another admin remains
    expect(() => container.users.setActive(asSecond, { userId: second.id, isActive: false })).toThrow(BusinessRuleError);
    expect(() => container.users.setActive(admin, { userId: 9999, isActive: false })).toThrow(NotFoundError);
  });

  it('reset password invalidates the old password and the target\'s sessions', async () => {
    const { container, admin } = await adminApp();
    await container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2);
    const id = container.users.list().find((u) => u.username === 'cashier')!.id;
    await container.users.resetPassword(admin, { userId: id, newPassword: 'Fresh12345' });
    expect(container.auth.currentUser(2)).toBeNull();
    await expect(container.auth.login({ username: 'cashier', password: 'Cashier@123' }, 2)).rejects.toThrow();
    await expect(container.auth.login({ username: 'cashier', password: 'Fresh12345' }, 2)).resolves.toBeTruthy();
  });

  it('audits employee changes without leaking secrets', async () => {
    const { container, db, admin } = await adminApp();
    await container.users.create(admin, { username: 'tmp1', fullName: 'موظف مؤقت', role: 'CASHIER', password: 'Secret12345' });
    const logs = all<{ action: string; details: string }>(db, "SELECT action, details FROM audit_logs WHERE action = 'USER_CREATED'");
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain('Secret12345');
  });
});
