import { Plus, Trash2 } from 'lucide-react';
import { parseTable, serializeTable } from '@/engine/fieldCodec';

const MAX_ROWS = 50;

interface Props {
  label: string;
  columns: string[];
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

/** Kolom tabel: jumlah baris bebas, kolomnya ditentukan di Format & Parser. */
export function TableField({ label, columns, value, disabled, onChange }: Props) {
  const headers = columns.length ? columns : ['Isi'];
  const parsed = parseTable(value, headers.length);
  const rows = parsed.length ? parsed : [headers.map(() => '')];
  const commit = (next: string[][]) => onChange(next.length ? serializeTable(next) : '');
  const setCell = (row: number, column: number, text: string) =>
    commit(rows.map((cells, r) => (r === row ? cells.map((cell, c) => (c === column ? text : cell)) : cells)));

  return (
    <div role="group" aria-label={label}>
      <div className="relative overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 custom-scrollbar">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              <th scope="col" className="w-10 px-2 py-2 text-center">No</th>
              {headers.map((header, i) => <th key={`${header}-${i}`} scope="col" className="min-w-[130px] px-2 py-2">{header}</th>)}
              <th scope="col" className="w-10"><span className="sr-only">Hapus</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, row) => (
              <tr key={row} className="border-t border-slate-200 dark:border-slate-700">
                <td className="px-2 text-center text-xs tabular-nums text-slate-500">{row + 1}</td>
                {cells.map((cell, column) => (
                  <td key={column} className="p-1">
                    <input
                      type="text" value={cell} disabled={disabled}
                      aria-label={`${headers[column]}, baris ${row + 1}`}
                      onChange={e => setCell(row, column, e.target.value)}
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-slate-800 hover:border-slate-200 focus:border-blue-500 focus:outline-none disabled:opacity-60 dark:text-slate-100 dark:hover:border-slate-700"
                    />
                  </td>
                ))}
                <td className="px-1 text-center">
                  <button
                    type="button" disabled={disabled || !parsed.length} aria-label={`Hapus baris ${row + 1}`}
                    onClick={() => commit(rows.filter((_, i) => i !== row))}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button" disabled={disabled || rows.length >= MAX_ROWS}
        onClick={() => commit([...rows, headers.map(() => '')])}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-blue-600 hover:bg-blue-500/10 disabled:opacity-40 dark:text-blue-400"
      >
        <Plus className="h-3.5 w-3.5" />Tambah baris
      </button>
    </div>
  );
}
