/**
 * Hook notifikasi laporan masuk — polling /api/admin/rekap?limit=20&sort=newest
 * setiap N detik, mendeteksi laporan yang belum ada di cache sebelumnya.
 *
 * Tidak memakai FCM/WebSocket — cukup polling ringan agar tidak ada dependensi
 * ekstra dan aman di lingkungan serverless/multi-instance.
 *
 * Notifikasi hanya muncul setelah mount pertama (hindari spam saat reload).
 * User dapat dismiss per notif atau dismiss semua.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { authHeaders } from '@/context/AuthContext';

export interface ReportNotification {
  id: string;
  reportId?: string;
  categoryId?: string;
  subcategoryId?: string;
  categoryName?: string;
  subcategoryName?: string;
  lokasi?: string;
  pelapor?: string;
  waktuSubmit?: string;
  jumlahFoto?: number;
  hasGps?: boolean;
  seenAt: number; // timestamp saat notif diterima
}

const POLL_INTERVAL_MS = 30_000; // 30 detik
const MAX_NOTIFS = 20;

export interface NotificationState {
  items: ReportNotification[];
  unreadCount: number;
  markAllRead: () => void;
  dismiss: (id: string) => void;
  dismissAll: () => void;
  refresh: () => void;
}

export function useNotifications(token: string | null): NotificationState {
  const [items, setItems] = useState<ReportNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const seenIds = useRef<Set<string>>(new Set());
  const isMounted = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchLatest = useCallback(async () => {
    if (!token) return;
    try {
      const r = await api<{ success: true; items: any[] }>(
        '/api/admin/rekap?limit=20',
        { headers: authHeaders(token) },
      );
      const incoming = (r.items || []).slice(0, 20);

      if (!isMounted.current) {
        // Pertama kali: seed seenIds tanpa memunculkan notif
        for (const it of incoming) if (it.id) seenIds.current.add(it.id);
        isMounted.current = true;
        return;
      }

      const newItems: ReportNotification[] = [];
      for (const it of incoming) {
        if (!it.id || seenIds.current.has(it.id)) continue;
        seenIds.current.add(it.id);
        const latv = Number(it.lat ?? it.latitude);
        const lngv = Number(it.lng ?? it.longitude);
        newItems.push({
          id: it.id,
          reportId: it.reportId,
          categoryId: it.categoryId,
          subcategoryId: it.subcategoryId,
          categoryName: it.categoryName,
          subcategoryName: it.subcategoryName,
          lokasi: it.lokasi,
          pelapor: it.pelapor,
          waktuSubmit: it.waktuSubmit,
          jumlahFoto: it.jumlahFoto,
          hasGps: Number.isFinite(latv) && Number.isFinite(lngv),
          seenAt: Date.now(),
        });
      }

      if (newItems.length) {
        setItems(prev => [...newItems, ...prev].slice(0, MAX_NOTIFS));
        setUnreadCount(c => c + newItems.length);
      }
    } catch { /* gagal poll — abaikan, coba lagi nanti */ }
  }, [token]);

  /* Pasang interval polling */
  useEffect(() => {
    if (!token) return;
    void fetchLatest();
    timerRef.current = setInterval(fetchLatest, POLL_INTERVAL_MS);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [fetchLatest, token]);

  const markAllRead = useCallback(() => setUnreadCount(0), []);
  const dismiss = useCallback((id: string) => setItems(p => p.filter(x => x.id !== id)), []);
  const dismissAll = useCallback(() => { setItems([]); setUnreadCount(0); }, []);
  const refresh = useCallback(() => void fetchLatest(), [fetchLatest]);

  return { items, unreadCount, markAllRead, dismiss, dismissAll, refresh };
}
