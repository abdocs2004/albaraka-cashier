import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { MOVEMENT_LABELS, STOCK_STATUS_LABELS, UNIT_LABELS, type MovementType } from '../../shared/labels';
import type { InventoryRow } from '../../shared/types';
import { Badge, DataTable, Field, Modal, PageHeader, Pager, Stat, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';
import { egp, parseEgp, parseQty, qty, shortDateTime } from '../utils/format';

const MODES = { ADD: 'إضافة مخزون (شراء)', REMOVE: 'خصم مخزون', SET: 'تعديل جرد (الكمية الفعلية)', WASTE: 'تالف' } as const;

export default function InventoryPage() {
  const [tab, setTab] = useState<'stock' | 'log'>('stock');
  return (
    <div>
      <PageHeader title="المخزون" />
      <div className="mb-4 flex gap-2">
        {([['stock', 'الأرصدة'], ['log', 'سجل حركة المخزون']] as const).map(([k, l]) => <button key={k} className={`rounded-full px-5 py-2 font-bold ${tab === k ? 'bg-brand-600 text-white' : 'bg-white hover:bg-brand-50'}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'stock' ? <StockTab /> : <LogTab />}
    </div>
  );
}

function StockTab() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const { data, loading, reload } = useLoad(() => api.inventory({ ...(search ? { search } : {}), status }), [search, status]);
  const [adj, setAdj] = useState<InventoryRow | null>(null);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat label="قيمة المخزون (بسعر الشراء)" value={egp(data?.totalValue ?? 0)} /><Stat label="عدد المنتجات" value={data?.rows.length ?? 0} />
        <Stat label="مخزون منخفض" tone={data?.lowCount ? 'bad' : undefined} value={data?.lowCount ?? 0} /><Stat label="نفد المخزون" tone={data?.outCount ? 'bad' : undefined} value={data?.outCount ?? 0} />
      </div>
      <div className="card mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="بحث"><input className="field" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="حالة المخزون"><select className="field" value={status} onChange={(e) => setStatus(e.target.value)}><option value="ALL">الكل</option>{Object.entries(STOCK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <DataTable rows={data?.rows ?? []} rowKey={(r) => r.id} empty="لا توجد منتجات مطابقة للبحث" columns={[
          { header: 'المنتج', cell: (r) => <div><b>{r.name}</b><div className="text-xs text-brand-700">{r.categoryName}</div></div> },
          { header: 'المخزون الحالي', cell: (r) => <b>{qty(r.stockMilli)} <span className="text-xs font-normal">{UNIT_LABELS[r.unit]}</span></b> }, { header: 'الحد الأدنى', cell: (r) => qty(r.minStockMilli) },
          { header: 'الحالة', cell: (r) => <Badge tone={r.status === 'OUT' ? 'red' : r.status === 'LOW' ? 'amber' : 'green'}>{STOCK_STATUS_LABELS[r.status]}</Badge> },
          { header: 'سعر الشراء', cell: (r) => egp(r.costPrice) }, { header: 'سعر البيع', cell: (r) => egp(r.sellingPrice) }, { header: 'قيمة المخزون', cell: (r) => egp(r.stockValue) },
          { header: 'تعديل', cell: (r) => <button className="btn-ghost !px-3 !py-1.5" onClick={() => setAdj(r)} aria-label={`تعديل مخزون ${r.name}`}><SlidersHorizontal className="h-4 w-4" /> تعديل</button> },
        ]} />
      )}
      {adj && <AdjustForm row={adj} onClose={() => setAdj(null)} onSaved={() => { setAdj(null); reload(); }} />}
    </>
  );
}

function AdjustForm({ row, onClose, onSaved }: { row: InventoryRow; onClose: () => void; onSaved: () => void }) {
  const [mode, setMode] = useState<keyof typeof MODES>('ADD');
  const [q, setQ] = useState('');
  const [cost, setCost] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const m = parseQty(q);
    if (m === null) { setErr('أدخل كمية صحيحة'); return; }
    if (reason.trim().length < 2) { setErr('السبب مطلوب'); return; }
    const unitCost = mode === 'ADD' && cost.trim() ? parseEgp(cost) : undefined;
    if (unitCost === null) { setErr('سعر الشراء غير صحيح'); return; }
    setBusy(true);
    try {
      const r = await api.adjustStock({ productId: row.id, mode, quantityMilli: m, reason: reason.trim(), ...(unitCost !== undefined ? { unitCost } : {}) });
      toast.success(`تم تحديث المخزون: ${qty(r.previous)} ← ${qty(r.next)}`);
      onSaved();
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <Modal title={`تعديل مخزون: ${row.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="rounded-xl bg-brand-50 p-3">الرصيد الحالي: <b>{qty(row.stockMilli)} {UNIT_LABELS[row.unit]}</b></p>
        <Field label="نوع التعديل"><select className="field" value={mode} onChange={(e) => setMode(e.target.value as keyof typeof MODES)}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label={mode === 'SET' ? 'الكمية الفعلية بعد الجرد' : 'الكمية'}><input className="field" inputMode="decimal" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
        {mode === 'ADD' && <Field label="سعر الشراء الجديد (اختياري)" hint="يحدّث سعر شراء المنتج لحساب الأرباح لاحقاً"><input className="field" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>}
        <Field label="السبب"><input className="field" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
        {err && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{err}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>حفظ</SubmitButton></div>
      </form>
    </Modal>
  );
}

function LogTab() {
  const [type, setType] = useState('');
  const [product, setProduct] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const products = useLoad(() => api.products({}), []);
  const { data, loading } = useLoad(() => api.movements({ limit: 50, offset, ...(type ? { type } : {}), ...(product ? { productId: Number(product) } : {}), ...(from ? { dateFrom: from } : {}), ...(to ? { dateTo: to } : {}) }), [type, product, from, to, offset]);
  const reset = (f: () => void) => { f(); setOffset(0); };
  return (
    <>
      <div className="card mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Field label="المنتج"><select className="field" value={product} onChange={(e) => reset(() => setProduct(e.target.value))}><option value="">كل المنتجات</option>{(products.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="نوع الحركة"><select className="field" value={type} onChange={(e) => reset(() => setType(e.target.value))}><option value="">الكل</option>{Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="من تاريخ"><input type="date" className="field" value={from} onChange={(e) => reset(() => setFrom(e.target.value))} /></Field>
        <Field label="إلى تاريخ"><input type="date" className="field" value={to} onChange={(e) => reset(() => setTo(e.target.value))} /></Field>
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <>
          <DataTable rows={data?.rows ?? []} rowKey={(m) => m.id} empty="لا توجد حركات مخزون مطابقة" columns={[
            { header: 'التاريخ', cell: (m) => shortDateTime(m.createdAt) }, { header: 'المنتج', cell: (m) => <b>{m.productName}</b> },
            { header: 'النوع', cell: (m) => <Badge tone={m.changeMilli > 0 ? 'green' : 'amber'}>{MOVEMENT_LABELS[m.type as MovementType]}</Badge> },
            { header: 'الرصيد السابق', cell: (m) => qty(m.previousMilli) }, { header: 'التغيير', cell: (m) => <b dir="ltr" className={m.changeMilli > 0 ? 'text-green-700' : 'text-red-700'}>{m.changeMilli > 0 ? '+' : ''}{qty(m.changeMilli)}</b> },
            { header: 'الرصيد الجديد', cell: (m) => qty(m.newMilli) }, { header: 'السبب', cell: (m) => m.reason ?? '-' }, { header: 'المستخدم', cell: (m) => m.userName ?? '-' },
          ]} />
          <Pager total={data?.total ?? 0} limit={50} offset={offset} onChange={setOffset} />
        </>
      )}
    </>
  );
}
