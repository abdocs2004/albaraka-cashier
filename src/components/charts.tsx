import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { egp } from '../utils/format';

export const PALETTE = ['#b45309', '#d97706', '#92400e', '#16a34a', '#2563eb', '#9333ea', '#dc2626', '#0891b2'];
const axis = { fontFamily: 'Cairo, Tahoma, sans-serif', fontSize: 12 };
const money = (v: unknown) => egp(Number(v));

/** Charts are laid out LTR internally (numeric axes); Arabic labels/tooltips render with the Cairo font. */
export function ChartBox({ title, children, height = 260 }: { title: string; children: ReactNode; height?: number }) {
  return (
    <div className="card">
      <h3 className="mb-3 font-bold">{title}</h3>
      <div dir="ltr" style={{ height }}>{children}</div>
    </div>
  );
}

export function MoneyBar({ data, x = 'label', series }: { data: Record<string, unknown>[]; x?: string; series: { key: string; name: string; color?: string }[] }) {
  if (data.length === 0) return <NoData />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ left: 8, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey={x} tick={axis} interval="preserveStartEnd" />
        <YAxis tick={axis} tickFormatter={(v: number) => String(Math.round(v / 100))} width={56} />
        <Tooltip formatter={money} contentStyle={axis} />
        {series.length > 1 && <Legend wrapperStyle={axis} />}
        {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color ?? PALETTE[i % PALETTE.length]} radius={[4, 4, 0, 0]} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function MoneyLine({ data, series }: { data: Record<string, unknown>[]; series: { key: string; name: string; color?: string }[] }) {
  if (data.length === 0) return <NoData />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ left: 8, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={axis} interval="preserveStartEnd" />
        <YAxis tick={axis} tickFormatter={(v: number) => String(Math.round(v / 100))} width={56} />
        <Tooltip formatter={money} contentStyle={axis} />
        <Legend wrapperStyle={axis} />
        {series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color ?? PALETTE[i % PALETTE.length]} strokeWidth={2.5} dot={false} />)}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function MoneyPie({ data }: { data: { name: string; value: number }[] }) {
  const rows = data.filter((d) => d.value > 0);
  if (rows.length === 0) return <NoData />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={rows} dataKey="value" nameKey="name" innerRadius={50} outerRadius={90} paddingAngle={2}>{rows.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]!} />)}</Pie>
        <Tooltip formatter={money} contentStyle={axis} />
        <Legend wrapperStyle={axis} />
      </PieChart>
    </ResponsiveContainer>
  );
}

function NoData() {
  return <div className="flex h-full items-center justify-center text-brand-700">لا توجد بيانات في هذه الفترة</div>;
}
