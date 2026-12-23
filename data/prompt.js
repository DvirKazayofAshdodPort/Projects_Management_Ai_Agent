import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

// שאלות בשורת הפקודה. secret מסתיר את ההקלדה. מחזיר null כשהקלט הסתיים.
export function createPrompter() {
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY, historySize: 0 });
  const lines = rl[Symbol.asyncIterator]();
  return {
    async ask(label, { secret = false } = {}) {
      process.stdout.write(label);
      hidden = secret;
      const { value = null } = await lines.next();
      hidden = false;
      if (secret) process.stdout.write('\n');
      return value?.trim() ?? null;
    },
    close: () => rl.close(),
  };
}
