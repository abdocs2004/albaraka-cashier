import { Loader2, LogIn } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { loginSchema } from '../../shared/schemas';
import { useAuth } from '../stores/auth';

export function LoginPage({ shopName }: { shopName: string }) {
  const login = useAuth((s) => s.login);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return; // prevent duplicate submissions
    const parsed = loginSchema.safeParse({ username, password });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'بيانات غير صحيحة'); return; }
    setBusy(true);
    setError(null);
    try { await login(parsed.data.username, parsed.data.password); }
    catch (err) { setError((err as Error).message); setPassword(''); }
    finally { setBusy(false); }
  };

  return (
    <main className="flex h-full items-center justify-center bg-gradient-to-br from-brand-100 to-cream p-6">
      <form onSubmit={submit} className="card w-full max-w-md space-y-5 p-8" noValidate>
        <header className="text-center">
          <h1 className="text-2xl font-bold">{shopName}</h1>
          <p className="mt-1 text-brand-700">تسجيل الدخول</p>
        </header>
        <label className="block">
          <span className="mb-1 block font-semibold">اسم المستخدم</span>
          <input className="field" dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
        </label>
        <label className="block">
          <span className="mb-1 block font-semibold">كلمة المرور</span>
          <input className="field" dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800" role="alert">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
          {busy ? 'جاري تسجيل الدخول...' : 'دخول'}
        </button>
      </form>
    </main>
  );
}
