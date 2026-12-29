/** Edit laporan tersimpan: kontrolnya sama dengan form input, dan fotonya bisa ditambah, diganti, atau dihapus. */
import { useMemo, useRef, useState } from 'react';
import { ImagePlus, Pencil, RefreshCw, Save, Trash2 } from 'lucide-react';
import { FieldControl } from '@/components/form/FormFieldCard';
import { Modal, useDialog } from '@/components/ui';
import { authHeaders } from '@/context/AuthContext';
import { api, invalidatePrefix } from '@/lib/api';
import { cn } from '@/lib/cn';
import { syncNote, type SideEffects } from '@/lib/syncNote';
import { effectiveFieldType, visibleFormFields } from '@/engine/fields';
import { isFilledValue, normalizeFieldValue, validateFormValues, valueAsText, type FieldValues } from '@/engine/formValues';
import type { FormatField } from '@/engine/fieldCodec';
import { sendPhoto } from '@/engine/transfer';
import { formatExifTime, readExif } from '@/features/input/lib/exif';
import { reverseGeocode } from '@/features/input/lib/geocoding';
import { processPhoto } from '@/features/input/lib/watermark';
import { MAX_PHOTO_KB, MAX_PHOTOS } from '@/features/input/lib/constants';

interface Photo { fileId?: string; link?: string; namaFile?: string }
interface Props {
  item: any;
  fields: FormatField[];
  token: string | null;
  onClose: () => void;
  /** Dipanggil setelah foto atau isian tersimpan agar daftar ikut segar. */
  onChanged: () => void;
  onSaved: (message: string) => void;
}

const photoKey = (photo: Photo) => photo.fileId || photo.link || '';
const thumbnail = (photo: Photo) => (photo.fileId ? `https://drive.google.com/thumbnail?id=${photo.fileId}&sz=w400` : photo.link);

