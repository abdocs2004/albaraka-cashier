import { useState } from 'react';
import { passwordRule } from '../../shared/schemas';
import { Field, PageHeader, SubmitButton } from '../components/ui';
import { api } from '../services/api';
import { useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';

export default function ProfilePage() {
  const user = useAuth((s) => s.user)!;
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: Record<string, string> = {};
    if (!cur) err.cur = 'كلمة المرور الحالية مطلوبة';
    const p = passwordRule.safeParse(next);
    if (!p.success) err.next = p.error.issues[0]?.message ?? 'كلمة مرور غير صحيحة';
    if (next !== again) err.again = 'كلمتا المرور غير متطابقتين';
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    try { await api.changePassword(cur, next); toast.success('تم تغيير كلمة المرور'); setCur(''); setNext(''); setAgain(''); } catch (x) { setErrors({ cur: (x as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="max-w-xl space-y-5">
      <PageHeader title="الملف الشخصي" />
      <div className="card grid grid-cols-2 gap-3">
        <div><div className="text-sm text-brand-700">الاسم</div><div className="font-bold">{user.fullName}</div></div>
        <div><div className="text-sm text-brand-700">الدور</div><div className="font-bold">{user.roleNameAr}</div></div>
        <div><div className="text-sm text-brand-700">اسم المستخدم</div><div className="font-bold" dir="ltr">{user.username}</div></div>
      </div>
      <form onSubmit={submit} className="card space-y-4" noValidate>
        <h2 className="text-lg font-bold">تغيير كلمة المرور</h2>
        <Field label="كلمة المرور الحالية" error={errors.cur}><input className="field" dir="ltr" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="كلمة المرور الجديدة" error={errors.next} hint="8 أحرف على الأقل، حرف إنجليزي ورقم"><input className="field" dir="ltr" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
        <Field label="تأكيد كلمة المرور الجديدة" error={errors.again}><input className="field" dir="ltr" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></Field>
        <SubmitButton busy={busy}>تغيير كلمة المرور</SubmitButton>
      </form>
    </div>
  );
}
