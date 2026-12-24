import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  X, ChevronLeft, ChevronRight, ChevronDown, LogOut,
  LayoutDashboard, FolderTree, MapPinned, Trash2, TableProperties, Settings,
} from 'lucide-react';
import type { SessionUser } from '@/types';

export interface NavChild {
  to: string;
  label: string;
  show?: boolean;
}
export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  show: boolean;
  children?: NavChild[];
}

export function getNavItems(isSuper: boolean): NavItem[] {
  const items: NavItem[] = [
    { to: '/beranda', label: 'Beranda', icon: LayoutDashboard, show: true },
    { to: '/rekap', label: 'Rekap Laporan', icon: TableProperties, show: true },
    {
      to: '/peta',
      label: 'Peta',
      icon: MapPinned,
      show: true,
      children: [
        { to: '/peta', label: 'Peta' },
        { to: '/pemetaan', label: 'Pemetaan' },
      ],
    },
    {
      to: '/kategori',
      label: 'Kategori Folder Drive',
      icon: FolderTree,
      show: true,
      children: [
        { to: '/kategori', label: 'Kategori & Folder' },
        { to: '/kategori?tab=format', label: 'Format & Parser' },
      ],
    },
    { to: '/sampah', label: 'Sampah', icon: Trash2, show: true },
    {
      to: '/pengaturan',
      label: 'Pengaturan',
      icon: Settings,
      show: true,
      children: [
        { to: '/pengaturan?tab=profil', label: 'Profil & Akun' },
        { to: '/pengaturan?tab=cetak', label: 'Format Cetak' },
        { to: '/pengaturan?tab=pengguna', label: 'Pengguna & Role', show: isSuper },
        { to: '/pengaturan?tab=tentang', label: 'Tentang Sistem' },
      ],
    },
  ];
  return items.filter((l) => l.show).map((l) => ({ ...l, children: l.children?.filter((c) => c.show !== false) }));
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
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const isWide = expanded || mobile;
  const links = getNavItems(user?.role === 'superadmin');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const isItemActive = (to: string) => {
    if (to === '/beranda') return pathname === '/' || pathname === '/beranda';
    if (to === '/rekap') return pathname === '/rekap' || pathname.startsWith('/rekap/') || pathname === '/input';
    if (to === '/peta') return pathname === '/peta' || pathname.startsWith('/pemetaan');
    if (to === '/kategori') return pathname === '/kategori' || pathname.startsWith('/format');
    if (to === '/pengaturan') return pathname === '/pengaturan' || pathname.startsWith('/pengguna');
    return pathname === to || pathname.startsWith(to + '/');
  };

  const isChildActive = (to: string) => {
    const [p, q] = to.split('?');
    if (p === '/peta' && to === '/peta') return pathname === '/peta';
    if (p === '/pemetaan') return pathname === '/pemetaan';
    if (q) {
      const want = new URLSearchParams(q);
      const cur = new URLSearchParams(search);
      if (pathname !== p) return false;
      for (const [k, v] of want.entries()) if (cur.get(k) !== v) return false;
      return true;
    }
    return pathname === p && !search;
  };

  useEffect(() => {
    setOpenGroups((prev) => {
      const next = { ...prev };
      for (const item of links) {
        if (item.children?.length && isItemActive(item.to)) next[item.to] = true;
      }
      return next;
    });
  }, [pathname, search]); // eslint-disable-line react-hooks/exhaustive-deps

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

      {/* Menu */}
      <nav className="sb-nav sb-nav-single" aria-label="Menu">
        <div className="sb-scroll">
          <div className="sb-section sb-section-flat">
            <p className="sb-group">Menu</p>
            {links.map((item) => {
              const Icon = item.icon;
              const active = isItemActive(item.to);
              const hasChildren = !!item.children?.length;
              const open = !!openGroups[item.to] || (active && hasChildren);

              if (!hasChildren) {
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
                    <span className="sb-chip"><Icon aria-hidden="true" /></span>
                    <span className="sb-label">{item.label}</span>
                  </Link>
                );
              }

              return (
                <div key={item.to} className="sb-group-wrap">
                  <button
                    type="button"
                    className="sb-link sb-link-parent"
                    aria-current={active ? 'page' : undefined}
                    aria-expanded={open}
                    aria-label={!isWide ? item.label : undefined}
                    data-tip={!isWide ? item.label : undefined}
                    onClick={() => {
                      if (!isWide) {
                        navigate(item.children?.[0]?.to || item.to);
                        onCloseMobile();
                        return;
                      }
                      setOpenGroups((p) => ({ ...p, [item.to]: !open }));
                    }}
                  >
                    <span className="sb-chip"><Icon aria-hidden="true" /></span>
                    <span className="sb-label">{item.label}</span>
                    {isWide && <ChevronDown className={`sb-caret ${open ? 'is-open' : ''}`} aria-hidden="true" />}
                  </button>
                  {isWide && open && (
                    <div className="sb-submenu">
                      {item.children!.map((child) => {
                        const childActive = isChildActive(child.to);
                        return (
                          <Link
                            key={child.to}
                            to={child.to}
                            onClick={onCloseMobile}
                            className={`sb-sublink ${childActive ? 'is-active' : ''}`}
                            aria-current={childActive ? 'page' : undefined}
                          >
                            <span className="sb-subdot" aria-hidden="true" />
                            <span className="sb-sublabel">{child.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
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
