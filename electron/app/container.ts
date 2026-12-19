import type { Db } from '../database/connection';
import { schemaVersion } from '../database/connection';
import { systemClock, type Clock } from '../core/clock';
import type { Logger } from '../core/logger';
import { AuditService } from '../modules/audit/audit.service';
import { AuthService } from '../modules/auth/auth.service';
import { SessionManager } from '../modules/auth/session';
import { BackupService, type BackupPaths } from '../modules/backup/backup.service';
import { CategoriesService } from '../modules/categories/categories.service';
import { CustomersService } from '../modules/customers/customers.service';
import { DashboardService } from '../modules/dashboard/dashboard.service';
import { ExpensesService } from '../modules/expenses/expenses.service';
import { InventoryService } from '../modules/inventory/inventory.service';
import { PrintingService } from '../modules/printing/printing.service';
import { ProductsService } from '../modules/products/products.service';
import { ExcelExportService } from '../modules/reports/excel/export.service';
import { ReportsRepository } from '../modules/reports/reports.repository';
import { ReportsService } from '../modules/reports/reports.service';
import { SalesService } from '../modules/sales/sales.service';
import { SettingsRepository } from '../modules/settings/settings.repository';
import { SettingsService } from '../modules/settings/settings.service';
import { ShiftsService } from '../modules/shifts/shifts.service';
import { SystemService } from '../modules/system/system.service';
import { UsersRepository } from '../modules/users/users.repository';
import { UsersService } from '../modules/users/users.service';

export interface Container {
  db: Db; clock: Clock; logger: Logger; appVersion: string; paths: BackupPaths;
  sessions: SessionManager; settings: SettingsService; audit: AuditService; auth: AuthService; users: UsersService;
  categories: CategoriesService; products: ProductsService; inventory: InventoryService; customers: CustomersService;
  sales: SalesService; shifts: ShiftsService; expenses: ExpensesService; dashboard: DashboardService;
  reports: ReportsService; excel: ExcelExportService; backup: BackupService; printing: PrintingService; system: SystemService;
  stats(): { products: number; customers: number; invoices: number; schemaVersion: number };
}

export interface ContainerOptions {
  db: Db; logger: Logger; clock?: Clock; appVersion?: string; bcryptRounds?: number; paths?: BackupPaths;
}

/** Composition root: the only place where modules are wired together. */
export function createContainer(o: ContainerOptions): Container {
  const clock = o.clock ?? systemClock;
  const rounds = o.bcryptRounds ?? 10;
  const paths = o.paths ?? { dbPath: ':memory:', backupsDir: '' };
  const settingsRepo = new SettingsRepository(o.db);
  const settings = new SettingsService(settingsRepo, clock);
  const sessions = new SessionManager(clock, () => settings.get().sessionTimeoutMin * 60_000);
  const audit = new AuditService(o.db, clock);
  const usersRepo = new UsersRepository(o.db);
  const reportsRepo = new ReportsRepository(o.db);
  const reports = new ReportsService(reportsRepo, clock, o.db);
  const sales = new SalesService(o.db, audit, settings, clock);
  const shifts = new ShiftsService(o.db, audit, clock);
  const backup = new BackupService(o.db, paths, audit, settings, clock, o.logger);
  return {
    db: o.db, clock, logger: o.logger, appVersion: o.appVersion ?? '0.1.0', paths, sessions, settings, audit,
    auth: new AuthService(usersRepo, sessions, audit, clock, o.logger, rounds),
    users: new UsersService(usersRepo, sessions, audit, clock, rounds),
    categories: new CategoriesService(o.db, audit, clock),
    products: new ProductsService(o.db, audit, settings, clock),
    inventory: new InventoryService(o.db, audit, clock),
    customers: new CustomersService(o.db, audit, clock),
    sales, shifts, expenses: new ExpensesService(o.db, audit, clock),
    dashboard: new DashboardService(o.db, clock),
    reports, excel: new ExcelExportService(reportsRepo, reports, settings, clock),
    backup,
    printing: new PrintingService(sales, shifts, settings, reports, clock),
    system: new SystemService(o.db, usersRepo, backup, audit, clock),
    stats: () => ({ ...reportsRepo.counts(), schemaVersion: schemaVersion(o.db) }),
  };
}
