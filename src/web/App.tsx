import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { useAuth } from './lib/auth';
import { Logo } from './components/Icon';
import { Spinner } from './components/ui';
import { AcceptInvite, ForgotPage, LoginPage, RegisterPage, ResetPage, VerifyPage } from './pages/Auth';
import { Onboarding } from './pages/Onboarding';
import { Overview } from './pages/Overview';
import { OrdersPage } from './pages/Orders';
import { MarketplacesPage } from './pages/Marketplaces';
import { BranchesPage } from './pages/Branches';
import { ProductsPage } from './pages/Products';
import { DeliveryPage } from './pages/Delivery';
import { DriversPage } from './pages/Drivers';
import { SuppliersPage } from './pages/Suppliers';
import { CustomersPage } from './pages/Customers';
import { AnalyticsPage } from './pages/Analytics';
import { NotificationsPage } from './pages/Notifications';
import { SettingsPage } from './pages/Settings';
import { LicensePage } from './pages/License';
import { DriverApp } from './pages/DriverApp';
import { AdminPage } from './pages/Admin';

const Splash = () => <div className="grid h-dvh place-items-center bg-soft"><div className="flex flex-col items-center gap-4"><Logo className="size-14" /><Spinner className="size-6 text-brand" /></div></div>;

export function App() {
  const { me, loading, can } = useAuth();
  const loc = useLocation();
  if (loading) return <Splash />;

  const publicRoutes = (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot" element={<ForgotPage />} />
      <Route path="/reset-password" element={<ResetPage />} />
      <Route path="/verify-email" element={<VerifyPage />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route path="*" element={<Navigate to="/login" replace state={{ from: loc.pathname }} />} />
    </Routes>
  );
  if (!me?.user) return publicRoutes;

  const isAdmin = me.user.isPlatformAdmin;
  if (loc.pathname === '/verify-email') return <VerifyPage />;
  if (loc.pathname.startsWith('/admin') && isAdmin) return <AdminPage />;
  if (!me.business) return isAdmin ? <Routes><Route path="/admin/*" element={<AdminPage />} /><Route path="*" element={<Navigate to="/admin" replace />} /></Routes> : <Routes><Route path="/onboarding" element={<Onboarding />} /><Route path="*" element={<Navigate to="/onboarding" replace />} /></Routes>;
  if (me.role === 'driver') return <DriverApp />;

  const home = can('analytics.view') ? <Overview /> : <Navigate to="/orders" replace />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={home} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="marketplaces" element={<MarketplacesPage />} />
        <Route path="branches" element={<BranchesPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="delivery" element={<DeliveryPage />} />
        <Route path="drivers" element={<DriversPage />} />
        <Route path="suppliers" element={<SuppliersPage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="license" element={<LicensePage />} />
        <Route path="onboarding" element={<Navigate to="/" replace />} />
        <Route path="login" element={<Navigate to="/" replace />} />
        <Route path="register" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
