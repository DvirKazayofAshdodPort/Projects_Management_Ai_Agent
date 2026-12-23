// מבטל הבדלי כתיב שלא משנים את המשמעות: גרשיים, מקפים, פיסוק וקרית/קריית.
export function normalizeText(text) {
  return text
    .toLowerCase()
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069"'`״׳“”„‘’]/g, '')
    .replace(/[-‐‑‒–—−־/\\,.()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?<=^| )קרית(?= |$)/g, 'קריית')
    .replace(/(?<=^| )תקוה(?= |$)/g, 'תקווה');
}

// כל מילות החיפוש צריכות להופיע באותו שדה, כדי שמספר בית לא יותאם למספר תוכנית.
export function matchesText(query, fields) {
  const words = normalizeText(query).split(' ');
  return fields.some((field) => {
    if (field === null) return false;
    const value = normalizeText(field);
    return words.every((word) => value.includes(word));
  });
}
