import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DialogProvider } from './components/ui';
import Login from './pages/Login';
import Layout from './components/Layout';
import { AppProvider as PemetaanProvider } from '@/pemetaan/lib/store';
import { ToastViewport } from '@/pemetaan/components/ui/ToastViewport';

const Beranda = lazy(() => import('./pages/Beranda'));
const InputLaporan = lazy(() => import('./pages/InputLaporan'));
const Rekap = lazy(() => import('./pages/Rekap'));
const PetaLaporan = lazy(() => import('./pages/PetaLaporan'));
const PemetaanKerawanan = lazy(() => import('./pages/PemetaanKerawanan'));
const KategoriFolder = lazy(() => import('./pages/KategoriFolder'));
const FormatParser = lazy(() => import('./pages/FormatParser'));
const Sampah = lazy(() => import('./pages/Sampah'));
const Drive = lazy(() => import('./pages/Drive'));
const Pengguna = lazy(() => import('./pages/Pengguna'));
const Pengaturan = lazy(() => import('./pages/Pengaturan'));

class AppErrorBoundary extends React.Component<React.PropsWithChildren, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[app] gagal merender halaman:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="min-h-screen grid place-items-center bg-[#0B1120] px-5 text-slate-100">
          <section role="alert" className="w-full max-w-lg rounded-2xl border border-rose-500/30 bg-slate-900 p-6 shadow-xl">
            <h1 className="text-lg font-bold">Halaman gagal dimuat</h1>
            <p className="mt-2 text-sm text-slate-300">{this.state.error.message || 'Terjadi kesalahan saat aplikasi dijalankan.'}</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500">
              Muat ulang aplikasi
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

function Guard({ children, superOnly = false }: { children: React.ReactNode; superOnly?: boolean }) {
  const { user, loading, isSuper } = useAuth();
  if (loading) return <div className="min-h-screen grid place-items-center bg-[#0B1120] text-slate-400">Memuat…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (superOnly && !isSuper) return <Navigate to="/beranda" replace />;
  return <>{children}</>;
}

function Splash({ label = 'Memuat workspace…' }: { label?: string }) {
  return (
    <div className="min-h-screen grid place-items-center bg-[#F8FAFC] dark:bg-[#0B1120] px-6">
      <div className="flex flex-col items-center text-center">
        <div className="relative flex h-16 w-16 items-center justify-center">
          <div aria-hidden="true" className="absolute inset-0 animate-spin rounded-full border-[3px] border-slate-200 dark:border-slate-700 border-t-blue-600" />
          <span className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-blue-700 shadow-sm">
            <img src="/assets/sadewa.svg" alt="SADEWA" className="h-6 w-6 object-contain" />
          </span>
        </div>
        <p className="mt-4 text-sm font-bold tracking-tight text-slate-800 dark:text-slate-100">SADEWA</p>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      </div>
    </div>
  );
}

function PemetaanLayout() {
  const { token } = useAuth();
  const location = useLocation();
  return (
    <PemetaanProvider token={token} warmFullGeometry={location.pathname.startsWith('/pemetaan')}>
      <Outlet />
      <ToastViewport />
    </PemetaanProvider>
  );
}

function RoutesInner() {
  const { user, loading } = useAuth();
  if (loading) return <Splash label="Menyiapkan sesi…" />;
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/beranda" replace /> : <Login />} />
      <Route element={<Guard><Layout /></Guard>}>
        <Route index element={<Navigate to="/beranda" replace />} />
        <Route path="beranda" element={<Beranda />} />
        <Route path="input" element={<InputLaporan />} />
        <Route path="rekap" element={<Rekap />} />
        {/* Statistik redirect ke beranda — grafik sudah ada di dashboard */}
        <Route path="statistik" element={<Navigate to="/beranda" replace />} />
        <Route path="peta" element={<PetaLaporan />} />
        <Route element={<PemetaanLayout />}>
          <Route path="pemetaan" element={<PemetaanKerawanan />} />
          <Route path="pengaturan" element={<Pengaturan />} />
          <Route path="pengaturan/:tab" element={<Pengaturan />} />
        </Route>
        <Route path="kategori" element={<KategoriFolder />} />
        <Route path="kategori/:tab" element={<KategoriFolder />} />
        <Route path="format" element={<FormatParser />} />
        <Route path="drive" element={<Drive />} />
        <Route path="sampah" element={<Sampah />} />
        <Route path="pengguna" element={<Guard superOnly><Pengguna /></Guard>} />
        {/* Kompatibilitas tautan lama */}
        <Route path="format-parser" element={<Navigate to="/format" replace />} />
        <Route path="dashboard" element={<Navigate to="/beranda" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/beranda" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <DialogProvider>
          <Suspense fallback={<Splash label="Memuat halaman…" />}>
            <RoutesInner />
          </Suspense>
        </DialogProvider>
      </AuthProvider>
    </AppErrorBoundary>
  );
}
