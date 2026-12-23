import { useState } from 'react';
import { api } from './api.js';
import { ErrorMessage, usePageTitle } from './ui.jsx';

export default function LoginPage({ onSignIn }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  usePageTitle('כניסה');

  async function submit(event) {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      const { manager } = await api('/auth/login', { method: 'POST', body: { phone, code } });
      onSignIn(manager);
    } catch (e) {
      if (e.code === 'PHONE_LOCKED') {
        const until = new Date(e.details.lockedUntil)
          .toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
        setError({ message: `הטלפון ננעל אחרי שלושה ניסיונות. אפשר לנסות שוב אחרי ${until}.` });
      } else setError(e);
      setCode('');
      setSending(false);
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>כניסת מנהלים</h1>
      <label>
        טלפון
        <input type="tel" dir="ltr" autoComplete="username" required autoFocus
          value={phone} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label>
        קוד אישי
        <input type="password" dir="ltr" inputMode="numeric" autoComplete="current-password" required
          pattern="[0-9]{6}" maxLength={6} title="6 ספרות" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <ErrorMessage error={error} />
      <button disabled={sending}>{sending ? 'מתחבר…' : 'כניסה'}</button>
    </form>
  );
}
