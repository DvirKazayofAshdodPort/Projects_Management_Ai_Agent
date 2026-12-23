// שגיאה שהקורא יכול לפעול לפיה: קוד קבוע, הודעה ופרטים, למשל רשימת ערכים אפשריים.
export class AppError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}

export const invalidInput = (message, details) => new AppError('INVALID_INPUT', message, details);
