import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from '@/context/AuthContext';
import { useDialog } from '@/components/ui';
import { Sidebar } from './layout/Sidebar';
import { Topbar } from './layout/Topbar';
import { PageSkeleton } from '@/components/PageSkeleton';
import { CommandPalette, type PaletteCommand } from '@/components/layout/CommandPalette';
import { useNotifications } from '@/hooks/useNotifications';

function useDark() {
  const [dark, setDark] = useState(() => {
    if (typeof window === 'undefined') return true;
    const requested = new URLSearchParams(window.location.search).get('theme');
    if (requested === 'light') return false;
    if (requested === 'dark') return true;
    const saved = localStorage.getItem('sa_theme');
    if (saved === 'light') return false;
    if (saved === 'dark') return true;
    return document.documentElement.classList.contains('dark') || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true);
  });
  const fromParent = React.useRef(false);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('theme');
    if (requested === 'light' || requested === 'dark') { fromParent.current = true; setDark(requested === 'dark'); }
    const onTheme = (event: MessageEvent) => {
      if (event.data?.type !== 'SADEWA_THEME_CHANGE') return;
      if (event.data.theme === 'light' || event.data.theme === 'dark') { fromParent.current = true; setDark(event.data.theme === 'dark'); }
    };
    window.addEventListener('message', onTheme);
    return () => window.removeEventListener('message', onTheme);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('sa_theme', dark ? 'dark' : 'light');
    if (fromParent.current) { fromParent.current = false; return; }
    try { window.parent?.postMessage({ type: 'SADEWA_THEME_CHANGE', theme: dark ? 'dark' : 'light' }, '*'); } catch {}
  }, [dark]);
  return { dark, toggle: () => setDark((d) => !d) };
}

export default function Layout() {
  const { user, token, logout, isSuper } = useAuth();
  const dialog = useDialog();
  const nav = useNavigate();
  const loc = useLocation();
  const [expanded, setExpanded] = useState(true);
  const [mobile, setMobile] = useState(false);
  const { dark, toggle } = useDark();
  const notifications = useNotifications(token);

  const dismissAll = notifications.dismissAll;
  useEffect(() => {
    if (loc.pathname.startsWith('/rekap')) dismissAll();
  }, [loc.pathname, dismissAll]);

  const paletteCommands: PaletteCommand[] = [
    { to: '/beranda', label: 'Beranda', hint: 'Dashboard statistik & grafik laporan' },
    { to: '/input', label: 'Buat Laporan', hint: 'Form laporan terstruktur + foto + WA otomatis' },
    { to: '/rekap', label: 'Rekap Laporan', hint: 'Tabel kolom format, GPS modal, cetak, ekspor' },
    { to: '/peta', label: 'Peta Laporan', hint: 'Titik GPS laporan di peta Leaflet + detail' },
    { to: '/pemetaan', label: 'Pemetaan Kerawanan', hint: 'Choropleth skor wilayah + cetak peta HD' },
    { to: '/kategori', label: 'Kategori & Folder', hint: 'Kelola kategori, subkategori, ikon, Drive' },
    { to: '/format', label: 'Format & Parser', hint: 'Rancang kolom laporan seperti Google Form', show: isSuper },
    { to: '/drive', label: 'Drive Sadewa', hint: 'Kelola file & folder Google Drive proyek Sadewa' },
    { to: '/sampah', label: 'Sampah', hint: 'Laporan terhapus — pulihkan atau hapus permanen' },
    { to: '/panduan', label: 'Panduan Operasional', hint: 'Alur kerja harian, cara pakai semua fitur' },
    { to: '/pengguna', label: 'Pengguna & Role', hint: 'Kelola akun admin, role, scope kategori', show: isSuper },
    { to: '/pengaturan', label: 'Pengaturan', hint: 'Profil, kop surat cetak, tentang sistem' },
  ];
  const path = loc.pathname === '/' ? '/beranda' : loc.pathname;
  const titleMap: Record<string, string> = {
    '/beranda': 'Beranda',
    '/input': 'Buat Laporan',
    '/rekap': 'Rekap Laporan',
    '/peta': 'Peta Laporan',
    '/pemetaan': 'Pemetaan Kerawanan',
    '/kategori': 'Kategori & Folder',
    '/format': 'Format & Parser',
    '/drive': 'Drive Sadewa',
    '/sampah': 'Sampah',
    '/panduan': 'Panduan',
    '/pengguna': 'Pengguna & Role',
    '/pengaturan': 'Pengaturan',
  };
  const title =
    titleMap[path] ||
    (path.startsWith('/rekap/') ? 'Rekap Laporan' : undefined) ||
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
            className="fixed inset-0 bg-slate-900/45 z-50 lg:hidden"
            onClick={() => setMobile(false)}
          />
        )}
      </AnimatePresence>

      <div
        className={[
          'flex-1 flex flex-col min-w-0 h-[100dvh] lg:h-auto relative overflow-hidden bg-[var(--app-canvas)]',
          'lg:rounded-[22px] lg:border lg:border-white/10 lg:shadow-[0_18px_44px_-20px_rgba(3,55,102,0.28)]',
          'transition-all duration-300',
          mobile ? 'pointer-events-none lg:pointer-events-auto' : '',
        ].join(' ')}
      >
        <CommandPalette commands={paletteCommands} />

        <Topbar
          title={title}
          dark={dark}
          onToggleTheme={toggle}
          onOpenMobile={() => setMobile(true)}
          user={user}
          onLogout={doLogout}
          notifications={notifications}
        />

        <main className="app-mobile-main flex-1 min-w-0 overflow-y-auto overflow-x-hidden custom-scrollbar p-4 sm:p-5 lg:p-6">
          <div className="mx-auto max-w-[1600px] w-full min-w-0">
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
