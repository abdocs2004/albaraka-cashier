import type { ProductUnit } from '../../../shared/labels';

export const SHOP = {
  name: 'مخبز وحلويات البركة',
  address: 'شارع التحرير، الجيزة، مصر',
  phone: '01000000000',
  email: 'info@albarakabakery.local',
};

export const DEMO_PASSWORDS = {
  admin: 'Admin@123',
  cashier: 'Cashier@123',
  sara: 'Sara@12345',
} as const;

export const CATEGORIES = [
  { name: 'المخبوزات', description: 'خبز ومخبوزات طازجة يومياً', prefix: 'BRD' },
  { name: 'الحلويات الشرقية', description: 'كنافة وبسبوسة وبقلاوة تُباع بالوزن', prefix: 'ORI' },
  { name: 'الحلويات الغربية', description: 'كيك وبراونيز ودونات', prefix: 'WST' },
  { name: 'المعجنات', description: 'بيتزا وفطائر ساخنة', prefix: 'PST' },
  { name: 'المشروبات', description: 'مياه وعصائر ومشروبات ساخنة', prefix: 'DRK' },
] as const;

export const EXPENSE_CATEGORIES = ['إيجار', 'كهرباء', 'مياه', 'رواتب', 'صيانة', 'مواد خام', 'نقل', 'أخرى'] as const;

export interface ProductSeed {
  name: string;
  category: number; // index into CATEGORIES
  unit: ProductUnit;
  price: number; // EGP
  cost: number; // EGP
  stock: number; // opening stock in `unit`
  min: number;
  weight: number; // relative popularity when generating sales
}

// Prices follow the shop price list. "جلاش بالمكسرات" was not priced in the spec, so 220 EGP/kg is an assumption.
export const PRODUCTS: ProductSeed[] = [
  { name: 'رغيف بلدي', category: 0, unit: 'PIECE', price: 2, cost: 1.1, stock: 600, min: 100, weight: 14 },
  { name: 'رغيف فينو', category: 0, unit: 'PIECE', price: 3, cost: 1.7, stock: 400, min: 80, weight: 11 },
  { name: 'عيش شامي', category: 0, unit: 'PIECE', price: 5, cost: 3, stock: 250, min: 50, weight: 8 },
  { name: 'خبز توست', category: 0, unit: 'PIECE', price: 35, cost: 22, stock: 60, min: 12, weight: 5 },
  { name: 'كرواسون سادة', category: 0, unit: 'PIECE', price: 25, cost: 14, stock: 80, min: 15, weight: 7 },
  { name: 'كرواسون بالجبنة', category: 0, unit: 'PIECE', price: 35, cost: 20, stock: 60, min: 12, weight: 6 },
  { name: 'باتيه بالجبنة', category: 0, unit: 'PIECE', price: 30, cost: 17, stock: 60, min: 12, weight: 5 },
  { name: 'كنافة سادة', category: 1, unit: 'KG', price: 180, cost: 115, stock: 20, min: 5, weight: 3 },
  { name: 'كنافة بالمكسرات', category: 1, unit: 'KG', price: 260, cost: 170, stock: 15, min: 4, weight: 2.5 },
  { name: 'بسبوسة', category: 1, unit: 'KG', price: 160, cost: 95, stock: 25, min: 5, weight: 3 },
  { name: 'بلح الشام', category: 1, unit: 'KG', price: 120, cost: 70, stock: 15, min: 4, weight: 2 },
  { name: 'لقمة القاضي', category: 1, unit: 'KG', price: 110, cost: 60, stock: 12, min: 4, weight: 2 },
  { name: 'جلاش بالمكسرات', category: 1, unit: 'KG', price: 220, cost: 140, stock: 12, min: 4, weight: 1.5 },
  { name: 'بقلاوة', category: 1, unit: 'KG', price: 280, cost: 190, stock: 15, min: 4, weight: 2 },
  { name: 'قطعة كيك شوكولاتة', category: 2, unit: 'PIECE', price: 70, cost: 42, stock: 40, min: 8, weight: 4 },
  { name: 'قطعة كيك فانيليا', category: 2, unit: 'PIECE', price: 55, cost: 32, stock: 40, min: 8, weight: 3.5 },
  { name: 'تشيز كيك', category: 2, unit: 'PIECE', price: 90, cost: 55, stock: 30, min: 6, weight: 3 },
  { name: 'براونيز', category: 2, unit: 'PIECE', price: 65, cost: 38, stock: 40, min: 8, weight: 3 },
  { name: 'كوكيز شوكولاتة', category: 2, unit: 'PIECE', price: 35, cost: 18, stock: 60, min: 12, weight: 4 },
  { name: 'دونات شوكولاتة', category: 2, unit: 'PIECE', price: 45, cost: 24, stock: 50, min: 10, weight: 4 },
  { name: 'دونات فانيليا', category: 2, unit: 'PIECE', price: 40, cost: 21, stock: 50, min: 10, weight: 3.5 },
  { name: 'بيتزا صغيرة', category: 3, unit: 'PIECE', price: 70, cost: 40, stock: 30, min: 6, weight: 3.5 },
  { name: 'بيتزا متوسطة', category: 3, unit: 'PIECE', price: 120, cost: 68, stock: 25, min: 5, weight: 2.5 },
  { name: 'فطيرة جبنة', category: 3, unit: 'PIECE', price: 65, cost: 35, stock: 40, min: 8, weight: 3.5 },
  { name: 'فطيرة زعتر', category: 3, unit: 'PIECE', price: 55, cost: 28, stock: 40, min: 8, weight: 3 },
  { name: 'فطيرة لحمة', category: 3, unit: 'PIECE', price: 90, cost: 55, stock: 30, min: 6, weight: 2.5 },
  { name: 'فطيرة سجق', category: 3, unit: 'PIECE', price: 95, cost: 58, stock: 30, min: 6, weight: 2.5 },
  { name: 'مياه معدنية', category: 4, unit: 'PIECE', price: 10, cost: 5.5, stock: 200, min: 40, weight: 8 },
  { name: 'عصير برتقال', category: 4, unit: 'PIECE', price: 35, cost: 18, stock: 80, min: 15, weight: 4 },
  { name: 'عصير مانجو', category: 4, unit: 'PIECE', price: 40, cost: 21, stock: 80, min: 15, weight: 4 },
  { name: 'شاي', category: 4, unit: 'PIECE', price: 20, cost: 6, stock: 300, min: 50, weight: 6 },
  { name: 'قهوة', category: 4, unit: 'PIECE', price: 35, cost: 12, stock: 200, min: 40, weight: 5 },
  { name: 'نسكافيه', category: 4, unit: 'PIECE', price: 40, cost: 14, stock: 200, min: 40, weight: 4.5 },
];

