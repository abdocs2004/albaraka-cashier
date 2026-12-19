import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '../stores/toasts';

/** Runs an async loader, tracks loading/error state, ignores stale responses and toasts failures. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[]): { data: T | null; loading: boolean; reload: () => void; setData: (d: T | null) => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const fn = useRef(loader);
  fn.current = loader;
  const run = useCallback(() => {
    const id = ++seq.current;
    setLoading(true);
    fn.current().then((d) => { if (id === seq.current) setData(d); }).catch((e: Error) => { if (id === seq.current) toast.error(e.message); }).finally(() => { if (id === seq.current) setLoading(false); });
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(run, deps);
  return { data, loading, reload: run, setData };
}
