import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  X, ChevronLeft, ChevronRight, LogOut,
  LayoutDashboard, FolderTree, MapPinned, Trash2, TableProperties, Settings,
  ClipboardCheck, Users, BookOpen, HardDrive,
} from 'lucide-react';
import type { SessionUser } from '@/types';

export interface NavChild { to: string; label: string; show?: boolean; }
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
    { to: '/input', label: 'Buat Laporan', icon: ClipboardCheck, show: true },
    { to: '/rekap', label: 'Rekap Laporan', icon: TableProperties, show: true },
    {
      to: '/peta',
      label: 'Peta & Pemetaan',
      icon: MapPinned,
      show: true,
      children: [
        { to: '/peta', label: 'Peta Laporan' },
        { to: '/pemetaan', label: 'Pemetaan Kerawanan' },
      ],
    },
    {
      to: '/kategori',
      label: 'Kategori & Format',
      icon: FolderTree,
      show: true,
      children: [
        { to: '/kategori', label: 'Kategori & Folder' },
        { to: '/format', label: 'Format & Parser', show: isSuper },
      ],
    },
    { to: '/drive', label: 'Drive Sadewa', icon: HardDrive, show: true },
    { to: '/sampah', label: 'Sampah', icon: Trash2, show: true },
    { to: '/panduan', label: 'Panduan', icon: BookOpen, show: true },
    { to: '/pengguna', label: 'Pengguna & Role', icon: Users, show: isSuper },
    { to: '/pengaturan', label: 'Pengaturan', icon: Settings, show: true },
  ];
  return items.filter((l) => l.show).map((l) => ({ ...l, children: l.children?.filter((c) => c.show !== false) }));
}

