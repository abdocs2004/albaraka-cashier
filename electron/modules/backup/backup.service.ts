import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from '../../database/connection';
import { migrations } from '../../database/migrations';
import type { Clock } from '../../core/clock';
import { localDate } from '../../core/clock';
import { BusinessRuleError, ValidationError } from '../../core/errors';
import type { Logger } from '../../core/logger';
import type { BackupInfo, BackupResult, RestoreResult, SessionUser } from '../../../shared/types';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';

export const MANUAL_PREFIX = 'AlBarakaPOS_Backup_';
export const AUTO_PREFIX = 'AlBarakaPOS_AutoBackup_';
export const PRE_RESTORE_PREFIX = 'AlBarakaPOS_PreRestore_';
export const PENDING_RESTORE = 'restore-pending.db';

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${localDate(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const REQUIRED_TABLES = ['users', 'roles', 'products', 'sales', 'sale_items', 'settings', 'schema_migrations'];

export interface BackupPaths { dbPath: string; backupsDir: string }

/** Verifies a SQLite file is a healthy AlBarakaPOS database (works on a temp copy so the source is never touched). */
export function verifyDatabaseFile(file: string): void {
  if (!fs.existsSync(file) || fs.statSync(file).size < 1024) throw new ValidationError('الملف غير موجود أو فارغ.');
  const header = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, header, 0, 16, 0); } finally { fs.closeSync(fd); }
  if (header.toString('utf8', 0, 15) !== 'SQLite format 3') throw new ValidationError('الملف ليس قاعدة بيانات صالحة.');
  const tmp = path.join(os.tmpdir(), `albaraka-verify-${process.pid}-${Date.now()}.db`);
  fs.copyFileSync(file, tmp);
  let db: Database.Database | null = null;
  try {
    db = new Database(tmp, { fileMustExist: true });
    const check = db.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new ValidationError('ملف النسخة الاحتياطية تالف.');
    const names = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
    for (const t of REQUIRED_TABLES) if (!names.has(t)) throw new ValidationError('الملف ليس نسخة احتياطية لهذا النظام.');
    const v = (db.prepare('SELECT COALESCE(MAX(version),0) v FROM schema_migrations').get() as { v: number }).v;
    const latest = Math.max(...migrations.map((m) => m.version));
    if (v > latest) throw new ValidationError('النسخة الاحتياطية أحدث من إصدار البرنامج الحالي.');
  } catch (e) {
    if (e instanceof ValidationError) throw e;
    throw new ValidationError('تعذر قراءة ملف النسخة الاحتياطية.');
  } finally {
    db?.close();
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(tmp + ext, { force: true });
  }
}

