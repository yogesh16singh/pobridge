import { Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/shell';
import { useSession, useToken } from './lib/api';
import { ApprovalsPage } from './pages/Approvals';
import { AuditPage } from './pages/Audit';
import { DemoPage } from './pages/Demo';
import { ExceptionsPage } from './pages/Exceptions';
import { IntegrationsPage } from './pages/Integrations';
import { LoginPage } from './pages/Login';
import { OverviewPage } from './pages/Overview';
import { PurchaseOrderPage } from './pages/PurchaseOrder';
import { PurchaseOrdersPage } from './pages/PurchaseOrders';
import { ReconciliationPage } from './pages/Reconciliation';

export function App() {
  const token = useToken();
  const me = useSession();
  if (!token) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  if (me.isLoading) return <p className="p-6 text-sm text-muted">Loading session…</p>;
  if (me.isError || !me.data) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
        <Route element={<Shell user={me.data.user} brandName={me.data.brand?.name ?? 'Brand'} />}>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/purchase-orders" element={<PurchaseOrdersPage />} />
        <Route path="/purchase-orders/:id" element={<PurchaseOrderPage />} />
        <Route path="/exceptions" element={<ExceptionsPage />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/reconciliation" element={<ReconciliationPage />} />
        <Route path="/integrations" element={<IntegrationsPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/demo" element={<DemoPage />} />
      </Route>
    </Routes>
  );
}
