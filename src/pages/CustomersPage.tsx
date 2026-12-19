import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { PAYMENT_LABELS, SALE_STATUS_LABELS } from '../../shared/labels';
import type { CustomerDTO } from '../../shared/types';
import { Badge, DataTable, Field, Modal, PageHeader, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { can, useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';
import { egp, shortDateTime } from '../utils/format';

export default function CustomersPage() {
  const user = useAuth((s) => s.user);
  const [search, setSearch] = useState('');
  const { data, loading, reload } = useLoad(() => api.customers(search ? { search } : {}), [search]);
  const [edit, setEdit] = useState<CustomerDTO | 'new' | null>(null);
  const [view, setView] = useState<number | null>(null);
  const manage = can(user, 'customers.manage');
  return (
    <div>
      <PageHeader title="العملاء" actions={manage ? <button className="btn-primary" onClick={() => setEdit('new')}><Plus className="h-5 w-5" /> إضافة عميل</button> : null} />
      <div className="card mb-4"><Field label="بحث (الاسم / رقم الهاتف)"><input className="field" value={search} onChange={(e) => setSearch(e.target.value)} /></Field></div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <DataTable rows={data ?? []} rowKey={(c) => c.id} onRowClick={(c) => setView(c.id)} empty="لا يوجد عملاء مطابقون للبحث" columns={[
          { header: 'الاسم', cell: (c) => <b>{c.name}</b> }, { header: 'الهاتف', cell: (c) => <span dir="ltr">{c.phone ?? '-'}</span> }, { header: 'العنوان', cell: (c) => c.address ?? '-' },
          { header: 'عدد الطلبات', cell: (c) => c.orders }, { header: 'إجمالي المشتريات', cell: (c) => egp(c.totalSpent) }, { header: 'آخر عملية شراء', cell: (c) => shortDateTime(c.lastPurchase) },
          ...(manage ? [{ header: 'تعديل', cell: (c: CustomerDTO) => <button className="rounded-lg p-2 hover:bg-brand-100" aria-label={`تعديل ${c.name}`} onClick={(e) => { e.stopPropagation(); setEdit(c); }}><Pencil className="h-4 w-4" /></button> }] : []),
        ]} />
      )}
      {edit && <CustomerForm c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {view !== null && <CustomerView id={view} onClose={() => setView(null)} />}
    </div>
  );
}

function CustomerView({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = useLoad(() => api.customer(id), [id]);
  return (
    <Modal title={data?.name ?? 'العميل'} onClose={onClose} width="max-w-2xl">
      {!data ? <p className="p-6 text-center">جاري تحميل البيانات...</p> : (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-brand-50 p-3"><div className="text-sm text-brand-700">عدد الطلبات</div><div className="text-xl font-bold">{data.orders}</div></div>
            <div className="rounded-xl bg-brand-50 p-3"><div className="text-sm text-brand-700">إجمالي الإنفاق</div><div className="text-xl font-bold">{egp(data.totalSpent)}</div></div>
            <div className="rounded-xl bg-brand-50 p-3"><div className="text-sm text-brand-700">آخر عملية شراء</div><div className="font-bold">{shortDateTime(data.lastPurchase)}</div></div>
          </div>
          <p className="text-sm">{data.phone && <span dir="ltr">{data.phone} · </span>}{data.address}{data.notes ? ` · ${data.notes}` : ''}</p>
          <DataTable rows={data.recent} rowKey={(r) => r.id} empty="لا توجد مشتريات لهذا العميل" columns={[
            { header: 'الفاتورة', cell: (r) => <span dir="ltr">{r.invoiceNo}</span> }, { header: 'التاريخ', cell: (r) => shortDateTime(r.soldAt) }, { header: 'الإجمالي', cell: (r) => egp(r.total) },
            { header: 'الدفع', cell: (r) => PAYMENT_LABELS[r.method] }, { header: 'الحالة', cell: (r) => <Badge tone={r.status === 'COMPLETED' ? 'green' : r.status === 'CANCELLED' ? 'red' : 'amber'}>{SALE_STATUS_LABELS[r.status]}</Badge> },
          ]} />
        </div>
      )}
    </Modal>
  );
}

function CustomerForm({ c, onClose, onSaved }: { c: CustomerDTO | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(c?.name ?? '');
  const [phone, setPhone] = useState(c?.phone ?? '');
  const [address, setAddress] = useState(c?.address ?? '');
  const [notes, setNotes] = useState(c?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: Record<string, string> = {};
    if (name.trim().length < 2) err.name = 'اسم العميل مطلوب';
    if (phone.trim() && !/^[0-9+\-\s]{7,20}$/.test(phone.trim())) err.phone = 'رقم الهاتف غير صحيح';
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    try { await api.saveCustomer({ ...(c ? { id: c.id } : {}), name: name.trim(), phone: phone.trim() || undefined, address: address.trim() || undefined, notes: notes.trim() || undefined }); toast.success('تم حفظ بيانات العميل'); onSaved(); }
    catch (x) { setErrors({ form: (x as Error).message }); setBusy(false); }
  };
  return (
    <Modal title={c ? 'تعديل عميل' : 'إضافة عميل'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="الاسم" error={errors.name}><input className="field" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="رقم الهاتف" error={errors.phone}><input className="field" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="العنوان"><input className="field" value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="ملاحظات"><input className="field" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {errors.form && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{errors.form}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>حفظ</SubmitButton></div>
      </form>
    </Modal>
  );
}
