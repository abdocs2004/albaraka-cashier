import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { PermissionCode } from '../shared/permissions';
import type { PublicInfo } from '../shared/types';
import { Spinner } from './components/Spinner';
import { AppShell } from './layouts/AppShell';
import { LoginPage } from './pages/LoginPage';
import { WelcomePage } from './pages/WelcomePage';
import { api } from './services/api';
import { can, useAuth } from './stores/auth';

const Dashboard = lazy(() => import('./pages/DashboardPage'));
const Pos = lazy(() => import('./pages/PosPage'));
const Sales = lazy(() => import('./pages/SalesPage'));
const Shifts = lazy(() => import('./pages/ShiftsPage'));
const Products = lazy(() => import('./pages/ProductsPage'));
const Categories = lazy(() => import('./pages/CategoriesPage'));
const Inventory = lazy(() => import('./pages/InventoryPage'));
const Customers = lazy(() => import('./pages/CustomersPage'));
const Employees = lazy(() => import('./pages/EmployeesPage'));
const Expenses = lazy(() => import('./pages/ExpensesPage'));
const Reports = lazy(() => import('./pages/ReportsPage'));
const Audit = lazy(() => import('./pages/AuditPage'));
const Backup = lazy(() => import('./pages/BackupPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const Profile = lazy(() => import('./pages/ProfilePage'));

export default function App() {
  const { user, ready, restore } = useAuth();
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void restore();
    api.appInfo().then(setInfo).catch((e: Error) => setError(e.message));
  }, [restore]);

  if (error) return <p className="p-10 text-center text-red-800">{error}</p>;
  if (!info || !ready) return <Spinner label="جاري تشغيل النظام..." />;
  if (info.firstRun && !user) return <WelcomePage shopName={info.shopName} onDone={() => setInfo({ ...info, firstRun: false })} />;
  if (!user) return <LoginPage shopName={info.shopName} />;

  const guard = (perm: PermissionCode | null, el: ReactNode) => (perm === null || can(user, perm) ? el : <Navigate to="/" replace />);
  const home = can(user, 'dashboard.view') ? '/dashboard' : '/pos';
  return (
    <HashRouter>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route element={<AppShell shopName={info.shopName} />}>
            <Route index element={<Navigate to={home} replace />} />
            <Route path="dashboard" element={guard('dashboard.view', <Dashboard />)} />
            <Route path="pos" element={guard('pos.use', <Pos />)} />
            <Route path="sales" element={guard('sales.view_all', <Sales />)} />
            <Route path="invoices" element={guard('sales.view_own', <Sales />)} />
            <Route path="shifts" element={guard('shifts.view_all', <Shifts />)} />
            <Route path="my-sales" element={guard('shifts.manage_own', <Shifts />)} />
            <Route path="products" element={guard('products.manage', <Products />)} />
            <Route path="categories" element={guard('categories.manage', <Categories />)} />
            <Route path="inventory" element={guard('inventory.view', <Inventory />)} />
            <Route path="customers" element={guard('customers.view', <Customers />)} />
            <Route path="employees" element={guard('employees.manage', <Employees />)} />
            <Route path="expenses" element={guard('expenses.manage', <Expenses />)} />
            <Route path="reports" element={guard('reports.view', <Reports />)} />
            <Route path="audit" element={guard('audit.view', <Audit />)} />
            <Route path="backup" element={guard('backup.manage', <Backup />)} />
            <Route path="settings" element={guard('settings.manage', <SettingsPage />)} />
            <Route path="profile" element={<Profile />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </HashRouter>
  );
}
