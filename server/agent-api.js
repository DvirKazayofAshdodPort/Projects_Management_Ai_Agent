// הנתיבים של אתר הסוכן. פתוחים לכולם, ולכן כל שיחה מזוהה במפתח אקראי וכל שימוש מוגבל.
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import express, { Router } from 'express';
import { removeCodes } from './codes.js';
import { AppError, invalidInput } from './errors.js';
import { createBudget, createRateLimit } from './limits.js';
import { AUDIO_TYPES, SAMPLE_RATE, vocabulary } from './speech.js';

const IDLE_MS = 15 * 60_000;
const MAX_CONVERSATIONS = 50;
const MAX_AUDIO = '1mb'; // 30 שניות של דיבור הן פחות מ-0.5MB

const digest = (token) => createHash('sha256').update(token).digest('hex');
const unavailable = () => new AppError('AGENT_UNAVAILABLE', 'הסוכן לא זמין כרגע. אפשר לנסות שוב בעוד רגע');

// connect(chat) מחזיר סוכן מחובר. הוא נקרא רק בשיחה הראשונה, כשהשרת כבר מאזין.
export function createAgentApi({ db, connect, chat, speech, dailyBudget = 2, now = Date.now }) {
  const router = Router();
  if (!connect || !chat || !speech) {
    router.use(() => { throw unavailable(); });
    return router;
  }

  const conversations = new Map(); // hash של המפתח -> { agent, lastUsed, lastReply }
  const budget = createBudget({ limit: dailyBudget, now });
  const limitOpening = createRateLimit({ max: 10, windowMs: 60_000, now });
  const limitUse = createRateLimit({ max: 60, windowMs: 60_000, now });

  function sweep() {
    for (const [key, { lastUsed }] of conversations) if (now() - lastUsed >= IDLE_MS) conversations.delete(key);
  }
  setInterval(sweep, 60_000).unref();

  async function metered(request) {
    const result = await chat(request);
    budget.add(result.cost);
    return result;
  }
  let connecting = null;
  function agent() {
    connecting ??= connect(metered).catch((error) => {
      connecting = null;
      console.error(`חיבור הסוכן נכשל: ${error.message}`);
      throw unavailable();
    });
    return connecting;
  }

  async function paid(run) {
    budget.check();
    try {
      const result = await run();
      budget.add(result.cost);
      return result;
    } catch (error) {
      console.error(`קול: ${error.message}`);
      throw unavailable();
    }
  }

  router.post('/conversations', async (req, res) => {
    limitOpening(req.ip);
    sweep();
    if (conversations.size >= MAX_CONVERSATIONS) throw new AppError('AGENT_FULL', 'כל הקווים תפוסים. אפשר לנסות שוב בעוד כמה דקות');
    const conversation = (await agent()).startConversation();
    const token = randomBytes(32).toString('base64url');
    conversations.set(digest(token), { conversation, lastUsed: now(), lastReply: null });
    res.status(201).json({ token });
  });

  // מכאן כל בקשה שייכת לשיחה.
  router.use((req, res, next) => {
    limitUse(req.ip);
    sweep();
    const [, token = ''] = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '') ?? [];
    req.key = digest(token);
    req.call = conversations.get(req.key);
    if (!req.call) throw new AppError('CONVERSATION_ENDED', 'השיחה הסתיימה. אפשר להתחיל שיחה חדשה');
    req.call.lastUsed = now();
    next();
  });

  router.delete('/conversations', (req, res) => {
    conversations.delete(req.key);
    res.status(204).end();
  });

  router.post('/transcriptions', express.raw({ type: AUDIO_TYPES, limit: MAX_AUDIO }), async (req, res) => {
    const type = AUDIO_TYPES.find((name) => req.is(name));
    if (!type || !Buffer.isBuffer(req.body) || !req.body.length) throw invalidInput('ההקלטה לא תקינה');
    const { text } = await paid(() => speech.transcribe(req.body, { type, terms: vocabulary(db) }));
    res.json({ text: removeCodes(text) });
  });

  router.post('/messages', async (req, res) => {
    budget.check();
    const { text, links } = await req.call.conversation.send(req.body?.text);
    req.call.lastReply = text;
    res.json({ text, links });
  });

  // מקריא רק את התשובה האחרונה, פעם אחת, כדי שלא יהיה אפשר להקריא כאן טקסט חופשי.
  router.post('/speech', async (req, res) => {
    const text = req.call.lastReply;
    if (!text) throw invalidInput('אין תשובה להקראה');
    req.call.lastReply = null;
    const { stream } = await paid(() => speech.speak(text));
    res.set({ 'Content-Type': 'application/octet-stream', 'X-Sample-Rate': String(SAMPLE_RATE) });
    // המאזין עצר את ההקראה או שהזרם נקטע: אין מה להשיב, והחיבור כבר נסגר.
    await pipeline(Readable.fromWeb(stream), res).catch(() => {});
  });

  // ישירות לבדיקת הקוד, בלי המודל ובלי התמליל.
  router.post('/verify', async (req, res) => {
    const { phone, code } = req.body ?? {};
    if (typeof phone !== 'string' || typeof code !== 'string') throw invalidInput('יש להזין טלפון וקוד');
    res.json(await req.call.conversation.verify(phone, code));
  });

  return router;
}
