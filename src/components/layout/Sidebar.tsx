import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  X, ChevronLeft, ChevronRight, LogOut,
  LayoutDashboard, FolderTree, MapPinned, Trash2, TableProperties, Settings,
} from 'lucide-react';
import type { SessionUser } from '@/types';

export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  show: boolean;
}

export function getNavItems(_isSuper: boolean): NavItem[] {
  const items: NavItem[] = [
    { to: '/beranda', label: 'Beranda', icon: LayoutDashboard, show: true },
    { to: '/rekap', label: 'Rekap Laporan', icon: TableProperties, show: true },
    { to: '/peta', label: 'Peta', icon: MapPinned, show: true },
    { to: '/kategori', label: 'Kategori Folder Drive', icon: FolderTree, show: true },
    { to: '/sampah', label: 'Sampah', icon: Trash2, show: true },
    { to: '/pengaturan', label: 'Pengaturan', icon: Settings, show: true },
  ];
  return items.filter((l) => l.show);
}

export function Sidebar({
  user,
  expanded,
  mobile,
  onCloseMobile,
  onToggleExpand,
  onLogout,
}: {
  user: SessionUser | null;
  expanded: boolean;
  mobile: boolean;
  onCloseMobile: () => void;
  onToggleExpand: () => void;
  onLogout: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isWide = expanded || mobile;
  const links = getNavItems(user?.role === 'superadmin');

  const isItemActive = (to: string) => {
    if (to === '/beranda') return pathname === '/' || pathname === '/beranda';
    if (to === '/rekap') return pathname === '/rekap' || pathname.startsWith('/rekap/') || pathname === '/input';
    if (to === '/peta') return pathname === '/peta' || pathname.startsWith('/pemetaan');
    if (to === '/kategori') return pathname === '/kategori' || pathname.startsWith('/format');
    return pathname === to || pathname.startsWith(to + '/');
  };

  return (
    <aside
      aria-label="Navigasi utama"
      className={[
        'sb flex flex-col h-full z-40',
        !isWide ? 'is-collapsed' : '',
        mobile ? 'is-mobile-open' : '',
      ].join(' ')}
    >
      {/* Toggle buka/tutup sidebar (desktop) */}
      <button
        type="button"
        className="sb-float-toggle"
        onClick={onToggleExpand}
        aria-label={expanded ? 'Kecilkan sidebar' : 'Lebarkan sidebar'}
        aria-expanded={expanded}
      >
        {expanded ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>

      {/* Header brand */}
      <div className="sb-top">
        <button
          type="button"
          className="sb-brand"
          onClick={() => {
            navigate('/beranda');
            onCloseMobile();
          }}
          aria-label="SADEWA, ke Beranda"
        >
          <span className="flex items-center flex-none">
            <img src="/assets/sadewa.svg" alt="" aria-hidden="true" draggable={false} className="sb-logo-img" />
          </span>
          <span className="sb-brand-text">SADEWA</span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu"
          className="sb-mobile-close"
        >
          <X aria-hidden="true" />
        </button>
      </div>

      {/* Menu — satu kartu panel rapi seperti JADHUMAN */}
      <nav className="sb-nav sb-nav-single" aria-label="Menu">
        <div className="sb-scroll">
          <div className="sb-section sb-section-flat">
            <p className="sb-group">Menu</p>
            {links.map((item) => {
              const Icon = item.icon;
              const active = isItemActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={onCloseMobile}
                  className="sb-link"
                  aria-current={active ? 'page' : undefined}
                  aria-label={!isWide ? item.label : undefined}
                  data-tip={!isWide ? item.label : undefined}
                >
                  <span className="sb-chip">
                    <Icon aria-hidden="true" />
                  </span>
                  <span className="sb-label">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Footer */}
      <div className="sb-footer">
        <button
          type="button"
          onClick={onLogout}
          className="sb-link sb-logout"
          aria-label="Keluar"
          data-tip={!isWide ? 'Keluar' : undefined}
        >
          <span className="sb-chip"><LogOut aria-hidden="true" /></span>
          <span className="sb-label">Keluar</span>
        </button>
      </div>
    </aside>
  );
}
