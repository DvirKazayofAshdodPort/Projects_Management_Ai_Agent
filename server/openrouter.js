// חיבור ל-OpenRouter: embeddings לחיפוש החופשי, ומודל השפה של הסוכן. הקול נמצא ב-speech.js.
const API = 'https://openrouter.ai/api/v1';
const ATTEMPTS = 3;
const BATCH = 64;
// נבחר בהשוואה על 21 שאלות בעברית: דיוק זהה ל-gemini-embedding-001 וטוב מ-qwen3-embedding-8b.
const EMBEDDING_MODEL = 'baai/bge-m3';
const AGENT_MODEL = 'anthropic/claude-sonnet-5.5';
// שיחות והקלטות נשלחות רק לספקים שלא שומרים אותן.
export const NO_RETENTION = { data_collection: 'deny', zdr: true };

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// parse בודק את התשובה, וזורק כשהיא לא שלמה כדי שהבקשה תישלח שוב.
export async function post(path, body, parse, { apiKey, fetch, retryMs, timeoutMs, read = (res) => res.json() }) {
  for (let attempt = 1; ; attempt++) {
    let status;
    let reason = '';
    try {
      const res = await fetch(API + path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        // רק ספקים שלא אוספים את הנתונים שנשלחים.
        body: JSON.stringify({ provider: { data_collection: 'deny' }, ...body }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return parse(await read(res));
      status = res.status;
      reason = (await res.json().catch(() => null))?.error?.message ?? '';
    } catch (error) {
      status = error.name === 'TimeoutError' ? 'timeout' : error.message;
    }
    // 402 חוזר גם כשבקשות מקבילות תופסות זמנית את היתרה, ולכן שווה ניסיון נוסף.
    const permanent = typeof status === 'number' && status < 500 && ![402, 408, 429].includes(status);
    if (permanent || attempt === ATTEMPTS) throw new Error(`OpenRouter: הבקשה נכשלה (${status}) ${String(reason).slice(0, 200)}`.trim());
    await wait(retryMs * 2 ** (attempt - 1));
  }
}

// שתי הפונקציות מחזירות null כשאין מפתח. שאר המערכת ממשיכה לעבוד בלעדיו.
export function createEmbedder({ env = process.env, fetch = globalThis.fetch, retryMs = 1000 } = {}) {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const model = env.EMBEDDING_MODEL?.trim() || EMBEDDING_MODEL;

  const request = (input) => post('/embeddings', { model, input, encoding_format: 'float' }, ({ data }) => {
    const vectors = [];
    for (const { index, embedding } of data) vectors[index] = embedding;
    if (vectors.length !== input.length || input.some((_, i) => !vectors[i]?.length)) throw new Error('תשובה חלקית');
    return vectors;
  }, { apiKey, fetch, retryMs, timeoutMs: 20_000 });

  return {
    model,
    async embedDocuments(texts) {
      const vectors = [];
      for (let i = 0; i < texts.length; i += BATCH) vectors.push(...await request(texts.slice(i, i + BATCH)));
      return vectors;
    },
    async embedQuery(text) {
      return (await request([text]))[0];
    },
  };
}

export function createChat({ env = process.env, fetch = globalThis.fetch, retryMs = 1000 } = {}) {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const model = env.AGENT_MODEL?.trim() || AGENT_MODEL;

  const chat = ({ messages, tools }) => post('/chat/completions',
    // בשיחה קולית כל שנייה מורגשת, ולכן מעט חשיבה לפני התשובה.
    { model, messages, tools, max_tokens: 2000, reasoning: { effort: 'low' }, provider: NO_RETENTION }, ({ choices, usage }) => {
      const message = choices?.[0]?.message;
      if (!message?.content?.trim() && !message?.tool_calls?.length) throw new Error('תשובה ריקה');
      return { message, cost: usage?.cost ?? 0 };
    }, { apiKey, fetch, retryMs, timeoutMs: 60_000 });
  return Object.assign(chat, { model });
}