export function Sidebar({
  user, expanded, mobile, onCloseMobile, onToggleExpand, onLogout,
}: {
  user: SessionUser | null;
  expanded: boolean; mobile: boolean;
  onCloseMobile: () => void; onToggleExpand: () => void; onLogout: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isWide = expanded || mobile;
  const links = getNavItems(user?.role === 'superadmin');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [flyout, setFlyout] = useState<{ key: string; top: number; left: number } | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<any>(null);

  const isItemActive = (to: string) => {
    if (to === '/beranda') return pathname === '/' || pathname === '/beranda';
    if (to === '/rekap') return pathname === '/rekap' || pathname.startsWith('/rekap/');
    if (to === '/input') return pathname === '/input' || pathname.startsWith('/input/');
    if (to === '/peta') return pathname === '/peta' || pathname.startsWith('/pemetaan');
    if (to === '/kategori') return pathname === '/kategori' || pathname.startsWith('/format');
    return pathname === to || pathname.startsWith(to + '/');
  };
  const isChildActive = (to: string) => {
    const [p] = to.split('?');
    if (p === '/peta') return pathname === '/peta';
    if (p === '/pemetaan') return pathname === '/pemetaan';
    if (p === '/kategori') return pathname === '/kategori';
    if (p === '/format') return pathname === '/format';
    return pathname === p;
  };

  useEffect(() => {
    setOpenGroups((prev) => {
      const next = { ...prev };
      for (const item of links) if (item.children?.length && isItemActive(item.to)) next[item.to] = true;
      return next;
    });
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (isWide) setFlyout(null); }, [isWide]);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  const openFlyoutFor = (key: string, el: HTMLElement) => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    const r = el.getBoundingClientRect();
    setFlyout({ key, top: r.top, left: r.right + 10 });
  };
  const scheduleCloseFlyout = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setFlyout(null), 180);
  };
  const cancelCloseFlyout = () => { if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; } };

  const flyoutItem = flyout ? links.find((l) => l.to === flyout.key && l.children?.length) : null;

  return (
    <>
      <aside aria-label="Navigasi utama" className={['sb flex flex-col h-full z-40', !isWide ? 'is-collapsed' : '', mobile ? 'is-mobile-open' : ''].join(' ')}>
        <button type="button" className="sb-float-toggle" onClick={onToggleExpand} aria-label={expanded ? 'Kecilkan sidebar' : 'Lebarkan sidebar'} aria-expanded={expanded}>
          {expanded ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        </button>

        <div className="sb-top">
          <button type="button" className="sb-brand" onClick={() => { navigate('/beranda'); onCloseMobile(); }} aria-label="SADEWA, ke Beranda">
            <span className="flex items-center flex-none">
              <img src="/assets/sadewa.svg" alt="" aria-hidden="true" draggable={false} className="sb-logo-img" />
            </span>
            <span className="sb-brand-text">SADEWA</span>
          </button>
          <button type="button" onClick={onCloseMobile} aria-label="Tutup menu" className="sb-mobile-close"><X aria-hidden="true" /></button>
        </div>

        <nav className="sb-nav" aria-label="Menu">
          <div className="sb-scroll">
            <div className="sb-section">
              <p className="sb-group">Menu</p>
              {links.map((item) => {
                const Icon = item.icon;
                const active = isItemActive(item.to);
                const hasChildren = !!item.children?.length;
                const open = !!openGroups[item.to] || (active && hasChildren);

                if (!hasChildren) {
                  return (
                    <Link key={item.to} to={item.to} onClick={onCloseMobile} className="sb-link" aria-current={active ? 'page' : undefined} aria-label={!isWide ? item.label : undefined} data-tip={!isWide ? item.label : undefined}>
                      <span className="sb-chip"><Icon aria-hidden="true" /></span>
                      <span className="sb-label">{item.label}</span>
                    </Link>
                  );
                }

                return (
                  <React.Fragment key={item.to}>
                    <button
                      type="button"
                      className="sb-link sb-parent"
                      data-active={active ? 'true' : undefined}
                      aria-expanded={open}
                      aria-label={!isWide ? item.label : undefined}
                      data-tip={!isWide ? item.label : undefined}
                      onMouseEnter={(e) => { if (!isWide && window.innerWidth >= 1024) openFlyoutFor(item.to, e.currentTarget as HTMLElement); }}
                      onMouseLeave={() => { if (!isWide && window.innerWidth >= 1024) scheduleCloseFlyout(); }}
                      onClick={(e) => {
                        if (!isWide) {
                          if (window.innerWidth >= 1024) openFlyoutFor(item.to, e.currentTarget as HTMLElement);
                          else { onToggleExpand(); setOpenGroups((p) => ({ ...p, [item.to]: true })); }
                        } else {
                          setOpenGroups((p) => ({ ...p, [item.to]: !open }));
                        }
                      }}
                    >
                      <span className="sb-chip"><Icon aria-hidden="true" /></span>
                      <span className="sb-label">{item.label}</span>
                      <ChevronRight className="sb-chev" aria-hidden="true" />
                    </button>
                    <div className="sb-sub">
                      <div>
                        <div className="sb-sub-inner">
                          {item.children!.map((child) => {
                            const childActive = isChildActive(child.to);
                            return (
                              <Link key={child.to} to={child.to} onClick={onCloseMobile} className="sb-link sb-sublink" aria-current={childActive ? 'page' : undefined}>
                                <span className="sb-sub-icon" aria-hidden="true" />
                                <span className="sb-label">{child.label}</span>
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="sb-footer">
          <button type="button" onClick={onLogout} className="sb-link sb-logout" aria-label="Keluar" data-tip={!isWide ? 'Keluar' : undefined}>
            <span className="sb-chip"><LogOut aria-hidden="true" /></span>
            <span className="sb-label">Keluar</span>
          </button>
        </div>
      </aside>

      {flyout && flyoutItem && !isWide && (
        <div
          ref={flyoutRef}
          onMouseEnter={cancelCloseFlyout}
          onMouseLeave={scheduleCloseFlyout}
          className="fixed z-[80] w-56 rounded-xl border border-white/10 shadow-2xl shadow-black/25 overflow-hidden"
          style={{ top: Math.min(flyout.top, window.innerHeight - 16 - (flyoutItem.children!.length * 38 + 44)), left: flyout.left, background: 'var(--shell-frame)', color: 'var(--sb-text)' }}
        >
          <div className="px-3.5 py-2.5 border-b border-white/10">
            <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[color:var(--sb-group)]">{flyoutItem.label}</p>
          </div>
          <div className="p-1.5">
            {flyoutItem.children!.map((child) => {
              const childActive = isChildActive(child.to);
              const Icon = flyoutItem.icon;
              return (
                <Link key={child.to} to={child.to} onClick={() => { onCloseMobile(); setFlyout(null); }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors ${childActive ? 'bg-[var(--sb-pill)] text-white font-semibold shadow-sm' : 'text-[color:var(--sb-text)] hover:bg-white/10 hover:text-white'}`}>
                  <span className={`w-7 h-7 rounded-md grid place-items-center shrink-0 ${childActive ? 'bg-[#073b6a] text-white border border-white/15' : 'bg-white/8 text-[color:var(--sb-chip-icon)] border border-white/10'}`}>
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <span className="min-w-0 text-left leading-snug truncate">{child.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
