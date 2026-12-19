import type { Db } from '../../database/connection';
import type { PermissionCode, RoleCode } from '../../../shared/permissions';
import type { UserRow } from '../../../shared/types';

export interface UserRecord {
  id: number;
  username: string;
  passwordHash: string;
  fullName: string;
  phone: string | null;
  role: RoleCode;
  roleNameAr: string;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
}

interface RawUser {
  id: number; username: string; password_hash: string; full_name: string; phone: string | null; role: RoleCode;
  role_name: string; is_active: number; failed_attempts: number; locked_until: string | null;
  created_at: string; last_login_at: string | null;
}

const SELECT = `SELECT u.id, u.username, u.password_hash, u.full_name, u.phone, r.code AS role, r.name_ar AS role_name,
  u.is_active, u.failed_attempts, u.locked_until, u.created_at, u.last_login_at
  FROM users u JOIN roles r ON r.id = u.role_id`;

const toRecord = (r: RawUser): UserRecord => ({
  id: r.id, username: r.username, passwordHash: r.password_hash, fullName: r.full_name, phone: r.phone, role: r.role,
  roleNameAr: r.role_name, isActive: r.is_active === 1, failedAttempts: r.failed_attempts, lockedUntil: r.locked_until,
});

export class UsersRepository {
  constructor(private readonly db: Db) {}

  findByUsername(username: string): UserRecord | undefined {
    const r = this.db.prepare(`${SELECT} WHERE u.username = ?`).get(username) as RawUser | undefined;
    return r && toRecord(r);
  }

  findById(id: number): UserRecord | undefined {
    const r = this.db.prepare(`${SELECT} WHERE u.id = ?`).get(id) as RawUser | undefined;
    return r && toRecord(r);
  }

  list(): UserRow[] {
    const rows = this.db.prepare(`${SELECT} ORDER BY r.code, u.full_name`).all() as RawUser[];
    return rows.map((r) => ({
      id: r.id, username: r.username, fullName: r.full_name, phone: r.phone, role: r.role, roleNameAr: r.role_name,
      isActive: r.is_active === 1, createdAt: r.created_at, lastLoginAt: r.last_login_at,
    }));
  }

  permissionsForRole(role: RoleCode): PermissionCode[] {
    const rows = this.db
      .prepare(`SELECT p.code FROM permissions p JOIN role_permissions rp ON rp.permission_id = p.id JOIN roles r ON r.id = rp.role_id WHERE r.code = ? ORDER BY p.code`)
      .all(role) as { code: PermissionCode }[];
    return rows.map((r) => r.code);
  }

  insert(v: { username: string; passwordHash: string; fullName: string; phone: string | null; role: RoleCode; at: string }): number {
    const res = this.db
      .prepare(`INSERT INTO users (username, password_hash, full_name, phone, role_id, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, (SELECT id FROM roles WHERE code = ?), 1, ?, ?)`)
      .run(v.username, v.passwordHash, v.fullName, v.phone, v.role, v.at, v.at);
    return Number(res.lastInsertRowid);
  }

  update(id: number, v: { fullName: string; phone: string | null; role: RoleCode; at: string }): void {
    this.db.prepare('UPDATE users SET full_name = ?, phone = ?, role_id = (SELECT id FROM roles WHERE code = ?), updated_at = ? WHERE id = ?').run(v.fullName, v.phone, v.role, v.at, id);
  }

  setActive(id: number, active: boolean, at: string): void {
    this.db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(active ? 1 : 0, at, id);
  }

  setPassword(id: number, hash: string, at: string): void {
    this.db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(hash, at, id);
  }

  setFailedAttempts(id: number, attempts: number, lockedUntil: string | null): void {
    this.db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(attempts, lockedUntil, id);
  }

  recordLogin(id: number, at: string): void {
    this.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(at, id);
  }

  countActiveAdmins(): number {
    return (this.db.prepare(`SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'ADMIN' AND u.is_active = 1`).get() as { c: number }).c;
  }
}
