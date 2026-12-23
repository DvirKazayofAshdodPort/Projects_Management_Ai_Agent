import { useEffect, useState } from 'react';
import { api } from './api.js';
import { STAGES } from './labels.js';

export function StageMark({ stage }) {
  return <span className={`stage-mark stage-${stage}`} aria-hidden="true">{STAGES[stage].mark}</span>;
}

export function StageBadge({ stage }) {
  return <span className="stage-badge"><StageMark stage={stage} />{STAGES[stage].label}</span>;
}

export function ErrorMessage({ error }) {
  return error ? <p className="message error" role="alert">{error.message}</p> : null;
}

export function StageOptions() {
  return Object.entries(STAGES).map(([code, { label }]) => <option key={code} value={code}>{label}</option>);
}

export function usePageTitle(title) {
  useEffect(() => { document.title = `${title} | ניהול פרויקטים`; }, [title]);
}

// השלב הקודם שנשלח הוא זה שהמשתמש רואה, כדי שהשרת יזהה אם מישהו הקדים אותו.
export function StageControl({ project, onChange }) {
  const [choice, setChoice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const selected = choice ?? project.stage;

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api(`/projects/${project.id}/stage`, {
        method: 'PATCH', body: { fromStage: project.stage, toStage: selected },
      });
      setMessage({ kind: 'success', text: `השלב עודכן ל${updated.stageLabel}.` });
    } catch (error) {
      const text = error.code === 'STAGE_CHANGED'
        ? `מישהו כבר עדכן את השלב ל${error.details.currentStageLabel}. העדכון שלך לא נשמר.`
        : error.message;
      setMessage({ kind: 'error', text });
    }
    await onChange();
    setChoice(null);
    setSaving(false);
  }

  return (
    <form className="stage-control" onSubmit={save}>
      <label>
        שלב
        <select value={selected} disabled={saving}
          onChange={(e) => { setChoice(e.target.value); setMessage(null); }}>
          <StageOptions />
        </select>
      </label>
      <button disabled={saving || selected === project.stage}>{saving ? 'שומר…' : 'עדכון שלב'}</button>
      <div role="status" className="stage-message">
        {message && <p className={`message ${message.kind}`}>{message.text}</p>}
      </div>
    </form>
  );
}
