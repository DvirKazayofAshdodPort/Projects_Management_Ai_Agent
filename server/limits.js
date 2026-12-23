import { AppError } from './errors.js';

// סופר פעולות לכל כתובת בחלון זמן קבוע.
export function createRateLimit({ max, windowMs, now }) {
  const windows = new Map();
  return (key) => {
    const time = now();
    for (const [other, { until }] of windows) if (until <= time) windows.delete(other);
    const entry = windows.get(key) ?? { count: 0, until: time + windowMs };
    windows.set(key, entry);
    if (++entry.count > max) throw new AppError('TOO_MANY_REQUESTS', 'יותר מדי בקשות. אפשר לנסות שוב בעוד דקה');
  };
}

// תקרת הוצאה ליום (UTC). נשמרת בזיכרון, ולכן מתאפסת גם בהפעלה מחדש.
export function createBudget({ limit, now }) {
  let day;
  let spent = 0;
  const today = () => {
    const date = new Date(now()).toISOString().slice(0, 10);
    if (date !== day) [day, spent] = [date, 0];
  };
  return {
    check() {
      today();
      if (spent >= limit) throw new AppError('BUDGET_REACHED', 'הסוכן הגיע לתקרת השימוש היומית. אפשר לנסות שוב מחר');
    },
    add(cost) {
      today();
      spent += cost;
    },
  };
}

export function readDailyBudget(env = process.env) {
  const value = env.AGENT_DAILY_BUDGET?.trim();
  const limit = value ? Number(value) : 2;
  if (!(limit >= 0)) throw new Error('AGENT_DAILY_BUDGET צריך להיות מספר, בדולרים');
  return limit;
}
