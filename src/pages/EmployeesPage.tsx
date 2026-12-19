import { KeyRound, Pencil, Plus, Power } from 'lucide-react';
import { useState } from 'react';
import { ROLE_NAMES_AR, type RoleCode } from '../../shared/permissions';
import { passwordRule } from '../../shared/schemas';
import type { UserRow } from '../../shared/types';
import { Badge, DataTable, Field, Modal, PageHeader, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';
import { shortDateTime } from '../utils/format';

export default function EmployeesPage() {
  const me = useAuth((s) => s.user);
  const { data, loading, reload } = useLoad(() => api.users(), []);
  const [edit, setEdit] = useState<UserRow | 'new' | null>(null);
  const [reset, setReset] = useState<UserRow | null>(null);
  const toggle = async (u: UserRow) => {
    try { await api.setUserActive(u.id, !u.isActive); toast.success(u.isActive ? 'تم تعطيل الموظف' : 'تم تفعيل الموظف'); reload(); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div>
      <PageHeader title="الموظفون" actions={<button className="btn-primary" onClick={() => setEdit('new')}><Plus className="h-5 w-5" /> إضافة موظف</button>} />
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <DataTable rows={data ?? []} rowKey={(u) => u.id} empty="لا يوجد موظفون" columns={[
          { header: 'الاسم', cell: (u) => <b>{u.fullName}</b> }, { header: 'اسم المستخدم', cell: (u) => <span dir="ltr">{u.username}</span> }, { header: 'الهاتف', cell: (u) => <span dir="ltr">{u.phone ?? '-'}</span> },
          { header: 'الدور', cell: (u) => <Badge tone={u.role === 'ADMIN' ? 'brand' : 'gray'}>{u.roleNameAr}</Badge> }, { header: 'الحالة', cell: (u) => <Badge tone={u.isActive ? 'green' : 'red'}>{u.isActive ? 'نشط' : 'معطّل'}</Badge> },
          { header: 'تاريخ الإنشاء', cell: (u) => shortDateTime(u.createdAt) }, { header: 'آخر دخول', cell: (u) => shortDateTime(u.lastLoginAt) },
          { header: 'إجراءات', cell: (u) => (
            <div className="flex gap-1">
              <button className="rounded-lg p-2 hover:bg-brand-100" title="تعديل" aria-label={`تعديل ${u.fullName}`} onClick={() => setEdit(u)}><Pencil className="h-4 w-4" /></button>
              <button className="rounded-lg p-2 hover:bg-brand-100" title="إعادة تعيين كلمة المرور" aria-label={`إعادة تعيين كلمة مرور ${u.fullName}`} onClick={() => setReset(u)}><KeyRound className="h-4 w-4" /></button>
              <button className="rounded-lg p-2 hover:bg-brand-100 disabled:opacity-30" title={u.isActive ? 'تعطيل' : 'تفعيل'} aria-label={`${u.isActive ? 'تعطيل' : 'تفعيل'} ${u.fullName}`} disabled={u.id === me?.id} onClick={() => void toggle(u)}><Power className="h-4 w-4" /></button>
            </div>) },
        ]} />
      )}
      {edit && <UserForm user={edit === 'new' ? null : edit} isSelf={edit !== 'new' && edit.id === me?.id} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {reset && <ResetForm user={reset} onClose={() => setReset(null)} />}
    </div>
  );
}

function UserForm({ user, isSelf, onClose, onSaved }: { user: UserRow | null; isSelf: boolean; onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState(user?.username ?? '');
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [role, setRole] = useState<RoleCode>(user?.role ?? 'CASHIER');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: Record<string, string> = {};
    if (fullName.trim().length < 2) err.fullName = 'الاسم مطلوب';
    if (!user) {
      if (!/^[A-Za-z0-9_.]{3,30}$/.test(username.trim())) err.username = 'اسم المستخدم 3-30 حرفاً إنجليزياً أو رقماً';
      const p = passwordRule.safeParse(password);
      if (!p.success) err.password = p.error.issues[0]?.message ?? 'كلمة مرور غير صحيحة';
    }
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    try {
      if (user) await api.updateUser({ userId: user.id, fullName: fullName.trim(), phone: phone.trim() || undefined, role });
      else await api.createUser({ username: username.trim(), fullName: fullName.trim(), phone: phone.trim() || undefined, role, password });
      toast.success(user ? 'تم حفظ التعديلات' : 'تمت إضافة الموظف');
      onSaved();
    } catch (x) { setErrors({ form: (x as Error).message }); setBusy(false); }
  };
  return (
    <Modal title={user ? 'تعديل موظف' : 'إضافة موظف'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="الاسم" error={errors.fullName}><input className="field" value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus /></Field>
        <Field label="اسم المستخدم" error={errors.username}><input className="field" dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} disabled={!!user} /></Field>
        <Field label="رقم الهاتف"><input className="field" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="الدور" hint={isSelf ? 'لا يمكنك تغيير دورك بنفسك' : undefined}>
          <select className="field" value={role} onChange={(e) => setRole(e.target.value as RoleCode)} disabled={isSelf}>{(Object.keys(ROLE_NAMES_AR) as RoleCode[]).map((r) => <option key={r} value={r}>{ROLE_NAMES_AR[r]}</option>)}</select>
        </Field>
        {!user && <Field label="كلمة المرور" error={errors.password} hint="8 أحرف على الأقل، حرف إنجليزي ورقم"><input className="field" dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></Field>}
        {errors.form && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{errors.form}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>حفظ</SubmitButton></div>
      </form>
    </Modal>
  );
}

function ResetForm({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = passwordRule.safeParse(pw);
    if (!p.success) { setErr(p.error.issues[0]?.message ?? 'كلمة مرور غير صحيحة'); return; }
    setBusy(true);
    try { await api.resetUserPassword(user.id, pw); toast.success('تم تغيير كلمة المرور'); onClose(); } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <Modal title={`إعادة تعيين كلمة مرور ${user.fullName}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="كلمة المرور الجديدة" error={err} hint="لن تظهر كلمة المرور بعد الحفظ، أعطها للموظف مباشرة"><input className="field" dir="ltr" type="password" value={pw} onChange={(e) => { setPw(e.target.value); setErr(''); }} autoFocus autoComplete="new-password" /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>تغيير كلمة المرور</SubmitButton></div>
      </form>
    </Modal>
  );
}
