/**
 * Halaman Panduan Operasional SADEWA Admin.
 *
 * Menyediakan panduan lengkap dalam format akordeon yang dapat dicari:
 *   - Alur membuat laporan (Google Form style)
 *   - Format & Parser (merancang formulir kustom)
 *   - Kategori, Subkategori & Folder Drive
 *   - Peta Laporan & Pemetaan Kerawanan
 *   - Rekap, Cetak & Ekspor
 *   - Pengguna, Peran & Keamanan
 *   - Pemakaian sehari-hari & PWA
 *   - Tips & Pintasan keyboard
 */
import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen, ChevronDown, ClipboardCheck, FileText, FolderTree, MapPinned,
  Palette, Printer, ShieldCheck, Smartphone, TableProperties, Trash2, Wand2,
  Send, ArrowRight, Lightbulb, Search, Keyboard, Info, MessageSquare, Camera,
  CheckCircle2, Settings, Users,
} from 'lucide-react';
import { cn } from '@/lib/cn';

interface Step {
  text: string;
  important?: boolean;
}

interface Section {
  id: string;
  title: string;
  icon: any;
  intro: string;
  steps: (string | Step)[];
  tips?: string[];
  warnings?: string[];
  links?: { label: string; to: string }[];
  keywords?: string;
}

const normalStep = (s: string | Step): string => typeof s === 'string' ? s : s.text;

