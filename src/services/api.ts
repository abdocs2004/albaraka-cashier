import { CHANNELS } from '../../shared/channels';
import type { ReportFilters, ReportType } from '../../shared/schemas';
import type {
  AnalyticsData, AppSettingsDTO, AppStats, AuditRow, BackupInfo, BackupResult, CategoryDTO, CustomerDTO, CustomerDetail, DashboardData, ExpenseDTO, ExpenseList,
  ExportResult, FilterOptions, InventoryList, IpcResult, MovementDTO, Page, PosConfig, ProductDTO, PublicInfo, ReportSummary, ReportTable, RestoreResult,
  SaleDetail, SaleListRow, SessionUser, ShiftDTO, ShiftSummary, UserRow,
} from '../../shared/types';

export class ApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly details?: Record<string, string>) {
    super(message);
  }
}

let onUnauthenticated: (() => void) | null = null;
export const setUnauthenticatedHandler = (fn: () => void) => { onUnauthenticated = fn; };

async function call<T>(channel: string, payload?: unknown): Promise<T> {
  let result: IpcResult<T>;
  try {
    result = (await window.api.invoke(channel, payload)) as IpcResult<T>;
  } catch {
    throw new ApiError('UNEXPECTED', 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.');
  }
  if (!result.ok) {
    if (result.error.code === 'UNAUTHENTICATED' && channel !== CHANNELS.authLogin && channel !== CHANNELS.authMe) onUnauthenticated?.();
    throw new ApiError(result.error.code, result.error.message, result.error.details);
  }
  return result.data;
}

type Json = Record<string, unknown>;
const C = CHANNELS;

/** Service layer: the UI never talks to IPC channels (or SQL) directly. */
export const api = {
  appInfo: () => call<PublicInfo>(C.appInfo),
  completeWelcome: () => call<void>(C.appCompleteWelcome),
  stats: () => call<AppStats>(C.appStats),
  login: (username: string, password: string) => call<SessionUser>(C.authLogin, { username, password }),
  logout: () => call<void>(C.authLogout),
  me: () => call<SessionUser | null>(C.authMe),
  changePassword: (currentPassword: string, newPassword: string) => call<void>(C.authChangePassword, { currentPassword, newPassword }),

  users: () => call<UserRow[]>(C.usersList),
  createUser: (v: Json) => call<UserRow>(C.usersCreate, v),
  updateUser: (v: Json) => call<UserRow>(C.usersUpdate, v),
  setUserActive: (userId: number, isActive: boolean) => call<void>(C.usersSetActive, { userId, isActive }),
  resetUserPassword: (userId: number, newPassword: string) => call<void>(C.usersResetPassword, { userId, newPassword }),

  categories: () => call<CategoryDTO[]>(C.categoriesList),
  saveCategory: (v: Json) => call<CategoryDTO>(C.categoriesSave, v),
  setCategoryActive: (id: number, isActive: boolean) => call<void>(C.categoriesSetActive, { id, isActive }),
  products: (q: Json = {}) => call<ProductDTO[]>(C.productsList, q),
  createProduct: (v: Json) => call<ProductDTO>(C.productsCreate, v),
  updateProduct: (v: Json) => call<ProductDTO>(C.productsUpdate, v),
  setProductActive: (id: number, isActive: boolean) => call<void>(C.productsSetActive, { id, isActive }),
  deleteProduct: (id: number) => call<void>(C.productsDelete, { id }),
  pickProductImage: () => call<string | null>(C.productsPickImage),

  inventory: (q: Json = {}) => call<InventoryList>(C.inventoryList, q),
  adjustStock: (v: Json) => call<{ previous: number; next: number }>(C.inventoryAdjust, v),
  movements: (q: Json = {}) => call<Page<MovementDTO>>(C.inventoryMovements, q),

  customers: (q: Json = {}) => call<CustomerDTO[]>(C.customersList, q),
  customer: (id: number) => call<CustomerDetail>(C.customersGet, { id }),
  saveCustomer: (v: Json) => call<CustomerDTO>(C.customersSave, v),

  posConfig: () => call<PosConfig>(C.posConfig),
  createSale: (v: Json) => call<SaleDetail>(C.salesCreate, v),
  sales: (q: Json = {}) => call<Page<SaleListRow>>(C.salesList, q),
  sale: (saleId: number) => call<SaleDetail>(C.salesGet, { saleId }),
  cancelSale: (saleId: number, reason: string) => call<SaleDetail>(C.salesCancel, { saleId, reason }),
  returnSale: (v: Json) => call<SaleDetail>(C.salesReturn, v),

  currentShift: () => call<ShiftSummary | null>(C.shiftsCurrent),
  openShift: (openingCash: number) => call<ShiftSummary>(C.shiftsOpen, { openingCash }),
  closeShift: (shiftId: number, actualCash: number, notes?: string) => call<ShiftSummary>(C.shiftsClose, { shiftId, actualCash, notes }),
  shifts: (q: Json = {}) => call<ShiftDTO[]>(C.shiftsList, q),
  shift: (shiftId: number) => call<ShiftSummary>(C.shiftsGet, { shiftId }),

  expenses: (q: Json = {}) => call<ExpenseList>(C.expensesList, q),
  expenseCategories: () => call<{ id: number; name: string }[]>(C.expenseCategories),
  saveExpense: (v: Json) => call<ExpenseDTO>(C.expensesSave, v),
  deleteExpense: (id: number) => call<void>(C.expensesDelete, { id }),

  dashboard: () => call<DashboardData>(C.dashboardGet),
  analytics: (q: Json) => call<AnalyticsData>(C.analyticsGet, q),
  reportFilterOptions: () => call<FilterOptions>(C.reportsFilterOptions),
  reportSummary: (f: ReportFilters) => call<ReportSummary>(C.reportsSummary, f),
  runReport: (type: ReportType, filters: ReportFilters) => call<ReportTable>(C.reportsRun, { type, filters }),
  exportCsv: (type: ReportType, filters: ReportFilters) => call<ExportResult>(C.reportsExportCsv, { type, filters }),
  exportExcel: (f: ReportFilters) => call<ExportResult>(C.reportsExportExcel, f),
  printReport: (type: ReportType, filters: ReportFilters) => call<{ printed: boolean; pdfPath?: string }>(C.printReport, { type, filters }),

  settings: () => call<AppSettingsDTO>(C.settingsGet),
  updateSettings: (v: Json) => call<AppSettingsDTO>(C.settingsUpdate, v),
  chooseLogo: () => call<AppSettingsDTO>(C.settingsChooseLogo),

  createBackup: (chooseFolder = false) => call<BackupResult>(C.backupCreate, { chooseFolder }),
  backups: () => call<BackupInfo[]>(C.backupList),
  restoreBackup: (fromList?: string) => call<RestoreResult>(C.backupRestore, fromList ? { fromList } : {}),
  audit: (q: Json = {}) => call<Page<AuditRow>>(C.auditList, q),

  resetDemoData: (password: string) => call<{ backupFile: string; removed: { products: number; sales: number; customers: number } }>(C.systemResetDemo, { password }),
  receiptHtml: (saleId: number) => call<{ html: string; widthMm: 58 | 80; invoiceNo: string }>(C.receiptHtml, { saleId }),
  printReceipt: (saleId: number) => call<{ printed: boolean; pdfPath?: string }>(C.printReceipt, { saleId }),
  shiftReportHtml: (shiftId: number) => call<string>(C.shiftReportHtml, { shiftId }),
  printShiftReport: (shiftId: number) => call<{ printed: boolean; pdfPath?: string }>(C.printShiftReport, { shiftId }),
};
