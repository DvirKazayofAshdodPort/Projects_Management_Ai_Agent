import { useEffect, useRef, useState } from 'react';
import { useCall } from './useCall.js';

const EXAMPLES = ['אילו פרויקטים יש בירושלים?', 'מה אושר בקצנלסון בנתניה?', 'תכין דוח דירות מתוכננות לפי שלב'];
const PHASES = {
  idle: ['אפשר להתחיל', 'לוחצים ומדברים, או כותבים למטה'],
  connecting: ['מתחבר…', 'יש לאשר גישה למיקרופון'],
  listening: ['מקשיב', 'אפשר לשאול עכשיו'],
  hearing: ['שומע אותך', 'אחרי שנייה של שקט השאלה תישלח'],
  thinking: ['חושב…', 'המיקרופון סגור'],
  speaking: ['מדבר', 'המיקרופון ייפתח שוב בסוף התשובה'],
  paused: ['המיקרופון סגור', 'ייפתח שוב אחרי ההזדהות'],
};

function Transcript({ lines, thinking, live }) {
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [lines, thinking]);
  return (
    // בשיחה קולית התשובה מוקראת, ולכן קורא המסך לא חוזר עליה.
    <ol className="transcript" role="log" aria-label="תמליל השיחה" aria-live={live ? 'polite' : 'off'}>
      {lines.map(({ id, who, text, links }) => (
        <li key={id} className={who}>
          <span className="who">{who === 'user' ? 'אתם' : 'הסוכן'}</span>
          <p>{text}</p>
          {links.map(({ title, url }) => (
            <a key={url} className="report" href={url} target="_blank" rel="noreferrer">{title} (נפתח בחלון חדש)</a>
          ))}
        </li>
      ))}
      {thinking && <li className="agent pending"><span className="who">הסוכן</span><p>מחפש תשובה…</p></li>}
      <li ref={end} className="end" aria-hidden="true" />
    </ol>
  );
}

function ManagerPanel({ verifiedUntil, onVerify, onFocusChange }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // השדות נעלמים אחרי זיהוי, והדפדפן לא תמיד מודיע על כך כיציאה מהם.
  useEffect(() => { if (verifiedUntil) onFocusChange(false); }, [verifiedUntil]);

  if (verifiedUntil) {
    const time = new Date(verifiedUntil).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    return (
      <section className="panel">
        <h2>זיהוי מנהל</h2>
        <p className="message success" role="status">זוהית כמנהל עד {time}. אפשר לבקש לעדכן שלב.</p>
      </section>
    );
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onVerify(phone, code);
      setPhone('');
    } catch (e) {
      setError(e.message);
    }
    setCode('');
    setBusy(false);
  }

  return (
    <section className="panel">
      <h2>זיהוי מנהל</h2>
      <p className="hint">נדרש רק לעדכון שלב. את הקוד מקלידים כאן ולא אומרים בקול.</p>
      <form
        onSubmit={submit}
        onFocus={() => onFocusChange(true)}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) onFocusChange(false); }}
      >
        <label>טלפון
          <input type="tel" dir="ltr" autoComplete="off" required maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label>קוד אישי
          <input type="password" dir="ltr" inputMode="numeric" autoComplete="off" required maxLength={6} pattern="[0-9]{6}" title="6 ספרות" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        {error && <p className="message error" role="alert">{error}</p>}
        <button type="submit" aria-disabled={busy}>{busy ? 'בודק…' : 'הזדהות'}</button>
      </form>
    </section>
  );
}

export default function App() {
  const call = useCall();
  const { phase, inCall, lines, notice, level } = call;
  const [draft, setDraft] = useState('');
  const [title, detail] = PHASES[phase];
  const busy = phase === 'thinking' || phase === 'connecting';

  function submit(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    call.send(text);
  }

  return (
    <div className="layout">
      <header>
        <h1>הסוכן הקולי</h1>
        <p>שאלות ודוחות על 100 פרויקטים של התחדשות עירונית</p>
      </header>

      <main>
        <section className={`call ${phase}`} aria-label="שיחה" style={{ '--level': level }}>
          <span className="signal" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          <div className="status" role="status"><strong>{title}</strong><span>{detail}</span></div>
          <div className="controls">
            {phase === 'hearing' && <button type="button" className="secondary" onClick={call.sendNow}>שליחה עכשיו</button>}
            {phase === 'speaking' && <button type="button" className="secondary" onClick={call.stopSpeaking}>עצירת ההקראה</button>}
            {inCall
              ? <button type="button" className="danger" onClick={call.end}>סיום שיחה</button>
              : <button type="button" className="start" disabled={busy} onClick={call.start}>התחלת שיחה</button>}
          </div>
        </section>

        {notice && <p className={`message ${notice.kind}`} role="alert">{notice.text}</p>}

        {lines.length > 0 ? <Transcript lines={lines} thinking={phase === 'thinking' && lines.at(-1).who === 'user'} live={!inCall} /> : (
          <section className="examples">
            <h2>אפשר לשאול למשל</h2>
            {EXAMPLES.map((text) => (
              <button key={text} type="button" className="secondary" disabled={busy} onClick={() => call.send(text)}>{text}</button>
            ))}
          </section>
        )}

        <form className="composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="question">שאלה בכתב</label>
          <input id="question" value={draft} maxLength={1000} autoComplete="off" placeholder="אפשר גם לכתוב שאלה" onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" disabled={busy || !draft.trim()}>שליחה</button>
        </form>
      </main>

      <aside>
        <ManagerPanel verifiedUntil={call.verifiedUntil} onVerify={call.verify} onFocusChange={call.pause} />
        {lines.length > 0 && !inCall && <button type="button" className="secondary" disabled={busy} onClick={call.reset}>שיחה חדשה וניקוי התמליל</button>}
        <p className="hint">
          ההקלטה נשלחת לשירות חיצוני לצורך תמלול, ולא נשמרת במערכת. הנתונים נאספו ממקורות ציבוריים לצורך תרגול, וטעונים אימות.
        </p>
      </aside>
    </div>
  );
}
