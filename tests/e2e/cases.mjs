// Все сценарии из папки cases: название → функция. Новый сценарий — в файл своей темы, новый файл подхватится сам.
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(import.meta.dirname, 'cases');
export const CASES = {};
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort()) {
  for (const [name, run] of Object.entries((await import(`./cases/${file}`)).default)) {
    if (CASES[name]) throw new Error(`Два сценария с одним названием: ${name}`);
    CASES[name] = run;
  }
}
