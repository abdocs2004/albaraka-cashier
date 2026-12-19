import type { PermissionCode, RoleCode } from './permissions';
import type { MovementType, PaymentMethod, ProductUnit, SaleStatus, StockStatus } from './labels';

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; details?: Record<string, string> } };

// Money = integer piasters. Quantities = integer milli-units (1.5 kg = 1500).

export interface SessionUser {
  id: number; username: string; fullName: string; role: RoleCode; roleNameAr: string; permissions: PermissionCode[];
}
export interface PublicInfo { shopName: string; firstRun: boolean; version: string }
export interface UserRow {
  id: number; username: string; fullName: string; phone: string | null; role: RoleCode; roleNameAr: string;
  isActive: boolean; createdAt: string; lastLoginAt: string | null;
}
export interface AppStats { products: number; customers: number; invoices: number; schemaVersion: number }

export interface CategoryDTO { id: number; name: string; description: string | null; sortOrder: number; isActive: boolean; productCount: number }
export interface ProductDTO {
  id: number; name: string; sku: string; barcode: string | null; categoryId: number; categoryName: string; unit: ProductUnit;
  costPrice: number | null; sellingPrice: number; stockMilli: number; minStockMilli: number; isActive: boolean;
  imagePath: string | null; description: string | null;
}
export interface InventoryRow {
  id: number; name: string; sku: string; categoryName: string; unit: ProductUnit; stockMilli: number; minStockMilli: number;
  costPrice: number; sellingPrice: number; stockValue: number; status: StockStatus; isActive: boolean;
}
export interface InventoryList { rows: InventoryRow[]; totalValue: number; lowCount: number; outCount: number }
export interface MovementDTO {
  id: number; createdAt: string; productId: number; productName: string; type: MovementType; changeMilli: number;
  previousMilli: number; newMilli: number; reason: string | null; userName: string | null;
}
export interface Page<T> { rows: T[]; total: number }

export interface CustomerDTO {
  id: number; name: string; phone: string | null; address: string | null; notes: string | null; isActive: boolean;
  orders: number; totalSpent: number; lastPurchase: string | null;
}
export interface CustomerDetail extends CustomerDTO { recent: SaleListRow[] }

export interface PosConfig {
  shopName: string; taxEnabled: boolean; taxRateBp: number; allowCashierDiscount: boolean; cashierMaxDiscountPercent: number;
  requireCustomer: boolean; allowNegativeStock: boolean; defaultPayment: 'CASH' | 'CARD' | 'TRANSFER'; receiptWidthMm: 58 | 80;
  canDiscount: boolean; // true if THIS user may apply discounts (admin, or cashier when allowed)
  maxDiscountPercent: number; // 100 for admins
}

export interface SaleListRow {
  id: number; invoiceNo: string; soldAt: string; cashier: string; customer: string | null; total: number; method: PaymentMethod; status: SaleStatus;
}
export interface SaleItemDTO {
  id: number; productId: number; productName: string; unit: string; quantityMilli: number; unitPrice: number; costPrice: number | null;
  lineTotal: number; discountAmount: number; returnedMilli: number;
}
export interface PaymentDTO { method: 'CASH' | 'CARD' | 'TRANSFER'; amount: number; tendered: number | null; changeGiven: number | null }
export interface ReturnDTO { id: number; createdAt: string; reason: string; refundTotal: number; userName: string; items: { productName: string; quantityMilli: number; refundAmount: number }[] }
export interface SaleDetail {
  id: number; invoiceNo: string; soldAt: string; cashierId: number; cashier: string; customerId: number | null; customer: string | null;
  subtotal: number; discountType: 'NONE' | 'PERCENT' | 'FIXED'; discountValue: number; discountAmount: number; taxRateBp: number; taxAmount: number;
  total: number; method: PaymentMethod; status: SaleStatus; notes: string | null; cancelReason: string | null;
  items: SaleItemDTO[]; payments: PaymentDTO[]; returns: ReturnDTO[]; refunded: number;
}

