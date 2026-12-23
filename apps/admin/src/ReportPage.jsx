import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useData } from './api.js';
import { CHANNELS, GROUPS, METRICS, describeFilters, formatNumber, formatTime } from './labels.js';
import { ErrorMessage, usePageTitle } from './ui.jsx';

// מדד אחד, ולכן צבע אחד. הערכים כתובים ליד העמודות, והטבלה מתחת מציגה את כל הנתונים.
function BarChart({ rows, title }) {
  const max = Math.max(1, ...rows.map((r) => r.value ?? 0));
  return (
    <ul className="chart" aria-label={title}>
      {rows.map((r) => (
        <li key={r.key} tabIndex={0}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track">
            {r.value > 0 && <span className="bar" style={{ width: `${(r.value / max) * 100}%` }} />}
            <span className="bar-value">{formatNumber(r.value)}</span>
          </span>
          <span className="tooltip" role="tooltip">
            {r.label}: {formatNumber(r.value)}. {formatNumber(r.projects)} פרויקטים
            {r.missing > 0 && `, ב-${formatNumber(r.missing)} מהם חסר נתון`}
          </span>
        </li>
      ))}
    </ul>
  );
}

function CopyLink() {
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setStatus('הקישור הועתק');
    } catch {
      setStatus('ההעתקה נכשלה. אפשר להעתיק מכתובת הדף');
    }
  }
  return (
    <div className="copy">
      <span role="status">{status}</span>
      <button type="button" className="secondary" onClick={copy}>העתקת קישור</button>
    </div>
  );
}

export default function ReportPage({ signedIn }) {
  const { id } = useParams();
  const { data: report, error } = useData(`/reports/${encodeURIComponent(id)}`);
  const title = report ? `${METRICS[report.metric]} לפי ${GROUPS[report.groupBy]}` : 'דוח';
  usePageTitle(title);
  if (!report) return <div className="page">{error ? <ErrorMessage error={error} /> : 'טוען…'}</div>;
  const counting = report.metric === 'project_count';

  return (
    <div className="page">
      {signedIn && <Link to="/reports">לכל הדוחות</Link>}
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p>{describeFilters(report.filters)} · הופק ב-{formatTime(report.createdAt)} · ערוץ: {CHANNELS[report.channel]}</p>
        </div>
        <CopyLink />
      </div>

      {report.total.missing > 0 && (
        <p className="message warning">
          ב-{formatNumber(report.total.missing)} מתוך {formatNumber(report.total.projects)} פרויקטים חסר הנתון, והם לא נכללים בסכום.
        </p>
      )}
      {!report.rows.length ? <p className="empty">אין פרויקטים שמתאימים לסינון.</p> : (
        <>
          <section className="panel"><h2>תרשים</h2><BarChart rows={report.rows} title={title} /></section>
          <section className="panel">
            <h2>טבלה</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{GROUPS[report.groupBy]}</th><th>{METRICS[report.metric]}</th>
                    {!counting && <><th>פרויקטים</th><th>פרויקטים שחסר בהם נתון</th></>}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((r) => (
                    <tr key={r.key}>
                      <td>{r.label}</td><td>{formatNumber(r.value)}</td>
                      {!counting && <><td>{formatNumber(r.projects)}</td><td>{formatNumber(r.missing)}</td></>}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>סך הכול</th><td>{formatNumber(report.total.value)}</td>
                    {!counting && <><td>{formatNumber(report.total.projects)}</td><td>{formatNumber(report.total.missing)}</td></>}
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </>
      )}
      <p className="note">הדוח הוא תמונת מצב ממועד ההפקה. הנתונים נאספו ממקורות ציבוריים לצורך תרגול, וטעונים אימות.</p>
    </div>
  );
}
