import { Banknote, Cake, Coffee, CreditCard, Croissant, Landmark, Loader2, Minus, Package, Percent, Pizza, Plus, Search, ShoppingCart, Trash2, UserRound, Wheat } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { PAYMENT_LABELS, normalizeArabic, stockStatus, UNIT_LABELS } from '../../shared/labels';
import type { PosConfig, ProductDTO, SaleDetail, ShiftSummary } from '../../shared/types';
import { calculateChange, calculateTotals } from '../../electron/core/pricing';
import { Badge, Confirm, Empty, Field, Modal, SubmitButton } from '../components/ui';
import { ReceiptModal } from '../components/ReceiptModal';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { can, useAuth } from '../stores/auth';
import { useCart } from '../stores/cart';
import { toast } from '../stores/toasts';
import { egp, parseEgp, parseQty, qty, step } from '../utils/format';

const CAT_ICONS = [Wheat, Cake, Croissant, Pizza, Coffee];

type PayMethod = 'CASH' | 'CARD' | 'TRANSFER' | 'MIXED';

export default function PosPage() {
  const user = useAuth((s) => s.user);
  const cfg = useLoad(() => api.posConfig(), []);
  const products = useLoad(() => api.products({ status: 'ACTIVE' }), []);
  const categories = useLoad(() => api.categories(), []);
  const customers = useLoad(() => api.customers(), []);
  const shift = useLoad<ShiftSummary | null>(() => (can(user, 'shifts.manage_own') ? api.currentShift() : Promise.resolve(null)), []);
  const cart = useCart();
  const [search, setSearch] = useState('');
  const [catId, setCatId] = useState<number | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [receipt, setReceipt] = useState<SaleDetail | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const needShift = user?.role === 'CASHIER' && !shift.loading && !shift.data;
  const config = cfg.data;

  const activeCats = useMemo(() => (categories.data ?? []).filter((c) => c.isActive), [categories.data]);
  const visible = useMemo(() => {
    const ok = new Set(activeCats.map((c) => c.id));
    const q = normalizeArabic(search);
    return (products.data ?? []).filter((p) => ok.has(p.categoryId) && (catId === null || p.categoryId === catId)
      && (q === '' || normalizeArabic(p.name).includes(q) || p.sku.toLowerCase().includes(q) || (p.barcode ?? '').includes(q)));
  }, [products.data, activeCats, catId, search]);

  const totals = useMemo(() => {
    if (!config || cart.lines.length === 0) return null;
    try {
      return calculateTotals({ lines: cart.lines.map((l) => ({ unitPrice: l.unitPrice, quantityMilli: l.qtyMilli })), discount: cart.discount, taxEnabled: config.taxEnabled, taxRateBp: config.taxRateBp });
    } catch { return null; }
  }, [cart.lines, cart.discount, config]);

  const addProduct = useCallback((p: ProductDTO) => {
    if (!config) return;
    const inCart = useCart.getState().lines.find((l) => l.productId === p.id)?.qtyMilli ?? 0;
    if (!config.allowNegativeStock && inCart + step(p.unit) > p.stockMilli) {
      toast.error(p.stockMilli <= 0 ? `"${p.name}" نفد من المخزون` : `الكمية المتاحة من "${p.name}" هي ${qty(p.stockMilli)} فقط`);
      return;
    }
    useCart.getState().add(p);
  }, [config]);

  const onSearchEnter = () => {
    const q = search.trim();
    if (!q) return;
    const list = products.data ?? [];
    const exact = list.find((p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase());
    const target = exact ?? (visible.length === 1 ? visible[0] : undefined);
    if (target) { addProduct(target); setSearch(''); } else toast.error('لا يوجد منتج مطابق لهذا الباركود أو الاسم');
    searchRef.current?.focus();
  };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && e.target.closest('input, textarea, select') !== null;
      const modalOpen = document.querySelector('[role=dialog]') !== null;
      if (modalOpen) return;
      if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'F4') { e.preventDefault(); if (useCart.getState().lines.length) setConfirmNew(true); }
      else if (e.key === 'F8') { e.preventDefault(); if (useCart.getState().lines.length) setCheckout(true); }
      else if (!typing) {
        const sel = useCart.getState().selectedId;
        if (e.key === 'Delete' && sel !== null) useCart.getState().remove(sel);
        else if ((e.key === '+' || e.key === '=') && sel !== null) useCart.getState().bump(sel, 1);
        else if ((e.key === '-' || e.key === '_') && sel !== null) useCart.getState().bump(sel, -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { if (!needShift) searchRef.current?.focus(); }, [needShift, shift.loading]);

  if (cfg.loading || products.loading || shift.loading) return <div className="p-10 text-center font-semibold text-brand-700">جاري تحميل البيانات...</div>;
  if (!config) return <Empty message="تعذر تحميل إعدادات نقطة البيع" />;
  if (needShift) return <OpenShiftGate onOpened={(s) => shift.setData(s)} />;

  const afterSale = async (sale: SaleDetail, soldIds: number[]) => {
    cart.clear();
    setCheckout(false);
    setReceipt(sale);
    toast.success('تمت عملية البيع بنجاح');
    toast.success(`تم حفظ الفاتورة ${sale.invoiceNo}`);
    try {
      const fresh = await api.products({ status: 'ACTIVE' });
      products.setData(fresh);
      for (const p of fresh.filter((x) => soldIds.includes(x.id))) {
        const st = stockStatus(p.stockMilli, p.minStockMilli);
        if (st !== 'IN_STOCK') toast.info(st === 'OUT' ? `نفد المخزون لمنتج ${p.name}` : `المخزون منخفض لمنتج ${p.name}`);
      }
    } catch { /* stock refresh is best-effort */ }
    shift.reload();
    searchRef.current?.focus();
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex min-h-0 flex-1 gap-4">
        {/* CART - first in DOM so it sits on the right in RTL */}
        <section className="flex w-[430px] shrink-0 flex-col rounded-2xl border border-brand-100 bg-white shadow-sm" aria-label="السلة">
          <header className="flex items-center justify-between border-b border-brand-100 px-4 py-3">
            <h2 className="flex items-center gap-2 text-lg font-bold"><ShoppingCart className="h-5 w-5 text-brand-600" /> الطلب الحالي</h2>
            {cart.lines.length > 0 && <button className="flex items-center gap-1 text-sm font-semibold text-red-700 hover:underline" onClick={() => cart.clear()}><Trash2 className="h-4 w-4" /> مسح السلة</button>}
          </header>
          <div className="grid grid-cols-[1fr_auto_auto] gap-2 bg-brand-50 px-4 py-2 text-xs font-bold text-brand-700"><span>المنتج</span><span className="w-32 text-center">الكمية</span><span className="w-20 text-end">الإجمالي</span></div>
          <div className="min-h-0 flex-1 overflow-auto">
            {cart.lines.length === 0 ? <div className="p-8 text-center text-brand-700">السلة فارغة<br /><span className="text-sm">امسح الباركود أو اختر منتجاً</span></div> : cart.lines.map((l) => (
              <CartRow key={l.productId} line={l} selected={cart.selectedId === l.productId} allowNeg={config.allowNegativeStock} />
            ))}
          </div>
          <footer className="space-y-1.5 border-t border-brand-100 p-4">
            <Row label="المجموع الفرعي" value={totals ? egp(totals.subtotal) : '-'} />
            <Row label="الخصم" value={totals ? egp(totals.discountAmount) : '-'} extra={config.canDiscount && cart.lines.length > 0 ? <button className="text-xs font-bold text-brand-600 hover:underline" onClick={() => setDiscountOpen(true)}>تعديل</button> : null} />
            <Row label={`الضريبة ${config.taxEnabled ? `(${config.taxRateBp / 100}%)` : ''}`} value={totals ? egp(totals.taxAmount) : '-'} />
            <div className="flex items-center justify-between rounded-xl bg-brand-900 px-4 py-3 text-white">
              <span className="text-lg font-bold">الإجمالي النهائي</span><span className="text-2xl font-bold" data-testid="grand-total">{totals ? egp(totals.total) : '0.00 ج.م'}</span>
            </div>
            <div className="flex gap-2 pt-1">
              {config.canDiscount && <button className="btn-ghost !px-3" disabled={!cart.lines.length} onClick={() => setDiscountOpen(true)} title="خصم"><Percent className="h-5 w-5" /></button>}
              <button className="btn-primary flex-1 !py-4 text-xl" disabled={!totals} onClick={() => setCheckout(true)}>الدفع <kbd className="rounded bg-white/20 px-2 text-sm">F8</kbd></button>
            </div>
          </footer>
        </section>

        {/* PRODUCTS */}
        <section className="flex min-w-0 flex-1 flex-col gap-3" aria-label="المنتجات">
          <div className="relative">
            <Search className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-brand-700" />
            <input ref={searchRef} className="field !ps-12 !py-3.5 text-lg" placeholder="امسح الباركود أو ابحث بالاسم / SKU ... (F2)" value={search}
              onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onSearchEnter(); }} aria-label="بحث عن منتج" />
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={`rounded-full px-5 py-2 font-bold ${catId === null ? 'bg-brand-600 text-white' : 'bg-white hover:bg-brand-50'}`} onClick={() => setCatId(null)}>الكل</button>
            {activeCats.map((c, i) => {
              const Icon = CAT_ICONS[i % CAT_ICONS.length] ?? Package;
              return <button key={c.id} className={`flex items-center gap-2 rounded-full px-5 py-2 font-bold ${catId === c.id ? 'bg-brand-600 text-white' : 'bg-white hover:bg-brand-50'}`} onClick={() => setCatId(c.id)}><Icon className="h-4 w-4" />{c.name}</button>;
            })}
          </div>
          <div className="min-h-0 flex-1 overflow-auto pb-2">
            {visible.length === 0 ? <Empty message="لا توجد منتجات مطابقة للبحث" /> : (
              <div className="grid grid-cols-3 gap-3 2xl:grid-cols-5">
                {visible.map((p) => <ProductCard key={p.id} p={p} catIndex={activeCats.findIndex((c) => c.id === p.categoryId)} blocked={!config.allowNegativeStock && p.stockMilli <= 0} onAdd={() => { addProduct(p); searchRef.current?.focus(); }} />)}
              </div>
            )}
          </div>
        </section>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl bg-white px-4 py-2 text-xs text-brand-700">
        <span><kbd>F2</kbd> بحث</span><span><kbd>F4</kbd> فاتورة جديدة</span><span><kbd>F8</kbd> الدفع</span><span><kbd>Delete</kbd> حذف الصنف المحدد</span><span><kbd>+</kbd> / <kbd>-</kbd> تغيير الكمية</span><span><kbd>Esc</kbd> إغلاق النافذة</span>
        {shift.data && <span className="ms-auto font-bold">الوردية مفتوحة منذ {shift.data.openedAt.slice(11, 16)}</span>}
      </div>

      {discountOpen && totals && <DiscountModal config={config} subtotal={totals.subtotal} onClose={() => setDiscountOpen(false)} />}
      {checkout && totals && <CheckoutModal config={config} total={totals.total} customers={customers.data ?? []} onClose={() => setCheckout(false)} onDone={afterSale} />}
      {confirmNew && <Confirm title="فاتورة جديدة" message="سيتم مسح السلة الحالية. هل تريد المتابعة؟" onCancel={() => setConfirmNew(false)} onConfirm={() => { cart.clear(); setConfirmNew(false); searchRef.current?.focus(); }} />}
      {receipt && <ReceiptModal saleId={receipt.id} closeLabel="فاتورة جديدة" onClose={() => { setReceipt(null); searchRef.current?.focus(); }} />}
    </div>
  );
}

