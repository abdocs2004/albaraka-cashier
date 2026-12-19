import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useToasts } from '../stores/toasts';

const STYLE = {
  success: { cls: 'border-green-600 bg-green-50 text-green-900', Icon: CheckCircle2 },
  error: { cls: 'border-red-600 bg-red-50 text-red-900', Icon: AlertCircle },
  info: { cls: 'border-brand-500 bg-brand-50 text-brand-900', Icon: Info },
} as const;

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="fixed bottom-4 left-4 z-50 flex w-96 max-w-[90vw] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((t) => {
        const { cls, Icon } = STYLE[t.kind];
        return (
          <div key={t.id} className={`flex items-start gap-3 rounded-xl border-s-4 p-4 shadow-lg ${cls}`}>
            <Icon className="mt-0.5 h-5 w-5 shrink-0" />
            <p className="flex-1 text-sm font-semibold">{t.message}</p>
            <button onClick={() => dismiss(t.id)} aria-label="إغلاق"><X className="h-4 w-4" /></button>
          </div>
        );
      })}
    </div>
  );
}
