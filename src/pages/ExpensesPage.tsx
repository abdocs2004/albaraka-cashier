import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ExpenseDTO } from '../../shared/types';
import { Badge, Confirm, DataTable, Field, Modal, PageHeader, Stat, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';
import { egp, parseEgp, today } from '../utils/format';

export default function ExpensesPage() {
  const monthStart = `${today().slice(0, 8)}01`;
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today());
  const [cat, setCat] = useState('');
  const cats = useLoad(() => api.expenseCategories(), []);
  const { data, loading, reload } = useLoad(() => api.expenses({ ...(from ? { dateFrom: from } : {}), ...(to ? { dateTo: to } : {}), ...(cat ? { categoryId: Number(cat) } : {}) }), [from, to, cat]);
  const [edit, setEdit] = useState<ExpenseDTO | 'new' | null>(null);
  const [del, setDel] = useState<ExpenseDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!del) return;
    setBusy(true);
    try { await api.deleteExpense(del.id); toast.success('تم حذف المصروف'); setDel(null); reload(); } catch (e) { toast.error((e as Error).message); setDel(null); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader title="المصروفات" actions={<button className="btn-primary" onClick={() => setEdit('new')}><Plus className="h-5 w-5" /> إضافة مصروف</button>} />
      <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-4">
        <div className="card grid grid-cols-3 gap-3 xl:col-span-3">
          <Field label="من تاريخ"><input type="date" className="field" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="إلى تاريخ"><input type="date" className="field" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="التصنيف"><select className="field" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">الكل</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        <Stat label="إجمالي المصروفات في الفترة" value={egp(data?.total ?? 0)} />
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <DataTable rows={data?.rows ?? []} rowKey={(e) => e.id} empty="لا توجد مصروفات في هذه الفترة" columns={[
          { header: 'التاريخ', cell: (e) => e.expenseDate }, { header: 'التصنيف', cell: (e) => <Badge tone="brand">{e.categoryName}</Badge> }, { header: 'الوصف', cell: (e) => <b>{e.description}</b> },
          { header: 'المبلغ', cell: (e) => <b>{egp(e.amount)}</b> }, { header: 'المستخدم', cell: (e) => e.userName }, { header: 'ملاحظات', cell: (e) => <>{e.paidFromDrawer && <Badge tone="amber">من الدرج</Badge>} {e.notes ?? ''}</> },
          { header: 'إجراءات', cell: (e) => <div className="flex gap-1"><button className="rounded-lg p-2 hover:bg-brand-100" aria-label={`تعديل ${e.description}`} onClick={() => setEdit(e)}><Pencil className="h-4 w-4" /></button><button className="rounded-lg p-2 text-red-600 hover:bg-red-50" aria-label={`حذف ${e.description}`} onClick={() => setDel(e)}><Trash2 className="h-4 w-4" /></button></div> },
        ]} />
      )}
      {edit && <ExpenseForm exp={edit === 'new' ? null : edit} cats={cats.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {del && <Confirm title="حذف مصروف" danger busy={busy} confirmLabel="حذف" onCancel={() => setDel(null)} onConfirm={remove} message={<>هل تريد حذف المصروف <b>{del.description}</b> بمبلغ {egp(del.amount)}؟</>} />}
    </div>
  );
}

function ExpenseForm({ exp, cats, onClose, onSaved }: { exp: ExpenseDTO | null; cats: { id: number; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [categoryId, setCategoryId] = useState(String(exp?.categoryId ?? cats[0]?.id ?? ''));
  const [description, setDescription] = useState(exp?.description ?? '');
  const [amount, setAmount] = useState(exp ? String(exp.amount / 100) : '');
  const [date, setDate] = useState(exp?.expenseDate ?? today());
  const [notes, setNotes] = useState(exp?.notes ?? '');
  const [drawer, setDrawer] = useState(exp?.paidFromDrawer ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: Record<string, string> = {};
    const a = parseEgp(amount);
    if (description.trim().length < 2) err.description = 'الوصف مطلوب';
    if (a === null || a <= 0) err.amount = 'المبلغ يجب أن يكون أكبر من صفر';
    if (!date) err.date = 'التاريخ مطلوب';
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    try { await api.saveExpense({ ...(exp ? { id: exp.id } : {}), categoryId: Number(categoryId), description: description.trim(), amount: a, expenseDate: date, notes: notes.trim() || undefined, paidFromDrawer: drawer }); toast.success('تم تسجيل المصروف بنجاح'); onSaved(); }
    catch (x) { setErrors({ form: (x as Error).message }); setBusy(false); }
  };
  return (
    <Modal title={exp ? 'تعديل مصروف' : 'إضافة مصروف'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid grid-cols-2 gap-4">
          <Field label="التصنيف"><select className="field" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="التاريخ" error={errors.date}><input type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="الوصف" error={errors.description}><input className="field" value={description} onChange={(e) => setDescription(e.target.value)} autoFocus /></Field>
        <Field label="المبلغ (جنيه)" error={errors.amount}><input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="ملاحظات"><input className="field" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={drawer} onChange={(e) => setDrawer(e.target.checked)} /> مدفوع من درج الكاشير (يظهر في إغلاق الوردية)</label>
        {errors.form && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{errors.form}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>حفظ</SubmitButton></div>
      </form>
    </Modal>
  );
}