export interface ShiftDTO {
  id: number; userId: number; userName: string; openedAt: string; closedAt: string | null; status: 'OPEN' | 'CLOSED'; openingCash: number;
  expectedCash: number | null; actualCash: number | null; difference: number | null; notes: string | null;
}
export interface ShiftSummary extends ShiftDTO {
  cashSales: number; cardSales: number; transferSales: number; totalSales: number; invoiceCount: number; cashExpenses: number; cashRefunds: number;
  expectedNow: number; // opening + cash sales - drawer expenses - cash refunds
}
export interface ExpenseDTO {
  id: number; categoryId: number; categoryName: string; description: string; amount: number; expenseDate: string; userName: string;
  notes: string | null; paidFromDrawer: boolean;
}
export interface ExpenseList { rows: ExpenseDTO[]; total: number }

export interface DashboardData {
  date: string;
  todaySales: number; todayOrders: number; todayRevenueNet: number; todayCogs: number; todayProfitGross: number; todayExpenses: number; todayNetProfit: number;
  lowStock: { id: number; name: string; stockMilli: number; minStockMilli: number; unit: ProductUnit; status: StockStatus }[];
  topProducts: { name: string; quantityMilli: number; revenue: number; unit: ProductUnit }[];
  payments: { method: PaymentMethod; count: number; total: number }[];
  recent: SaleListRow[];
  last7Days: { date: string; total: number }[];
}
export interface SeriesPoint { label: string; sales: number; orders: number; profit: number; expenses: number }
export interface AnalyticsData {
  dateFrom: string; dateTo: string;
  byDay: SeriesPoint[]; byWeek: SeriesPoint[]; byMonth: SeriesPoint[];
  byCategory: { name: string; total: number }[];
  topProducts: { name: string; quantityMilli: number; revenue: number }[];
  payments: { method: PaymentMethod; count: number; total: number }[];
  totals: { sales: number; orders: number; profit: number; expenses: number };
}

export interface FilterOptions { cashiers: { id: number; name: string }[]; customers: { id: number; name: string }[]; defaultDateFrom: string; defaultDateTo: string }
export interface ReportSummary {
  invoiceCount: number; grossSales: number; refunds: number; netSales: number; expenses: number; costOfGoodsSold: number; grossProfit: number; netProfit: number;
}
export interface ReportColumn { key: string; label: string; kind: 'text' | 'money' | 'qty' | 'int' }
export interface ReportTable {
  type: string; title: string; subtitle: string;
  summary: { label: string; value: number; kind: 'money' | 'int' }[];
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
}
export interface ExportResult { saved: boolean; filePath?: string }

export interface AppSettingsDTO {
  shopName: string; shopAddress: string; shopPhone: string; shopEmail: string; shopLogo: string | null; currency: string;
  taxEnabled: boolean; taxRatePercent: number; receiptWidthMm: 58 | 80; receiptHeader: string; receiptFooter: string;
  receiptShowLogo: boolean; receiptShowTax: boolean; receiptShowCustomer: boolean; defaultPayment: 'CASH' | 'CARD' | 'TRANSFER';
  allowCashierDiscount: boolean; cashierMaxDiscountPercent: number; allowNegativeStock: boolean; requireCustomer: boolean;
  lowStockDefault: number; sessionTimeoutMin: number; autoBackupEnabled: boolean; backupKeep: number; autoLaunch: boolean; printSilent: boolean;
}
export interface BackupInfo { name: string; sizeBytes: number; createdAt: string; kind: 'manual' | 'auto' | 'pre-restore' }
export interface BackupResult { saved: boolean; filePath?: string; sizeBytes?: number }
export interface RestoreResult { staged: boolean; restarting?: boolean }
export interface AuditRow { id: number; createdAt: string; userName: string | null; action: string; entity: string | null; entityId: string | null; details: string | null }

export interface ReceiptData {
  shopName: string; shopAddress: string; shopPhone: string; shopLogo: string | null; header: string; footer: string;
  invoiceNo: string; date: string; time: string; cashier: string; customer: string | null; status: SaleStatus;
  items: { name: string; qty: string; unitPrice: number; total: number }[];
  subtotal: number; discount: number; tax: number; taxRatePercent: number; total: number;
  paid: number; change: number; methodLabel: string; widthMm: 58 | 80; showTax: boolean; showCustomer: boolean; showLogo: boolean;
}
