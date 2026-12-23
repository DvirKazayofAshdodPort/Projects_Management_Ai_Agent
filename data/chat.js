// שיחה עם הסוכן משורת הפקודה. השרת צריך לפעול.
import { connectAgent, readAgentKey } from '../server/agent.js';
import { createChat } from '../server/openrouter.js';
import { createPrompter } from './prompt.js';

async function main() {
  const chat = createChat();
  if (!chat) throw new Error('חסר OPENROUTER_API_KEY בקובץ .env');
  const mcpUrl = `http://127.0.0.1:${process.env.PORT || 3000}/mcp`;
  const agent = await connectAgent({ mcpUrl, accessKey: readAgentKey(), chat }).catch(() => {
    throw new Error(`אין חיבור לשרת בכתובת ${mcpUrl}. הפעילו אותו עם npm start, ואם המפתח חדש הפעילו מחדש`);
  });
  const conversation = agent.startConversation();
  const prompter = createPrompter();
  console.log(`שיחה עם הסוכן (${chat.model}). /login לזיהוי מנהל, /exit ליציאה.`);

  for (;;) {
    const text = await prompter.ask('\nאתה: ');
    if (text === null || text === '/exit') break;
    if (!text) continue;
    try {
      if (text === '/login') {
        const phone = await prompter.ask('טלפון: ');
        const code = await prompter.ask('קוד (לא יוצג): ', { secret: true });
        await conversation.verify(phone ?? '', code ?? '');
        console.log('המנהל זוהה ל-10 דקות. אפשר לבקש עדכון.');
      } else {
        const reply = await conversation.send(text);
        console.log(`סוכן: ${reply.text}`);
        for (const { title, url } of reply.links) console.log(`${title}: ${url}`);
      }
    } catch (error) {
      console.log(error.message);
    }
  }
  prompter.close();
  await agent.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
