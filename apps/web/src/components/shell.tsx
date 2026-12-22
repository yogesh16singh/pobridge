import {
  ClipboardList,
  FileSearch,
  FlaskConical,
  LayoutDashboard,
  ScrollText,
  ShieldCheck,
  TriangleAlert,
  Unplug,
} from 'lucide-react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { setToken, type SessionUser } from '../lib/api';
import { cn } from '../lib/utils';
import { Button } from './ui';

const links = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/purchase-orders', label: 'Purchase orders', icon: ClipboardList },
  { to: '/exceptions', label: 'Exceptions', icon: TriangleAlert },
  { to: '/approvals', label: 'Approvals', icon: ShieldCheck },
  { to: '/reconciliation', label: 'Reconciliation', icon: FileSearch },
  { to: '/integrations', label: 'Integrations', icon: Unplug },
  { to: '/audit', label: 'Audit log', icon: ScrollText },
  { to: '/demo', label: 'Demo Lab', icon: FlaskConical },
];

export function Shell({ user, brandName }: { user: SessionUser; brandName: string }) {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
      <aside className="border-b border-line bg-white md:min-h-screen md:border-r md:border-b-0">
        <div className="px-4 py-5">
          <p className="text-lg font-semibold tracking-tight">POBridge</p>
          <p className="text-xs text-muted">Purchase order control</p>
        </div>
        <nav className="flex flex-wrap gap-1 px-2 pb-3 md:block md:px-3" aria-label="Primary">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap',
                  isActive ? 'bg-teal-50 font-medium text-accent-ink' : 'text-slate-700 hover:bg-slate-50',
                )
              }
            >
              <link.icon className="size-4" aria-hidden />
              {link.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="flex items-center justify-between border-b border-line bg-white px-4 py-3 md:px-6">
          <div>
            <p className="text-sm font-medium">{user.name}</p>
            <p className="text-xs text-muted capitalize">
              {user.role.toLowerCase()} · {brandName}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setToken(null);
              navigate('/login');
            }}
          >
            Sign out
          </Button>
        </header>
        <main className="px-4 py-5 md:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
