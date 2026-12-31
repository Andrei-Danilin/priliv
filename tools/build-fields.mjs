// Справочник полей docs/fields.md из js/schema.js. Запуск: npm run fields
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { TYPES } from '../js/schema.js';

const KIND = { text: 'текст', url: 'адрес `http` или `https`', num: 'число', date: 'дата `ГГГГ-ММ-ДД`', bool: 'да или нет', country: 'код страны, две буквы', currency: 'код валюты', due: 'срок', people: 'список `{ id, amount }`, `id` записи `person`', index: 'объект', draft: 'объект', roles: 'объект', lines: 'список `{ date, amount, text, ok }`', rates: 'объект', places: 'суммы по местам', fx: 'объект', changes: 'список' };
const value = (f) => {
  if (f.t === 'enum') return Object.entries(f.options).map(([k, v]) => `\`${k}\` — ${v}`).join('; ');
  if (f.t === 'ref') return `\`id\` записи \`${f.to}\``;
  if (f.t === 'list' && f.of === 'ref') return `список \`id\` записей \`${f.to}\``;
  if (f.t === 'list') return `список: ${KIND[f.of]}`;
  return f.int ? 'целое число' : KIND[f.t];
};
const must = (f) => (typeof f.req === 'function' ? 'при условии' : f.req ? 'да' : f.agent ? 'для агента' : '');
const note = (f) => [f.hint, f.def !== undefined && `Сначала: \`${f.def}\``, f.owner && 'Агент не меняет', f.private && 'Агенту только с разрешения'].filter(Boolean).join('. ');

export const fieldsDoc = () => {
  const out = ['# Поля записей', '', '<!-- Файл собран из js/schema.js командой npm run fields. Вручную не править. -->', '',
    'У каждой записи есть `id`, `type` и `updatedAt`. Незнакомые поля приложение сохраняет.', ''];
  for (const [type, d] of Object.entries(TYPES)) {
    out.push(`## ${d.label}: \`${type}\``, '', ...(d.system ? ['Ведёт приложение, агент эти записи не меняет.', ''] : []), ...(d.private ? ['Агент видит эти записи только с разрешения.', ''] : []), '| Поле | Что это | Значение | Обязательно | Пояснение |', '|---|---|---|---|---|');
    for (const [name, f] of Object.entries(d.fields)) {
      const only = f.kinds ? ` (только ${f.kinds.map((k) => `\`${k}\``).join(', ')})` : '';
      out.push(`| \`${name}\` | ${f.label}${only} | ${value(f)} | ${must(f)} | ${note(f)} |`);
    }
    out.push('');
  }
  return out.join('\n');
};
if (import.meta.url === pathToFileURL(process.argv[1]).href) fs.writeFileSync(path.resolve(import.meta.dirname, '../docs/fields.md'), fieldsDoc());
