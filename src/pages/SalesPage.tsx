import { Ban, Printer, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { PAYMENT_LABELS, SALE_STATUS_LABELS, UNIT_LABELS, type ProductUnit } from '../../shared/labels';
import type { SaleDetail, SaleListRow } from '../../shared/types';
import { ReceiptModal } from '../components/ReceiptModal';
import { Badge, Confirm, DataTable, Field, Modal, PageHeader, Pager, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { can, useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';
import { egp, parseQty, qty, shortDateTime } from '../utils/format';

const LIMIT = 25;
const tone = (s: SaleListRow['status']) => (s === 'COMPLETED' ? 'green' : s === 'CANCELLED' ? 'red' : 'amber');

export default function SalesPage() {
  const user = useAuth((s) => s.user);
  const all = can(user, 'sales.view_all');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const { data, loading, reload } = useLoad(() => api.sales({
    limit: LIMIT, offset, ...(search ? { search } : {}), ...(status ? { status } : {}), ...(method ? { paymentMethod: method } : {}), ...(from ? { dateFrom: from } : {}), ...(to ? { dateTo: to } : {}),
  }), [search, status, method, from, to, offset]);
  const reset = (fn: () => void) => { fn(); setOffset(0); };

  return (
    <div>
      <PageHeader title={all ? 'المبيعات' : 'الفواتير'} subtitle={all ? 'كل الفواتير' : 'فواتيرك أنت فقط'} />
      <div className="card mb-4 grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Field label="بحث (رقم الفاتورة / العميل / الكاشير)"><input className="field" value={search} onChange={(e) => reset(() => setSearch(e.target.value))} placeholder="INV-..." /></Field>
        <Field label="الحالة"><select className="field" value={status} onChange={(e) => reset(() => setStatus(e.target.value))}><option value="">الكل</option>{Object.entries(SALE_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="طريقة الدفع"><select className="field" value={method} onChange={(e) => reset(() => setMethod(e.target.value))}><option value="">الكل</option>{Object.entries(PAYMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="من تاريخ"><input type="date" className="field" value={from} onChange={(e) => reset(() => setFrom(e.target.value))} /></Field>
        <Field label="إلى تاريخ"><input type="date" className="field" value={to} onChange={(e) => reset(() => setTo(e.target.value))} /></Field>
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <>
          <DataTable rows={data?.rows ?? []} rowKey={(r) => r.id} onRowClick={(r) => setOpenId(r.id)} empty="لا توجد مبيعات حتى الآن" columns={[
            { header: 'رقم الفاتورة', cell: (r) => <span dir="ltr" className="font-semibold">{r.invoiceNo}</span> }, { header: 'التاريخ والوقت', cell: (r) => shortDateTime(r.soldAt) },
            { header: 'الكاشير', cell: (r) => r.cashier }, { header: 'العميل', cell: (r) => r.customer ?? '-' }, { header: 'الإجمالي', cell: (r) => <b>{egp(r.total)}</b> },
            { header: 'طريقة الدفع', cell: (r) => PAYMENT_LABELS[r.method] }, { header: 'الحالة', cell: (r) => <Badge tone={tone(r.status)}>{SALE_STATUS_LABELS[r.status]}</Badge> },
          ]} />
          <Pager total={data?.total ?? 0} limit={LIMIT} offset={offset} onChange={setOffset} />
          <p className="mt-2 text-sm text-brand-700">إجمالي النتائج: {data?.total ?? 0}</p>
        </>
      )}
      {openId !== null && <SaleModal id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
}

function SaleModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const user = useAuth((s) => s.user);
  const { data: sale, reload } = useLoad<SaleDetail>(() => api.sale(id), [id]);
  const [receipt, setReceipt] = useState(false);
  const [returning, setReturning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  if (!sale) return <Modal title="تفاصيل الفاتورة" onClose={onClose}><p className="p-6 text-center">جاري تحميل البيانات...</p></Modal>;
  const done = () => { reload(); onChanged(); };
  const canReturn = can(user, 'sales.refund') && sale.status !== 'CANCELLED' && sale.items.some((i) => i.returnedMilli < i.quantityMilli);
  const canCancel = can(user, 'sales.cancel') && sale.status === 'COMPLETED';
  return (
    <>
      <Modal title={`فاتورة ${sale.invoiceNo}`} onClose={onClose} width="max-w-3xl" footer={<>
        {canCancel && <button className="btn bg-red-600 text-white hover:bg-red-700" onClick={() => setCancelling(true)}><Ban className="h-4 w-4" /> إلغاء الفاتورة</button>}
        {canReturn && <button className="btn-ghost" onClick={() => setReturning(true)}><RotateCcw className="h-4 w-4" /> مرتجع</button>}
        <button className="btn-primary" onClick={() => setReceipt(true)}><Printer className="h-4 w-4" /> عرض / طباعة الفاتورة</button>
      </>}>
        <div className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
          <Info k="التاريخ" v={shortDateTime(sale.soldAt)} /><Info k="الكاشير" v={sale.cashier} /><Info k="العميل" v={sale.customer ?? '-'} />
          <Info k="الحالة" v={<Badge tone={tone(sale.status)}>{SALE_STATUS_LABELS[sale.status]}</Badge>} /><Info k="طريقة الدفع" v={PAYMENT_LABELS[sale.method]} />
          {sale.notes && <Info k="ملاحظات" v={sale.notes} />}{sale.cancelReason && <Info k="سبب الإلغاء" v={sale.cancelReason} />}
        </div>
        <DataTable rows={sale.items} rowKey={(i) => i.id} empty="" columns={[
          { header: 'المنتج', cell: (i) => i.productName }, { header: 'الكمية', cell: (i) => `${qty(i.quantityMilli)} ${UNIT_LABELS[i.unit as ProductUnit] ?? ''}` },
          { header: 'السعر', cell: (i) => egp(i.unitPrice) }, { header: 'الخصم', cell: (i) => egp(i.discountAmount) }, { header: 'الإجمالي', cell: (i) => egp(i.lineTotal - i.discountAmount) },
          { header: 'المرتجع', cell: (i) => (i.returnedMilli ? <Badge tone="amber">{qty(i.returnedMilli)}</Badge> : '-') },
        ]} />
        <div className="mt-4 ms-auto max-w-xs space-y-1">
          <Tot k="المجموع الفرعي" v={egp(sale.subtotal)} /><Tot k="الخصم" v={egp(sale.discountAmount)} /><Tot k={`الضريبة (${sale.taxRateBp / 100}%)`} v={egp(sale.taxAmount)} />
          <Tot k="الإجمالي" v={egp(sale.total)} bold />{sale.refunded > 0 && <Tot k="المرتجعات" v={egp(sale.refunded)} />}
          {sale.payments.map((p, i) => <Tot key={i} k={`دفع ${PAYMENT_LABELS[p.method]}`} v={egp(p.amount) + (p.changeGiven ? ` (الباقي ${egp(p.changeGiven)})` : '')} />)}
        </div>
        {sale.returns.length > 0 && <div className="mt-4"><h3 className="mb-1 font-bold">المرتجعات</h3>{sale.returns.map((r) => (
          <div key={r.id} className="rounded-xl bg-amber-50 p-3 text-sm">{shortDateTime(r.createdAt)} - {r.userName} - <b>{egp(r.refundTotal)}</b> - {r.reason}<br />{r.items.map((i) => `${i.productName} × ${qty(i.quantityMilli)}`).join('، ')}</div>))}</div>}
      </Modal>
      {receipt && <ReceiptModal saleId={sale.id} onClose={() => setReceipt(false)} />}
      {returning && <ReturnModal sale={sale} onClose={() => setReturning(false)} onDone={() => { setReturning(false); done(); }} />}
      {cancelling && <CancelModal sale={sale} onClose={() => setCancelling(false)} onDone={() => { setCancelling(false); done(); }} />}
    </>
  );
}
const Info = ({ k, v }: { k: string; v: React.ReactNode }) => <div><div className="text-brand-700">{k}</div><div className="font-bold">{v}</div></div>;
const Tot = ({ k, v, bold }: { k: string; v: string; bold?: boolean }) => <div className={`flex justify-between ${bold ? 'border-t border-brand-100 pt-1 text-lg font-bold' : ''}`}><span>{k}</span><span>{v}</span></div>;

function ReturnModal({ sale, onClose, onDone }: { sale: SaleDetail; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    const items = Object.entries(q).map(([id, t]) => ({ saleItemId: Number(id), quantityMilli: parseQty(t) ?? 0 })).filter((i) => i.quantityMilli > 0);
    if (items.length === 0) { setErr('حدد كمية المرتجع لمنتج واحد على الأقل'); return; }
    if (reason.trim().length < 3) { setErr('سبب المرتجع مطلوب'); return; }
    setBusy(true);
    try { await api.returnSale({ saleId: sale.id, reason: reason.trim(), items }); toast.success('تم تسجيل المرتجع وتحديث المخزون'); onDone(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title="مرتجع من الفاتورة" onClose={onClose} width="max-w-2xl" footer={<><button className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy} onClick={submit}>تأكيد المرتجع</SubmitButton></>}>
      <div className="space-y-3">
        {sale.items.map((i) => { const left = i.quantityMilli - i.returnedMilli; return (
          <div key={i.id} className="flex items-center justify-between gap-3 rounded-xl border border-brand-100 p-3">
            <div><div className="font-bold">{i.productName}</div><div className="text-sm text-brand-700">المباع {qty(i.quantityMilli)} - المتاح للإرجاع {qty(left)}</div></div>
            <input className="field !w-28 text-center" placeholder="الكمية" inputMode="decimal" disabled={left <= 0} value={q[i.id] ?? ''} onChange={(e) => setQ({ ...q, [i.id]: e.target.value })} aria-label={`كمية مرتجع ${i.productName}`} />
          </div>); })}
        <Field label="سبب المرتجع"><input className="field" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
        {err && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{err}</p>}
      </div>
    </Modal>
  );
}

function CancelModal({ sale, onClose, onDone }: { sale: SaleDetail; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    if (reason.trim().length < 3) { setErr('سبب الإلغاء مطلوب'); return; }
    setBusy(true);
    try { await api.cancelSale(sale.id, reason.trim()); toast.success('تم إلغاء الفاتورة وإرجاع المخزون'); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Confirm title="إلغاء الفاتورة" danger busy={busy} confirmLabel="إلغاء الفاتورة" onCancel={onClose} onConfirm={go} message={
      <div className="space-y-3"><p>سيتم إلغاء الفاتورة <b dir="ltr">{sale.invoiceNo}</b> وإرجاع كل الكميات للمخزون. لن يتم حذف الفاتورة من السجل.</p>
        <Field label="سبب الإلغاء" error={err}><input className="field" value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} autoFocus maxLength={200} /></Field></div>} />
  );
}
