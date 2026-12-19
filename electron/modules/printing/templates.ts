import { PAYMENT_LABELS } from '../../../shared/labels';
import type { ReceiptData, ReportTable, ShiftSummary } from '../../../shared/types';

export const esc = (s: string | number | null | undefined): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 180 -> "180", 25.2 -> "25.20" (matches the receipt format in the spec). */
export const fmtMoney = (piasters: number): string => (piasters % 100 === 0 ? String(piasters / 100) : (piasters / 100).toFixed(2));
export const fmtQty = (milli: number): string => String(milli / 1000);
export const fmtMoney2 = (piasters: number): string => (piasters / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const FONT = "'Segoe UI', Tahoma, Arial, sans-serif";

/** Thermal receipt (58mm / 80mm). Uses system fonts only so it prints identically without internet. */
export function renderReceiptHtml(r: ReceiptData): string {
  const w = r.widthMm;
  const narrow = w === 58;
  const row = (label: string, value: string, bold = false) =>
    `<tr${bold ? ' class="b"' : ''}><td>${esc(label)}</td><td class="n">${esc(value)}</td></tr>`;
  const items = r.items.map((i) => `<tr><td class="nm">${esc(i.name)}</td><td class="c">${esc(i.qty)}</td>${narrow ? '' : `<td class="n">${fmtMoney(i.unitPrice)}</td>`}<td class="n">${fmtMoney(i.total)}</td></tr>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(r.invoiceNo)}</title><style>
@page { size: ${w}mm auto; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; padding: 3mm ${narrow ? 2 : 3}mm; width: ${w}mm; font: ${narrow ? 11 : 12}px/1.45 ${FONT}; color: #000; direction: rtl; }
.c { text-align: center; } .n { text-align: left; white-space: nowrap; direction: ltr; } .b td { font-weight: 700; font-size: 1.1em; }
h1 { font-size: ${narrow ? 15 : 17}px; margin: 2px 0; text-align: center; }
.sep { border-top: 1px dashed #000; margin: 4px 0; } .dbl { border-top: 2px solid #000; margin: 4px 0; }
table { width: 100%; border-collapse: collapse; } td, th { padding: 1px 0; vertical-align: top; } th { border-bottom: 1px solid #000; font-size: .95em; text-align: right; }
th.n { text-align: left; } .nm { width: ${narrow ? 46 : 40}%; word-break: break-word; }
.logo { display: block; margin: 0 auto 3px; max-width: 40mm; max-height: 18mm; }
.stamp { text-align: center; font-weight: 700; border: 2px solid #000; margin: 4px 0; padding: 2px; }
.foot { text-align: center; margin-top: 6px; white-space: pre-line; }
</style></head><body>
${r.showLogo && r.shopLogo ? `<img class="logo" src="${esc(r.shopLogo)}" alt="">` : ''}
<div class="dbl"></div><h1>${esc(r.shopName)}</h1><div class="dbl"></div>
<div class="c">${esc(r.shopAddress)}${r.shopPhone ? `<br>${esc(r.shopPhone)}` : ''}${r.header ? `<br>${esc(r.header)}` : ''}</div>
<div class="sep"></div>
<table>${row('رقم الفاتورة', r.invoiceNo)}${row('التاريخ', r.date)}${row('الوقت', r.time)}${row('الكاشير', r.cashier)}${r.showCustomer && r.customer ? row('العميل', r.customer) : ''}</table>
${r.status === 'CANCELLED' ? '<div class="stamp">فاتورة ملغاة</div>' : ''}
<div class="sep"></div>
<table><thead><tr><th>الصنف</th><th class="c">الكمية</th>${narrow ? '' : '<th class="n">السعر</th>'}<th class="n">الإجمالي</th></tr></thead><tbody>${items}</tbody></table>
<div class="sep"></div>
<table>${row('المجموع الفرعي', `${fmtMoney(r.subtotal)} جنيه`)}${row('الخصم', `${fmtMoney(r.discount)} جنيه`)}${r.showTax ? row(`الضريبة (${r.taxRatePercent}%)`, `${fmtMoney(r.tax)} جنيه`) : ''}</table>
<div class="dbl"></div>
<table>${row('الإجمالي', `${fmtMoney(r.total)} جنيه`, true)}</table>
<div class="sep"></div>
<table>${row('المدفوع', `${fmtMoney(r.paid)} جنيه`)}${row('الباقي', `${fmtMoney(r.change)} جنيه`)}${row('طريقة الدفع', r.methodLabel)}</table>
<div class="dbl"></div>
<div class="foot">${esc(r.footer)}</div>
</body></html>`;
}

const A4_CSS = `
@page { size: A4 ${'${ORIENT}'}; margin: 12mm; }
* { box-sizing: border-box; } body { font: 12px/1.5 ${FONT}; color: #222; direction: rtl; margin: 0; }
h1 { font-size: 20px; margin: 0 0 2px; } .sub { color: #666; margin-bottom: 10px; }
.kpis { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 12px; } .kpi { border: 1px solid #ccc; border-radius: 6px; padding: 6px 12px; min-width: 130px; } .kpi b { display: block; font-size: 15px; }
table { width: 100%; border-collapse: collapse; } th { background: #5c3a21; color: #fff; padding: 5px 6px; text-align: right; } td { border-bottom: 1px solid #ddd; padding: 4px 6px; }
td.n, th.n { text-align: left; direction: ltr; white-space: nowrap; } tr:nth-child(even) td { background: #faf5ec; }
.meta { color: #777; margin-top: 12px; font-size: 10px; }`;

export function renderReportHtml(t: ReportTable, shopName: string, printedAt: string): string {
  const fmt = (v: string | number | null, kind: string) => (typeof v !== 'number' ? esc(v) : kind === 'money' ? fmtMoney2(v) : kind === 'qty' ? fmtQty(v) : String(v));
  const head = t.columns.map((c) => `<th${c.kind === 'text' ? '' : ' class="n"'}>${esc(c.label)}</th>`).join('');
  const body = t.rows.length === 0
    ? `<tr><td colspan="${t.columns.length}" style="text-align:center;padding:16px">لا توجد بيانات في هذه الفترة</td></tr>`
    : t.rows.map((r) => `<tr>${t.columns.map((c) => `<td${c.kind === 'text' ? '' : ' class="n"'}>${fmt(r[c.key] ?? null, c.kind)}</td>`).join('')}</tr>`).join('');
  const kpis = t.summary.map((s) => `<div class="kpi">${esc(s.label)}<b>${s.kind === 'money' ? `${fmtMoney2(s.value)} ج.م` : s.value}</b></div>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(t.title)}</title><style>${A4_CSS.replace('${ORIENT}', t.columns.length > 6 ? 'landscape' : 'portrait')}</style></head><body>
<h1>${esc(shopName)} - ${esc(t.title)}</h1><div class="sub">${esc(t.subtitle)}</div><div class="kpis">${kpis}</div>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><div class="meta">تمت الطباعة: ${esc(printedAt)}</div></body></html>`;
}

export function renderShiftReportHtml(s: ShiftSummary, shopName: string, printedAt: string): string {
  const m = (p: number | null) => (p === null ? '-' : `${fmtMoney2(p)} ج.م`);
  const expected = s.status === 'CLOSED' ? s.expectedCash : s.expectedNow;
  const rows: [string, string][] = [
    ['الكاشير', s.userName], ['فتح الوردية', s.openedAt], ['إغلاق الوردية', s.closedAt ?? 'الوردية مفتوحة'],
    ['الرصيد الافتتاحي', m(s.openingCash)], ['عدد الفواتير', String(s.invoiceCount)], ['إجمالي المبيعات', m(s.totalSales)],
    ['المبيعات النقدية', m(s.cashSales)], ['المبيعات بالبطاقة', m(s.cardSales)], ['المبيعات بالتحويل', m(s.transferSales)],
    ['المصروفات النقدية', m(s.cashExpenses)], ['المرتجعات النقدية', m(s.cashRefunds)],
    ['المبلغ المتوقع', m(expected)], ['المبلغ الفعلي', m(s.actualCash)], ['الفرق', m(s.difference)],
  ];
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير إغلاق الوردية</title><style>${A4_CSS.replace('${ORIENT}', 'portrait')}
td:first-child{font-weight:700;width:45%}</style></head><body><h1>${esc(shopName)}</h1><h1>تقرير إغلاق الوردية</h1>
<div class="sub">رقم الوردية: ${s.id}</div><table><tbody>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>
${s.notes ? `<p><b>ملاحظات:</b> ${esc(s.notes)}</p>` : ''}<div class="meta">تمت الطباعة: ${esc(printedAt)}</div></body></html>`;
}

export const methodLabel = (m: keyof typeof PAYMENT_LABELS) => PAYMENT_LABELS[m];
