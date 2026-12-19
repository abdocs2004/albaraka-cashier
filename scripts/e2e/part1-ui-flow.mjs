import Database from '../../node_modules/better-sqlite3/lib/index.js';
import { connect, sleep, step, results } from './lib.mjs';
const DB = '/tmp/abdata2/database/albaraka.db';
const q = (sql, ...p) => { const d = new Database(DB, { readonly: true }); try { return d.prepare(sql).get(...p); } finally { d.close(); } };
const c = await connect();
const { ev, shot, click, fill, waitText, waitFor, go, key, hasText } = c;
const login = async (u, p) => { await waitFor(`!!document.querySelector('input[autocomplete=username]')`, 'login form'); await fill('اسم المستخدم', u); await fill('كلمة المرور', p); await click('دخول'); };
const logout = async () => { await click('تسجيل الخروج'); await waitFor(`!!document.querySelector('input[autocomplete=username]')`, 'login screen after logout'); };
try {
  await step('1 launch: welcome screen', async () => { await waitText('مرحباً بك في مخبز وحلويات البركة'); await shot('01-welcome'); });
  await step('2 welcome -> login screen', async () => { await click('ابدأ الآن'); await waitText('تسجيل الدخول'); });
  await step('3 wrong password shows Arabic error', async () => { await login('admin', 'wrongpass1'); await waitText('اسم المستخدم أو كلمة المرور غير صحيحة'); });
  await step('4 admin login -> dashboard with real data', async () => { await fill('كلمة المرور', 'Admin@123'); await click('دخول'); await waitText('لوحة التحكم'); await waitText('مبيعات اليوم'); await sleep(1200); await shot('02-dashboard'); return (await ev(`document.querySelector('main').innerText.slice(0,160).replace(/\\n/g,' | ')`)); });
  const before = { sales: q('SELECT COUNT(*) c FROM sales').c };
  await step('5 admin creates a new product (UI form)', async () => {
    await go('#/products'); await waitText('إضافة منتج'); await click('إضافة منتج'); await waitText('اسم المنتج');
    await fill('اسم المنتج', 'كعكة اختبار القبول'); await fill('الباركود', '6229999000011'); await fill('سعر الشراء', '30'); await fill('سعر البيع', '50'); await fill('الكمية الحالية', '0'); await fill('الحد الأدنى', '2');
    await shot('03-product-form'); await click('حفظ'); await waitText('تمت إضافة المنتج بنجاح');
    const p = q("SELECT id, selling_price s, stock_milli st FROM products WHERE name='كعكة اختبار القبول'"); if (p.s !== 5000) throw new Error('bad price ' + JSON.stringify(p)); return JSON.stringify(p);
  });
  await step('6 admin adds stock 10 (inventory adjust)', async () => {
    await go('#/inventory'); await waitText('الأرصدة'); await fill('بحث', 'كعكة اختبار'); await sleep(700);
    await click('تعديل مخزون كعكة اختبار القبول'); await waitText('نوع التعديل'); await fill('الكمية', '10'); await fill('السبب', 'توريد جديد'); await click('حفظ'); await waitText('تم تحديث المخزون');
    const s = q("SELECT stock_milli s FROM products WHERE name='كعكة اختبار القبول'").s; if (s !== 10000) throw new Error('stock ' + s); return 'stock=10';
  });
  await step('7 duplicate barcode is rejected', async () => {
    await go('#/products'); await waitText('إضافة منتج'); await click('إضافة منتج'); await fill('اسم المنتج', 'مكرر'); await fill('الباركود', '6229999000011'); await fill('سعر الشراء', '1'); await fill('سعر البيع', '2'); await fill('الكمية الحالية', '0'); await fill('الحد الأدنى', '1');
    await click('حفظ'); await waitText('الباركود مستخدم بالفعل'); await click('إلغاء');
  });
  await step('8 logout', async () => { await logout(); await shot('04-after-logout'); });
  await step('9 cashier login -> sees only cashier menu', async () => {
    await login('cashier', 'Cashier@123'); await waitText('نقطة البيع'); await sleep(1500);
    const nav = await ev(`[...document.querySelectorAll('nav a')].map(a=>a.textContent.trim())`);
    if (nav.some((n) => ['المنتجات', 'الموظفون', 'الإعدادات', 'التقارير', 'النسخ الاحتياطي', 'المخزون'].includes(n))) throw new Error('admin items visible: ' + nav); return nav.join(' | ');
  });
  await step('10 cashier cannot reach admin pages (route guard) nor admin IPC', async () => {
    await go('#/settings'); await sleep(600); if ((await ev('location.hash')) === '#/settings' && (await hasText('حفظ الإعدادات'))) throw new Error('settings reachable');
    const r = await ev(`window.api.invoke('settings:get')`); if (r.ok || r.error.code !== 'FORBIDDEN') throw new Error(JSON.stringify(r));
    const r2 = await ev(`window.api.invoke('backup:create',{chooseFolder:false})`); if (r2.ok) throw new Error('backup allowed');
    await go('#/pos'); await sleep(800);
  });
  await step('11 POS: barcode scan adds product; qty change; totals incl. 14% tax', async () => {
    await waitFor(`!!document.querySelector('input[aria-label="بحث عن منتج"]')`, 'pos search');
    await ev(`(()=>{const el=document.querySelector('input[aria-label="بحث عن منتج"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'6229999000011');el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
    await sleep(200); await ev(`document.querySelector('input[aria-label="بحث عن منتج"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
    await waitText('كعكة اختبار القبول'); await click('زيادة الكمية'); await sleep(300);
    const total = await ev(`document.querySelector('[data-testid=grand-total]').textContent`); if (!total.includes('114.00')) throw new Error('total ' + total); await shot('05-pos-cart'); return total;
  });
  await step('12 checkout (F8): cash 200 -> change 86.00', async () => {
    await key('F8'); await waitText('إتمام البيع'); await fill('المبلغ المستلم', '200'); await sleep(200);
    const ch = await ev(`document.querySelector('[data-testid=change]').textContent`); if (!ch.includes('86.00')) throw new Error('change ' + ch); await shot('06-checkout'); return ch;
  });
  await step('13 confirm sale -> success toast, invoice saved, receipt shown', async () => {
    await click('تأكيد البيع'); await waitText('تمت عملية البيع بنجاح'); await waitText('الفاتورة'); await sleep(1200);
    const inv = q("SELECT invoice_no, total, tax_amount, payment_method FROM sales ORDER BY id DESC LIMIT 1"); if (inv.total !== 11400) throw new Error(JSON.stringify(inv));
    const stock = q("SELECT stock_milli s FROM products WHERE name='كعكة اختبار القبول'").s; if (stock !== 8000) throw new Error('stock ' + stock);
    await shot('07-receipt'); return JSON.stringify(inv) + ' stock=' + stock;
  });
  await step('14 receipt iframe has the right content', async () => {
    const html = await ev(`document.querySelector('iframe[title=receipt]').srcdoc`);
    for (const s of ['مخبز وحلويات البركة', 'المجموع الفرعي', '114', '86', 'نقدي', 'أحمد محمد', 'شكراً لزيارتكم']) if (!html.includes(s)) throw new Error('missing ' + s);
  });
  await step('15 new invoice resets the cart; empty cart cannot be checked out', async () => {
    await click('فاتورة جديدة'); await waitText('السلة فارغة'); const dis = await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('الدفع')).disabled`); if (!dis) throw new Error('pay enabled with empty cart');
  });
  await step('16 cashier sales list shows the new invoice', async () => { await go('#/invoices'); await waitText('الفواتير'); await sleep(700); const inv = q('SELECT invoice_no n FROM sales ORDER BY id DESC LIMIT 1').n; await waitText(inv); });
  await step('17 cashier shift page shows totals', async () => { await go('#/my-sales'); await waitText('الوردية الحالية'); await shot('08-shift'); });
  await step('18 cashier logout', logout);
  await step('19 admin: sales page lists the sale; dashboard changed', async () => {
    await login('admin', 'Admin@123'); await waitText('لوحة التحكم'); await go('#/sales'); const inv = q('SELECT invoice_no n FROM sales ORDER BY id DESC LIMIT 1').n; await waitText(inv); await shot('09-sales');
    const sales = q('SELECT COUNT(*) c FROM sales').c; if (sales !== before.sales + 1) throw new Error('count ' + sales);
  });
  await step('20 admin: reports page, Excel button, summary', async () => { await go('#/reports'); await waitText('التقارير والتحليلات'); await click('التقارير'); await waitText('تصدير إلى Excel'); await sleep(1200); await shot('10-reports'); });
  await step('21 analytics charts render', async () => { await click('التحليلات'); await waitText('المبيعات حسب التصنيف'); await sleep(1500); await shot('11-analytics'); const svg = await ev(`document.querySelectorAll('svg.recharts-surface').length`); if (svg < 3) throw new Error('charts ' + svg); return svg + ' charts'; });
  await step('22 admin creates an expense (UI) and profit changes', async () => {
    await go('#/expenses'); await waitText('إضافة مصروف'); await click('إضافة مصروف'); await fill('الوصف', 'فاتورة كهرباء اختبار'); await fill('المبلغ', '123.5'); await click('حفظ'); await waitText('تم تسجيل المصروف بنجاح');
    const e = q("SELECT amount a FROM expenses WHERE description='فاتورة كهرباء اختبار'").a; if (e !== 12350) throw new Error('amount ' + e);
  });
  await step('23 admin returns 1 of the 2 items from the new invoice; stock increases', async () => {
    await go('#/sales'); const inv = q('SELECT invoice_no n FROM sales ORDER BY id DESC LIMIT 1').n; await waitText(inv); await click(inv); await waitText('مرتجع'); await click('مرتجع');
    await waitText('سبب المرتجع'); await ev(`(()=>{const el=document.querySelector('input[aria-label^="كمية مرتجع"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'1');el.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await fill('سبب المرتجع', 'العميل غير راضٍ'); await shot('12-return'); await click('تأكيد المرتجع'); await waitText('تم تسجيل المرتجع');
    const stock = q("SELECT stock_milli s FROM products WHERE name='كعكة اختبار القبول'").s; if (stock !== 9000) throw new Error('stock ' + stock);
    const st = q('SELECT status FROM sales ORDER BY id DESC LIMIT 1').status; if (st !== 'PARTIALLY_RETURNED') throw new Error(st); return 'stock=9000, PARTIALLY_RETURNED';
  });
  await step('24 inventory log shows sale + return movements', async () => { await go('#/inventory'); await click('سجل حركة المخزون'); await waitText('الرصيد السابق'); await sleep(600); await waitText('مرتجع'); await shot('13-movements'); });
  await step('25 audit log shows the key actions', async () => { await go('#/audit'); await waitText('سجل النشاط'); await sleep(800); for (const s of ['إنشاء فاتورة', 'مرتجع', 'إضافة مصروف', 'إضافة منتج']) await waitText(s); await shot('14-audit'); });
  await step('26 create backup from the UI; file exists and is verified', async () => {
    await go('#/backup'); await waitText('النسخ الاحتياطي والاستعادة'); await click('إنشاء نسخة احتياطية'); await waitText('تم إنشاء النسخة الاحتياطية بنجاح'); await sleep(500);
    const fs = await import('node:fs'); const files = fs.readdirSync('/tmp/abdata2/backups'); if (!files.some((f) => /^AlBarakaPOS_Backup_\d{4}-\d{2}-\d{2}_\d{6}\.db$/.test(f))) throw new Error(JSON.stringify(files)); await shot('15-backup'); return files.join(',');
  });
  await step('27 settings page loads and saves', async () => { await go('#/settings'); await waitText('بيانات المحل'); await shot('16-settings'); await click('حفظ الإعدادات'); await waitText('تم حفظ الإعدادات'); });
  await step('28 employees page', async () => { await go('#/employees'); await waitText('إضافة موظف'); await sleep(500); await shot('17-employees'); });
  await step('29 products page', async () => { await go('#/products'); await waitText('كعكة اختبار القبول'); await shot('18-products'); });
  console.log('\nALL STEPS PASSED:', results.filter((r) => r[1]).length);
} catch (e) { console.log('\nSTOPPED:', e.message); await shot('zz-failure'); console.log((await c.text()).slice(0, 600)); }
process.exit(0);
