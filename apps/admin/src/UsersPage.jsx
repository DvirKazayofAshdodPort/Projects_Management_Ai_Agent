import { useState } from 'react';
import { api, useData } from './api.js';
import { ROLES, formatTime } from './labels.js';
import { ErrorMessage, usePageTitle } from './ui.jsx';

const BLANK = { name: '', phone: '', code: '', role: 'viewer' };

export default function UsersPage() {
  usePageTitle('משתמשים');
  const { data, error, reload } = useData('/users');
  const [form, setForm] = useState(BLANK);
  const [formError, setFormError] = useState(null);
  const [added, setAdded] = useState(null);
  const [saving, setSaving] = useState(false);
  const input = (key) => ({ value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setAdded(null);
    try {
      setAdded(await api('/users', { method: 'POST', body: form }));
      setForm(BLANK);
      reload();
    } catch (e) {
      setFormError(e);
    }
    setSaving(false);
  }

  return (
    <div className="page">
      <h1>משתמשים</h1>
      <form className="panel grid" onSubmit={submit} autoComplete="off">
        <h2 className="wide">משתמש חדש</h2>
        <label>שם<input required maxLength={100} disabled={saving} {...input('name')} /></label>
        <label>טלפון<input type="tel" dir="ltr" required disabled={saving} {...input('phone')} /></label>
        <label>
          קוד אישי
          <input dir="ltr" inputMode="numeric" required pattern="[0-9]{6}" maxLength={6} title="6 ספרות"
            disabled={saving} {...input('code')} />
        </label>
        <label>
          תפקיד
          <select disabled={saving} {...input('role')}>
            {Object.entries(ROLES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <p className="note wide">צופה רואה פרויקטים ומפיק דוחות. מנהל יכול גם לערוך פרויקטים ולהוסיף משתמשים.
          מסרו את הקוד למשתמש: אי אפשר לראות אותו אחרי השמירה.</p>
        <div className="wide">
          <ErrorMessage error={formError} />
          <div role="status">
            {added && <p className="message success">{added.name} נוסף למערכת בתפקיד {ROLES[added.role]}.</p>}
          </div>
          <button disabled={saving}>{saving ? 'מוסיף…' : 'הוספת משתמש'}</button>
        </div>
      </form>

      <section className="panel">
        <h2>משתמשים קיימים</h2>
        <ErrorMessage error={error} />
        {data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>שם</th><th>טלפון</th><th>תפקיד</th><th>נוסף</th></tr></thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.phone}>
                    <td>{u.name}</td>
                    <td><bdi>{u.phone}</bdi></td>
                    <td>{ROLES[u.role]}{!u.active && ' (לא פעיל)'}</td>
                    <td>{formatTime(u.createdAt)}</td>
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
