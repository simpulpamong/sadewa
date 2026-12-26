/**
 * Hook PWA install prompt — mendeteksi apakah aplikasi bisa dipasang,
 * menyembunyikan card setelah terpasang, dan menangani iOS Safari (manual).
 */
import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export interface InstallPromptState {
  /** Apakah card install harus ditampilkan. */
  show: boolean;
  /** Dapat menampilkan dialog install browser (non-iOS). */
  canPrompt: boolean;
  /** Sedang dalam proses install. */
  installing: boolean;
  /** iOS/iPadOS (instruksi manual Share → Add to Home Screen). */
  isiOS: boolean;
  /** Jalankan dialog install. */
  install: () => Promise<void>;
}

function isInStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.startsWith('android-app://')
  );
}

function detectIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !(window as any).MSStream;
}

export function useInstallPrompt(): InstallPromptState {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isInStandaloneMode);
  const [installing, setInstalling] = useState(false);
  const isiOS = detectIOS();

  useEffect(() => {
    if (installed) return;

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, [installed]);

  const install = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const result = await deferredPrompt.userChoice;
      if (result.outcome === 'accepted') {
        setInstalled(true);
        setDeferredPrompt(null);
      }
    } finally {
      setInstalling(false);
    }
  };

  const canPrompt = !!deferredPrompt;
  const show = !installed && (canPrompt || (isiOS && !isInStandaloneMode()));

  return { show, canPrompt, installing, isiOS, install };
}
