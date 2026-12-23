import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, useData } from './api.js';
import { CHANNELS, GROUPS, METRICS, describeFilters, formatNumber, formatTime } from './labels.js';
import { ErrorMessage, StageOptions, usePageTitle } from './ui.jsx';

const options = (labels) => Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>);

export default function ReportsPage() {
  usePageTitle('דוחות');
  const navigate = useNavigate();
  const { data, error } = useData('/reports', { interval: 5000 });
  const projects = useData('/projects').data?.projects ?? [];
  const cities = [...new Set(projects.map((p) => p.city))].sort((a, b) => a.localeCompare(b, 'he'));
  const [form, setForm] = useState({ metric: 'units_planned', groupBy: 'stage', city: '', stage: '', text: '' });
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const input = (key) => ({ value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    const { metric, groupBy, ...filters } = form;
    try {
      const report = await api('/reports', { method: 'POST', body: { metric, groupBy, filters } });
      navigate(`/reports/${report.id}`);
    } catch (e) {
      setFormError(e);
      setSaving(false);
    }
  }

  return (
    <div className="page">
      <h1>דוחות</h1>
      <form className="panel grid" onSubmit={submit}>
        <h2 className="wide">דוח חדש</h2>
        <label>מה מודדים<select {...input('metric')}>{options(METRICS)}</select></label>
        <label>לפי מה מקבצים<select {...input('groupBy')}>{options(GROUPS)}</select></label>
        <label>
          עיר
          <select {...input('city')}>
            <option value="">כל הערים</option>
            {cities.map((city) => <option key={city}>{city}</option>)}
          </select>
        </label>
        <label>שלב<select {...input('stage')}><option value="">כל השלבים</option><StageOptions /></select></label>
        <label>חיפוש בשם<input type="search" {...input('text')} /></label>
        <div className="wide"><ErrorMessage error={formError} /><button disabled={saving}>{saving ? 'מפיק…' : 'הפקת דוח'}</button></div>
      </form>

      <section className="panel">
        <h2>דוחות שמורים</h2>
        <ErrorMessage error={error} />
        {data && !data.reports.length && <p className="empty">עוד לא הופקו דוחות.</p>}
        {data?.reports.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>דוח</th><th>סינון</th><th>סך הכול</th><th>ערוץ</th><th>מועד</th></tr></thead>
              <tbody>
                {data.reports.map((r) => (
                  <tr key={r.id}>
                    <td><Link to={`/reports/${r.id}`}>{METRICS[r.metric]} לפי {GROUPS[r.groupBy]}</Link></td>
                    <td>{describeFilters(r.filters)}</td>
                    <td>{formatNumber(r.total.value)}</td>
                    <td>{CHANNELS[r.channel]}</td>
                    <td>{formatTime(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
