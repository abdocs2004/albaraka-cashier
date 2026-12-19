import { z } from 'zod';

const id = z.number({ invalid_type_error: 'قيمة غير صحيحة', required_error: 'حقل مطلوب' }).int('قيمة غير صحيحة').positive('قيمة غير صحيحة');
const money = z.number({ invalid_type_error: 'المبلغ غير صحيح', required_error: 'المبلغ مطلوب' }).int('المبلغ غير صحيح').min(0, 'المبلغ لا يمكن أن يكون سالباً');
const optText = (max: number) => z.string().trim().max(max, 'النص طويل جداً').optional().or(z.literal('').transform(() => undefined));
const isoDate = z.string({ required_error: 'التاريخ مطلوب' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ غير صحيحة');

const username = z
  .string({ required_error: 'اسم المستخدم مطلوب' })
  .trim()
  .min(3, 'اسم المستخدم يجب ألا يقل عن 3 أحرف')
  .max(30, 'اسم المستخدم طويل جداً')
  .regex(/^[A-Za-z0-9_.]+$/, 'اسم المستخدم يحتوي على حروف إنجليزية وأرقام فقط');

export const passwordRule = z
  .string({ required_error: 'كلمة المرور مطلوبة' })
  .min(8, 'كلمة المرور يجب ألا تقل عن 8 أحرف')
  .max(72, 'كلمة المرور طويلة جداً')
  .regex(/[A-Za-z]/, 'كلمة المرور يجب أن تحتوي على حرف إنجليزي')
  .regex(/[0-9]/, 'كلمة المرور يجب أن تحتوي على رقم');

const phone = z.string().trim().regex(/^[0-9+\-\s]{7,20}$/, 'رقم الهاتف غير صحيح').optional().or(z.literal('').transform(() => undefined));

// ---- auth / users
export const loginSchema = z.object({
  username: z.string({ required_error: 'اسم المستخدم مطلوب' }).trim().min(1, 'اسم المستخدم مطلوب').max(64),
  password: z.string({ required_error: 'كلمة المرور مطلوبة' }).min(1, 'كلمة المرور مطلوبة').max(200),
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'كلمة المرور الحالية مطلوبة').max(200),
  newPassword: passwordRule,
});
const roleEnum = z.enum(['ADMIN', 'CASHIER'], { errorMap: () => ({ message: 'الدور غير صحيح' }) });
export const createUserSchema = z.object({
  username, fullName: z.string().trim().min(2, 'الاسم مطلوب').max(80), phone, role: roleEnum, password: passwordRule,
});
export const updateUserSchema = z.object({
  userId: id, fullName: z.string().trim().min(2, 'الاسم مطلوب').max(80), phone, role: roleEnum,
});
export const setActiveSchema = z.object({ userId: id, isActive: z.boolean() });
export const resetPasswordSchema = z.object({ userId: id, newPassword: passwordRule });

// ---- catalog
export const unitEnum = z.enum(['PIECE', 'KG', 'HALF_KG'], { errorMap: () => ({ message: 'الوحدة غير صحيحة' }) });
export const categorySaveSchema = z.object({
  id: id.optional(),
  name: z.string({ required_error: 'اسم التصنيف مطلوب' }).trim().min(2, 'اسم التصنيف مطلوب').max(60),
  description: optText(200),
});
export const categorySetActiveSchema = z.object({ id, isActive: z.boolean() });

const productBase = {
  name: z.string({ required_error: 'اسم المنتج مطلوب' }).trim().min(2, 'اسم المنتج مطلوب').max(100),
  sku: z.string().trim().max(40).regex(/^[A-Za-z0-9\-_.]*$/, 'SKU يحتوي على حروف إنجليزية وأرقام فقط').optional(),
  barcode: z.string().trim().regex(/^[0-9A-Za-z\-]{4,32}$/, 'الباركود غير صحيح').optional().or(z.literal('').transform(() => undefined)),
  categoryId: id,
  unit: unitEnum,
  costPrice: money,
  sellingPrice: money,
  minStockMilli: z.number({ invalid_type_error: 'الحد الأدنى غير صحيح' }).int().min(0, 'الحد الأدنى لا يمكن أن يكون سالباً'),
  description: optText(300),
  imagePath: z.string().max(400_000).nullable().optional(),
};
export const productCreateSchema = z.object({
  ...productBase,
  initialStockMilli: z.number({ invalid_type_error: 'الكمية غير صحيحة' }).int().min(0, 'الكمية لا يمكن أن تكون سالبة').default(0),
});
export const productUpdateSchema = z.object({ id, ...productBase });
export const productListSchema = z.object({
  search: z.string().trim().max(60).optional(),
  categoryId: id.optional(),
  status: z.enum(['ALL', 'ACTIVE', 'INACTIVE']).default('ALL'),
}).default({});
export const idSchema = z.object({ id });
export const productSetActiveSchema = z.object({ id, isActive: z.boolean() });

export const inventoryListSchema = z.object({
  search: z.string().trim().max(60).optional(),
  categoryId: id.optional(),
  status: z.enum(['ALL', 'IN_STOCK', 'LOW', 'OUT']).default('ALL'),
}).default({});
export const adjustStockSchema = z.object({
  productId: id,
  mode: z.enum(['ADD', 'REMOVE', 'SET', 'WASTE'], { errorMap: () => ({ message: 'نوع التعديل غير صحيح' }) }),
  quantityMilli: z.number({ invalid_type_error: 'الكمية غير صحيحة' }).int().min(0, 'الكمية لا يمكن أن تكون سالبة'),
  reason: z.string({ required_error: 'السبب مطلوب' }).trim().min(2, 'السبب مطلوب').max(200),
  unitCost: money.optional(),
});
export const movementsQuerySchema = z.object({
  productId: id.optional(),
  type: z.enum(['SALE', 'RETURN', 'PURCHASE', 'STOCKTAKE', 'MANUAL', 'WASTE']).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
}).default({});

// ---- customers
export const customerListSchema = z.object({ search: z.string().trim().max(60).optional() }).default({});
export const customerSaveSchema = z.object({
  id: id.optional(),
  name: z.string({ required_error: 'اسم العميل مطلوب' }).trim().min(2, 'اسم العميل مطلوب').max(80),
  phone,
  address: optText(200),
  notes: optText(300),
});

// ---- sales
const discountSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('NONE') }),
  z.object({ type: z.literal('PERCENT'), value: z.number().int().min(0, 'قيمة الخصم غير صحيحة').max(10000, 'نسبة الخصم لا يمكن أن تتجاوز 100%') }),
  z.object({ type: z.literal('FIXED'), value: money }),
]);
export const createSaleSchema = z.object({
  items: z.array(z.object({
    productId: id,
    quantityMilli: z.number({ invalid_type_error: 'الكمية غير صحيحة' }).int().positive('الكمية يجب أن تكون أكبر من صفر'),
  })).min(1, 'السلة فارغة').max(200, 'عدد الأصناف كبير جداً'),
  discount: discountSchema.default({ type: 'NONE' }),
  payments: z.array(z.object({
    method: z.enum(['CASH', 'CARD', 'TRANSFER']),
    amount: z.number().int().positive('مبلغ الدفع غير صحيح'),
    tendered: money.optional(),
  })).min(1, 'يجب اختيار طريقة الدفع').max(3),
  customerId: id.optional(),
  notes: optText(300),
});
export const salesListSchema = z.object({
  search: z.string().trim().max(60).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  status: z.enum(['COMPLETED', 'CANCELLED', 'PARTIALLY_RETURNED', 'RETURNED']).optional(),
  paymentMethod: z.enum(['CASH', 'CARD', 'TRANSFER', 'MIXED']).optional(),
  cashierId: id.optional(),
  customerId: id.optional(),
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).default(0),
}).default({});
export const cancelSaleSchema = z.object({ saleId: id, reason: z.string({ required_error: 'سبب الإلغاء مطلوب' }).trim().min(3, 'سبب الإلغاء مطلوب').max(200) });
export const returnSaleSchema = z.object({
  saleId: id,
  reason: z.string({ required_error: 'سبب المرتجع مطلوب' }).trim().min(3, 'سبب المرتجع مطلوب').max(200),
  items: z.array(z.object({ saleItemId: id, quantityMilli: z.number().int().positive('الكمية المرتجعة غير صحيحة') })).min(1, 'اختر منتجاً واحداً على الأقل'),
});