function Row({ label, value, extra }: { label: string; value: string; extra?: React.ReactNode }) {
  return <div className="flex items-center justify-between text-base"><span className="flex items-center gap-2">{label}{extra}</span><span className="font-bold">{value}</span></div>;
}

function ProductCard({ p, catIndex, blocked, onAdd }: { p: ProductDTO; catIndex: number; blocked: boolean; onAdd: () => void }) {
  const st = stockStatus(p.stockMilli, p.minStockMilli);
  const Icon = CAT_ICONS[Math.max(catIndex, 0) % CAT_ICONS.length] ?? Package;
  return (
    <button onClick={onAdd} disabled={blocked} aria-label={`إضافة ${p.name}`}
      className="flex flex-col overflow-hidden rounded-2xl border border-brand-100 bg-white text-start shadow-sm transition hover:border-brand-500 hover:shadow-md active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50">
      <div className="flex h-16 items-center justify-center bg-brand-50">
        {p.imagePath ? <img src={p.imagePath} alt="" className="h-full w-full object-cover" /> : <Icon className="h-9 w-9 text-brand-500" aria-hidden />}
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
        <div className="font-bold leading-tight">{p.name}</div>
        <div className="text-lg font-bold text-brand-700">{egp(p.sellingPrice)}{p.unit !== 'PIECE' && <span className="text-xs font-semibold"> / {UNIT_LABELS[p.unit]}</span>}</div>
        <div>{st === 'OUT' ? <Badge tone="red">نفد المخزون</Badge> : st === 'LOW' ? <Badge tone="amber">متبقي {qty(p.stockMilli)}</Badge> : <Badge tone="green">متوفر</Badge>}</div>
      </div>
    </button>
  );
}

