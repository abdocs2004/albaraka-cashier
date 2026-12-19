import { DatabaseBackup, FolderOpen, HardDriveDownload, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { BackupInfo } from '../../shared/types';
import { Badge, Confirm, DataTable, PageHeader } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';
import { shortDateTime } from '../utils/format';

const KIND = { manual: ['يدوية', 'brand'], auto: ['تلقائية', 'green'], 'pre-restore': ['قبل الاستعادة', 'amber'] } as const;
const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default function BackupPage() {
  const { data, loading, reload } = useLoad(() => api.backups(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ name?: string } | null>(null);

  const create = async (chooseFolder: boolean) => {
    setBusy(chooseFolder ? 'folder' : 'default');
    try {
      const r = await api.createBackup(chooseFolder);
      if (r.saved) toast.success(`تم إنشاء النسخة الاحتياطية بنجاح (${size(r.sizeBytes ?? 0)})`);
      reload();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  const restore = async () => {
    if (!confirm) return;
    setBusy('restore');
    try {
      const r = await api.restoreBackup(confirm.name);
      setConfirm(null);
      if (r.staged) toast.info('تم تجهيز الاستعادة - سيُعاد تشغيل البرنامج الآن...');
    } catch (e) { toast.error((e as Error).message); setConfirm(null); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-5">
      <PageHeader title="النسخ الاحتياطي والاستعادة" subtitle="قاعدة البيانات محلية على هذا الجهاز - احتفظ بنسخة على فلاشة أو جهاز آخر" />
      <div className="grid gap-4 md:grid-cols-3">
        <button className="card flex items-center gap-4 text-start hover:border-brand-500" onClick={() => void create(false)} disabled={busy !== null}>
          <DatabaseBackup className="h-10 w-10 text-brand-600" /><div><div className="text-lg font-bold">{busy === 'default' ? 'جاري إنشاء النسخة الاحتياطية...' : 'إنشاء نسخة احتياطية'}</div><div className="text-sm text-brand-700">تُحفظ في مجلد النسخ الاحتياطي الافتراضي</div></div></button>
        <button className="card flex items-center gap-4 text-start hover:border-brand-500" onClick={() => void create(true)} disabled={busy !== null}>
          <FolderOpen className="h-10 w-10 text-brand-600" /><div><div className="text-lg font-bold">نسخة في مجلد آخر</div><div className="text-sm text-brand-700">اختر فلاشة أو مجلداً على جهاز آخر</div></div></button>
        <button className="card flex items-center gap-4 text-start hover:border-red-500" onClick={() => setConfirm({})} disabled={busy !== null}>
          <HardDriveDownload className="h-10 w-10 text-red-600" /><div><div className="text-lg font-bold">استعادة من ملف</div><div className="text-sm text-brand-700">اختر ملف نسخة احتياطية (.db)</div></div></button>
      </div>
      <div>
        <h2 className="mb-2 text-lg font-bold">النسخ المحفوظة على هذا الجهاز</h2>
        {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
          <DataTable rows={data ?? []} rowKey={(b: BackupInfo) => b.name} empty="لا توجد نسخ احتياطية بعد" columns={[
            { header: 'اسم الملف', cell: (b) => <span dir="ltr" className="font-semibold">{b.name}</span> }, { header: 'النوع', cell: (b) => <Badge tone={KIND[b.kind][1]}>{KIND[b.kind][0]}</Badge> },
            { header: 'التاريخ', cell: (b) => shortDateTime(b.createdAt.replace('T', ' ')) }, { header: 'الحجم', cell: (b) => size(b.sizeBytes) },
            { header: 'استعادة', cell: (b) => <button className="btn-ghost !px-3 !py-1.5" onClick={() => setConfirm({ name: b.name })}><RotateCcw className="h-4 w-4" /> استعادة</button> },
          ]} />
        )}
      </div>
      {confirm && <Confirm title="تحذير: استعادة نسخة احتياطية" danger busy={busy === 'restore'} confirmLabel="نعم، استعد النسخة" onCancel={() => setConfirm(null)} onConfirm={restore}
        message={<div className="space-y-2"><p className="font-bold text-red-700">استعادة النسخة الاحتياطية ستستبدل البيانات الحالية.</p><p>هل أنت متأكد؟</p><p className="text-sm">سيتم أخذ نسخة أمان من البيانات الحالية تلقائياً قبل الاستعادة، ثم يُعاد تشغيل البرنامج وتحتاج إلى تسجيل الدخول من جديد.</p></div>} />}
    </div>
  );
}
