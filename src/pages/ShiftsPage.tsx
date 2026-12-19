import { Banknote, Lock, Printer } from 'lucide-react';
import { useState } from 'react';
import type { ShiftSummary } from '../../shared/types';
import { Badge, DataTable, Field, Modal, PageHeader, Stat, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { can, useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';
import { egp, parseEgp, shortDateTime } from '../utils/format';

export default function ShiftsPage() {
  const user = useAuth((s) => s.user);
  const own = can(user, 'shifts.manage_own');
  const all = can(user, 'shifts.view_all');
  const cur = useLoad<ShiftSummary | null>(() => (own ? api.currentShift() : Promise.resolve(null)), []);
  const list = useLoad(() => api.shifts({}), []);
  const [opening, setOpening] = useState('500');
  const [openErr, setOpenErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<ShiftSummary | null>(null);
  const [view, setView] = useState<number | null>(null);
  const refresh = () => { cur.reload(); list.reload(); };

  const open = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = parseEgp(opening);
    if (v === null) { setOpenErr('أدخل مبلغاً صحيحاً'); return; }
    setBusy(true);
    try { await api.openShift(v); toast.success('تم فتح الوردية'); refresh(); } catch (x) { setOpenErr((x as Error).message); } finally { setBusy(false); }
  };
  const s = cur.data;
  return (
    <div className="space-y-5">
      <PageHeader title={all ? 'الورديات' : 'مبيعاتي'} subtitle={all ? 'سجل ورديات كل الكاشير' : 'وردية اليوم وسجل ورديتك'} />
      {own && (cur.loading && !s ? null : s ? (
        <section className="card space-y-4" aria-label="الوردية الحالية">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">الوردية الحالية <Badge tone="green">مفتوحة منذ {shortDateTime(s.openedAt)}</Badge></h2>
            <button className="btn-primary" onClick={() => setClosing(s)}><Lock className="h-4 w-4" /> إغلاق الوردية</button>
          </div>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Stat label="الرصيد الافتتاحي" value={egp(s.openingCash)} /><Stat label="عدد الفواتير" value={s.invoiceCount} /><Stat label="إجمالي المبيعات" value={egp(s.totalSales)} /><Stat label="المبلغ المتوقع في الدرج" value={egp(s.expectedNow)} />
            <Stat label="المبيعات النقدية" value={egp(s.cashSales)} /><Stat label="المبيعات بالبطاقة" value={egp(s.cardSales)} /><Stat label="المبيعات بالتحويل" value={egp(s.transferSales)} /><Stat label="المصروفات النقدية" value={egp(s.cashExpenses)} />
          </div>
        </section>
      ) : (
        <form onSubmit={open} className="card flex flex-wrap items-end gap-4" noValidate>
          <Banknote className="h-10 w-10 text-brand-600" />
          <div className="flex-1"><h2 className="text-lg font-bold">لا توجد وردية مفتوحة</h2><p className="text-brand-700">أدخل الرصيد الافتتاحي لفتح الوردية.</p></div>
          <Field label="الرصيد الافتتاحي (جنيه)" error={openErr}><input className="field !w-40" inputMode="decimal" value={opening} onChange={(e) => { setOpening(e.target.value); setOpenErr(''); }} /></Field>
          <SubmitButton busy={busy}>فتح الوردية</SubmitButton>
        </form>
      ))}
      <div>
        <h2 className="mb-2 text-lg font-bold">سجل الورديات</h2>
        {list.loading && !list.data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
          <DataTable rows={list.data ?? []} rowKey={(x) => x.id} onRowClick={(x) => setView(x.id)} empty="لا توجد ورديات حتى الآن" columns={[
            { header: 'الكاشير', cell: (x) => x.userName }, { header: 'فتح', cell: (x) => shortDateTime(x.openedAt) }, { header: 'إغلاق', cell: (x) => (x.closedAt ? shortDateTime(x.closedAt) : <Badge tone="green">مفتوحة</Badge>) },
            { header: 'الرصيد الافتتاحي', cell: (x) => egp(x.openingCash) }, { header: 'المتوقع', cell: (x) => (x.expectedCash === null ? '-' : egp(x.expectedCash)) }, { header: 'الفعلي', cell: (x) => (x.actualCash === null ? '-' : egp(x.actualCash)) },
            { header: 'الفرق', cell: (x) => (x.difference === null ? '-' : <b className={x.difference === 0 ? 'text-green-700' : 'text-red-700'}>{egp(x.difference)}</b>) },
          ]} />
        )}
      </div>
      {closing && <CloseShift shift={closing} onClose={() => setClosing(null)} onDone={(c) => { setClosing(null); refresh(); setView(c.id); }} />}
      {view !== null && <ShiftModal id={view} onClose={() => setView(null)} />}
    </div>
  );
}

function CloseShift({ shift, onClose, onDone }: { shift: ShiftSummary; onClose: () => void; onDone: (s: ShiftSummary) => void }) {
  const [actual, setActual] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const a = parseEgp(actual);
  const diff = a === null ? null : a - shift.expectedNow;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (a === null) { setErr('أدخل المبلغ الفعلي الموجود في الدرج'); return; }
    setBusy(true);
    try { const c = await api.closeShift(shift.id, a, notes.trim() || undefined); toast.success('تم إغلاق الوردية'); onDone(c); } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <Modal title="إغلاق الوردية" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1 rounded-xl bg-brand-50 p-4">
          {([['الرصيد الافتتاحي', shift.openingCash], ['المبيعات النقدية', shift.cashSales], ['المبيعات بالبطاقة', shift.cardSales + shift.transferSales], ['المصروفات النقدية', shift.cashExpenses], ['المرتجعات النقدية', shift.cashRefunds]] as const).map(([k, v]) => <div key={k} className="flex justify-between"><span>{k}</span><b>{egp(v)}</b></div>)}
          <div className="flex justify-between border-t border-brand-100 pt-1 text-lg"><span>المبلغ المتوقع</span><b>{egp(shift.expectedNow)}</b></div>
        </div>
        <Field label="المبلغ الفعلي في الدرج (جنيه)" error={err}><input className="field text-center text-2xl" inputMode="decimal" value={actual} onChange={(e) => { setActual(e.target.value); setErr(''); }} autoFocus /></Field>
        {diff !== null && <div className={`rounded-xl p-3 text-center text-lg font-bold ${diff === 0 ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>الفرق: {egp(diff)}</div>}
        <Field label="ملاحظات"><input className="field" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>تأكيد الإغلاق</SubmitButton></div>
      </form>
    </Modal>
  );
}

function ShiftModal({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: s } = useLoad(() => api.shift(id), [id]);
  const html = useLoad(() => api.shiftReportHtml(id), [id]);
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    setPrinting(true);
    try { const r = await api.printShiftReport(id); if (r.printed) toast.success('تم إرسال التقرير إلى الطابعة'); else if (r.pdfPath) toast.info('تم حفظ التقرير كملف PDF'); } catch (e) { toast.error((e as Error).message); } finally { setPrinting(false); }
  };
  return (
    <Modal title={s ? `تقرير الوردية - ${s.userName}` : 'تقرير الوردية'} onClose={onClose} width="max-w-2xl" footer={<><button className="btn-ghost" onClick={onClose}>إغلاق</button><button className="btn-primary" onClick={print} disabled={!s || printing}><Printer className="h-4 w-4" /> طباعة تقرير الوردية</button></>}>
      {html.data ? <iframe title="shift-report" sandbox="" srcDoc={html.data} className="h-[460px] w-full rounded-xl border border-brand-100 bg-white" /> : <p className="p-6 text-center">جاري تحميل التقرير...</p>}
    </Modal>
  );
}