function CartRow({ line, selected, allowNeg }: { line: ReturnType<typeof useCart.getState>['lines'][number]; selected: boolean; allowNeg: boolean }) {
  const { bump, setQty, remove, select } = useCart();
  const [text, setText] = useState(qty(line.qtyMilli));
  useEffect(() => setText(qty(line.qtyMilli)), [line.qtyMilli]);
  const commit = () => {
    const v = parseQty(text);
    if (v === null || v <= 0) { setText(qty(line.qtyMilli)); return; }
    const q = line.unit === 'PIECE' ? Math.round(v / 1000) * 1000 : v;
    if (!allowNeg && q > line.stockMilli) { toast.error(`الكمية المتاحة من "${line.name}" هي ${qty(line.stockMilli)} فقط`); setText(qty(line.qtyMilli)); return; }
    setQty(line.productId, q || 1000);
  };
  const total = Math.round((line.unitPrice * line.qtyMilli) / 1000);
  return (
    <div className={`grid grid-cols-[1fr_auto_auto] items-center gap-2 border-b border-brand-100 px-4 py-2.5 ${selected ? 'bg-brand-50 ring-1 ring-inset ring-brand-500' : ''}`} onClick={() => select(line.productId)}>
      <div className="min-w-0"><div className="truncate font-bold">{line.name}</div><div className="text-xs text-brand-700">{egp(line.unitPrice)}</div></div>
      <div className="flex w-32 items-center justify-center gap-1">
        <button className="rounded-lg bg-brand-100 p-1.5 hover:bg-brand-500 hover:text-white" onClick={(e) => { e.stopPropagation(); bump(line.productId, -1); }} aria-label="تقليل الكمية"><Minus className="h-4 w-4" /></button>
        <input className="w-12 rounded-lg border border-brand-100 py-1 text-center font-bold" value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } }} aria-label={`كمية ${line.name}`} />
        <button className="rounded-lg bg-brand-100 p-1.5 hover:bg-brand-500 hover:text-white" onClick={(e) => { e.stopPropagation(); if (!allowNeg && line.qtyMilli + step(line.unit) > line.stockMilli) toast.error(`الكمية المتاحة من "${line.name}" هي ${qty(line.stockMilli)} فقط`); else bump(line.productId, 1); }} aria-label="زيادة الكمية"><Plus className="h-4 w-4" /></button>
      </div>
      <div className="flex w-20 items-center justify-end gap-1"><span className="font-bold">{(total / 100).toFixed(2)}</span>
        <button className="text-red-600" onClick={(e) => { e.stopPropagation(); remove(line.productId); }} aria-label="حذف المنتج"><Trash2 className="h-4 w-4" /></button></div>
    </div>
  );
}

