// Сверка подготовленного файла правок с текстом документа: npm run check-prepared -- файл.json документ.txt
// Страницы в тексте разделены знаком конца страницы, как их пишет pdftotext. Ничего не отправляет и не меняет.
import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
import { emptyState, localToday } from '../js/domain.js';
import { prepare, readChanges } from '../js/changes.js';
import { inspect, named } from '../js/conflicts.js';
import { verify } from '../js/prepare.js';

export const report = (json, text, today) => {
  const file = named(readChanges(json));
  const rows = prepare(emptyState(), file);
  const checks = inspect(emptyState(), rows, today);
  const pages = text.replace(/\f\s*$/, '').split('\f');
  const { wrong, missed } = verify(pages, file);
  const name = (i) => `Правка ${i + 1} (${file.changes[i].set?.name ?? file.changes[i].set?.text ?? file.changes[i].type ?? file.changes[i].id})`;
  // Записи владельца программе не видны: ссылка на них — не ошибка, её проверит приложение
  const outside = (e) => /такой записи нет|Такой записи нет/.test(e);
  return {
    errors: [...rows.flatMap((r, i) => r.errors.filter((e) => !outside(e)).map((e) => `${name(i)}: ${e}`)), ...wrong.map((w) => `${name(w.index)}: ${w.text}`)],
    look: checks.flatMap((c, i) => [...c.doubts.map((d) => `${name(i)}: ${d}`), ...(c.rival ? [`${name(i)}: ${c.rival.exact ? 'повторяет' : 'похожа на'} правку ${c.rival.row + 1}`] : [])]),
    links: rows.flatMap((r, i) => r.errors.filter(outside).map((e) => `${name(i)}: ${e}`)),
    missed: missed.map((m) => `с. ${m.page}: ${m.text}`), count: rows.length, pages: pages.length,
  };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [json, text] = process.argv.slice(2);
  if (!json || !text) { console.log('Нужны два файла: правки .json и текст документа .txt'); process.exit(2); }
  const r = report(fs.readFileSync(json, 'utf8'), fs.readFileSync(text, 'utf8'), localToday());
  const part = (title, list) => { if (list.length) console.log(`\n${title}: ${list.length}\n${list.map((x) => `- ${x}`).join('\n')}`); };
  console.log(`Правок: ${r.count}, страниц: ${r.pages}`);
  part('Ошибки', r.errors); part('Проверь', r.look); part('Ссылки на записи владельца, проверит приложение', r.links); part('Строки с числами, которых нет в записях', r.missed);
  process.exitCode = r.errors.length ? 1 : 0;
}