// ---- shifts
export const openShiftSchema = z.object({ openingCash: money });
export const closeShiftSchema = z.object({ shiftId: id, actualCash: money, notes: optText(300) });
export const shiftsListSchema = z.object({ dateFrom: isoDate.optional(), dateTo: isoDate.optional(), userId: id.optional(), limit: z.number().int().min(1).max(200).default(60) }).default({});

// ---- expenses
export const expenseSaveSchema = z.object({
  id: id.optional(),
  categoryId: id,
  description: z.string({ required_error: 'الوصف مطلوب' }).trim().min(2, 'الوصف مطلوب').max(150),
  amount: z.number({ invalid_type_error: 'المبلغ غير صحيح', required_error: 'المبلغ مطلوب' }).int('المبلغ غير صحيح').positive('المبلغ يجب أن يكون أكبر من صفر'),
  expenseDate: isoDate,
  notes: optText(300),
  paidFromDrawer: z.boolean().default(false),
});
export const expensesListSchema = z.object({ dateFrom: isoDate.optional(), dateTo: isoDate.optional(), categoryId: id.optional() }).default({});

// ---- reports / analytics
export const reportFiltersSchema = z
  .object({
    dateFrom: isoDate,
    dateTo: isoDate,
    cashierId: id.optional(),
    paymentMethod: z.enum(['CASH', 'CARD', 'TRANSFER', 'MIXED']).optional(),
    customerId: id.optional(),
  })
  .refine((f) => f.dateFrom <= f.dateTo, { message: 'تاريخ البداية يجب أن يسبق تاريخ النهاية', path: ['dateFrom'] });