function OpenShiftGate({ onOpened }: { onOpened: (s: ShiftSummary) => void }) {
  const [cash, setCash] = useState('500');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = parseEgp(cash);
    if (v === null) { setErr('أدخل مبلغاً صحيحاً'); return; }
    setBusy(true);
    try { const s = await api.openShift(v); toast.success('تم فتح الوردية'); onOpened(s); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex h-full items-center justify-center">
      <form onSubmit={submit} className="card w-full max-w-md space-y-4 p-8 text-center">
        <Banknote className="mx-auto h-14 w-14 text-brand-600" />
        <h1 className="text-2xl font-bold">فتح الوردية</h1>
        <p className="text-brand-700">أدخل الرصيد الافتتاحي للدرج لبدء عمليات البيع.</p>
        <Field label="الرصيد الافتتاحي (جنيه)" error={err}><input className="field text-center text-2xl" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} autoFocus /></Field>
        <SubmitButton busy={busy} className="btn-primary w-full !py-3.5 text-lg">فتح الوردية</SubmitButton>
      </form>
    </div>
  );
}

function DiscountModal({ config, subtotal, onClose }: { config: PosConfig; subtotal: number; onClose: () => void }) {
  const { discount, setDiscount } = useCart();
  const [type, setType] = useState<'PERCENT' | 'FIXED'>(discount.type === 'FIXED' ? 'FIXED' : 'PERCENT');
  const [val, setVal] = useState(discount.type === 'PERCENT' ? String(discount.value / 100) : discount.type === 'FIXED' ? String(discount.value / 100) : '');
  const [err, setErr] = useState('');
  const apply = () => {
    if (val.trim() === '' || Number(val) === 0) { setDiscount({ type: 'NONE' }); onClose(); return; }
    const n = Number(val.replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) { setErr('قيمة الخصم غير صحيحة'); return; }
    const amount = type === 'PERCENT' ? Math.round((subtotal * Math.round(n * 100)) / 10000) : Math.round(n * 100);
    if (amount > subtotal) { setErr('الخصم لا يمكن أن يتجاوز المجموع الفرعي'); return; }
    if ((amount * 100) / subtotal > config.maxDiscountPercent) { setErr(`الحد الأقصى للخصم المسموح هو ${config.maxDiscountPercent}%`); return; }
    setDiscount(type === 'PERCENT' ? { type, value: Math.round(n * 100) } : { type, value: Math.round(n * 100) });
    onClose();
  };
  return (
    <Modal title="تطبيق خصم" onClose={onClose} footer={<><button className="btn-ghost" onClick={onClose}>إلغاء</button><button className="btn-primary" onClick={apply}>تطبيق</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(['PERCENT', 'FIXED'] as const).map((t) => <button key={t} className={`btn ${type === t ? 'bg-brand-600 text-white' : 'btn-ghost'}`} onClick={() => setType(t)}>{t === 'PERCENT' ? 'نسبة مئوية %' : 'مبلغ ثابت (جنيه)'}</button>)}
        </div>
        <Field label={type === 'PERCENT' ? 'نسبة الخصم %' : 'قيمة الخصم (جنيه)'} error={err} hint={config.maxDiscountPercent < 100 ? `الحد الأقصى المسموح: ${config.maxDiscountPercent}%` : undefined}>
          <input className="field text-center text-xl" inputMode="decimal" value={val} onChange={(e) => { setVal(e.target.value); setErr(''); }} autoFocus onKeyDown={(e) => { if (e.key === 'Enter') apply(); }} />
        </Field>
        <p className="text-sm text-brand-700">اترك الحقل فارغاً لإلغاء الخصم.</p>
      </div>
    </Modal>
  );
}

