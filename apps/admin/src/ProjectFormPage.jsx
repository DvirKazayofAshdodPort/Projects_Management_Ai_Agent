import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, useData } from './api.js';
import LocationPicker from './LocationPicker.jsx';
import { formatDate } from './labels.js';
import { ErrorMessage, StageOptions, usePageTitle } from './ui.jsx';

const LISTS = {
  roles: {
    title: 'בעלי תפקידים', add: 'הוספת בעל תפקיד', blank: { role: '', name: '' },
    fields: [['role', 'תפקיד', 'text'], ['name', 'שם', 'text']],
    toRow: (value) => value, fromRow: ({ role, name }) => ({ role: role.trim(), name: name.trim() }),
    describe: (value) => `${value.role}: ${value.name}`,
  },
  timeline: {
    title: 'אירועים', add: 'הוספת אירוע', blank: { date: '', event: '' },
    fields: [['date', 'תאריך', 'date'], ['event', 'אירוע', 'text']],
    toRow: (value) => value, fromRow: ({ date, event }) => ({ date, event: event.trim() }),
    describe: (value) => `${formatDate(value.date)}: ${value.event}`,
  },
  notes: {
    title: 'הערות', add: 'הוספת הערה', blank: { note: '' },
    fields: [['note', 'הערה', 'text']],
    toRow: (note) => ({ note }), fromRow: ({ note }) => note.trim(),
    describe: (value) => value,
  },
};
const BLANK = {
  name: '', city: '', track: '', planNumber: null, unitsExisting: null, unitsPlanned: null,
  lat: null, lng: null, locationPrecision: 'site', roles: [], timeline: [], notes: [],
};
const FIELDS = Object.keys(BLANK);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// לכל שורה שהגיעה מהשרת נשמר המקום המקורי שלה, כדי לדעת אילו שורות הוסרו.
let nextKey = 0;
const makeRow = (values, original = null) => ({ key: nextKey++, original, values });

function toForm(project) {
  const form = Object.fromEntries(FIELDS.map((key) => [key, project[key] ?? '']));
  for (const [key, list] of Object.entries(LISTS)) {
    form[key] = project[key].map((value, i) => makeRow(list.toRow(value), i));
  }
  return { ...form, stage: 'start', sourceUrl: '' };
}

function fromForm(form) {
  const number = (value) => (value === '' ? null : Number(value));
  const values = {
    name: form.name.trim(), city: form.city.trim(), track: form.track.trim(),
    planNumber: form.planNumber.trim() || null,
    unitsExisting: number(form.unitsExisting), unitsPlanned: number(form.unitsPlanned),
    lat: number(form.lat), lng: number(form.lng), locationPrecision: form.locationPrecision,
  };
  for (const [key, list] of Object.entries(LISTS)) values[key] = form[key].map((row) => list.fromRow(row.values));
  return values;
}

const removedItems = (project, form) => Object.entries(LISTS).flatMap(([key, list]) => {
  const kept = new Set(form[key].map((row) => row.original));
  return project[key].filter((_, i) => !kept.has(i)).map((value) => `${list.title}: ${list.describe(value)}`);
});

function ListEditor({ list, rows, onChange }) {
  const setValue = (key, field, value) => onChange(rows.map((row) =>
    (row.key === key ? { ...row, values: { ...row.values, [field]: value } } : row)));
  return (
    <fieldset className="panel">
      <legend>{list.title}</legend>
      {rows.map((row, i) => (
        <div className="list-row" key={row.key}>
          {list.fields.map(([field, label, type]) => (
            <label key={field} className={type}>
              {label}
              <input type={type} required maxLength={500} value={row.values[field]}
                onChange={(e) => setValue(row.key, field, e.target.value)} />
            </label>
          ))}
          <button type="button" className="quiet" aria-label={`הסרת שורה ${i + 1} מתוך ${list.title}`}
            onClick={() => onChange(rows.filter((other) => other !== row))}>הסרה</button>
        </div>
      ))}
      <button type="button" className="secondary" onClick={() => onChange([...rows, makeRow(list.blank)])}>{list.add}</button>
    </fieldset>
  );
}