export const REPORT_TYPES = ['sales', 'profit', 'inventory', 'employees'] as const;
export const reportRunSchema = z.object({ type: z.enum(REPORT_TYPES), filters: reportFiltersSchema });
export const analyticsSchema = z.object({
  range: z.enum(['TODAY', 'WEEK', 'MONTH', 'YEAR', 'CUSTOM']),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
}).refine((a) => a.range !== 'CUSTOM' || (a.dateFrom && a.dateTo && a.dateFrom <= a.dateTo), { message: 'اختر فترة صحيحة', path: ['dateFrom'] });

// ---- settings
export const settingsUpdateSchema = z.object({
  shopName: z.string().trim().min(2, 'اسم المحل مطلوب').max(80),
  shopAddress: z.string().trim().max(150),
  shopPhone: z.string().trim().max(30),
  shopEmail: z.string().trim().max(80).refine((v) => v === '' || /^[^@\s]+@[^@\s]+$/.test(v), 'البريد الإلكتروني غير صحيح'),
  taxEnabled: z.boolean(),
  taxRatePercent: z.number({ invalid_type_error: 'نسبة الضريبة غير صحيحة' }).min(0, 'نسبة الضريبة غير صحيحة').max(100, 'نسبة الضريبة غير صحيحة'),
  receiptWidthMm: z.union([z.literal(58), z.literal(80)]),
  receiptHeader: z.string().trim().max(120),
  receiptFooter: z.string().trim().max(160),
  receiptShowLogo: z.boolean(),
  receiptShowTax: z.boolean(),
  receiptShowCustomer: z.boolean(),
  defaultPayment: z.enum(['CASH', 'CARD', 'TRANSFER']),
  allowCashierDiscount: z.boolean(),
  cashierMaxDiscountPercent: z.number().min(0, 'نسبة غير صحيحة').max(100, 'نسبة غير صحيحة'),
  allowNegativeStock: z.boolean(),
  requireCustomer: z.boolean(),
  lowStockDefault: z.number().min(0, 'قيمة غير صحيحة').max(100000),
  sessionTimeoutMin: z.number().int('قيمة غير صحيحة').min(1, 'المدة غير صحيحة').max(720, 'المدة غير صحيحة'),
  autoBackupEnabled: z.boolean(),
  backupKeep: z.number().int().min(1, 'قيمة غير صحيحة').max(60, 'قيمة غير صحيحة'),
  autoLaunch: z.boolean(),
  printSilent: z.boolean(),
}).partial();

export const backupCreateSchema = z.object({ chooseFolder: z.boolean().default(false) }).default({});
export const backupRestoreSchema = z.object({ fromList: z.string().max(200).optional() }).default({});
export const auditListSchema = z.object({
  search: z.string().trim().max(60).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  userId: id.optional(),
  action: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
}).default({});
export const resetDemoSchema = z.object({ password: z.string({ required_error: 'كلمة المرور مطلوبة' }).min(1, 'كلمة المرور مطلوبة').max(200) });
export const saleIdSchema = z.object({ saleId: id });
export const shiftIdSchema = z.object({ shiftId: id });

export const emptySchema = z.object({}).strict().optional();

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type ReportFilters = z.infer<typeof reportFiltersSchema>;
export type ProductCreateInput = z.input<typeof productCreateSchema>;
export type ProductUpdateInput = z.input<typeof productUpdateSchema>;
export type CreateSaleInput = z.input<typeof createSaleSchema>;
export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>;
export type ReportType = (typeof REPORT_TYPES)[number];
export type AnalyticsQuery = z.infer<typeof analyticsSchema>;
export type Discount = z.infer<typeof discountSchema>;
