// תמלול והקראה דרך OpenRouter. ההקלטות עוברות בזיכרון בלבד ולא נשמרות.
import { NO_RETENTION, post } from './openrouter.js';

const TRANSCRIBE_MODEL = 'elevenlabs/scribe-v3';
const SPEECH_MODEL = 'elevenlabs/eleven-v4-turbo';
// העלות לא חוזרת עם הקול, ולכן מחושבת לפי מחיר המודל לתו.
const SPEECH_COST_PER_CHARACTER = 0.00004;
const VOICE = 'sarah';
export const SAMPLE_RATE = 24_000;
const FORMATS = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav' };
export const AUDIO_TYPES = Object.keys(FORMATS);

// שמות הפרויקטים והערים, כדי שהתמלול יזהה אותם. המספרים מיותרים, ולמונח מותרות עד 5 מילים.
export function vocabulary(db) {
  const names = db.prepare('SELECT name, city FROM projects').all().flatMap(({ name, city }) => [city, ...name.split(/[/,;()]/)]);
  const terms = names.map((name) => name.replace(/[\d–-]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((term) => term.length > 1 && term.length < 50 && term.split(' ').length <= 5);
  return [...new Set(terms)].slice(0, 1000);
}

export function createSpeech({ env = process.env, fetch = globalThis.fetch, retryMs = 500 } = {}) {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const options = { apiKey, fetch, retryMs };

  return {
    transcribe: (audio, { type, terms }) => post('/audio/transcriptions', {
      model: TRANSCRIBE_MODEL,
      input_audio: { data: audio.toString('base64'), format: FORMATS[type] },
      language: 'he',
      keyterms: terms,
      provider: { ...NO_RETENTION, options: { elevenlabs: { tag_audio_events: false } } },
    }, ({ text, usage }) => {
      if (typeof text !== 'string') throw new Error('תשובה בלי תמליל');
      return { text: text.trim(), cost: usage?.cost ?? 0 };
    }, { ...options, timeoutMs: 20_000 }),

    // מחזיר זרם PCM של 16 ביט, ערוץ אחד, כדי שההקראה תתחיל לפני שכולה מוכנה.
    speak: (text) => post('/audio/speech',
      { model: SPEECH_MODEL, input: text, voice: VOICE, response_format: 'pcm', provider: NO_RETENTION },
      (stream) => ({ stream, cost: text.length * SPEECH_COST_PER_CHARACTER }),
      { ...options, timeoutMs: 60_000, read: (res) => res.body }),
  };
}
