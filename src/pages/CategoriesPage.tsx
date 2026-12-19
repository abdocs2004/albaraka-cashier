import { Pencil, Plus, Power } from 'lucide-react';
import { useState } from 'react';
import type { CategoryDTO } from '../../shared/types';
import { Badge, DataTable, Field, Modal, PageHeader, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';

export default function CategoriesPage() {
  const { data, loading, reload } = useLoad(() => api.categories(), []);
  const [edit, setEdit] = useState<CategoryDTO | 'new' | null>(null);
  const toggle = async (c: CategoryDTO) => { try { await api.setCategoryActive(c.id, !c.isActive); toast.success(c.isActive ? 'تم تعطيل التصنيف' : 'تم تفعيل التصنيف'); reload(); } catch (e) { toast.error((e as Error).message); } };
  return (
    <div>
      <PageHeader title="التصنيفات" actions={<button className="btn-primary" onClick={() => setEdit('new')}><Plus className="h-5 w-5" /> إضافة تصنيف</button>} />
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <DataTable rows={data ?? []} rowKey={(c) => c.id} empty="لا توجد تصنيفات" columns={[
          { header: 'التصنيف', cell: (c) => <b>{c.name}</b> }, { header: 'الوصف', cell: (c) => c.description ?? '-' }, { header: 'عدد المنتجات', cell: (c) => c.productCount },
          { header: 'الحالة', cell: (c) => <Badge tone={c.isActive ? 'green' : 'gray'}>{c.isActive ? 'نشط' : 'غير نشط'}</Badge> },
          { header: 'إجراءات', cell: (c) => <div className="flex gap-1"><button className="rounded-lg p-2 hover:bg-brand-100" aria-label={`تعديل ${c.name}`} onClick={() => setEdit(c)}><Pencil className="h-4 w-4" /></button><button className="rounded-lg p-2 hover:bg-brand-100" aria-label={`${c.isActive ? 'تعطيل' : 'تفعيل'} ${c.name}`} onClick={() => void toggle(c)}><Power className="h-4 w-4" /></button></div> },
        ]} />
      )}
      {edit && <CategoryForm cat={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function CategoryForm({ cat, onClose, onSaved }: { cat: CategoryDTO | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(cat?.name ?? '');
  const [desc, setDesc] = useState(cat?.description ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) { setErr('اسم التصنيف مطلوب'); return; }
    setBusy(true);
    try { await api.saveCategory({ ...(cat ? { id: cat.id } : {}), name: name.trim(), description: desc.trim() || undefined }); toast.success('تم حفظ التصنيف'); onSaved(); } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <Modal title={cat ? 'تعديل تصنيف' : 'إضافة تصنيف'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="اسم التصنيف" error={err}><input className="field" value={name} onChange={(e) => { setName(e.target.value); setErr(''); }} autoFocus /></Field>
        <Field label="الوصف"><input className="field" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={200} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>حفظ</SubmitButton></div>
      </form>
    </Modal>
  );
}
