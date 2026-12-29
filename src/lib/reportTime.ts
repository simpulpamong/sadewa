/** Waktu kirim laporan dalam epoch ms; dokumen lama menyimpannya sebagai Timestamp Firestore. */
export function reportMillis(report: { createdAt?: unknown }): number {
  const value = report.createdAt as any;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  const seconds = Number(value?._seconds ?? value?.seconds);
  return Number.isFinite(seconds) ? seconds * 1000 : Number(value) || 0;
}

/** Tanggal kirim (YYYY-MM-DD) menurut WIB. `waktuSubmit` berformat id-ID dan tidak dapat dibaca Date.parse. */
export function reportDay(report: { createdAt?: unknown }): string {
  return new Date(reportMillis(report) + 7 * 3_600_000).toISOString().slice(0, 10);
}

export function inDateRange(report: { createdAt?: unknown }, start?: string, end?: string): boolean {
  const day = reportDay(report);
  return (!start || day >= start) && (!end || day <= end);
}
