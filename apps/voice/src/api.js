// פונה לנתיבי הסוכן. זורק שגיאה עם code ו-message מהשרת.
export async function request(path, { method = 'POST', token, json, audio, signal, keepalive } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) headers['Content-Type'] = 'application/json';
  if (audio) headers['Content-Type'] = audio.type;
  let res;
  try {
    res = await fetch(`/api/agent${path}`, { method, headers, body: audio ?? (json && JSON.stringify(json)), signal, keepalive });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw Object.assign(new Error('אין חיבור לשרת'), { code: 'OFFLINE' });
  }
  if (res.ok) return res;
  const { code = 'INTERNAL', message = 'אירעה שגיאה בשרת' } = (await res.json().catch(() => null))?.error ?? {};
  throw Object.assign(new Error(message), { code });
}
