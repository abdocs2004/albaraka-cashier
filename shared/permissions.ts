export const PERMISSION_DEFS = {
  'dashboard.view': 'عرض لوحة التحكم',
  'pos.use': 'استخدام نقطة البيع',
  'products.view': 'عرض المنتجات',
  'products.manage': 'إدارة المنتجات',
  'products.price': 'تغيير أسعار المنتجات',
  'categories.manage': 'إدارة التصنيفات',
  'inventory.view': 'عرض المخزون',
  'inventory.adjust': 'تعديل المخزون',
  'customers.view': 'عرض العملاء',
  'customers.manage': 'إدارة العملاء',
  'sales.view_own': 'عرض مبيعاتي',
  'sales.view_all': 'عرض كل المبيعات',
  'sales.refund': 'تنفيذ المرتجعات',
  'sales.cancel': 'إلغاء الفواتير',
  'discounts.apply': 'تطبيق الخصومات الكبيرة',
  'shifts.manage_own': 'فتح وإغلاق الوردية',
  'shifts.view_all': 'عرض كل الورديات',
  'expenses.manage': 'إدارة المصروفات',
  'employees.manage': 'إدارة الموظفين',
  'reports.view': 'عرض التقارير',
  'reports.export': 'تصدير التقارير',
  'settings.manage': 'إدارة الإعدادات',
  'backup.manage': 'النسخ الاحتياطي والاستعادة',
  'audit.view': 'عرض سجل النشاط',
} as const;

export type PermissionCode = keyof typeof PERMISSION_DEFS;
export type RoleCode = 'ADMIN' | 'CASHIER';

export const ROLE_NAMES_AR: Record<RoleCode, string> = { ADMIN: 'مدير', CASHIER: 'كاشير' };

const ALL = Object.keys(PERMISSION_DEFS) as PermissionCode[];

/** Default role -> permission matrix, seeded into role_permissions. */
export const ROLE_PERMISSIONS: Record<RoleCode, PermissionCode[]> = {
  ADMIN: ALL,
  CASHIER: ['pos.use', 'products.view', 'customers.view', 'sales.view_own', 'shifts.manage_own'],
};
