/** Resolve path/nama file untuk foto yang disimpan sebagai path, atau null. */
export function resolveKategoriImage(image?: string | number | null): string | null {
  if (image === null || image === undefined || image === '') return null;
  const s = String(image).trim();
  if (!s) return null;
  if (s.startsWith('/') || s.startsWith('http://') || s.startsWith('https://')) return s;
  return null;
}
