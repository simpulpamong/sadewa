/**
 * Logo kategori otomatis (berdasarkan nama/slug kategori):
 * - Damkar/kebakaran/pemadam/karhutla => /assets/damkar.webp
 * - Linmas/perlindungan masyarakat/hansip => /assets/linmas.webp
 * - Selain itu => /assets/satpol.webp
 */
export function isDamkarCategory(cat?: { id?: string; slug?: string; name?: string; description?: string; tone?: string } | null): boolean {
  if (!cat) return false;
  const hay = `${cat.slug || ''} ${cat.name || ''} ${cat.id || ''} ${cat.description || ''}`.toLowerCase();
  return hay.includes('damkar') || hay.includes('kebakaran') || hay.includes('pemadam') || hay.includes('karhutla');
}

export function isLinmasCategory(cat?: { id?: string; slug?: string; name?: string; description?: string; tone?: string } | null): boolean {
  if (!cat) return false;
  const hay = `${cat.slug || ''} ${cat.name || ''} ${cat.id || ''} ${cat.description || ''}`.toLowerCase();
  return hay.includes('linmas') || hay.includes('perlindungan masyarakat') || hay.includes('hansip');
}

export function getCategoryLogoSrc(cat?: { id?: string; slug?: string; name?: string; description?: string; tone?: string } | null): string {
  if (isDamkarCategory(cat)) return '/assets/damkar.webp';
  if (isLinmasCategory(cat)) return '/assets/linmas.webp';
  return '/assets/satpol.webp';
}

export function getCategoryLogoLabel(cat?: { id?: string; slug?: string; name?: string; description?: string; tone?: string } | null): string {
  if (isDamkarCategory(cat)) return 'Damkar';
  if (isLinmasCategory(cat)) return 'Linmas';
  return 'Satpol PP';
}