export function EditReportModal({ item, fields: allFields, token, onClose, onChanged, onSaved }: Props) {
  const dialog = useDialog();
  const fields = useMemo(() => visibleFormFields(allFields), [allFields]);
  const stored: Record<string, unknown> = item.dynamicValues || item.parsed?.dynamic || {};
  const [initial] = useState<FieldValues>(() => Object.fromEntries(fields.map(f => [f.key, normalizeFieldValue(f, stored[f.key] ?? item[f.key])])));
  const [values, setValues] = useState(initial);
  const [photos, setPhotos] = useState<Photo[]>(item.photos || []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState<{ key: string; percent: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const target = useRef('');
  const busy = saving || Boolean(uploading);

  const changed = fields.filter(f => valueAsText(values[f.key]) !== valueAsText(initial[f.key]));
  const endpoint = `/api/admin/rekap/${item.id}`;

  const close = async () => {
    if (busy) return;
    if (changed.length && !await dialog.confirm({
      title: 'Tutup tanpa menyimpan?', message: `${changed.length} kolom yang sudah diubah akan hilang.`, confirmLabel: 'Tutup', cancelLabel: 'Lanjut edit', tone: 'warning',
    })) return;
    onClose();
  };

  const save = async () => {
    const issue = validateFormValues(changed, values)[0];
    if (issue) { setError(issue.message); return; }
    if (!changed.length) { onClose(); return; }
    setSaving(true); setError('');
    try {
      const result = await api<SideEffects>(endpoint, {
        method: 'PUT', headers: authHeaders(token),
        body: JSON.stringify({ values: Object.fromEntries(changed.map(f => [f.key, values[f.key]])) }),
      });
      onChanged();
      onSaved([`Laporan ${item.reportId || ''} diperbarui.`, syncNote(result)].filter(Boolean).join(' '));
      onClose();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  };

  const applyPhotos = (result: SideEffects & { photos: Photo[] }, message: string) => {
    setPhotos(result.photos);
    invalidatePrefix('/api/admin/rekap');
    onChanged();
    const note = syncNote(result);
    dialog.toast([message, note].filter(Boolean).join(' '), note ? 'warning' : 'success');
  };

  const pickPhoto = (replace = '') => { target.current = replace; fileInput.current?.click(); };

  const upload = async (file: File) => {
    const replace = target.current;
    setUploading({ key: replace, percent: 0 }); setError('');
    try {
      const exif = await readExif(file).catch(() => null);
      const [address, processed] = await Promise.all([
        exif?.gps ? reverseGeocode(exif.gps.lat, exif.gps.lng).catch(() => null) : null,
        processPhoto({ source: file, sourceKind: 'gallery', watermark: false, context: {} as any, maxBytes: MAX_PHOTO_KB * 1024 }),
      ]);
      if (!processed) throw new Error('Foto tidak dapat dibaca. Pilih berkas JPEG, PNG, atau WebP.');
      const result = await sendPhoto<SideEffects & { photos: Photo[] }>(`${endpoint}/photos`, {
        replace,
        foto: {
          data: processed.data, mime: processed.mime, source: 'gallery',
          meta: { lat: exif?.gps?.lat ?? null, lng: exif?.gps?.lng ?? null, datetime: exif ? formatExifTime(exif) : null, address: address?.full ?? null },
        },
      }, percent => setUploading({ key: replace, percent }), authHeaders(token));
      applyPhotos(result, replace ? 'Foto diganti. Foto lama dibuang dari Drive.' : 'Foto ditambahkan.');
    } catch (e: any) { setError(e.message); } finally { setUploading(null); }
  };

  const removePhoto = async (photo: Photo) => {
    if (!await dialog.confirm({
      title: 'Hapus foto', message: 'Foto dihapus dari laporan dan Spreadsheet, lalu dipindah ke Sampah Drive.', confirmLabel: 'Hapus', cancelLabel: 'Batal', tone: 'danger',
    })) return;
    setUploading({ key: photoKey(photo), percent: -1 }); setError('');
    try {
      const result = await api<SideEffects & { photos: Photo[] }>(`${endpoint}/photos?photo=${encodeURIComponent(photoKey(photo))}`, { method: 'DELETE', headers: authHeaders(token) });
      applyPhotos(result, 'Foto dihapus.');
    } catch (e: any) { setError(e.message); } finally { setUploading(null); }
  };

  const progress = (percent: number) => (
    <div className="absolute inset-0 grid place-items-center bg-slate-950/70 text-sm font-bold tabular-nums text-white">
      {percent < 0 ? 'Menghapus…' : `${Math.floor(percent)}%`}
      {percent >= 0 ? <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span className="block h-full bg-blue-500" style={{ width: `${percent}%` }} /></span> : null}
    </div>
  );

  return (
    <Modal
      open onClose={() => void close()} size="full" title={`Edit Laporan ${item.reportId || ''}`} icon={<Pencil className="h-4 w-4 text-amber-500" />}
      footer={<>
        {error ? <p role="alert" className="mr-auto text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}
        <button type="button" onClick={() => void close()} disabled={busy} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50 dark:border-slate-600">Batal</button>
        <button type="button" onClick={() => void save()} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
          <Save className="h-4 w-4" />{saving ? 'Menyimpan…' : 'Simpan'}
        </button>
      </>}
    >
      <div className="space-y-6">
        <section className="grid gap-4 sm:grid-cols-2">
          {fields.map(field => {
            const type = effectiveFieldType(field);
            const original = valueAsText(stored[field.key] as any).trim();
            return (
              <div key={field.key} className={cn('min-w-0', ['multiline', 'table', 'checklist', 'location', 'datetime'].includes(type) && 'sm:col-span-2')}>
                <div className="mb-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {field.label}{field.required ? <b className="ml-1 text-rose-500" aria-label="wajib">*</b> : null}
                </div>
                <FieldControl field={field as any} value={values[field.key]} disabled={busy} onChange={value => setValues(v => ({ ...v, [field.key]: value }))} />
                {original && !isFilledValue(values[field.key]) && !isFilledValue(initial[field.key])
                  ? <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">Isi lama “{original}” tidak cocok dengan jenis kolom. Dibiarkan bila tidak diisi ulang.</p> : null}
              </div>
            );
          })}
        </section>

        <section className="border-t border-slate-200 pt-5 dark:border-slate-800">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">Foto ({photos.length})</h4>
              <p className="text-xs text-slate-500">Perubahan foto langsung tersimpan ke Drive dan Spreadsheet.</p>
            </div>
            <button type="button" onClick={() => pickPhoto()} disabled={busy || photos.length >= MAX_PHOTOS}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800">
              <ImagePlus className="h-4 w-4" />Tambah foto
            </button>
          </div>
          <input ref={fileInput} type="file" accept="image/*" className="hidden" aria-label="Pilih foto"
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(file); }} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {photos.map((photo, i) => (
              <figure key={photoKey(photo) || i} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
                <div className="relative aspect-square bg-slate-100 dark:bg-slate-900">
                  <img src={thumbnail(photo)} alt={`Foto ${i + 1}`} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                  {uploading && uploading.key === photoKey(photo) ? progress(uploading.percent) : null}
                </div>
                <figcaption className="flex">
                  <button type="button" onClick={() => pickPhoto(photoKey(photo))} disabled={busy} className="flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800">
                    <RefreshCw className="h-3.5 w-3.5" />Ganti
                  </button>
                  <button type="button" onClick={() => void removePhoto(photo)} disabled={busy || photos.length === 1} title={photos.length === 1 ? 'Laporan wajib memiliki minimal satu foto' : undefined}
                    className="flex flex-1 items-center justify-center gap-1.5 border-l border-slate-200 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-40 dark:border-slate-700 dark:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />Hapus
                  </button>
                </figcaption>
              </figure>
            ))}
            {uploading && !uploading.key ? <div className="relative aspect-square overflow-hidden rounded-xl bg-slate-200 dark:bg-slate-800">{progress(uploading.percent)}</div> : null}
          </div>
        </section>
      </div>
    </Modal>
  );
}
