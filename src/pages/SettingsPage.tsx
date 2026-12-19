import { ImagePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SettingsUpdate } from '../../shared/schemas';
import { settingsUpdateSchema } from '../../shared/schemas';
import type { AppSettingsDTO } from '../../shared/types';
import { Confirm, Field, PageHeader, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';

export default function SettingsPage() {
  const { data, setData } = useLoad(() => api.settings(), []);
  const [f, setF] = useState<AppSettingsDTO | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPw, setResetPw] = useState('');
  const [resetErr, setResetErr] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p>;
  const set = <K extends keyof AppSettingsDTO>(k: K, v: AppSettingsDTO[K]) => setF({ ...f, [k]: v });
  const num = (k: keyof AppSettingsDTO, v: string) => set(k, (v === '' ? NaN : Number(v.replace(',', '.'))) as never);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const { shopLogo: _l, currency: _c, ...payload } = f;
    const parsed = settingsUpdateSchema.safeParse(payload);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
      setErrors(errs);
      toast.error('تحقق من الحقول المظللة');
      return;
    }
    setErrors({});
    setBusy(true);
    try { const r = await api.updateSettings(parsed.data as SettingsUpdate); setData(r); toast.success('تم حفظ الإعدادات'); } catch (x) { toast.error((x as Error).message); } finally { setBusy(false); }
  };
  const doReset = async () => {
    setResetBusy(true);
    try {
      const r = await api.resetDemoData(resetPw);
      toast.success(`تم حذف البيانات التجريبية (${r.removed.products} منتج و${r.removed.sales} فاتورة). تم حفظ نسخة أمان.`);
      setResetOpen(false); setResetPw('');
    } catch (x) { setResetErr((x as Error).message); } finally { setResetBusy(false); }
  };
  const logo = async () => { try { const r = await api.chooseLogo(); setData(r); setF({ ...f, shopLogo: r.shopLogo }); } catch (x) { toast.error((x as Error).message); } };
  const Check = ({ k, label }: { k: keyof AppSettingsDTO; label: string }) => (
    <label className="flex items-center gap-3 py-1.5"><input type="checkbox" className="h-5 w-5" checked={f[k] as boolean} onChange={(e) => set(k, e.target.checked as never)} />{label}</label>);
  const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="card space-y-3"><h2 className="text-lg font-bold">{title}</h2>{children}</section>;

  return (
    <form onSubmit={save} noValidate className="space-y-5">
      <PageHeader title="الإعدادات" actions={<SubmitButton busy={busy}>{busy ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</SubmitButton>} />
      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="بيانات المحل">
          <Field label="اسم المحل" error={errors.shopName}><input className="field" value={f.shopName} onChange={(e) => set('shopName', e.target.value)} /></Field>
          <Field label="العنوان"><input className="field" value={f.shopAddress} onChange={(e) => set('shopAddress', e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="الهاتف"><input className="field" dir="ltr" value={f.shopPhone} onChange={(e) => set('shopPhone', e.target.value)} /></Field>
            <Field label="البريد الإلكتروني" error={errors.shopEmail}><input className="field" dir="ltr" value={f.shopEmail} onChange={(e) => set('shopEmail', e.target.value)} /></Field>
          </div>
          <div className="flex items-center gap-3">
            {f.shopLogo ? <img src={f.shopLogo} alt="شعار المحل" className="h-16 w-16 rounded-xl border border-brand-100 object-contain" /> : <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-brand-100"><ImagePlus className="h-6 w-6 text-brand-700" /></div>}
            <button type="button" className="btn-ghost" onClick={logo}>اختيار الشعار</button>
            <span className="text-sm text-brand-700">العملة: جنيه مصري (EGP)</span>
          </div>
        </Section>
        <Section title="الضريبة">
          <Check k="taxEnabled" label="تفعيل ضريبة القيمة المضافة" />
          <Field label="نسبة الضريبة %" error={errors.taxRatePercent}><input className="field !w-40" inputMode="decimal" value={Number.isNaN(f.taxRatePercent) ? '' : f.taxRatePercent} onChange={(e) => num('taxRatePercent', e.target.value)} disabled={!f.taxEnabled} /></Field>
        </Section>
        <Section title="الفاتورة">
          <Field label="عرض الورق"><select className="field" value={f.receiptWidthMm} onChange={(e) => set('receiptWidthMm', Number(e.target.value) as 58 | 80)}><option value={80}>80 مم</option><option value={58}>58 مم</option></select></Field>
          <Field label="نص أعلى الفاتورة"><input className="field" value={f.receiptHeader} onChange={(e) => set('receiptHeader', e.target.value)} /></Field>
          <Field label="نص أسفل الفاتورة"><input className="field" value={f.receiptFooter} onChange={(e) => set('receiptFooter', e.target.value)} /></Field>
          <Check k="receiptShowLogo" label="إظهار الشعار" /><Check k="receiptShowTax" label="إظهار الضريبة" /><Check k="receiptShowCustomer" label="إظهار اسم العميل" />
          <Check k="printSilent" label="الطباعة مباشرة على الطابعة الافتراضية بدون نافذة" />
        </Section>
        <Section title="نقطة البيع وقواعد العمل">
          <Field label="طريقة الدفع الافتراضية"><select className="field" value={f.defaultPayment} onChange={(e) => set('defaultPayment', e.target.value as AppSettingsDTO['defaultPayment'])}><option value="CASH">نقدي</option><option value="CARD">بطاقة بنكية</option><option value="TRANSFER">تحويل</option></select></Field>
          <Check k="allowCashierDiscount" label="السماح للكاشير بالخصم" />
          <Field label="الحد الأقصى لنسبة خصم الكاشير %" error={errors.cashierMaxDiscountPercent}><input className="field !w-40" inputMode="decimal" value={Number.isNaN(f.cashierMaxDiscountPercent) ? '' : f.cashierMaxDiscountPercent} onChange={(e) => num('cashierMaxDiscountPercent', e.target.value)} disabled={!f.allowCashierDiscount} /></Field>
          <Check k="allowNegativeStock" label="السماح بالمخزون السالب" /><Check k="requireCustomer" label="طلب العميل في كل فاتورة" />
          <Field label="مهلة انتهاء الجلسة (دقيقة)" error={errors.sessionTimeoutMin}><input className="field !w-40" inputMode="numeric" value={Number.isNaN(f.sessionTimeoutMin) ? '' : f.sessionTimeoutMin} onChange={(e) => num('sessionTimeoutMin', e.target.value)} /></Field>
        </Section>
        <Section title="النظام">
          <Check k="autoLaunch" label="تشغيل البرنامج تلقائياً عند تشغيل الويندوز" />
          <Check k="autoBackupEnabled" label="نسخ احتياطي تلقائي يومي" />
          <Field label="عدد النسخ التلقائية المحفوظة" error={errors.backupKeep}><input className="field !w-40" inputMode="numeric" value={Number.isNaN(f.backupKeep) ? '' : f.backupKeep} onChange={(e) => num('backupKeep', e.target.value)} /></Field>
        </Section>
      </div>
      <section className="card space-y-3 border-red-200">
        <h2 className="text-lg font-bold text-red-700">بدء التشغيل الفعلي</h2>
        <p>حذف كل البيانات التجريبية (المنتجات والمبيعات والعملاء والمصروفات والورديات وسجل النشاط) لتبدأ بمنتجاتك الحقيقية. تبقى الحسابات والتصنيفات والإعدادات. تُحفظ نسخة أمان تلقائياً قبل الحذف.</p>
        <button type="button" className="btn bg-red-600 text-white hover:bg-red-700" onClick={() => { setResetOpen(true); setResetErr(''); }}>حذف البيانات التجريبية</button>
      </section>
      {resetOpen && (
        <Confirm title="تحذير: حذف البيانات التجريبية" danger busy={resetBusy} confirmLabel="نعم، احذف" onCancel={() => setResetOpen(false)} onConfirm={doReset}
          message={<div className="space-y-3"><p className="font-bold text-red-700">سيتم حذف كل المنتجات والفواتير والعملاء والمصروفات الحالية. لا يمكن التراجع إلا باستعادة نسخة الأمان.</p>
            <Field label="أدخل كلمة مرورك للتأكيد" error={resetErr}><input className="field" dir="ltr" type="password" value={resetPw} onChange={(e) => { setResetPw(e.target.value); setResetErr(''); }} autoFocus autoComplete="current-password" /></Field></div>} />
      )}
    </form>
  );
}
