import { Loader2 } from 'lucide-react';

export function Spinner({ label = 'جاري تحميل البيانات...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 p-10 text-brand-700" role="status">
      <Loader2 className="h-6 w-6 animate-spin" />
      <span className="font-semibold">{label}</span>
    </div>
  );
}
