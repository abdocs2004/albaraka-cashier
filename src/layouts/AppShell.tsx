import { Banknote, BarChart3, Boxes, ClipboardList, DatabaseBackup, History, LayoutDashboard, LogOut, Receipt, Settings, ShoppingCart, Tags, UserCircle, Users, UsersRound, Wallet, Wheat, type LucideIcon } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import type { PermissionCode } from '../../shared/permissions';
import { can, useAuth } from '../stores/auth';

interface NavItem { to: string; label: string; icon: LucideIcon; permission?: PermissionCode; cashierLabel?: string; adminOnlyLabel?: string }

// Sidebar only lists screens that exist; hiding items is cosmetic - the main process enforces permissions.
const NAV: NavItem[] = [
  { to: '/dashboard', label: 'لوحة التحكم', icon: LayoutDashboard, permission: 'dashboard.view' },
  { to: '/pos', label: 'نقطة البيع', icon: ShoppingCart, permission: 'pos.use' },
  { to: '/sales', label: 'المبيعات', icon: Receipt, permission: 'sales.view_all' },
  { to: '/invoices', label: 'الفواتير', icon: Receipt, permission: 'sales.view_own' },
  { to: '/shifts', label: 'الورديات', icon: Banknote, permission: 'shifts.view_all' },
  { to: '/my-sales', label: 'مبيعاتي', icon: Banknote, permission: 'shifts.manage_own' },
  { to: '/products', label: 'المنتجات', icon: Wheat, permission: 'products.manage' },
  { to: '/categories', label: 'التصنيفات', icon: Tags, permission: 'categories.manage' },
  { to: '/inventory', label: 'المخزون', icon: Boxes, permission: 'inventory.view' },
  { to: '/customers', label: 'العملاء', icon: Users, permission: 'customers.manage' },
  { to: '/employees', label: 'الموظفون', icon: UsersRound, permission: 'employees.manage' },
  { to: '/expenses', label: 'المصروفات', icon: Wallet, permission: 'expenses.manage' },
  { to: '/reports', label: 'التقارير', icon: BarChart3, permission: 'reports.view' },
  { to: '/audit', label: 'سجل النشاط', icon: History, permission: 'audit.view' },
  { to: '/backup', label: 'النسخ الاحتياطي', icon: DatabaseBackup, permission: 'backup.manage' },
  { to: '/settings', label: 'الإعدادات', icon: Settings, permission: 'settings.manage' },
  { to: '/profile', label: 'الملف الشخصي', icon: UserCircle },
];

export function AppShell({ shopName }: { shopName: string }) {
  const { user, logout } = useAuth();
  // Admin sees "المبيعات" (all) and "الورديات"; cashiers see "الفواتير" (own) and "مبيعاتي".
  const items = NAV.filter((n) => (!n.permission || can(user, n.permission)) && !(n.to === '/invoices' && can(user, 'sales.view_all')) && !(n.to === '/my-sales' && can(user, 'shifts.view_all')));
  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col bg-brand-900 text-brand-50">
        <div className="flex items-center gap-2 border-b border-white/10 p-5 text-lg font-bold"><ClipboardList className="h-6 w-6 text-brand-500" />{shopName}</div>
        <nav className="flex-1 space-y-1 overflow-auto p-3" aria-label="التنقل الرئيسي">
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-4 py-2.5 font-semibold ${isActive ? 'bg-brand-600 text-white' : 'hover:bg-white/10'}`}>
              <Icon className="h-5 w-5" /> {label}
            </NavLink>
          ))}
        </nav>
        <button onClick={() => void logout()} className="m-3 flex items-center gap-3 rounded-xl px-4 py-3 font-semibold hover:bg-white/10"><LogOut className="h-5 w-5" /> تسجيل الخروج</button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-brand-100 bg-white px-6 py-3">
          <div className="font-bold">مرحباً، {user?.fullName}</div>
          <span className="rounded-full bg-brand-100 px-3 py-1 text-sm font-bold text-brand-700">{user?.roleNameAr}</span>
        </header>
        <main className="min-h-0 flex-1 overflow-auto p-6"><Outlet /></main>
      </div>
    </div>
  );
}
