import { Banknote, Receipt, TrendingUp, Wallet } from 'lucide-react';
import { PAYMENT_LABELS, SALE_STATUS_LABELS, STOCK_STATUS_LABELS } from '../../shared/labels';
import { ChartBox, MoneyBar } from '../components/charts';
import { Badge, DataTable, Empty, PageHeader, Stat } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { egp, num, qtyUnit, shortDateTime } from '../utils/format';

export default function DashboardPage() {
  const { data: d, loading } = useLoad(() => api.dashboard(), []);
  if (loading && !d) return <div className="p-10 text-center font-semibold text-brand-700">جاري تحميل البيانات...</div>;
  if (!d) return <Empty message="تعذر تحميل لوحة التحكم" />;
  return (
    <div className="space-y-5">
      <PageHeader title="لوحة التحكم" subtitle={`اليوم: ${d.date}`} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat label="مبيعات اليوم" value={<span className="flex items-center gap-2"><Banknote className="h-6 w-6 text-brand-600" />{egp(d.todaySales)}</span>} />
        <Stat label="عدد الفواتير" value={<span className="flex items-center gap-2"><Receipt className="h-6 w-6 text-brand-600" />{num(d.todayOrders)}</span>} />
        <Stat label="صافي الربح" tone={d.todayNetProfit >= 0 ? 'good' : 'bad'} value={<span className="flex items-center gap-2"><TrendingUp className="h-6 w-6" />{egp(d.todayNetProfit)}</span>} />
        <Stat label="المصروفات" value={<span className="flex items-center gap-2"><Wallet className="h-6 w-6 text-brand-600" />{egp(d.todayExpenses)}</span>} />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="card space-y-2 xl:col-span-1">
          <h3 className="font-bold">النتيجة اليومية</h3>
          <Line2 label="صافي الإيراد (بدون ضريبة)" v={egp(d.todayRevenueNet)} />
          <Line2 label="- تكلفة المنتجات" v={egp(d.todayCogs)} />
          <Line2 label="= إجمالي الربح" v={egp(d.todayProfitGross)} bold />
          <Line2 label="- المصروفات" v={egp(d.todayExpenses)} />
          <div className={`flex justify-between rounded-xl px-3 py-2 text-lg font-bold ${d.todayNetProfit >= 0 ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}><span>= صافي الربح</span><span>{egp(d.todayNetProfit)}</span></div>
        </div>
        <div className="xl:col-span-2"><ChartBox title="مبيعات آخر 7 أيام" height={230}><MoneyBar data={d.last7Days.map((x) => ({ label: x.date.slice(5), total: x.total }))} series={[{ key: 'total', name: 'المبيعات' }]} /></ChartBox></div>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="card"><h3 className="mb-2 font-bold">طرق الدفع اليوم</h3>
          {d.payments.length === 0 ? <p className="text-brand-700">لا توجد مبيعات حتى الآن</p> : d.payments.map((p) => <Line2 key={p.method} label={`${PAYMENT_LABELS[p.method]} (${p.count})`} v={egp(p.total)} />)}</div>
        <div className="card"><h3 className="mb-2 font-bold">أفضل المنتجات اليوم</h3>
          {d.topProducts.length === 0 ? <p className="text-brand-700">لا توجد مبيعات حتى الآن</p> : d.topProducts.map((p, i) => <Line2 key={p.name} label={`${i + 1}. ${p.name} (${qtyUnit(p.quantityMilli, p.unit)})`} v={egp(p.revenue)} />)}</div>
        <div className="card"><h3 className="mb-2 font-bold">منتجات منخفضة المخزون</h3>
          {d.lowStock.length === 0 ? <p className="text-green-700">كل المنتجات متوفرة بكميات كافية</p> : d.lowStock.map((p) => (
            <div key={p.id} className="flex items-center justify-between py-1"><span>{p.name}</span><span className="flex items-center gap-2 text-sm">{qtyUnit(p.stockMilli, p.unit)}<Badge tone={p.status === 'OUT' ? 'red' : 'amber'}>{STOCK_STATUS_LABELS[p.status]}</Badge></span></div>))}</div>
      </div>
      <div><h3 className="mb-2 font-bold">آخر العمليات</h3>
        <DataTable rows={d.recent} rowKey={(r) => r.id} empty="لا توجد مبيعات حتى الآن" columns={[
          { header: 'رقم الفاتورة', cell: (r) => <span dir="ltr">{r.invoiceNo}</span> }, { header: 'الوقت', cell: (r) => shortDateTime(r.soldAt) }, { header: 'الكاشير', cell: (r) => r.cashier },
          { header: 'العميل', cell: (r) => r.customer ?? '-' }, { header: 'الإجمالي', cell: (r) => egp(r.total) }, { header: 'الدفع', cell: (r) => PAYMENT_LABELS[r.method] },
          { header: 'الحالة', cell: (r) => <Badge tone={r.status === 'COMPLETED' ? 'green' : r.status === 'CANCELLED' ? 'red' : 'amber'}>{SALE_STATUS_LABELS[r.status]}</Badge> },
        ]} /></div>
    </div>
  );
}

function Line2({ label, v, bold }: { label: string; v: string; bold?: boolean }) {
  return <div className={`flex justify-between gap-3 py-0.5 ${bold ? 'font-bold' : ''}`}><span>{label}</span><span className="whitespace-nowrap font-semibold">{v}</span></div>;
}
