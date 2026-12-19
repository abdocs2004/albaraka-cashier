import { ImagePlus, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { UNIT_LABELS, stockStatus, STOCK_STATUS_LABELS, type ProductUnit } from '../../shared/labels';
import type { ProductDTO } from '../../shared/types';
import { Badge, Confirm, DataTable, Field, Modal, PageHeader, SubmitButton } from '../components/ui';
import { useLoad } from '../hooks/useLoad';
import { ApiError, api } from '../services/api';
import { toast } from '../stores/toasts';
import { egp, parseEgp, parseQty, qty } from '../utils/format';

export default function ProductsPage() {
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState('ALL');
  const cats = useLoad(() => api.categories(), []);
  const { data, loading, reload } = useLoad(() => api.products({ ...(search ? { search } : {}), ...(cat ? { categoryId: Number(cat) } : {}), status }), [search, cat, status]);
  const [edit, setEdit] = useState<ProductDTO | 'new' | null>(null);
  const [del, setDel] = useState<ProductDTO | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = async (p: ProductDTO) => {
    try { await api.setProductActive(p.id, !p.isActive); toast.success(p.isActive ? 'تم تعطيل المنتج' : 'تم تفعيل المنتج'); reload(); } catch (e) { toast.error((e as Error).message); }
  };
  const remove = async () => {
    if (!del) return;
    setBusy(true);
    try { await api.deleteProduct(del.id); toast.success('تم حذف المنتج'); setDel(null); reload(); } catch (e) { toast.error((e as Error).message); setDel(null); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title="المنتجات" actions={<button className="btn-primary" onClick={() => setEdit('new')}><Plus className="h-5 w-5" /> إضافة منتج</button>} />
      <div className="card mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field label="بحث (الاسم / SKU / الباركود)"><input className="field" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="التصنيف"><select className="field" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">كل التصنيفات</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="الحالة"><select className="field" value={status} onChange={(e) => setStatus(e.target.value)}><option value="ALL">الكل</option><option value="ACTIVE">نشط</option><option value="INACTIVE">غير نشط</option></select></Field>
      </div>
      {loading && !data ? <p className="p-8 text-center text-brand-700">جاري تحميل البيانات...</p> : (
        <DataTable rows={data ?? []} rowKey={(p) => p.id} empty="لا توجد منتجات مطابقة للبحث" columns={[
          { header: 'المنتج', cell: (p) => <div className="flex items-center gap-3">{p.imagePath ? <img src={p.imagePath} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <div className="h-10 w-10 rounded-lg bg-brand-100" />}<div><div className="font-bold">{p.name}</div><div className="text-xs text-brand-700" dir="ltr">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}</div></div></div> },
          { header: 'التصنيف', cell: (p) => p.categoryName }, { header: 'الوحدة', cell: (p) => UNIT_LABELS[p.unit] },
          { header: 'سعر الشراء', cell: (p) => (p.costPrice === null ? '-' : egp(p.costPrice)) }, { header: 'سعر البيع', cell: (p) => <b>{egp(p.sellingPrice)}</b> },
          { header: 'المخزون', cell: (p) => { const s = stockStatus(p.stockMilli, p.minStockMilli); return <span className="flex items-center gap-2">{qty(p.stockMilli)} <Badge tone={s === 'OUT' ? 'red' : s === 'LOW' ? 'amber' : 'green'}>{STOCK_STATUS_LABELS[s]}</Badge></span>; } },
          { header: 'الحالة', cell: (p) => <Badge tone={p.isActive ? 'green' : 'gray'}>{p.isActive ? 'نشط' : 'غير نشط'}</Badge> },
          { header: 'إجراءات', cell: (p) => (
            <div className="flex gap-1">
              <button className="rounded-lg p-2 hover:bg-brand-100" title="تعديل" aria-label={`تعديل ${p.name}`} onClick={() => setEdit(p)}><Pencil className="h-4 w-4" /></button>
              <button className="rounded-lg p-2 hover:bg-brand-100" title={p.isActive ? 'تعطيل' : 'تفعيل'} aria-label={`${p.isActive ? 'تعطيل' : 'تفعيل'} ${p.name}`} onClick={() => void toggle(p)}><Power className="h-4 w-4" /></button>
              <button className="rounded-lg p-2 text-red-600 hover:bg-red-50" title="حذف" aria-label={`حذف ${p.name}`} onClick={() => setDel(p)}><Trash2 className="h-4 w-4" /></button>
            </div>) },
        ]} />
      )}
      {edit && <ProductForm product={edit === 'new' ? null : edit} categories={(cats.data ?? []).filter((c) => c.isActive)} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {del && <Confirm title="حذف منتج" danger busy={busy} confirmLabel="حذف" onCancel={() => setDel(null)} onConfirm={remove} message={<>هل تريد حذف المنتج <b>{del.name}</b>؟ لا يمكن حذف منتج سبق بيعه (يمكنك تعطيله بدلاً من ذلك).</>} />}
    </div>
  );
}

function ProductForm({ product, categories, onClose, onSaved }: { product: ProductDTO | null; categories: { id: number; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(product?.name ?? '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? '');
  const [categoryId, setCategoryId] = useState(String(product?.categoryId ?? categories[0]?.id ?? ''));
  const [unit, setUnit] = useState<ProductUnit>(product?.unit ?? 'PIECE');
  const [cost, setCost] = useState(product?.costPrice != null ? String(product.costPrice / 100) : '');
  const [price, setPrice] = useState(product ? String(product.sellingPrice / 100) : '');
  const [stock, setStock] = useState('0');
  const [min, setMin] = useState(product ? qty(product.minStockMilli) : '5');
  const [desc, setDesc] = useState(product?.description ?? '');
  const [image, setImage] = useState<string | null>(product?.imagePath ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const pickImage = async () => { try { const img = await api.pickProductImage(); if (img) setImage(img); } catch (e) { toast.error((e as Error).message); } };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: Record<string, string> = {};
    if (name.trim().length < 2) err.name = 'اسم المنتج مطلوب';
    const c = parseEgp(cost), p = parseEgp(price), m = parseQty(min), s = parseQty(stock);
    if (c === null) err.cost = 'أدخل سعر شراء صحيحاً';
    if (p === null) err.price = 'أدخل سعر بيع صحيحاً';
    if (m === null) err.min = 'الحد الأدنى غير صحيح';
    if (!product && s === null) err.stock = 'الكمية غير صحيحة';
    if (!categoryId) err.category = 'اختر التصنيف';
    setErrors(err);
    if (Object.keys(err).length) return;
    const body = { name: name.trim(), sku: sku.trim() || undefined, barcode: barcode.trim() || undefined, categoryId: Number(categoryId), unit, costPrice: c, sellingPrice: p, minStockMilli: m,
      description: desc.trim() || undefined, imagePath: image };
    setBusy(true);
    try {
      if (product) await api.updateProduct({ ...body, id: product.id }); else await api.createProduct({ ...body, initialStockMilli: s });
      toast.success(product ? 'تم حفظ التعديلات' : 'تمت إضافة المنتج بنجاح');
      onSaved();
    } catch (x) { setErrors({ form: (x as ApiError).message }); setBusy(false); }
  };

  return (
    <Modal title={product ? 'تعديل منتج' : 'إضافة منتج'} onClose={onClose} width="max-w-2xl">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid grid-cols-2 gap-4">
          <Field label="اسم المنتج" error={errors.name}><input className="field" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
          <Field label="التصنيف" error={errors.category}><select className="field" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="SKU" hint="يُنشأ تلقائياً إذا تُرك فارغاً"><input className="field" dir="ltr" value={sku} onChange={(e) => setSku(e.target.value)} /></Field>
          <Field label="الباركود"><input className="field" dir="ltr" value={barcode} onChange={(e) => setBarcode(e.target.value)} /></Field>
          <Field label="الوحدة"><select className="field" value={unit} onChange={(e) => setUnit(e.target.value as ProductUnit)}>{Object.entries(UNIT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="الحد الأدنى للمخزون" error={errors.min}><input className="field" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
          <Field label="سعر الشراء (جنيه)" error={errors.cost}><input className="field" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
          <Field label="سعر البيع (جنيه)" error={errors.price}><input className="field" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          {!product && <Field label="الكمية الحالية (رصيد افتتاحي)" error={errors.stock}><input className="field" inputMode="decimal" value={stock} onChange={(e) => setStock(e.target.value)} /></Field>}
        </div>
        <Field label="الوصف"><input className="field" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={300} /></Field>
        <div className="flex items-center gap-3">
          {image ? <img src={image} alt="" className="h-16 w-16 rounded-xl object-cover" /> : <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-brand-100"><ImagePlus className="h-6 w-6 text-brand-700" /></div>}
          <button type="button" className="btn-ghost" onClick={pickImage}>اختيار صورة</button>
          {image && <button type="button" className="text-sm font-semibold text-red-700" onClick={() => setImage(null)}>إزالة الصورة</button>}
        </div>
        {errors.form && <p className="rounded-lg bg-red-50 p-3 font-semibold text-red-800" role="alert">{errors.form}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>إلغاء</button><SubmitButton busy={busy}>{busy ? 'جاري الحفظ...' : 'حفظ'}</SubmitButton></div>
      </form>
    </Modal>
  );
}