const SECTIONS: Section[] = [
  {
    id: 'alur-laporan',
    title: 'Alur Membuat Laporan',
    icon: ClipboardCheck,
    intro: 'Menu Buat Laporan menggunakan kolom terstruktur persis seperti Google Form — tidak perlu menempel teks mentah dari WhatsApp.',
    keywords: 'buat laporan input foto kamera galeri draft kirim whatsapp kolom tanggal jam lokasi',
    steps: [
      'Buka menu Buat Laporan, pilih Kategori lalu Subkategori — definisi kolom otomatis mengikuti format subkategori tersebut.',
      'Isi setiap kolom: teks singkat & paragraf biasa; tanggal memakai kalender (date picker); jam memakai pemilih jam WIB; lokasi membuka peta Leaflet — klik atau geser pin, alamat muncul otomatis via reverse geocoding OSM.',
      'Kolom dropdown memilih satu nilai; radio memilih satu dari tombol; checklist mencentang beberapa pilihan sekaligus; kolom angka menerima nilai numerik.',
      'Tambah dokumentasi foto dari kamera atau galeri; urutkan dengan tombol naik/turun atau drag & drop. Foto otomatis dikompresi, diberi watermark instansi + QR, dan koordinat EXIF/OCR dipakai untuk titik peta.',
      { text: 'Panel Kelengkapan Kolom menandai kolom wajib yang belum terisi; pratinjau pesan WhatsApp tersusun langsung dari nilai kolom.', important: true },
      'Tekan Kirim Laporan: ID laporan dibuat server, foto diunggah ke folder Drive per tanggal, data laporan tersimpan di Firestore. Tombol Bagikan ke WhatsApp membuka pesan terisi otomatis.',
    ],
    tips: [
      'Gunakan Simpan Draft bila jaringan lemah — draft beserta fotonya tersimpan di server dan dapat dimuat kembali kapan saja.',
      'Draft aktif ditandai titik hijau pada tombol Draft dan otomatis terhapus setelah laporan benar-benar terkirim.',
      'Kolom tanggal otomatis diisi hari ini; kolom jam otomatis diisi jam sekarang saat subkategori dipilih.',
    ],
    links: [{ label: 'Buka Buat Laporan', to: '/input' }],
  },
  {
    id: 'format-parser',
    title: 'Format & Parser — Merancang Kolom Laporan',
    icon: Wand2,
    intro: 'Menu Format & Parser adalah perancang formulir laporan: setiap subkategori memiliki daftar kolom yang sepenuhnya dapat dikustomisasi seperti Google Form.',
    keywords: 'format parser kolom tipe teks tanggal jam lokasi dropdown radio checklist foto template whatsapp token',
    steps: [
      'Pilih Subkategori pada panel kiri — seluruh pengaturan kolom, template teks, dan template WhatsApp milik subkategori itu.',
      'Klik Tambah Kolom lalu pilih tipe kontrol: Teks singkat, Paragraf, Angka, Tanggal, Jam, Tanggal & jam, Dropdown, Pilihan (radio), Checklist, Lokasi (peta), Foto, atau File.',
      'Tulis label kolom (pertanyaan untuk petugas), atur Wajib/opsional, urutan (tombol naik/turun), duplikat, dan hapus.',
      'Buka Detail tiap kolom untuk mengatur alias parser (variasi label pada teks WA lama), placeholder, teks bantuan, dan daftar opsi (dropdown/radio/checklist).',
      { text: 'Pratinjau Form di panel kanan menampilkan persis kontrol yang akan dipakai petugas — isi sampel untuk melihat pratinjau pesan WhatsApp langsung.', important: true },
      'Template WhatsApp memakai token {key} yang diisi otomatis dari nilai kolom. Token meta tersedia: {reportId}, {jumlahFoto}, {folderUrl}, {tanggalSubmit}.',
      'Klik tombol Susun dari kolom untuk merakit surat laporan standar (Kepada Yth., bagian kolom, personil, tembusan) — dapat langsung diedit.',
      'Gunakan Impor/Ekspor JSON untuk memindahkan format antar subkategori atau mencadangkan konfigurasi.',
    ],
    tips: [
      'Template teks tetap berguna sebagai rujukan parser: tombol "Derive kolom dari template" menggali kolom dari pola LABEL: secara otomatis.',
      'Alias memastikan laporan WhatsApp lama (sebelum kolom dikonfigurasi) tetap terbaca meski label kolom berubah.',
      'Kolom tipe Lokasi membuka peta Leaflet — petugas tinggal klik titik, koordinat dan alamat terisi otomatis via OSM.',
    ],
    links: [{ label: 'Buka Format & Parser', to: '/format' }],
  },
  {
    id: 'kategori-folder',
    title: 'Kategori, Subkategori & Folder Drive',
    icon: FolderTree,
    intro: 'Struktur data laporan: kategori induk (mis. Kebakaran, Satpol PP) dan subkategori pelaksanaannya, lengkap penunjukan penyimpanan Drive & sheet ekspor.',
    keywords: 'kategori subkategori folder drive ikon logo aktifkan provision sheet ekspor',
    steps: [
      'Buat kategori: nama, slug, deskripsi, urutan, folder Drive. Logo kategori dipilih otomatis (Damkar/Satpol PP) sesuai nama kategori.',
      'Tambahkan subkategori pada kategori terkait, lengkapi folder Drive serta tab sheet laporan/foto/narasi bila ekspor dipakai.',
      'Pilih ikon subkategori dari galeri React icon (SVG) — bukan foto — sehingga tampil tajam di segala ukuran. Gunakan pencarian: ketik "kebakaran", "piket", dll.',
      'Klik Aktifkan Drive untuk menyiapkan folder Drive dan spreadsheet ekspor opsional secara otomatis; status siap ditandai lencana hijau.',
      { text: 'Kolom format (Google Form style) diatur di menu Format & Parser — bukan di halaman ini.', important: true },
      'Tab Statistik menampilkan ringkasan jumlah subkategori, kolom format, dan template WA per kategori.',
    ],
    tips: [
      'Gunakan tab Statistik Kategori untuk melihat mana yang belum punya format/template WA.',
      'Tombol Duplikat subkategori membuat salinan beserta kolom formatnya (ikon, sheet, folder dikosongkan) — berguna untuk subkategori serupa.',
    ],
    links: [{ label: 'Buka Kategori & Folder', to: '/kategori' }],
  },
  {
    id: 'rekap',
    title: 'Rekap Laporan — Spreadsheet Admin',
    icon: TableProperties,
    intro: 'Rekap Laporan menampilkan kolom tabel yang mengikuti header format subkategori — persis kolom Google Form yang dirancang. Tersedia view tabel dan kartu.',
    keywords: 'rekap tabel kartu filter kategori tanggal GPS lokasi foto berita acara cetak ekspor CSV sheet',
    steps: [
      'Filter kategori/subkategori/rentang tanggal; kolom tabel otomatis mengikuti definisi format sehingga tidak ada data terpotong.',
      'View Tabel: semua kolom format ditampilkan, kolom Lokasi yang ada GPS dapat diklik untuk melihat modal peta embed Google Maps.',
      'View Kartu: tampilan ringkasan per laporan — nyaman untuk layar kecil dan inspeksi cepat.',
      'Klik ID laporan untuk melihat detail lengkap (semua kolom, peta GPS, foto).',
      'Aksi per baris: cetak Berita Acara, kirim ulang WA (template format aktif), buka Drive, sunting nilai kolom, pindah ke Sampah.',
      { text: 'Ekspor CSV langsung dari browser (kolom format + meta), atau Ekspor Google Sheet untuk data di cloud.', important: true },
      'Cetak Rekap menghasilkan tabel periode formal dengan kop surat dan tanda tangan dari Pengaturan.',
    ],
    tips: [
      'Centang beberapa baris untuk aksi massal (akan datang).',
      'Kolom tanggal di rekap ditampilkan dalam format Indonesia (Senin, 2 Juni 2026) bila formatnya ISO date.',
    ],
    links: [{ label: 'Buka Rekap Laporan', to: '/rekap' }],
  },
  {
    id: 'peta-pemetaan',
    title: 'Peta Laporan & Pemetaan Kerawanan',
    icon: MapPinned,
    intro: 'Dua fitur peta: Peta Laporan menampilkan titik GPS tiap laporan, sedangkan Pemetaan Kerawanan menilai wilayah (kecamatan/desa) dengan skor 1–5.',
    keywords: 'peta laporan GPS pemetaan kerawanan choropleth skor wilayah kecamatan desa cetak peta HD',
    steps: [
      'Peta Laporan: filter kategori, subkategori, rentang tanggal; tiap titik berwarna sesuai subkategori. Klik titik untuk detail + tautan Drive dan rute Google Maps.',
      'Basemap dapat diganti: OSM, Satelit (Esri), Hybrid (Google), Google Satellite.',
      { text: 'Pemetaan Kerawanan: pilih kategori risiko, mode wilayah (kecamatan/desa), beri skor 1–5 per wilayah. Statistik tampil langsung.', important: true },
      'Overlay titik laporan SADEWA dapat difilter agar analisis kerawanan selaras data operasional.',
      'Cetak peta kerawanan: pilih ukuran kertas (A4–A0), orientasi, kop, legenda, arah utara, skala, dan penandatangan.',
    ],
    tips: [
      'Tombol fullscreen di Peta Laporan memudahkan navigasi di lapangan.',
      'Pemetaan menyimpan skor di Firestore — perubahan skor dari satu perangkat langsung terlihat di perangkat lain.',
    ],
    links: [{ label: 'Buka Peta Laporan', to: '/peta' }, { label: 'Buka Pemetaan Kerawanan', to: '/pemetaan' }],
  },
  {
    id: 'pengguna-keamanan',
    title: 'Pengguna, Peran & Keamanan',
    icon: ShieldCheck,
    intro: 'Hak akses berbasis peran: superadmin mengelola seluruh konfigurasi, admin terikat scope kategori tertentu.',
    keywords: 'pengguna role scope superadmin admin aktif nonaktif password keamanan',
    steps: [
      'Buat akun admin: username (tidak dapat diubah), nama tampilan, password (min. 6 karakter), role, dan scope kategori.',
      'Admin hanya melihat/mengolah laporan dalam scope kategorinya — berlaku pada rekap, format, peta, dan input laporan.',
      'Toggle aktif/nonaktif langsung dari daftar; nonaktif otomatis mengakhiri sesi.',
      'Superadmin dapat me-reset password admin lain melalui tombol Edit.',
      'Ubah password sendiri kapan saja dari Pengaturan → Ubah Password (min. 8 karakter, huruf + angka).',
      { text: 'Sampah menyimpan laporan terhapus (soft delete) — superadmin/admin dapat memulihkan atau menghapus permanen.', important: true },
    ],
    tips: [
      'Jangan buat lebih dari satu superadmin tanpa koordinasi — perubahan konfigurasi global dapat saling menimpa.',
      'Scope admin yang terlalu luas (semua kategori) sama fungsinya dengan superadmin tanpa hak ubah pengguna.',
    ],
    links: [{ label: 'Buka Pengguna & Role', to: '/pengguna' }, { label: 'Buka Sampah', to: '/sampah' }],
  },
  {
    id: 'pwa-shortcut',
    title: 'Pintasan Keyboard & Mode Aplikasi',
    icon: Keyboard,
    intro: 'SADEWA Admin dapat dipasang sebagai aplikasi (PWA) dan mendukung pintasan keyboard untuk navigasi cepat.',
    keywords: 'PWA install aplikasi shortcut keyboard ctrl+k command palette pintasan',
    steps: [
      'Navigasi cepat: tekan Ctrl+K (Windows/Linux) atau ⌘K (Mac) untuk membuka Palet Perintah — ketik nama menu atau modul.',
      'Ketik sebagian nama menu (mis. "buat", "rekap", "peta") — daftar rute menyaring otomatis, tekan Enter untuk buka.',
      'Install sebagai PWA: buka Pengaturan → klik Pasang Aplikasi (Android/Chrome) atau Tambah ke Layar Utama (iPhone Safari → ikon Share).',
      'Mode terang/gelap: klik ikon matahari/bulan di topbar, tersimpan per perangkat.',
      'Draft laporan tersimpan di server — bisa dilanjutkan di perangkat berbeda.',
    ],
    tips: [
      'Palet Perintah (Ctrl+K) juga tersedia di tombol ikon Command (⌘) di topbar.',
      'Pintasan keyboard viewer foto: ← → navigasi, +/− zoom, Esc tutup.',
      'Di layar rekap: tombol Tabel/Kartu beralih tampilan tanpa memuat ulang data.',
    ],
    links: [{ label: 'Buka Pengaturan', to: '/pengaturan' }],
  },
  {
    id: 'cetak-ekspor',
    title: 'Cetak & Ekspor Dokumen',
    icon: Printer,
    intro: 'SADEWA Admin menghasilkan dokumen formal: Berita Acara per laporan, Rekap tabel periode, dan Peta Kerawanan HD (berbagai ukuran kertas).',
    keywords: 'cetak berita acara rekap kop surat tanda tangan ekspor CSV sheet peta HD',
    steps: [
      'Kop surat, instansi, logo, alamat, tanda tangan — dikonfigurasi superadmin di Pengaturan → Format Cetak / Kop.',
      'Berita Acara: klik ikon FileSignature (✍) di kolom Aksi rekap; pratinjau PDF muncul sebelum dicetak.',
      'Rekap tabel: tombol Cetak di halaman rekap; sesuaikan orientasi (portrait/landscape) di pratinjau.',
      { text: 'Peta Kerawanan HD: tombol Print di Pemetaan Kerawanan; pilih ukuran A4–A0, DPI, dan elemen peta (legenda, skala, utara, kop, TTD).', important: true },
      'Ekspor CSV: langsung dari browser tanpa server — semua kolom format ikut diekspor.',
      'Ekspor Google Sheet: data ditulis ke tab sheet yang dikonfigurasi pada subkategori.',
    ],
    tips: [
      'Logo kop dapat diisi URL gambar publik atau pilih logo bawaan (Satpol PP/Damkar/Kabupaten Ponorogo).',
      'Kop surat tersimpan di Firestore — perubahan dari superadmin berlaku untuk semua pengguna.',
    ],
    links: [{ label: 'Pengaturan Kop Surat', to: '/pengaturan' }],
  },
];

