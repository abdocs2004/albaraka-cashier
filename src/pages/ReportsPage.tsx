import { Download, FileSpreadsheet, FileText, Loader2, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PAYMENT_LABELS } from '../../shared/labels';
import { reportFiltersSchema, type ReportFilters, type ReportType } from '../../shared/schemas';
import type { ReportTable } from '../../shared/types';
import { ChartBox, MoneyBar, MoneyLine, MoneyPie } from '../components/charts';
import { DataTable, Field, PageHeader, Stat } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';
import { egp, num, qty, today } from '../utils/format';

type Range = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR' | 'CUSTOM';
const RANGES: [Range, string][] = [['TODAY', 'اليوم'], ['WEEK', 'هذا الأسبوع'], ['MONTH', 'هذا الشهر'], ['YEAR', 'هذا العام'], ['CUSTOM', 'فترة مخصصة']];
const REPORTS: [ReportType, string][] = [['sales', 'تقرير المبيعات'], ['profit', 'تقرير الأرباح'], ['inventory', 'تقرير المخزون'], ['employees', 'تقرير الموظفين']];

export default function ReportsPage() {
  const [tab, setTab] = useState<'analytics' | 'reports'>('analytics');
  return (
    <div>
      <PageHeader title="التقارير والتحليلات" />
      <div className="mb-4 flex gap-2">{([['analytics', 'التحليلات'], ['reports', 'التقارير']] as const).map(([k, l]) => <button key={k} className={`rounded-full px-5 py-2 font-bold ${tab === k ? 'bg-brand-600 text-white' : 'bg-white hover:bg-brand-50'}`} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'analytics' ? <Analytics /> : <Reports />}
    </div>
  );
}

function Analytics() {
  const [range, setRange] = useState<Range>('MONTH');
  const [from, setFrom] = useState(`${today().slice(0, 8)}01`);
  const [to, setTo] = useState(today());
  const [group, setGroup] = useState<'byDay' | 'byWeek' | 'byMonth'>('byDay');
  const q = range === 'CUSTOM' ? { range, dateFrom: from, dateTo: to } : { range };
  const { data, loading } = useLoad(() => (range === 'CUSTOM' && from > to ? Promise.reject(new Error('تاريخ البداية يجب أن يسبق تاريخ النهاية')) : api.analytics(q)), [range, from, to]);
  const series = data?.[group] ?? [];
  const weekLabel = (s: string) => (group === 'byWeek' ? `أسبوع ${s.slice(5)}` : group === 'byDay' ? s.slice(5) : s);
  const pts = series.map((p) => ({ ...p, label: weekLabel(p.label) }));
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2">{RANGES.map(([k, l]) => <button key={k} className={`rounded-full px-4 py-2 font-bold ${range === k ? 'bg-brand-600 text-white' : 'bg-brand-50 hover:bg-brand-100'}`} onClick={() => setRange(k)}>{l}</button>)}</div>
        {range === 'CUSTOM' && <><Field label="من"><input type="date" className="field" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="إلى"><input type="date" className="field" value={to} onChange={(e) => setTo(e.target.value)} /></Field></>}
        <div className="ms-auto"><Field label="التجميع"><select className="field" value={group} onChange={(e) => setGroup(e.target.value as typeof group)}><option value="byDay">يومي</option><option value="byWeek">أسبوعي</option><option value="byMonth">شهري</option></select></Field></div>
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : data && (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Stat label="إجمالي المبيعات" value={egp(data.totals.sales)} /><Stat label="عدد الفواتير" value={num(data.totals.orders)} />
            <Stat label="إجمالي الربح" tone="good" value={egp(data.totals.profit)} /><Stat label="المصروفات" value={egp(data.totals.expenses)} />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <ChartBox title="المبيعات"><MoneyBar data={pts} series={[{ key: 'sales', name: 'المبيعات' }]} /></ChartBox>
            <ChartBox title="الأرباح مقابل المصروفات"><MoneyLine data={pts} series={[{ key: 'profit', name: 'إجمالي الربح', color: '#16a34a' }, { key: 'expenses', name: 'المصروفات', color: '#dc2626' }]} /></ChartBox>
            <ChartBox title="المبيعات حسب التصنيف"><MoneyPie data={data.byCategory.map((c) => ({ name: c.name, value: c.total }))} /></ChartBox>
            <ChartBox title="طرق الدفع"><MoneyPie data={data.payments.map((p) => ({ name: PAYMENT_LABELS[p.method], value: p.total }))} /></ChartBox>
          </div>
          <ChartBox title="أفضل 10 منتجات (حسب الإيراد)" height={300}><MoneyBar x="name" data={data.topProducts.map((p) => ({ name: p.name, revenue: p.revenue }))} series={[{ key: 'revenue', name: 'الإيراد' }]} /></ChartBox>
        </>
      )}
    </div>
  );
}

