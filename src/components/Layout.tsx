import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from '@/context/AuthContext';
import { useDialog } from '@/components/ui';
import { Sidebar, getNavItems } from './layout/Sidebar';
import { Topbar } from './layout/Topbar';

function useDark() {
  const [dark, setDark] = useState(
    () => document.documentElement.classList.contains('dark') || localStorage.getItem('sa_theme') !== 'light',
  );
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('sa_theme', dark ? 'dark' : 'light');
  }, [dark]);
  return { dark, toggle: () => setDark((d) => !d) };
}

export default function Layout() {
  const { user, logout, isSuper } = useAuth();
  const dialog = useDialog();
  const nav = useNavigate();
  const loc = useLocation();
  const [expanded, setExpanded] = useState(true);
  const [mobile, setMobile] = useState(false);
  const { dark, toggle } = useDark();

  const links = getNavItems(isSuper);
  const path = loc.pathname === '/' ? '/beranda' : loc.pathname;
  const navHit = links.find((l) => path === l.to || (l.to !== '/beranda' && path.startsWith(l.to + '/')));
  const extraTitle: Record<string, string> = {
    '/pemetaan': 'Pemetaan',
    '/input': 'Buat Laporan',
    '/rekap/cetak': 'Cetak Rekap',
    '/rekap/cetak-ba': 'Berita Acara',
  };
  const title =
    navHit?.label ||
    extraTitle[path] ||
    extraTitle[Object.keys(extraTitle).find((k) => path.startsWith(k)) || ''] ||
    'SADEWA Admin';

  // Tutup drawer mobile saat pindah halaman
  useEffect(() => {
    setMobile(false);
  }, [loc.pathname]);

  // Tutup drawer mobile saat resize ke desktop
  useEffect(() => {
    if (!mobile) return;
    const onResize = () => { if (window.innerWidth >= 1024) setMobile(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobile(false); };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKey); };
  }, [mobile]);

  const doLogout = async () => {
    const ok = await dialog.confirm({
      title: 'Keluar',
      message: 'Keluar dari SADEWA Admin?',
      confirmLabel: 'Keluar',
      cancelLabel: 'Batal',
      tone: 'warning',
    });
    if (!ok) return;
    await logout();
    nav('/login');
  };

  return (
    <div className="bg-[var(--shell-frame)] text-[var(--app-fg)] font-sans h-[100dvh] w-full flex transition-colors duration-300 overflow-hidden relative lg:p-3 lg:pl-0">
      <Sidebar
        user={user}
        expanded={expanded}
        mobile={mobile}
        onCloseMobile={() => setMobile(false)}
        onToggleExpand={() => setExpanded((e) => !e)}
        onLogout={doLogout}
      />

      <AnimatePresence>
        {mobile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px] z-50 lg:hidden"
            onClick={() => setMobile(false)}
          />
        )}
      </AnimatePresence>

      <div
        className={[
          'flex-1 flex flex-col min-w-0 h-[100dvh] lg:h-auto relative overflow-hidden bg-[var(--app-canvas)]',
          'lg:rounded-[22px] lg:border lg:border-white/10 lg:shadow-[0_18px_44px_-20px_rgba(3,55,102,0.28)]',
          'transition-all duration-300',
          mobile ? 'blur-sm pointer-events-none lg:blur-none lg:pointer-events-auto' : '',
        ].join(' ')}
      >
        <Topbar
          title={title}
          dark={dark}
          onToggleTheme={toggle}
          onOpenMobile={() => setMobile(true)}
          user={user}
          onLogout={doLogout}
        />

        <main className="app-mobile-main flex-1 min-w-0 overflow-y-auto overflow-x-hidden custom-scrollbar p-3 sm:p-5 lg:p-7 xl:p-8">
          <div className="mx-auto max-w-[1500px] w-full min-w-0">
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-24 text-[var(--app-muted-fg)] text-sm">
                  Memuat…
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
