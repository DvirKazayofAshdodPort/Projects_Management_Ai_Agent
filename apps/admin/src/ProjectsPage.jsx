import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useData } from './api.js';
import { STAGES, formatNumber } from './labels.js';
import ProjectMap from './ProjectMap.jsx';
import { ErrorMessage, StageBadge, StageControl, StageMark, StageOptions, usePageTitle } from './ui.jsx';

const NO_PROJECTS = [];
const REFRESH_MS = 5000;

export default function ProjectsPage({ canEdit }) {
  usePageTitle('פרויקטים');
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('text') ?? '');
  const [selectedId, setSelectedId] = useState(null);
  const [focus, setFocus] = useState(null);
  const mapPane = useRef(null);

  // קורא מהכתובת העדכנית ולא מהרינדור האחרון, כדי ששינוי מושהה בחיפוש לא ימחק עיר שנבחרה בינתיים.
  function setFilter(key, value) {
    const next = new URLSearchParams(window.location.search);
    if ((next.get(key) ?? '') === value.trim()) return;
    if (value.trim()) next.set(key, value.trim());
    else next.delete(key);
    setParams(next, { replace: true });
  }

  useEffect(() => {
    const timer = setTimeout(() => setFilter('text', text), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const query = new URLSearchParams(
    ['city', 'stage', 'text'].filter((key) => params.get(key)).map((key) => [key, params.get(key)])).toString();
  const { data, source, error, reload } = useData(`/projects${query && `?${query}`}`, { interval: REFRESH_MS });
  const everything = useData('/projects').data?.projects ?? NO_PROJECTS;
  const cities = [...new Set(everything.map((p) => p.city))].sort((a, b) => a.localeCompare(b, 'he'));

  const projects = data?.projects ?? NO_PROJECTS;
  const selected = projects.find((p) => p.id === selectedId);

  function clearFilters() {
    setText('');
    setParams({}, { replace: true });
  }
  function selectFromList(id) {
    setSelectedId(id);
    setFocus({ id });
    mapPane.current.scrollIntoView({ block: 'nearest' });
  }

  return (
    <div className="projects">
      <section className="list-pane" aria-label="רשימת הפרויקטים">
        <div className="filters">
          <label className="wide">
            חיפוש
            <input type="search" placeholder="שם, מזהה או מספר תוכנית" value={text}
              onChange={(e) => setText(e.target.value)} />
          </label>
          <label>
            עיר
            <select value={params.get('city') ?? ''} onChange={(e) => setFilter('city', e.target.value)}>
              <option value="">כל הערים</option>
              {cities.map((city) => <option key={city}>{city}</option>)}
            </select>
          </label>
          <label>
            שלב
            <select value={params.get('stage') ?? ''} onChange={(e) => setFilter('stage', e.target.value)}>
              <option value="">כל השלבים</option>
              <StageOptions />
            </select>
          </label>
        </div>
        <div className="list-head">
          <h1 aria-live="polite">{data ? `${data.total} פרויקטים` : 'טוען…'}</h1>
          {query && <button type="button" className="quiet" onClick={clearFilters}>ניקוי הסינון</button>}
          {canEdit && <Link className="button" to="/projects/new">הוספת פרויקט</Link>}
        </div>
        <ErrorMessage error={error} />
        {data && !projects.length && <p className="empty">אין פרויקטים שמתאימים לסינון.</p>}
        <ul className="project-list">
          {projects.map((p) => (
            <li key={p.id}>
              <button type="button" aria-pressed={p.id === selectedId} onClick={() => selectFromList(p.id)}>
                <StageMark stage={p.stage} />
                <span className="project-name">{p.name}</span>
                <span className="project-meta">
                  {p.city} · {STAGES[p.stage].label} · {p.unitsPlanned === null
                    ? 'אין נתון על דירות מתוכננות' : `${formatNumber(p.unitsPlanned)} דירות מתוכננות`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="map-pane" aria-label="מפה" ref={mapPane}>
        <ProjectMap projects={projects} fitKey={source} selectedId={selected?.id ?? null}
          focus={focus} onSelect={setSelectedId} />
        {selected && (
          <div className="map-card">
            <button type="button" className="quiet close" aria-label="סגירה" onClick={() => setSelectedId(null)}>✕</button>
            <h2>{selected.name}</h2>
            <p>{selected.city} · {selected.track}</p>
            {selected.locationPrecision === 'city' && <p className="note">מיקום מקורב: מרכז העיר</p>}
            {canEdit
              ? <StageControl key={selected.id} project={selected} onChange={reload} />
              : <p><StageBadge stage={selected.stage} /></p>}
            <Link to={`/projects/${selected.id}`}>לעמוד הפרויקט</Link>
          </div>
        )}
        <div className="legend">
          {Object.keys(STAGES).map((stage) => <StageBadge key={stage} stage={stage} />)}
          <span className="stage-badge"><span className="stage-mark approximate" aria-hidden="true" />מיקום מקורב</span>
        </div>
      </section>
    </div>
  );
}
