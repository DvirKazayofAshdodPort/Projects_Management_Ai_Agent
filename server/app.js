import { join } from 'node:path';
import express from 'express';
import { createAgentApi } from './agent-api.js';
import { login, logout, requireUser } from './auth.js';
import { createProject, updateProject } from './edit-projects.js';
import { AppError, invalidInput } from './errors.js';
import { createMcpEndpoint } from './mcp.js';
import { findProjects, getProject } from './projects.js';
import { createReport, getReport, listReports } from './reports.js';
import { updateStage } from './stages.js';
import { createUser, listUsers } from './users.js';

const COOKIE = 'session';
// האתר טוען קוד רק מהשרת הזה, ותמונות גם מהמפה של OpenStreetMap.
const CONTENT_POLICY = ["default-src 'self'", "img-src 'self' data: https://tile.openstreetmap.org",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
const STATUS = {
  INVALID_INPUT: 400,
  INVALID_CURSOR: 400,
  CITY_AMBIGUOUS: 400,
  INVALID_CREDENTIALS: 401,
  NOT_VERIFIED: 401,
  FORBIDDEN: 403,
  PROJECT_NOT_FOUND: 404,
  REPORT_NOT_FOUND: 404,
  NOT_FOUND: 404,
  STAGE_CHANGED: 409,
  USER_EXISTS: 409,
  PHONE_LOCKED: 429,
  CONVERSATION_ENDED: 410,
  AGENT_BUSY: 409,
  CONVERSATION_FULL: 409,
  TOO_MANY_REQUESTS: 429,
  AGENT_FULL: 503,
  BUDGET_REACHED: 503,
  AGENT_UNAVAILABLE: 503,
};

function sessionToken(req) {
  const pair = (req.headers.cookie ?? '').split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

export function createApp(db, {
  pepper, secureCookie = false, now = Date.now, adminDir = null, onProjectChange = () => {},
  embedder = null, mcpKeys = [], publicUrl = '', voiceDir = null, agent = {},
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': CONTENT_POLICY,
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: secureCookie, path: '/api' };

  // נתיבים פתוחים. כל נתיב שמוגדר אחרי בדיקת ההתחברות מוגן.
  app.post('/api/auth/login', async (req, res) => {
    const { token, expiresAt, manager } = await login(db, req.body, { pepper, now });
    res.cookie(COOKIE, token, { ...cookieOptions, expires: new Date(expiresAt) });
    res.json({ manager, expiresAt });
  });
  app.get('/api/reports/:id', (req, res) => res.json(getReport(db, req.params.id)));
  app.use('/api/agent', createAgentApi({ db, now, ...agent }));

  app.use('/api', (req, res, next) => {
    req.token = sessionToken(req);
    req.manager = requireUser(db, req.token, { now, channel: 'system' });
    next();
  });

  app.get('/api/auth/me', (req, res) =>
    res.json({ manager: { name: req.manager.name, role: req.manager.role }, expiresAt: req.manager.expiresAt }));
  app.post('/api/auth/logout', (req, res) => {
    logout(db, req.token, { now });
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });
  app.get('/api/projects', (req, res) =>
    res.json(findProjects(db, req.query, { pageSize: Infinity })));
  app.get('/api/projects/:id', (req, res) => res.json(getProject(db, req.params.id)));
  app.post('/api/projects', (req, res) => {
    const project = createProject(db, req.body, { token: req.token, now });
    onProjectChange();
    res.status(201).json(project);
  });
  app.patch('/api/projects/:id', (req, res) => {
    const project = updateProject(db, req.params.id, req.body, { token: req.token, now });
    onProjectChange();
    res.json(project);
  });
  app.patch('/api/projects/:id/stage', (req, res) =>
    res.json(updateStage(db, { ...req.body, projectId: req.params.id }, { token: req.token, now, channel: 'system' })));
  app.get('/api/reports', (req, res) => res.json({ reports: listReports(db) }));
  app.post('/api/reports', (req, res) => res.status(201).json(createReport(db, req.body)));

  app.get('/api/users', (req, res) => res.json({ users: listUsers(db, { token: req.token, now }) }));
  app.post('/api/users', async (req, res) =>
    res.status(201).json(await createUser(db, req.body, { token: req.token, now, pepper })));

  // הסוכן. בלי מפתחות מוגדרים כל בקשה נדחית.
  app.all('/mcp', createMcpEndpoint({ db, keys: mcpKeys, pepper, embedder, publicUrl, now }));

  if (voiceDir) app.use('/agent', express.static(voiceDir));
  if (adminDir) {
    app.use(express.static(adminDir));
    // כתובות של עמודים באתר, כמו /projects/IL-L0, מקבלות את האתר עצמו.
    app.get(/^\/(?!api(\/|$)|assets\/)/, (req, res) => res.sendFile(join(adminDir, 'index.html')));
  }

  app.use(() => { throw new AppError('NOT_FOUND', 'הכתובת לא נמצאה'); });

  // שגיאת JSON כוללת את גוף הבקשה, שיכול להכיל קוד מנהל. לכן שגיאות לקוח לא נרשמות בלוג.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let known = error;
    if (!(error instanceof AppError)) {
      if (error.status >= 400 && error.status < 500) known = invalidInput('הבקשה לא תקינה');
      else {
        console.error(error);
        known = new AppError('INTERNAL', 'אירעה שגיאה בשרת');
      }
    }
    res.status(STATUS[known.code] ?? 500)
      .json({ error: { code: known.code, message: known.message, details: known.details } });
  });
  return app;
}
