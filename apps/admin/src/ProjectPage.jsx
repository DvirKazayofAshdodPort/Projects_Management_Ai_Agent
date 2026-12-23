import { Link, useParams } from 'react-router';
import { useData } from './api.js';
import { CHANNELS, STAGES, formatDate, formatNumber, formatTime } from './labels.js';
import { ErrorMessage, StageBadge, StageControl, usePageTitle } from './ui.jsx';

function Section({ title, empty, items, children }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {items.length ? children : <p className="empty">{empty}</p>}
    </section>
  );
}

export default function ProjectPage({ canEdit }) {
  const { id } = useParams();
  const { data: project, error, reload } = useData(`/projects/${encodeURIComponent(id)}`, { interval: 5000 });
  usePageTitle(project?.name ?? 'פרויקט');
  if (!project) return <div className="page">{error ? <ErrorMessage error={error} /> : 'טוען…'}</div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p>{project.city} · {project.track} · <bdi>{project.id}</bdi></p>
        </div>
        {canEdit && <Link className="button" to={`/projects/${project.id}/edit`}>עריכת פרטים</Link>}
      </div>
      <ErrorMessage error={error} />

      <section className="panel">
        <h2>שלב הפרויקט במערכת</h2>
        <StageBadge stage={project.stage} />
        {canEdit && <StageControl key={project.id} project={project} onChange={reload} />}
        <p className="note">בנתוני התרגול השלב ההתחלתי הוגרל באקראי, ולכן הוא יכול לסתור את הסטטוס שדווח במקור.</p>
      </section>

      <section className="panel">
        <h2>פרטים</h2>
        <dl className="facts">
          <div><dt>דירות קיימות</dt><dd>{formatNumber(project.unitsExisting)}</dd></div>
          <div><dt>דירות מתוכננות</dt><dd>{formatNumber(project.unitsPlanned)}</dd></div>
          <div><dt>מספר תוכנית</dt><dd>{project.planNumber ? <bdi>{project.planNumber}</bdi> : 'אין נתון'}</dd></div>
          <div><dt>מיקום</dt><dd>{project.locationPrecision === 'site' ? 'מיקום הפרויקט' : 'מקורב: מרכז העיר'}</dd></div>
          <div><dt>סטטוס שדווח במקור</dt><dd>{project.reportedStatus}</dd></div>
          <div>
            <dt>מקור הדיווח</dt>
            <dd>
              {project.reportedBy}
              {project.sourceUrl && <> · <a href={project.sourceUrl} target="_blank" rel="noreferrer">לדף המקור</a></>}
            </dd>
          </div>
        </dl>
      </section>

      {project.notes.length > 0 && (
        <section className="panel warning">
          <h2>הערות והסתייגויות</h2>
          <ul>{project.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
        </section>
      )}

      <Section title="אירועים" empty="אין אירועים." items={project.timeline}>
        <ol className="timeline">
          {project.timeline.map((e, i) => <li key={i}><time dateTime={e.date}>{formatDate(e.date)}</time>{e.event}</li>)}
        </ol>
      </Section>

      <Section title="בעלי תפקידים" empty="אין בעלי תפקידים." items={project.roles}>
        <dl className="facts">
          {project.roles.map((r, i) => <div key={i}><dt>{r.role}</dt><dd>{r.name}</dd></div>)}
        </dl>
      </Section>

      <Section title="היסטוריית שלבים" empty="השלב עוד לא שונה." items={project.stageHistory}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>מועד</th><th>משלב</th><th>לשלב</th><th>עודכן על ידי</th><th>ערוץ</th></tr></thead>
            <tbody>
              {project.stageHistory.map((h, i) => (
                <tr key={project.stageHistory.length - i}>
                  <td>{formatTime(h.changedAt)}</td>
                  <td>{STAGES[h.fromStage].label}</td>
                  <td>{STAGES[h.toStage].label}</td>
                  <td>{h.changedBy}</td>
                  <td>{CHANNELS[h.channel]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
