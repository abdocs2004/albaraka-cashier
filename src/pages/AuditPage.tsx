import { useState } from 'react';
import { AUDIT_ACTIONS } from '../../shared/audit';
import { DataTable, Field, PageHeader, Pager } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { shortDateTime } from '../utils/format';

const LIMIT = 50;
export default function AuditPage() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const users = useLoad(() => api.users(), []);
  const { data, loading } = useLoad(() => api.audit({ limit: LIMIT, offset, ...(search ? { search } : {}), ...(action ? { action } : {}), ...(userId ? { userId: Number(userId) } : {}), ...(from ? { dateFrom: from } : {}), ...(to ? { dateTo: to } : {}) }), [search, action, userId, from, to, offset]);
  const reset = (f: () => void) => { f(); setOffset(0); };
  return (
    <div>
      <PageHeader title="سجل النشاط" subtitle="كل العمليات المهمة في النظام (للقراءة فقط)" />
      <div className="card mb-4 grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Field label="بحث في التفاصيل"><input className="field" value={search} onChange={(e) => reset(() => setSearch(e.target.value))} /></Field>
        <Field label="العملية"><select className="field" value={action} onChange={(e) => reset(() => setAction(e.target.value))}><option value="">كل العمليات</option>{Object.entries(AUDIT_ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="المستخدم"><select className="field" value={userId} onChange={(e) => reset(() => setUserId(e.target.value))}><option value="">الكل</option>{(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></Field>
        <Field label="من تاريخ"><input type="date" className="field" value={from} onChange={(e) => reset(() => setFrom(e.target.value))} /></Field>
        <Field label="إلى تاريخ"><input type="date" className="field" value={to} onChange={(e) => reset(() => setTo(e.target.value))} /></Field>
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <>
          <DataTable rows={data?.rows ?? []} rowKey={(r) => r.id} empty="لا توجد أنشطة مطابقة" columns={[
            { header: 'التاريخ', cell: (r) => r.createdAt.slice(0, 10) }, { header: 'الوقت', cell: (r) => r.createdAt.slice(11, 19) }, { header: 'المستخدم', cell: (r) => r.userName ?? '-' },
            { header: 'العملية', cell: (r) => <b>{AUDIT_ACTIONS[r.action as keyof typeof AUDIT_ACTIONS] ?? r.action}</b> }, { header: 'التفاصيل', cell: (r) => r.details ?? '-' },
          ]} />
          <Pager total={data?.total ?? 0} limit={LIMIT} offset={offset} onChange={setOffset} />
          <p className="mt-2 text-sm text-brand-700">إجمالي السجلات: {data?.total ?? 0}</p>
        </>
      )}
    </div>
  );
}
