// Правила репозитория, которые легко нарушить незаметно.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const modules = fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js'));

test('sw.js сохраняет для офлайна все файлы из js/ и только их', () => {
  const names = read('sw.js').match(/\.\.\.\[([^\]]+)\]/)[1].match(/[\w-]+/g).map((n) => `${n}.js`);
  assert.deepEqual(names.sort(), modules.sort());
});

test('sw.js сохраняет для офлайна все файлы модулей', () => {
  const names = read('sw.js').match(/const MODULES = \[([^\]]+)\]/)[1].match(/[\w/-]+/g).map((n) => `${n}.js`);
  const found = fs.readdirSync(path.join(root, 'modules'), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => f.split(path.sep).join('/'));
  assert.deepEqual(names.sort(), found.sort());
});

test('CSP не ослаблена, список внешних адресов прежний', () => {
  const csp = read('index.html').match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const rules = Object.fromEntries(csp.split(';').map((r) => r.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  assert.deepEqual(rules, {
    'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'img-src': "'self' data:",
    'connect-src': "'self' https://api.github.com https://www.googleapis.com https://open.er-api.com https://dolarapi.com https://api.bybit.com https://api.bybit.eu https://api.anthropic.com https://generativelanguage.googleapis.com",
    'manifest-src': "'self'", 'worker-src': "'self'", 'base-uri': "'none'", 'form-action': "'none'",
  });
});

test('нет зависимостей в рантайме', () => {
  assert.deepEqual(Object.keys(JSON.parse(read('package.json')).dependencies ?? {}), []);
  for (const f of modules) for (const [, from] of read(`js/${f}`).matchAll(/(?<!['"])(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)) assert.match(from, /^\.\/|^\.\.\/modules\/index\.js$/, `${f}: ${from}`);
});

test('в коде нет var', () => {
  for (const f of [...modules.map((m) => `js/${m}`), 'sw.js']) assert.doesNotMatch(read(f), /^\s*var\s/m, f);
});

test('политика конфиденциальности публикуется, без скриптов и называет все внешние адреса', () => {
  const page = read('privacy.html');
  assert.match(read('.github/workflows/pages.yml'), /cp -r [^\n]*\bprivacy\.html\b/);
  assert.match(page, /default-src 'none'; style-src 'self'; img-src 'self'/); assert.doesNotMatch(page, /<script|style=/);
  for (const part of page.split('<section id="en"')) for (const word of ['GitHub', 'Google Drive', 'Gemini', 'open.er-api.com', 'dolarapi.com', 'api.bybit.com', 'api.bybit.eu', 'drive.file']) assert.ok(part.includes(word), word);
});

test('в js/config.js только открытый Client ID, без секрета Google', () => {
  const config = read('js/config.js');
  assert.match(config, /GOOGLE_CLIENT_ID = '(\d+-[a-z\d]+\.apps\.googleusercontent\.com)?';/); assert.doesNotMatch(config, /GOCSPX|client_secret/i);
});

test('CLAUDE.md короткий: его читает каждый тред, подробности лежат в docs/', () => {
  const text = read('CLAUDE.md');
  assert.ok(Buffer.byteLength(text) <= 25000, 'CLAUDE.md больше 25 000 байт: перенеси подробности в файл темы в docs/');
  const linked = new Set(text.match(/docs\/[\w-]+\.md/g));
  assert.deepEqual([...linked].sort(), fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`).sort());
});

test('карта кода называет каждый файл из js/', () => {
  const map = read('docs/code-map.md');
  assert.deepEqual(modules.filter((f) => !map.includes(`\`js/${f}\``)), []);
});
