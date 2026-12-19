import { Loader2, Printer } from 'lucide-react';
import { useState } from 'react';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { toast } from '../stores/toasts';
import { Modal } from './ui';

/** Shows the exact HTML that the printer receives, then prints through the main process (not window.print). */
export function ReceiptModal({ saleId, onClose, closeLabel = 'إغلاق' }: { saleId: number; onClose: () => void; closeLabel?: string }) {
  const { data, loading } = useLoad(() => api.receiptHtml(saleId), [saleId]);
  const [printing, setPrinting] = useState(false);

  const print = async () => {
    setPrinting(true);
    try {
      const r = await api.printReceipt(saleId);
      if (r.printed) toast.success('تم إرسال الفاتورة إلى الطابعة');
      else if (r.pdfPath) toast.info('لا توجد طابعة - تم حفظ الفاتورة كملف PDF');
    } catch (e) { toast.error((e as Error).message); }
    finally { setPrinting(false); }
  };

  return (
    <Modal title="الفاتورة" onClose={onClose} width="max-w-md" footer={<>
      <button className="btn-ghost" onClick={onClose}>{closeLabel}</button>
      <button className="btn-primary" onClick={print} disabled={!data || printing} autoFocus>
        {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} طباعة الفاتورة
      </button>
    </>}>
      {loading || !data ? <div className="p-8 text-center">جاري تحميل الفاتورة...</div> : (
        <div className="flex justify-center rounded-xl bg-gray-100 p-3">
          <iframe title="receipt" sandbox="" srcDoc={data.html} className="h-[480px] rounded bg-white shadow" style={{ width: `${Math.round(data.widthMm * 3.78) + 28}px` }} />
        </div>
      )}
    </Modal>
  );
}