function Reports() {
  const opts = useLoad(() => api.reportFilterOptions(), []);
  const [type, setType] = useState<ReportType>('sales');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cashier, setCashier] = useState('');
  const [method, setMethod] = useState('');
  const [customer, setCustomer] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const f = from || opts.data ? (from || opts.data!.defaultDateFrom) : '';
  const t = to || (opts.data ? opts.data.defaultDateTo : '');
  const parsed = useMemo(() => reportFiltersSchema.safeParse({ dateFrom: f, dateTo: t, ...(cashier ? { cashierId: Number(cashier) } : {}), ...(method ? { paymentMethod: method } : {}), ...(customer ? { customerId: Number(customer) } : {}) }), [f, t, cashier, method, customer]);
  const filters: ReportFilters | null = parsed.success ? parsed.data : null;
  const { data: table, loading } = useLoad<ReportTable | null>(() => (filters ? api.runReport(type, filters) : Promise.resolve(null)), [type, JSON.stringify(filters)]);

  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); try { await fn(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); } };
  const excel = () => run('xlsx', async () => { const r = await api.exportExcel(filters!); if (r.saved) toast.success('تم تصدير التقرير إلى Excel بنجاح'); });
  const csv = () => run('csv', async () => { const r = await api.exportCsv(type, filters!); if (r.saved) toast.success('تم تصدير التقرير (CSV) بنجاح'); });
  const print = () => run('print', async () => { const r = await api.printReport(type, filters!); if (r.printed) toast.success('تم إرسال التقرير إلى الطابعة'); else if (r.pdfPath) toast.info('لا توجد طابعة - تم حفظ التقرير كملف PDF'); });

  if (!opts.data) return <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p>;
  const Btn = ({ k, icon, label, fn }: { k: string; icon: React.ReactNode; label: string; fn: () => void }) => (
    <button className="btn-ghost" onClick={fn} disabled={!filters || busy !== null}>{busy === k ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}{label}</button>);
  return (
    <div className="space-y-4">
      <section className="card grid grid-cols-2 gap-4 xl:grid-cols-6">
        <Field label="نوع التقرير"><select className="field" value={type} onChange={(e) => setType(e.target.value as ReportType)}>{REPORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="من تاريخ"><input type="date" className="field" value={f} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="إلى تاريخ"><input type="date" className="field" value={t} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="الكاشير"><select className="field" value={cashier} onChange={(e) => setCashier(e.target.value)} disabled={type === 'inventory'}><option value="">كل الموظفين</option>{opts.data.cashiers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="طريقة الدفع"><select className="field" value={method} onChange={(e) => setMethod(e.target.value)} disabled={type === 'inventory'}><option value="">كل الطرق</option>{Object.entries(PAYMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="العميل"><select className="field" value={customer} onChange={(e) => setCustomer(e.target.value)} disabled={type === 'inventory'}><option value="">كل العملاء</option>{opts.data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      </section>
      {!parsed.success && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{parsed.error.issues[0]?.message}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Btn k="print" icon={<Printer className="h-4 w-4" />} label="طباعة" fn={print} />
        <Btn k="csv" icon={<FileText className="h-4 w-4" />} label="تصدير CSV" fn={csv} />
        <button className="btn-primary" onClick={excel} disabled={!filters || busy !== null}>{busy === 'xlsx' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} {busy === 'xlsx' ? 'جاري إنشاء الملف...' : 'تصدير إلى Excel (كل الأوراق)'}</button>
      </div>
      {loading && !table ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : table && (
        <>
          <h2 className="text-lg font-bold">{table.title} <span className="text-sm font-normal text-brand-700">{table.subtitle}</span></h2>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">{table.summary.map((s) => <Stat key={s.label} label={s.label} value={s.kind === 'money' ? egp(s.value) : num(s.value)} />)}</div>
          <DataTable rows={table.rows} rowKey={(r) => JSON.stringify(r)} empty="لا توجد بيانات في هذه الفترة" columns={table.columns.map((c) => ({
            header: c.label, cell: (r: ReportTable['rows'][number]) => { const v = r[c.key] ?? null; return typeof v !== 'number' ? (v ?? '-') : c.kind === 'money' ? egp(v) : c.kind === 'qty' ? qty(v) : num(v); },
          }))} />
        </>
      )}
      <p className="flex items-center gap-1 text-sm text-brand-700"><Download className="h-4 w-4" /> ملف Excel يحتوي على 9 أوراق (المنتجات، التصنيفات، العملاء، الموظفون، المبيعات، تفاصيل المبيعات، حركة المخزون، المصروفات، بيانات التحليل) حسب الفترة والتصفية المحددة.</p>
    </div>
  );
}