function CheckoutModal({ config, total, customers, onClose, onDone }: {
  config: PosConfig; total: number; customers: { id: number; name: string; phone: string | null }[]; onClose: () => void; onDone: (s: SaleDetail, soldIds: number[]) => void;
}) {
  const cart = useCart();
  const [method, setMethod] = useState<PayMethod>(config.defaultPayment);
  const [received, setReceived] = useState('');
  const [mixedCash, setMixedCash] = useState('');
  const [other, setOther] = useState<'CARD' | 'TRANSFER'>('CARD');
  const [customerId, setCustomerId] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const recv = parseEgp(received);
  const mixCash = parseEgp(mixedCash);
  let change = 0; let shortfall = false;
  if (method === 'CASH') { try { change = recv === null ? 0 : calculateChange(total, recv); } catch { shortfall = true; } }
  if (method === 'MIXED' && mixCash !== null && recv !== null && recv < mixCash) shortfall = true;
  else if (method === 'MIXED' && mixCash !== null && recv !== null) change = recv - mixCash;

  const confirm = async () => {
    if (busy) return;
    setErr('');
    let payments: { method: string; amount: number; tendered?: number }[];
    if (method === 'CASH') {
      if (recv === null || recv < total) { setErr('المبلغ المدفوع أقل من إجمالي الفاتورة'); return; }
      payments = [{ method: 'CASH', amount: total, tendered: recv }];
    } else if (method === 'MIXED') {
      if (mixCash === null || mixCash <= 0 || mixCash >= total) { setErr('أدخل مبلغاً نقدياً أقل من الإجمالي وأكبر من صفر'); return; }
      const t = recv ?? mixCash;
      if (t < mixCash) { setErr('المبلغ المستلم أقل من الجزء النقدي'); return; }
      payments = [{ method: 'CASH', amount: mixCash, tendered: t }, { method: other, amount: total - mixCash }];
    } else payments = [{ method, amount: total }];
    if (config.requireCustomer && !customerId) { setErr('يجب اختيار العميل'); return; }
    setBusy(true);
    try {
      const sale = await api.createSale({
        items: cart.lines.map((l) => ({ productId: l.productId, quantityMilli: l.qtyMilli })), discount: cart.discount, payments,
        ...(customerId ? { customerId: Number(customerId) } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      onDone(sale, cart.lines.map((l) => l.productId));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  const quick = [total, Math.ceil(total / 5000) * 5000, Math.ceil(total / 10000) * 10000, Math.ceil(total / 20000) * 20000, Math.ceil(total / 50000) * 50000, Math.ceil(total / 100000) * 100000];
  const uniqueQuick = [...new Set(quick)].filter((v) => v >= total).slice(0, 5);
  const ICON = { CASH: Banknote, CARD: CreditCard, TRANSFER: Landmark, MIXED: Percent } as const;

  return (
    <Modal title="إتمام البيع" onClose={onClose} width="max-w-xl" footer={<>
      <button className="btn-ghost" onClick={onClose} disabled={busy}>إلغاء (Esc)</button>
      <button className="btn-primary !px-8 !py-3 text-lg" onClick={confirm} disabled={busy}>{busy ? <><Loader2 className="h-5 w-5 animate-spin" /> جاري حفظ الفاتورة...</> : 'تأكيد البيع'}</button>
    </>}>
      <div className="space-y-4" onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA' && (e.target as HTMLElement).tagName !== 'SELECT') { e.preventDefault(); void confirm(); } }}>
        <div className="rounded-2xl bg-brand-900 p-4 text-center text-white"><div className="text-sm opacity-80">المبلغ المطلوب</div><div className="text-4xl font-bold">{egp(total)}</div></div>
        <div className="grid grid-cols-4 gap-2">
          {(['CASH', 'CARD', 'TRANSFER', 'MIXED'] as const).map((m) => { const I = ICON[m]; return (
            <button key={m} className={`flex flex-col items-center gap-1 rounded-xl border-2 p-3 font-bold ${method === m ? 'border-brand-600 bg-brand-50' : 'border-brand-100'}`} onClick={() => setMethod(m)}><I className="h-6 w-6" />{PAYMENT_LABELS[m]}</button>); })}
        </div>
        {method === 'MIXED' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="الجزء النقدي (جنيه)"><input className="field" inputMode="decimal" value={mixedCash} onChange={(e) => setMixedCash(e.target.value)} autoFocus /></Field>
            <Field label="الباقي يُدفع عبر"><select className="field" value={other} onChange={(e) => setOther(e.target.value as 'CARD' | 'TRANSFER')}><option value="CARD">بطاقة بنكية</option><option value="TRANSFER">تحويل</option></select></Field>
          </div>
        )}
        {(method === 'CASH' || method === 'MIXED') && (
          <div className="space-y-2">
            <Field label={method === 'CASH' ? 'المبلغ المستلم من العميل (جنيه)' : 'النقدية المستلمة (جنيه)'}>
              <input className="field text-center text-2xl font-bold" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} autoFocus={method === 'CASH'} aria-label="المبلغ المستلم" />
            </Field>
            {method === 'CASH' && <div className="flex flex-wrap gap-2">{uniqueQuick.map((v) => <button key={v} className="btn-ghost !py-1.5 !px-3 text-sm" onClick={() => setReceived(String(v / 100))}>{v === total ? 'المبلغ بالضبط' : v / 100}</button>)}</div>}
            <div className={`flex items-center justify-between rounded-xl px-4 py-3 text-xl font-bold ${shortfall ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-800'}`} aria-live="polite">
              <span>الباقي</span><span data-testid="change">{shortfall ? 'المبلغ غير كافٍ' : egp(change)}</span>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={config.requireCustomer ? 'العميل (مطلوب)' : 'العميل (اختياري)'}>
            <select className="field" value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">بدون عميل</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` - ${c.phone}` : ''}</option>)}</select>
          </Field>
          <Field label="ملاحظات (اختياري)"><input className="field" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} /></Field>
        </div>
        {err && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{err}</p>}
        <p className="flex items-center gap-1 text-xs text-brand-700"><UserRound className="h-3 w-3" /> الدفع المختلط: نقدي + بطاقة/تحويل.</p>
      </div>
    </Modal>
  );
}