function highlight(text: string, needle: string): React.ReactNode {
  if (!needle) return text;
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-amber-200 dark:bg-amber-700/50 text-inherit rounded">{text.slice(idx, idx + needle.length)}</mark>
      {highlight(text.slice(idx + needle.length), needle)}
    </>
  );
}

function SectionCard({
  section, open, onToggle, q,
}: { section: Section; open: boolean; onToggle: () => void; q: string }) {
  const nav = useNavigate();
  const Icon = section.icon;
  return (
    <div className={cn('overflow-hidden rounded-2xl border bg-white dark:bg-[#0F172A] shadow-sm transition-all', open ? 'border-blue-200/60 dark:border-blue-900/40' : 'border-slate-200 dark:border-slate-800')}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-4 text-left transition hover:bg-slate-50/60 dark:hover:bg-slate-800/20"
      >
        <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl transition', open ? 'bg-blue-600 text-white shadow-sm' : 'bg-blue-500/10 text-blue-600 dark:text-blue-300')}>
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">
            {highlight(section.title, q)}
          </span>
          <span className="mt-0.5 block truncate text-xs text-slate-500">
            {highlight(section.intro.slice(0, 80), q)}{section.intro.length > 80 ? '…' : ''}
          </span>
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-5">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300 mb-4">
            {highlight(section.intro, q)}
          </p>

          <ol className="space-y-3">
            {section.steps.map((step, i) => {
              const text = normalStep(step);
              const imp = typeof step !== 'string' && step.important;
              return (
                <li key={i} className="flex gap-3 text-sm leading-relaxed">
                  <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[11px] font-bold mt-0.5', imp ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300')}>
                    {i + 1}
                  </span>
                  <span className={cn('min-w-0', imp ? 'font-semibold text-blue-700 dark:text-blue-300' : 'text-slate-600 dark:text-slate-300')}>
                    {highlight(text, q)}
                  </span>
                </li>
              );
            })}
          </ol>

          {section.tips?.length ? (
            <div className="mt-4 space-y-2 rounded-xl border border-amber-500/20 bg-amber-500/5 dark:bg-amber-950/20 px-3.5 py-3">
              {section.tips.map((tip, i) => (
                <p key={i} className="flex gap-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {highlight(tip, q)}
                </p>
              ))}
            </div>
          ) : null}

          {section.warnings?.length ? (
            <div className="mt-3 space-y-2 rounded-xl border border-rose-500/20 bg-rose-500/5 dark:bg-rose-950/20 px-3.5 py-3">
              {section.warnings.map((w, i) => (
                <p key={i} className="flex gap-2 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {highlight(w, q)}
                </p>
              ))}
            </div>
          ) : null}

          {section.links?.length ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {section.links.map(l => (
                <button
                  key={`${l.to}-${l.label}`}
                  type="button"
                  onClick={() => nav(l.to)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 transition hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400"
                >
                  {l.label}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default function Panduan() {
  const [openId, setOpenId] = useState<string>(SECTIONS[0].id);
  const [q, setQ] = useState('');

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return SECTIONS;
    return SECTIONS.filter(s =>
      `${s.title} ${s.intro} ${s.keywords || ''} ${s.steps.map(normalStep).join(' ')} ${(s.tips || []).join(' ')}`.toLowerCase().includes(needle),
    );
  }, [q]);

  return (
    <div className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-blue-200/60 dark:border-blue-900/40 bg-gradient-to-br from-blue-600 to-blue-700 px-5 py-6 sm:px-6">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-400/40 bg-blue-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-blue-100 mb-3">
            <BookOpen className="h-3 w-3" />Panduan Lengkap
          </div>
          <h2 className="text-xl font-extrabold text-white">Panduan Operasional SADEWA Admin</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-blue-200">
            Semua yang perlu diketahui petugas dan admin: membuat laporan berbasis kolom, merancang format Google Form, mengelola kategori, memetakan laporan & kerawanan, merekap, mencetak, hingga mengatur pengguna dan keamanan.
          </p>
        </div>
        <div className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-blue-500/20" />
        <div className="pointer-events-none absolute -bottom-10 right-24 h-24 w-24 rounded-full bg-blue-400/20" />
      </div>

      {/* Navigasi topik cepat */}
      <div className="flex flex-wrap gap-2">
        {SECTIONS.map(s => {
          const I = s.icon;
          const on = openId === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => { setOpenId(s.id); setQ(''); }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                on
                  ? 'border-blue-500 bg-blue-600 text-white shadow-sm'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-blue-400',
              )}
            >
              <I className="h-3.5 w-3.5" />
              {s.title.split('—')[0].split('(')[0].trim().split(' ').slice(0, 3).join(' ')}
            </button>
          );
        })}
      </div>

      {/* Pencarian */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Cari topik panduan — mis: lokasi, foto, kop surat, cetak peta…"
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] py-2.5 pl-9 pr-4 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition"
        />
        {q && <p className="mt-1 text-xs text-slate-500 px-1">{filtered.length} bagian ditemukan</p>}
      </div>

      {/* Daftar akordeon */}
      <div className="space-y-3">
        {filtered.map(s => (
          <SectionCard
            key={s.id}
            section={s}
            open={openId === s.id || !!q}
            onToggle={() => setOpenId(cur => cur === s.id ? '' : s.id)}
            q={q}
          />
        ))}
        {!filtered.length && (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-slate-500">
            <BookOpen className="mx-auto mb-2 h-6 w-6 text-slate-300" />
            Tidak ditemukan topik untuk "<b>{q}</b>". Coba kata kunci lain.
          </div>
        )}
      </div>

      {/* Kartu ringkasan fitur */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { icon: Send, t: 'Kirim Laporan', d: 'Kolom terstruktur + foto watermark GPS + WA otomatis.', to: '/input' },
          { icon: Printer, t: 'Cetak & Ekspor', d: 'Berita Acara, Rekap berkop, Google Sheet, peta HD.', to: '/rekap' },
          { icon: Palette, t: 'Pemetaan Kerawanan', d: 'Skor wilayah 1–5, statistik, cetak A0–A4.', to: '/pemetaan' },
          { icon: Trash2, t: 'Sampah Aman', d: 'Hapus laporan selalu lewat Sampah — dapat dipulihkan.', to: '/sampah' },
        ].map(x => {
          const I = x.icon;
          return (
            <button key={x.t} type="button" onClick={() => { const nav = document.createElement('a'); nav.href = x.to; nav.click(); }}
              className="group flex items-start gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-blue-400 hover:shadow-md">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 transition group-hover:bg-blue-500 group-hover:text-white">
                <I className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{x.t}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{x.d}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Pintasan keyboard */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <Keyboard className="h-4 w-4 text-blue-500" />Pintasan Keyboard
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          {[
            { keys: ['Ctrl', 'K'], label: 'Buka Palet Perintah (navigasi cepat)' },
            { keys: ['Esc'], label: 'Tutup dialog / modal / palet perintah' },
            { keys: ['←', '→'], label: 'Navigasi foto di viewer / lightbox' },
            { keys: ['+'], label: 'Perbesar foto di viewer' },
            { keys: ['-'], label: 'Perkecil foto di viewer' },
            { keys: ['Enter'], label: 'Konfirmasi pilihan di palet/dropdown' },
          ].map(s => (
            <div key={s.label} className="flex items-center gap-2">
              <div className="flex items-center gap-1 shrink-0">
                {s.keys.map((k, i) => (
                  <React.Fragment key={`${k}-${i}`}>
                    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-800 px-1.5 font-mono text-[10px] font-bold text-slate-600 dark:text-slate-300 shadow-sm">{k}</kbd>
                    {i < s.keys.length - 1 && <span className="text-slate-400 text-[11px]">+</span>}
                  </React.Fragment>
                ))}
              </div>
              <span className="text-slate-600 dark:text-slate-300 leading-snug">{s.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