/** Run at startup BEFORE the database is opened: swaps in a staged restore file. */
export function applyPendingRestore(dbPath: string): boolean {
  const pending = path.join(path.dirname(dbPath), PENDING_RESTORE);
  if (!fs.existsSync(pending)) return false;
  verifyDatabaseFile(pending);
  for (const ext of ['', '-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
  fs.renameSync(pending, dbPath);
  return true;
}

export class BackupService {
  constructor(
    private readonly db: Db, private readonly paths: BackupPaths, private readonly audit: AuditService,
    private readonly settings: SettingsService, private readonly clock: Clock, private readonly logger: Logger,
  ) {}

  private uniquePath(dir: string, prefix: string): string {
    fs.mkdirSync(dir, { recursive: true });
    const base = `${prefix}${stamp(this.clock.now())}`;
    let candidate = path.join(dir, `${base}.db`);
    for (let n = 2; fs.existsSync(candidate); n++) candidate = path.join(dir, `${base}_${n}.db`); // never overwrite an existing backup
    return candidate;
  }

  private async write(dir: string, prefix: string): Promise<{ filePath: string; sizeBytes: number }> {
    const dest = this.uniquePath(dir, prefix);
    try {
      await this.db.backup(dest); // consistent online copy, safe while the app is running
      verifyDatabaseFile(dest);
    } catch (e) {
      fs.rmSync(dest, { force: true });
      this.logger.error('backup failed', e);
      if (e instanceof ValidationError) throw new BusinessRuleError('فشل التحقق من النسخة الاحتياطية.');
      throw new BusinessRuleError('تعذر إنشاء النسخة الاحتياطية. تأكد من توفر مساحة كافية ومن صلاحية الكتابة في المجلد.');
    }
    return { filePath: dest, sizeBytes: fs.statSync(dest).size };
  }

  async create(actor: SessionUser, destDir?: string): Promise<BackupResult> {
    const r = await this.write(destDir ?? this.paths.backupsDir, MANUAL_PREFIX);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'BACKUP_CREATED', entity: 'backup', details: `نسخة احتياطية: ${path.basename(r.filePath)}` });
    return { saved: true, ...r };
  }

  list(): BackupInfo[] {
    if (!fs.existsSync(this.paths.backupsDir)) return [];
    return fs.readdirSync(this.paths.backupsDir).filter((n) => n.endsWith('.db') && n.startsWith('AlBarakaPOS_')).map((name) => {
      const st = fs.statSync(path.join(this.paths.backupsDir, name));
      const kind: BackupInfo['kind'] = name.startsWith(AUTO_PREFIX) ? 'auto' : name.startsWith(PRE_RESTORE_PREFIX) ? 'pre-restore' : 'manual';
      return { name, sizeBytes: st.size, createdAt: st.mtime.toISOString(), kind };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
  }

  pathFor(name: string): string {
    if (path.basename(name) !== name || !name.endsWith('.db')) throw new ValidationError('اسم الملف غير صحيح.');
    return path.join(this.paths.backupsDir, name);
  }

  /**
   * Stages a restore: verifies the file, takes a safety backup of the CURRENT data, then queues the swap.
   * The swap happens at next startup (applyPendingRestore) so the live database is never overwritten in place.
   */
  async stageRestore(actor: SessionUser, file: string): Promise<RestoreResult> {
    verifyDatabaseFile(file);
    await this.write(this.paths.backupsDir, PRE_RESTORE_PREFIX);
    const pending = path.join(path.dirname(this.paths.dbPath), PENDING_RESTORE);
    fs.copyFileSync(file, pending);
    this.audit.log({ userId: actor.id, username: actor.username, action: 'BACKUP_RESTORED', entity: 'backup', details: `طلب استعادة النسخة ${path.basename(file)} (تم أخذ نسخة أمان قبل الاستعادة)` });
    return { staged: true };
  }

  /** Safety copy taken right before destructive maintenance (kept like a pre-restore backup, never auto-pruned). */
  async safetyCopy(): Promise<string> {
    return (await this.write(this.paths.backupsDir, PRE_RESTORE_PREFIX)).filePath;
  }

  /** Daily automatic backup, only when enabled. Prunes only AUTO backups beyond the retention count. */
  async runAutoIfDue(): Promise<string | null> {
    const cfg = this.settings.get();
    if (!cfg.autoBackupEnabled) return null;
    const today = localDate(this.clock.now());
    if (this.list().some((b) => b.kind === 'auto' && b.name.startsWith(`${AUTO_PREFIX}${today}`))) return null;
    const r = await this.write(this.paths.backupsDir, AUTO_PREFIX);
    const autos = this.list().filter((b) => b.kind === 'auto').sort((a, b) => b.name.localeCompare(a.name));
    for (const old of autos.slice(cfg.backupKeep)) {
      fs.rmSync(path.join(this.paths.backupsDir, old.name), { force: true });
      this.logger.info('auto-backup pruned', { name: old.name });
    }
    this.audit.log({ userId: null, username: 'system', action: 'BACKUP_CREATED', entity: 'backup', details: `نسخة احتياطية تلقائية: ${path.basename(r.filePath)}` });
    return r.filePath;
  }
}