export const CUSTOMERS = [
  { name: 'أحمد سعيد', phone: '01012345601', address: 'شارع التحرير، الدقي، الجيزة' },
  { name: 'محمد علي إبراهيم', phone: '01112345602', address: 'شارع جامعة الدول العربية، المهندسين' },
  { name: 'محمود حسن', phone: '01212345603', address: 'شارع الهرم، الجيزة' },
  { name: 'سارة أحمد', phone: '01512345604', address: 'ميدان الجيزة، الجيزة' },
  { name: 'منى عبد الله', phone: '01012345605', address: 'شارع السودان، العجوزة' },
  { name: 'خالد مصطفى', phone: '01112345606', address: 'شارع فيصل، الجيزة' },
  { name: 'هدى إبراهيم', phone: '01212345607', address: 'شارع الدقي، الدقي' },
  { name: 'عمر فاروق', phone: '01012345608', address: 'إمبابة، شارع الوحدة' },
  { name: 'نادية حسين', phone: '01512345609', address: 'شارع البطل أحمد عبد العزيز، المهندسين' },
  { name: 'يوسف كمال', phone: '01112345610', address: 'شارع مصدق، الدقي' },
] as const;

export const DEFAULT_SETTINGS: Record<string, string> = {
  shop_name: SHOP.name,
  shop_address: SHOP.address,
  shop_phone: SHOP.phone,
  shop_email: SHOP.email,
  currency: 'EGP',
  tax_enabled: '1',
  tax_rate_bp: '1400',
  receipt_width_mm: '80',
  receipt_header: '',
  receipt_footer: 'شكراً لزيارتكم - نتمنى رؤيتكم مرة أخرى',
  receipt_show_logo: '0',
  receipt_show_tax: '1',
  receipt_show_customer: '1',
  pos_default_payment: 'CASH',
  allow_cashier_discount: '0',
  cashier_max_discount_percent: '5',
  allow_negative_stock: '0',
  require_customer: '0',
  low_stock_default_milli: '10000',
  auto_backup_enabled: '0',
  session_timeout_min: '30',
  shop_logo: '',
  print_silent: '0',
  backup_keep: '7',
  auto_launch: '0',
  first_run_done: '0',
};

/** EAN-13 with a valid check digit; 622 is the GS1 prefix for Egypt. */
export function ean13(serial: number): string {
  const body = `622${String(100000000 + serial).padStart(9, '0')}`.slice(0, 12);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
  return body + String((10 - (sum % 10)) % 10);
}
