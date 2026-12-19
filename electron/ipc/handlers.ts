import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CHANNELS } from '../../shared/channels';
import { auditListSchema, backupCreateSchema, backupRestoreSchema, reportFiltersSchema, settingsUpdateSchema } from '../../shared/schemas';
import type { AppStats, BackupResult, ExportResult, PublicInfo } from '../../shared/types';
import { ValidationError } from '../core/errors';
import { IpcRouter, type HandlerContext, type HandlerDef } from './router';

const anyPayload = z.unknown();
const U = (c: HandlerContext) => { if (!c.user) throw new Error('handler requires an authenticated user'); return c.user; };
const MAX_LOGO_BYTES = 400_000;

/** All IPC endpoints. `access` is enforced by the router in the main process, never by the UI. */
export function registerHandlers(router: IpcRouter): void {
  const defs: HandlerDef<any, any>[] = [
    // ---------------------------------------------------------------- app / auth
    { channel: CHANNELS.appInfo, access: 'public', schema: null, run: ({ container }): PublicInfo => {
      const s = container.settings.get();
      return { shopName: s.shopName, firstRun: !s.firstRunDone, version: container.appVersion };
    } },
    { channel: CHANNELS.appCompleteWelcome, access: 'public', schema: null, run: ({ container }) => { container.settings.completeWelcome(); } },
    { channel: CHANNELS.appStats, access: 'user', schema: null, run: ({ container }): AppStats => container.stats() },
    { channel: CHANNELS.authLogin, access: 'public', schema: anyPayload, run: ({ container, senderId }, i) => container.auth.login(i, senderId) },
    { channel: CHANNELS.authLogout, access: 'public', schema: null, run: ({ container, senderId }) => { container.auth.logout(senderId); } },
    { channel: CHANNELS.authMe, access: 'public', schema: null, run: ({ user }) => user },
    { channel: CHANNELS.authChangePassword, access: 'user', schema: anyPayload, run: ({ container, senderId }, i) => container.auth.changeOwnPassword(senderId, i) },

    // ---------------------------------------------------------------- employees
    { channel: CHANNELS.usersList, access: 'employees.manage', schema: null, run: ({ container }) => container.users.list() },
    { channel: CHANNELS.usersCreate, access: 'employees.manage', schema: anyPayload, run: (c, i) => c.container.users.create(U(c), i) },
    { channel: CHANNELS.usersUpdate, access: 'employees.manage', schema: anyPayload, run: (c, i) => c.container.users.update(U(c), i) },
    { channel: CHANNELS.usersSetActive, access: 'employees.manage', schema: anyPayload, run: (c, i) => { c.container.users.setActive(U(c), i); } },
    { channel: CHANNELS.usersResetPassword, access: 'employees.manage', schema: anyPayload, run: (c, i) => c.container.users.resetPassword(U(c), i) },

    // ---------------------------------------------------------------- catalog
    { channel: CHANNELS.categoriesList, access: 'products.view', schema: null, run: (c) => c.container.categories.list() },
    { channel: CHANNELS.categoriesSave, access: 'categories.manage', schema: anyPayload, run: (c, i) => c.container.categories.save(U(c), i) },
    { channel: CHANNELS.categoriesSetActive, access: 'categories.manage', schema: anyPayload, run: (c, i) => { c.container.categories.setActive(U(c), i); } },
    { channel: CHANNELS.productsList, access: 'products.view', schema: anyPayload, run: (c, i) => c.container.products.list(U(c), i) },
    { channel: CHANNELS.productsCreate, access: 'products.manage', schema: anyPayload, run: (c, i) => c.container.products.create(U(c), i) },
    { channel: CHANNELS.productsUpdate, access: 'products.manage', schema: anyPayload, run: (c, i) => c.container.products.update(U(c), i) },
    { channel: CHANNELS.productsSetActive, access: 'products.manage', schema: anyPayload, run: (c, i) => { c.container.products.setActive(U(c), i); } },
    { channel: CHANNELS.productsDelete, access: 'products.manage', schema: anyPayload, run: (c, i) => { c.container.products.delete(U(c), i); } },
    { channel: CHANNELS.productsPickImage, access: 'products.manage', schema: null, run: ({ ui }) => ui.pickImage({ title: 'اختر صورة المنتج', maxSize: 240 }) },

    // ---------------------------------------------------------------- inventory
    { channel: CHANNELS.inventoryList, access: 'inventory.view', schema: anyPayload, run: (c, i) => c.container.inventory.list(i) },
    { channel: CHANNELS.inventoryAdjust, access: 'inventory.adjust', schema: anyPayload, run: (c, i) => c.container.inventory.adjust(U(c), i, c.container.settings.get().allowNegativeStock) },
    { channel: CHANNELS.inventoryMovements, access: 'inventory.view', schema: anyPayload, run: (c, i) => c.container.inventory.movements(i) },

    // ---------------------------------------------------------------- customers
    { channel: CHANNELS.customersList, access: 'customers.view', schema: anyPayload, run: (c, i) => c.container.customers.list(i) },
    { channel: CHANNELS.customersGet, access: 'customers.view', schema: anyPayload, run: (c, i) => c.container.customers.get(i) },
    { channel: CHANNELS.customersSave, access: 'customers.manage', schema: anyPayload, run: (c, i) => c.container.customers.save(U(c), i) },

    // ---------------------------------------------------------------- POS / sales
    { channel: CHANNELS.posConfig, access: 'user', schema: null, run: (c) => c.container.settings.posConfig(U(c)) },
    { channel: CHANNELS.salesCreate, access: 'pos.use', schema: anyPayload, run: (c, i) => c.container.sales.create(U(c), i) },
    { channel: CHANNELS.salesList, access: 'user', schema: anyPayload, run: (c, i) => c.container.sales.list(U(c), i) },
    { channel: CHANNELS.salesGet, access: 'user', schema: anyPayload, run: (c, i) => c.container.sales.get(U(c), i) },
    { channel: CHANNELS.salesCancel, access: 'sales.cancel', schema: anyPayload, run: (c, i) => c.container.sales.cancel(U(c), i) },
    { channel: CHANNELS.salesReturn, access: 'sales.refund', schema: anyPayload, run: (c, i) => c.container.sales.returnItems(U(c), i) },

    // ---------------------------------------------------------------- shifts
    { channel: CHANNELS.shiftsCurrent, access: 'shifts.manage_own', schema: null, run: (c) => c.container.shifts.current(U(c)) },
    { channel: CHANNELS.shiftsOpen, access: 'shifts.manage_own', schema: anyPayload, run: (c, i) => c.container.shifts.open(U(c), i) },
    { channel: CHANNELS.shiftsClose, access: 'shifts.manage_own', schema: anyPayload, run: (c, i) => c.container.shifts.close(U(c), i) },
    { channel: CHANNELS.shiftsList, access: 'user', schema: anyPayload, run: (c, i) => c.container.shifts.list(U(c), i) },
    { channel: CHANNELS.shiftsGet, access: 'user', schema: anyPayload, run: (c, i) => c.container.shifts.get(U(c), i) },

    // ---------------------------------------------------------------- expenses
    { channel: CHANNELS.expensesList, access: 'expenses.manage', schema: anyPayload, run: (c, i) => c.container.expenses.list(i) },
    { channel: CHANNELS.expensesSave, access: 'expenses.manage', schema: anyPayload, run: (c, i) => c.container.expenses.save(U(c), i) },
    { channel: CHANNELS.expensesDelete, access: 'expenses.manage', schema: anyPayload, run: (c, i) => { c.container.expenses.delete(U(c), i); } },
    { channel: CHANNELS.expenseCategories, access: 'expenses.manage', schema: null, run: (c) => c.container.expenses.categories() },

    // ---------------------------------------------------------------- dashboard / reports
    { channel: CHANNELS.dashboardGet, access: 'dashboard.view', schema: null, run: (c) => c.container.dashboard.dashboard() },
    { channel: CHANNELS.analyticsGet, access: 'reports.view', schema: anyPayload, run: (c, i) => c.container.dashboard.analytics(i) },
    { channel: CHANNELS.reportsFilterOptions, access: 'reports.view', schema: null, run: (c) => c.container.reports.filterOptions() },
    { channel: CHANNELS.reportsSummary, access: 'reports.view', schema: reportFiltersSchema, run: (c, f) => c.container.reports.summary(f) },
    { channel: CHANNELS.reportsRun, access: 'reports.view', schema: anyPayload, run: (c, i) => c.container.reports.run(i) },
    {
      channel: CHANNELS.reportsExportCsv, access: 'reports.export', schema: anyPayload,
      run: async (c, i): Promise<ExportResult> => {
        const { csv, fileName } = c.container.reports.csv(i);
        const chosen = await c.ui.chooseSavePath({ defaultName: fileName, extension: 'csv', title: 'تصدير التقرير (CSV)' });
        if (!chosen) return { saved: false };
        const filePath = path.extname(chosen).toLowerCase() === '.csv' ? chosen : `${chosen}.csv`;
        fs.writeFileSync(filePath, csv, 'utf8');
        c.container.audit.log({ userId: U(c).id, username: U(c).username, action: 'REPORT_EXPORTED', entity: 'report', details: `تصدير تقرير CSV: ${fileName}` });
        return { saved: true, filePath };
      },
    },
    {
      channel: CHANNELS.reportsExportExcel, access: 'reports.export', schema: reportFiltersSchema,
      run: async ({ container, ui, user }, filters): Promise<ExportResult> => {
        const actor = user!;
        const chosen = await ui.chooseSavePath({ defaultName: container.excel.suggestedFileName(filters), extension: 'xlsx', title: 'تصدير التقرير إلى Excel' });
        if (!chosen) return { saved: false };
        const filePath = path.extname(chosen).toLowerCase() === '.xlsx' ? chosen : `${chosen}.xlsx`;
        await container.excel.exportToFile(filters, filePath);
        container.audit.log({ userId: actor.id, username: actor.username, action: 'REPORT_EXPORTED', entity: 'report', details: `تصدير تقرير Excel للفترة من ${filters.dateFrom} إلى ${filters.dateTo}` });
        return { saved: true, filePath };
      },
    },

    // ---------------------------------------------------------------- settings
    { channel: CHANNELS.settingsGet, access: 'settings.manage', schema: null, run: (c) => c.container.settings.dto() },
    {
      channel: CHANNELS.settingsUpdate, access: 'settings.manage', schema: settingsUpdateSchema,
      run: (c, u) => {
        const changed = c.container.settings.update(u);
        if (u.autoLaunch !== undefined) c.ui.setAutoLaunch(u.autoLaunch);
        c.container.audit.log({ userId: U(c).id, username: U(c).username, action: 'SETTINGS_CHANGED', entity: 'settings', details: `تعديل الإعدادات: ${changed.join('، ')}` });
        return c.container.settings.dto();
      },
    },
    {
      channel: CHANNELS.settingsChooseLogo, access: 'settings.manage', schema: null,
      run: async (c) => {
        const img = await c.ui.pickImage({ title: 'اختر شعار المحل', maxSize: 320 });
        if (!img) return c.container.settings.dto();
        if (img.length > MAX_LOGO_BYTES) throw new ValidationError('حجم الصورة كبير جداً.');
        c.container.settings.setLogo(img);
        c.container.audit.log({ userId: U(c).id, username: U(c).username, action: 'SETTINGS_CHANGED', entity: 'settings', details: 'تغيير شعار المحل' });
        return c.container.settings.dto();
      },
    },

    // ---------------------------------------------------------------- backup & audit
    {
      channel: CHANNELS.backupCreate, access: 'backup.manage', schema: backupCreateSchema,
      run: async (c, i): Promise<BackupResult> => {
        let dir: string | undefined;
        if (i.chooseFolder) {
          const chosen = await c.ui.chooseFolder('اختر مجلد حفظ النسخة الاحتياطية');
          if (!chosen) return { saved: false };
          dir = chosen;
        }
        return c.container.backup.create(U(c), dir);
      },
    },
    { channel: CHANNELS.backupList, access: 'backup.manage', schema: null, run: (c) => c.container.backup.list() },
    {
      channel: CHANNELS.backupRestore, access: 'backup.manage', schema: backupRestoreSchema,
      run: async (c, i) => {
        const file = i.fromList ? c.container.backup.pathFor(i.fromList) : await c.ui.chooseOpenFile({ title: 'اختر ملف النسخة الاحتياطية', extensions: ['db'] });
        if (!file) return { staged: false };
        const r = await c.container.backup.stageRestore(U(c), file);
        c.ui.restartApp();
        return { ...r, restarting: true };
      },
    },
    { channel: CHANNELS.auditList, access: 'audit.view', schema: anyPayload, run: (c, i) => c.container.audit.list(auditListSchema.parse(i ?? {})) },

    { channel: CHANNELS.systemResetDemo, access: 'settings.manage', schema: anyPayload, run: (c, i) => c.container.system.resetDemoData(U(c), i) },

    // ---------------------------------------------------------------- printing
    { channel: CHANNELS.receiptHtml, access: 'user', schema: anyPayload, run: (c, i) => c.container.printing.receiptHtml(U(c), i) },
    {
      channel: CHANNELS.printReceipt, access: 'user', schema: anyPayload,
      run: async (c, i) => {
        const r = c.container.printing.receiptHtml(U(c), i);
        return c.ui.printHtml(r.html, { widthMm: r.widthMm, silent: c.container.settings.get().printSilent });
      },
    },
    { channel: CHANNELS.shiftReportHtml, access: 'user', schema: anyPayload, run: (c, i) => c.container.printing.shiftReportHtml(U(c), i) },
    {
      channel: CHANNELS.printShiftReport, access: 'user', schema: anyPayload,
      run: (c, i) => c.ui.printHtml(c.container.printing.shiftReportHtml(U(c), i), { silent: false }),
    },
    { channel: CHANNELS.reportHtml, access: 'reports.view', schema: anyPayload, run: (c, i) => c.container.printing.reportHtml(i) },
    {
      channel: CHANNELS.printReport, access: 'reports.view', schema: anyPayload,
      run: (c, i) => {
        const t = c.container.reports.run(i);
        return c.ui.printHtml(c.container.printing.reportHtml(i), { silent: false, landscape: t.columns.length > 6 });
      },
    },
  ];
  for (const d of defs) router.register(d);
}
