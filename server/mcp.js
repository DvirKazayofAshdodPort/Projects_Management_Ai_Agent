import { createHash, timingSafeEqual } from 'node:crypto';
import { localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { login } from './auth.js';
import { AppError } from './errors.js';
import { findProjects, getProject } from './projects.js';
import { searchProjectInfo } from './rag.js';
import { createReport } from './reports.js';
import { updateStage } from './stages.js';

const INSTRUCTIONS = `מידע על פרויקטים של התחדשות עירונית בישראל.
- מספרים, ספירות וסכומים מגיעים רק מ-find_projects ומ-create_report. אין לספור או לחבר לבד.
- באיזה שלב הפרויקט: לפי השדה stage בלבד. השדה reportedStatus הוא מה שדווח במקור, ויכול לסתור אותו.
- שאלות פתוחות על בעלי תפקידים, אירועים והערות: search_project_info.
- ערך null פירושו שהנתון חסר, ולא 0.
- כשהכלים לא החזירו תשובה, יש לומר שאין מידע.`;

const stage = z.enum(['start', 'planning', 'execution', 'completed'])
  .describe('start = התחלה, planning = תכנון, execution = ביצוע, completed = הושלם');
const city = z.string().describe('שם העיר בעברית');
const projectId = z.string().describe('מזהה הפרויקט, למשל IL-L0');

// פרטים קצרים לרשימה. את השאר מביא get_project.
const summarize = ({ id, name, city: cityName, track, stage: code, stageLabel, unitsExisting, unitsPlanned }) =>
  ({ id, name, city: cityName, track, stage: code, stageLabel, unitsExisting, unitsPlanned });

// כל אחד יכול לשאול את הסוכן, ולכן שמות המנהלים שעדכנו שלב לא יוצאים מכאן.
const withoutManagers = (project) =>
  ({ ...project, stageHistory: project.stageHistory.map(({ changedBy, ...entry }) => entry) });

function buildServer({ db, pepper, embedder, publicUrl, now }) {
  const server = new McpServer({ name: 'projects-agent', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  function tool(name, { title, description, input, readOnly }, run) {
    server.registerTool(name, {
      title,
      description,
      inputSchema: z.strictObject(input),
      annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
    }, async (args) => {
      const reply = (value, isError) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], isError });
      try {
        return reply(await run(args), false);
      } catch (error) {
        if (error instanceof AppError) {
          return reply({ error: { code: error.code, message: error.message, details: error.details } }, true);
        }
        console.error(error);
        return reply({ error: { code: 'INTERNAL', message: 'אירעה שגיאה בשרת', details: {} } }, true);
      }
    });
  }

  tool('find_projects', {
    title: 'חיפוש פרויקטים',
    description: 'מוצא וסופר פרויקטים לפי עיר, שלב או שם. total הוא המספר הכולל, ועונה על "כמה פרויקטים". מוחזרים עד 5, מהמספר הגבוה ביותר של '
      + 'דירות מתוכננות לנמוך. לעוד תוצאות יש לקרוא שוב עם cursor=nextCursor בלבד. nextCursor ריק: אלה כולם.',
    input: {
      city: city.optional(),
      stage: stage.optional(),
      name: z.string().optional().describe('מילים משם הפרויקט, בלי שם העיר'),
      cursor: z.string().optional().describe('nextCursor מהתשובה הקודמת'),
    },
    readOnly: true,
  }, ({ name, ...input }) => {
    const { projects, ...result } = findProjects(db, { ...input, text: name });
    return { ...result, projects: projects.map(summarize) };
  });

  tool('get_project', {
    title: 'פרטי פרויקט',
    description: 'כל הפרטים של פרויקט אחד, כולל השלב הנוכחי. locationPrecision=city פירושו מיקום מקורב במרכז העיר.',
    input: { projectId },
    readOnly: true,
  }, (input) => withoutManagers(getProject(db, input.projectId)));

  tool('search_project_info', {
    title: 'חיפוש חופשי במידע',
    description: 'מחפש בבעלי תפקידים, באירועים ובהערות. מחזיר את הקטעים הקרובים ביותר לשאלה, גם כשאין בהם תשובה: '
      + 'יש לענות רק ממה שכתוב בהם במפורש, ולהזכיר הסתייגויות שמופיעות בהם. לא מתאים לספירה או לסכומים.',
    input: {
      question: z.string().describe('השאלה המלאה בעברית'),
      projectId: projectId.optional(),
      city: city.optional(),
    },
    readOnly: true,
  }, (input) => searchProjectInfo(db, input, { embedder }));

  tool('create_report', {
    title: 'הפקת דוח',
    description: 'מפיק דוח עם פילוח או סכום דירות, ושומר אותו במערכת בקישור url. '
      + 'לא לשימוש בשאלה פשוטה כמו "כמה פרויקטים יש בעיר": לזה יש את total של find_projects. '
      + 'missing הוא מספר הפרויקטים שחסר בהם הנתון ולא נכללו בסכום, ויש לציין אותו.',
    input: {
      metric: z.enum(['project_count', 'units_existing', 'units_planned'])
        .describe('מספר פרויקטים, דירות קיימות או דירות מתוכננות'),
      groupBy: z.enum(['city', 'stage', 'track']).describe('קיבוץ לפי עיר, שלב או מסלול'),
      city: city.optional(),
      stage: stage.optional(),
      name: z.string().optional().describe('סינון לפי מילים משם הפרויקט'),
    },
    readOnly: false,
  }, ({ metric, groupBy, name, ...filters }) => {
    const report = createReport(db, { metric, groupBy, filters: { ...filters, text: name } }, { channel: 'voice' });
    return { ...report, url: `${publicUrl}/reports/${report.id}` };
  });

  tool('verify_manager', {
    title: 'זיהוי מנהל',
    description: 'מחזיר approval, אישור זמני ל-10 דקות לעדכון שלב. מיועד לקריאה ישירה מהאתר אחרי הקלדת הקוד. '
      + 'אין לבקש מהמשתמש לומר או לכתוב את הקוד בשיחה.',
    input: { phone: z.string(), code: z.string().describe('קוד אישי בן 6 ספרות') },
    readOnly: false,
  }, async (input) => {
    const { token, expiresAt } = await login(db, input, { pepper, channel: 'voice', now });
    return { approval: token, expiresAt };
  });

  tool('update_project_stage', {
    title: 'עדכון שלב',
    description: 'מעדכן שלב של פרויקט, רק עם אישור של מנהל שהזדהה. לפני הקריאה יש לחזור על שם הפרויקט, העיר והשלב '
      + 'החדש ולקבל אישור מהמשתמש. STAGE_CHANGED: מישהו הקדים, ויש לומר מה השלב העדכני ולשאול שוב.',
    input: {
      projectId,
      fromStage: stage.describe('השלב הנוכחי, כפי שהתקבל מהכלים'),
      toStage: stage.describe('השלב החדש'),
      approval: z.string().optional().describe('האישור הזמני מ-verify_manager'),
    },
    readOnly: false,
  }, ({ approval, ...input }) =>
    withoutManagers(updateStage(db, input, { token: approval, channel: 'voice', now })));

  return server;
}

