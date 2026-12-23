// הסימן מבדיל בין השלבים גם בלי צבע. הוא לא מספר, כדי שלא ייראה כמו כמות בקיבוץ נקודות. הצבעים עצמם מוגדרים ב-styles.css.
export const STAGES = {
  start: { label: 'התחלה', mark: 'ה' },
  planning: { label: 'תכנון', mark: 'ת' },
  execution: { label: 'ביצוע', mark: 'ב' },
  completed: { label: 'הושלם', mark: '✓' },
};
export const METRICS = {
  project_count: 'מספר פרויקטים',
  units_existing: 'דירות קיימות',
  units_planned: 'דירות מתוכננות',
};
export const GROUPS = { city: 'עיר', stage: 'שלב', track: 'מסלול' };
export const ROLES = { viewer: 'צופה', manager: 'מנהל' };
export const CHANNELS = { system: 'מערכת', voice: 'קול' };

const numberFormat = new Intl.NumberFormat('he-IL');
const timeFormat = new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short' });

export const formatNumber = (value) => (value === null ? 'אין נתון' : numberFormat.format(value));
export const formatTime = (value) => timeFormat.format(new Date(value));
export const formatDate = (value) => value.split('-').reverse().join('.');

export function describeFilters({ city, stage, text }) {
  const parts = [city, stage && `שלב ${STAGES[stage].label}`, text && `חיפוש "${text}"`].filter(Boolean);
  return parts.join(', ') || 'כל הפרויקטים';
}
