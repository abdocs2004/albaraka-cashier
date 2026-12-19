import { Croissant } from 'lucide-react';
import { useState } from 'react';
import { api } from '../services/api';
import { toast } from '../stores/toasts';

export function WelcomePage({ shopName, onDone }: { shopName: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api.completeWelcome(); onDone(); }
    catch (e) { toast.error((e as Error).message); setBusy(false); }
  };
  return (
    <main className="flex h-full items-center justify-center bg-gradient-to-br from-brand-100 to-cream p-6">
      <div className="card max-w-xl p-10 text-center">
        <Croissant className="mx-auto mb-4 h-16 w-16 text-brand-600" aria-hidden />
        <h1 className="text-3xl font-bold">مرحباً بك في {shopName}</h1>
        <p className="mt-3 text-lg text-brand-700">نظام نقطة البيع وإدارة المخبز - يعمل بالكامل على جهازك بدون إنترنت.</p>
        <button className="btn-primary mt-8 w-full text-lg" onClick={go} disabled={busy} autoFocus>ابدأ الآن</button>
      </div>
    </main>
  );
}