// MCP_KEYS בפורמט name:key,name:key. לכל לקוח מפתח משלו, כדי שאפשר יהיה לבטל אחד בלי השאר.
export function readMcpKeys(env = process.env) {
  return (env.MCP_KEYS ?? '').split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const [name, key = ''] = entry.split(':');
    if (!name || key.length < 32) throw new Error('MCP_KEYS לא תקין. ליצירת מפתח: npm run mcp:key -- <שם הלקוח>');
    return { name, key };
  });
}

const digest = (text) => createHash('sha256').update(text).digest();

// מחזיר middleware ל-/mcp: בדיקת מקור, מפתח גישה, ואז הכלים.
export function createMcpEndpoint({ keys, ...context }) {
  const digests = keys.map(({ key }) => digest(key));
  const originAllowed = localhostOriginValidation();
  const handle = toNodeHandler(createMcpHandler(() => buildServer(context),
    { onerror: (error) => console.error(`MCP: ${error.message}`) }));

  return async (req, res) => {
    if (!originAllowed(req, res)) return;
    const [, key] = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '') ?? [];
    const given = key && digest(key);
    if (!given || !digests.some((known) => timingSafeEqual(known, given))) {
      res.set('WWW-Authenticate', 'Bearer').status(401)
        .json({ error: { code: 'ACCESS_KEY_REQUIRED', message: 'נדרש מפתח גישה תקין', details: {} } });
      return;
    }
    await handle(req, res, req.body);
  };
}
