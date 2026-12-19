import { Loader2, X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

export function PageHeader({ title, actions, subtitle }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">{title}</h1>{subtitle && <p className="text-sm text-brand-700">{subtitle}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

export function Modal({ title, onClose, children, footer, width = 'max-w-lg' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`flex max-h-[92vh] w-full flex-col rounded-2xl bg-white shadow-2xl ${width}`}>
        <div className="flex items-center justify-between border-b border-brand-100 px-5 py-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} aria-label="إغلاق" className="rounded-lg p-1 hover:bg-brand-50"><X className="h-5 w-5" /></button>
        </div>
        <div className="overflow-auto p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-brand-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Confirm({ title, message, confirmLabel = 'تأكيد', danger, busy, onConfirm, onCancel }: {
  title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel} footer={<>
      <button className="btn-ghost" onClick={onCancel} disabled={busy}>إلغاء</button>
      <button className={danger ? 'btn bg-red-600 text-white hover:bg-red-700' : 'btn-primary'} onClick={onConfirm} disabled={busy}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}{confirmLabel}
      </button>
    </>}>
      <div className="text-base leading-relaxed">{message}</div>
    </Modal>
  );
}

export function Field({ label, error, children, hint }: { label: string; error?: string | undefined; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-brand-700">{hint}</span>}
      {error && <span className="mt-1 block text-sm font-semibold text-red-700" role="alert">{error}</span>}
    </label>
  );
}

const TONES = { green: 'bg-green-100 text-green-800', red: 'bg-red-100 text-red-800', amber: 'bg-amber-100 text-amber-800', gray: 'bg-gray-100 text-gray-700', brand: 'bg-brand-100 text-brand-700' } as const;
export function Badge({ tone = 'gray', children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-bold ${TONES[tone]}`}>{children}</span>;
}

export function Empty({ message }: { message: string }) {
  return <div className="rounded-2xl border border-dashed border-brand-100 bg-white p-10 text-center text-brand-700">{message}</div>;
}

export interface Column<T> { header: string; cell: (row: T) => ReactNode; className?: string }
export function DataTable<T>({ columns, rows, empty, rowKey, onRowClick }: { columns: Column<T>[]; rows: T[]; empty: string; rowKey: (r: T) => string | number; onRowClick?: (r: T) => void }) {
  if (rows.length === 0) return <Empty message={empty} />;
  return (
    <div className="overflow-auto rounded-2xl border border-brand-100 bg-white">
      <table className="w-full text-start">
        <thead className="bg-brand-50 text-sm"><tr>{columns.map((c) => <th key={c.header} className={`whitespace-nowrap px-4 py-3 text-start font-bold ${c.className ?? ''}`}>{c.header}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className={`border-t border-brand-100 ${onRowClick ? 'cursor-pointer hover:bg-brand-50' : ''}`} onClick={() => onRowClick?.(r)}>
              {columns.map((c) => <td key={c.header} className={`px-4 py-2.5 ${c.className ?? ''}`}>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SubmitButton({ busy, children, onClick, disabled, className = 'btn-primary' }: { busy: boolean; children: ReactNode; onClick?: () => void; disabled?: boolean; className?: string }) {
  return (
    <button type="submit" className={className} disabled={busy || disabled} onClick={onClick}>
      {busy && <Loader2 className="h-4 w-4 animate-spin" />}{children}
    </button>
  );
}

export function Pager({ total, limit, offset, onChange }: { total: number; limit: number; offset: number; onChange: (offset: number) => void }) {
  if (total <= limit) return null;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.ceil(total / limit);
  return (
    <div className="mt-3 flex items-center justify-center gap-3">
      <button className="btn-ghost !py-1.5" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>السابق</button>
      <span className="text-sm">صفحة {page} من {pages}</span>
      <button className="btn-ghost !py-1.5" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>التالي</button>
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="card">
      <div className="text-sm text-brand-700">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone === 'good' ? 'text-green-700' : tone === 'bad' ? 'text-red-700' : ''}`}>{value}</div>
    </div>
  );
}
