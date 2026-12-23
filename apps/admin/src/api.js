import { useCallback, useEffect, useRef, useState } from 'react';

let onSignedOut = () => {};
export const setSignedOutHandler = (handler) => { onSignedOut = handler; };

// זורק שגיאה עם code, message ו-details מהשרת.
export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw Object.assign(new Error('אין חיבור לשרת'), { code: 'OFFLINE' });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  const { code = 'INTERNAL', message = 'אירעה שגיאה בשרת', details = {} } = data?.error ?? {};
  if (code === 'NOT_VERIFIED') onSignedOut();
  throw Object.assign(new Error(message), { code, details });
}

// טוען נתונים ובודק שוב כל interval אלפיות שנייה, כל עוד הדף מוצג.
// source הוא הכתובת שממנה הגיעו הנתונים המוצגים כרגע.
export function useData(path, { interval = 0 } = {}) {
  const [state, setState] = useState({ data: null, source: null, error: null });
  const loadRef = useRef(() => {});

  useEffect(() => {
    let controller = null;
    let timer = null;
    let stopped = false;

    async function load() {
      clearTimeout(timer);
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const data = await api(path, { signal: current.signal });
        if (!current.signal.aborted) setState({ data, source: path, error: null });
      } catch (error) {
        if (!current.signal.aborted) setState((prev) => ({ ...prev, error }));
      }
      if (interval && !stopped && controller === current) timer = setTimeout(tick, interval);
    }
    function tick() {
      if (document.hidden) timer = setTimeout(tick, interval);
      else load();
    }

    loadRef.current = load;
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [path, interval]);

  const reload = useCallback(() => loadRef.current(), []);
  return { ...state, reload };
}
