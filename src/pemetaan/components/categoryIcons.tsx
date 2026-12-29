/**
 * Pemetaan ikon kategori peta → komponen Lucide.
 * Dipakai bersama oleh panel kontrol peta dan dialog kategori.
 */
import {
  Building2, Car, CloudRain, Droplets, Factory, Flame, Landmark,
  Map as MapIcon, Mountain, ShieldAlert, TriangleAlert, Zap,
  type LucideIcon,
} from 'lucide-react';

export const CATEGORY_ICON_COMPONENTS: Record<string, LucideIcon> = {
  Flame,
  CloudRain,
  Mountain,
  Droplets,
  Car,
  Zap,
  TriangleAlert,
  Factory,
  Building2,
  Landmark,
  Map: MapIcon,
  ShieldAlert,
};

export function CategoryIcon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const Icon = CATEGORY_ICON_COMPONENTS[name] ?? MapIcon;
  return <Icon size={size} className={className} />;
}