function ProjectForm({ project }) {
  const navigate = useNavigate();
  const original = project ?? BLANK;
  const [form, setForm] = useState(() => toForm(original));
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [removed, setRemoved] = useState([]);
  const dialog = useRef(null);
  const known = useData('/projects').data?.projects ?? [];
  const suggestions = (key) => [...new Set(known.map((p) => p[key]))].sort((a, b) => a.localeCompare(b, 'he'));

  const set = (changes) => setForm((prev) => ({ ...prev, ...changes }));
  const input = (key) => ({ value: form[key], onChange: (e) => set({ [key]: e.target.value }) });

  async function save() {
    setSaving(true);
    setError(null);
    const values = fromForm(form);
    try {
      if (!project) {
        const created = await api('/projects', {
          method: 'POST', body: { ...values, stage: form.stage, sourceUrl: form.sourceUrl.trim() || null },
        });
        navigate(`/projects/${created.id}`, { replace: true });
        return;
      }
      const changed = FIELDS.filter((key) => !same(values[key], project[key]));
      if (changed.length) {
        // רשימה נשמרת בשלמותה, ולכן בודקים שלא נמחק בלי כוונה משהו שמישהו אחר הוסיף בינתיים.
        const current = await api(`/projects/${project.id}`);
        if (changed.some((key) => !same(current[key], project[key]))) {
          throw new Error('מישהו שינה את אותם פרטים בזמן העריכה. טענו את הדף מחדש ובצעו שוב את השינוי.');
        }
        await api(`/projects/${project.id}`, {
          method: 'PATCH', body: Object.fromEntries(changed.map((key) => [key, values[key]])),
        });
      }
      navigate(`/projects/${project.id}`, { replace: true });
    } catch (e) {
      setError(e);
      setSaving(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    const items = project ? removedItems(project, form) : [];
    if (!items.length) { save(); return; }
    setRemoved(items);
    dialog.current.showModal();
  }

  return (
    <form className="page project-form" onSubmit={submit}>
      <h1>{project ? `עריכת ${project.name}` : 'הוספת פרויקט'}</h1>

      <fieldset className="panel grid">
        <legend>פרטים</legend>
        <label className="wide">שם או כתובת<input required maxLength={500} {...input('name')} /></label>
        <label>עיר<input required maxLength={500} list="cities" {...input('city')} /></label>
        <label>מסלול<input required maxLength={500} list="tracks" {...input('track')} /></label>
        <label>מספר תוכנית<input maxLength={500} {...input('planNumber')} /></label>
        <label>דירות קיימות<input type="number" min="0" step="1" {...input('unitsExisting')} /></label>
        <label>דירות מתוכננות<input type="number" min="0" step="1" {...input('unitsPlanned')} /></label>
        {!project && <label>שלב<select {...input('stage')}><StageOptions /></select></label>}
        {!project && <label className="wide">קישור למקור<input type="url" dir="ltr" maxLength={500} {...input('sourceUrl')} /></label>}
        <p className="note wide">שדה דירות ריק נשמר כנתון חסר, ולא כ-0.</p>
        <datalist id="cities">{suggestions('city').map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="tracks">{suggestions('track').map((v) => <option key={v} value={v} />)}</datalist>
      </fieldset>

      <fieldset className="panel grid">
        <legend>מיקום</legend>
        <p className="note wide">לחצו על המפה, או הקלידו קו רוחב וקו אורך.</p>
        <div className="wide">
          <LocationPicker lat={form.lat === '' ? NaN : Number(form.lat)} lng={form.lng === '' ? NaN : Number(form.lng)}
            onPick={(lat, lng) => set({ lat, lng })} />
        </div>
        <label>קו רוחב<input type="number" dir="ltr" required min="29" max="34" step="any" {...input('lat')} /></label>
        <label>קו אורך<input type="number" dir="ltr" required min="34" max="36" step="any" {...input('lng')} /></label>
        <label>
          דיוק
          <select {...input('locationPrecision')}>
            <option value="site">מיקום הפרויקט</option>
            <option value="city">מקורב: מרכז העיר</option>
          </select>
        </label>
      </fieldset>

      {Object.entries(LISTS).map(([key, list]) => (
        <ListEditor key={key} list={list} rows={form[key]} onChange={(rows) => set({ [key]: rows })} />
      ))}

      <ErrorMessage error={error} />
      <div className="actions">
        <button disabled={saving}>{saving ? 'שומר…' : 'שמירה'}</button>
        <Link to={project ? `/projects/${project.id}` : '/'}>ביטול</Link>
      </div>

      <dialog ref={dialog} aria-labelledby="remove-title">
        <h2 id="remove-title">למחוק את השורות האלה?</h2>
        <ul>{removed.map((item, i) => <li key={i}>{item}</li>)}</ul>
        <p>השמירה תמחק אותן מהמסד. אי אפשר לבטל את המחיקה מתוך המערכת.</p>
        <div className="actions">
          <button type="button" className="danger" onClick={() => { dialog.current.close(); save(); }}>מחיקה ושמירה</button>
          <button type="button" className="secondary" onClick={() => dialog.current.close()}>חזרה לעריכה</button>
        </div>
      </dialog>
    </form>
  );
}

export default function ProjectFormPage() {
  const { id } = useParams();
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);
  usePageTitle(id ? 'עריכת פרויקט' : 'הוספת פרויקט');

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    api(`/projects/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(setProject)
      .catch((e) => { if (e.name !== 'AbortError') setError(e); });
    return () => controller.abort();
  }, [id]);

  if (id && !project) return <div className="page">{error ? <ErrorMessage error={error} /> : 'טוען…'}</div>;
  return <ProjectForm key={id ?? 'new'} project={id ? project : null} />;
}
