import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, Route, Routes } from 'react-router';
import { api, setSignedOutHandler } from './api.js';
import LoginPage from './LoginPage.jsx';
import ProjectFormPage from './ProjectFormPage.jsx';
import ProjectPage from './ProjectPage.jsx';
import ProjectsPage from './ProjectsPage.jsx';
import ReportPage from './ReportPage.jsx';
import ReportsPage from './ReportsPage.jsx';
import { ErrorMessage } from './ui.jsx';

function Header({ manager, onSignOut }) {
  return (
    <header className="topbar">
      <Link to="/" className="brand">ניהול פרויקטים</Link>
      {manager && (
        <>
          <nav aria-label="ראשי">
            <NavLink to="/" end>פרויקטים</NavLink>
            <NavLink to="/reports">דוחות</NavLink>
          </nav>
          <div className="account">
            <span>{manager.name}</span>
            <button type="button" className="quiet" onClick={onSignOut}>התנתקות</button>
          </div>
        </>
      )}
    </header>
  );
}

export default function App() {
  // undefined: עוד לא ידוע. null: לא מחובר.
  const [manager, setManager] = useState(undefined);
  const [error, setError] = useState(null);

  useEffect(() => {
    setSignedOutHandler(() => setManager(null));
    api('/auth/me')
      .then((session) => setManager(session.manager))
      .catch((e) => { if (e.code !== 'NOT_VERIFIED') setError(e); });
  }, []);

  async function signOut() {
    try {
      await api('/auth/logout', { method: 'POST' });
      setManager(null);
    } catch (e) {
      if (e.code !== 'NOT_VERIFIED') setError(e);
    }
  }

  let gate = <Outlet />;
  if (manager === null) gate = <LoginPage onSignIn={(m) => { setError(null); setManager(m); }} />;
  else if (!manager) gate = error ? null : <p className="page">טוען…</p>;

  return (
    <>
      <Header manager={manager} onSignOut={signOut} />
      <main>
        {error && <div className="page"><ErrorMessage error={error} /></div>}
        <Routes>
          {/* דוח נפתח מקישור גם בלי התחברות */}
          <Route path="/reports/:id" element={<ReportPage signedIn={Boolean(manager)} />} />
          <Route element={gate}>
            <Route path="/" element={<ProjectsPage />} />
            <Route path="/projects/new" element={<ProjectFormPage />} />
            <Route path="/projects/:id" element={<ProjectPage />} />
            <Route path="/projects/:id/edit" element={<ProjectFormPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="*" element={<p className="page">העמוד לא נמצא.</p>} />
          </Route>
        </Routes>
      </main>
    </>
  );
}
