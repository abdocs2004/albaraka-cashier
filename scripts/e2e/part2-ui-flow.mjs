import Database from '../../node_modules/better-sqlite3/lib/index.js';
import { connect, sleep, step, results } from './lib.mjs';
const DB = '/tmp/abdata2/database/albaraka.db';
const q = (sql, ...p) => { const d = new Database(DB, { readonly: true }); try { return d.prepare(sql).get(...p); } finally { d.close(); } };
const c = await connect();
const { ev, shot, click, fill, waitText, waitFor, go, key, hasText } = c;
const login = async (u, p) => { await waitFor(`!!document.querySelector('input[autocomplete=username]')`, 'login form'); await fill('اسم المستخدم', u); await fill('كلمة المرور', p); await click('دخول'); };
const logout = async () => { await click('تسجيل الخروج'); await waitFor(`!!document.querySelector('input[autocomplete=username]')`, 'login screen after logout'); };
try {
  await step('23 admin returns 1 of the 2 items from the new invoice; stock increases', async () => {
    await go('#/sales'); const inv = q('SELECT invoice_no n FROM sales ORDER BY id DESC LIMIT 1').n; await waitText(inv); await ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.textContent.includes(${JSON.stringify(inv)})).click()`); await waitText('عرض / طباعة الفاتورة'); await click('مرتجع');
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
