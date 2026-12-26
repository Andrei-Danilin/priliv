// Сквозной сценарий в мобильном Chromium с имитацией GitHub и источников курсов.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { once } from 'node:events';
const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(import.meta.dirname, 'shots'); fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = new URL(q.url, 'http://x').pathname; if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(0);
await once(srv, 'listening');
const U = `http://localhost:${srv.address().port}/`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const gh = { file: null, sha: 0 };
const errors = [];
// Суммы и даты сценария посчитаны для этого дня. Часы страницы идут от него, иначе тест сломается в следующем месяце.
const START = Date.parse('2026-12-26T15:00:00Z');
const mk = async (o = {}) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'ru-RU', timezoneId: 'America/Argentina/Buenos_Aires', ...o });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const j = (r, status, b) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(b ?? {}) });
  await c.route('https://open.er-api.com/**', (r) => j(r, 200, { rates: { EUR: 0.934, RUB: 82.4, ARS: 1630 } }));
  await c.route('https://dolarapi.com/**', (r) => j(r, 200, [{ casa: 'cripto', compra: 1744, venta: 1750 }, { casa: 'blue', compra: 1685, venta: 1705 }]));
  await c.route('https://api.github.com/**', (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return j(r, 204);
    if (q.headers().authorization !== 'Bearer t0k') return j(r, 401);
    if (q.url().endsWith('/priliv-data')) return j(r, 200, { private: true });
    if (q.method() === 'PUT') { const b = q.postDataJSON(); if (gh.file && b.sha !== String(gh.sha)) return j(r, 409); gh.file = b.content; gh.sha++; return j(r, 200); }
    return gh.file ? j(r, 200, { sha: String(gh.sha), content: gh.file }) : j(r, 404);
  });
  await c.clock.install({ time: START + performance.now() });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/404|401/.test(m.text())) errors.push(m.text()); });
  return p;
};
const shot = async (p, n, full = false) => { await p.waitForTimeout(300); return p.screenshot({ path: path.join(out, `${n}.png`), fullPage: full }); };
const S = (p) => p.locator('#sheet');
const save = async (p) => { await S(p).locator('[type=submit]').click(); await S(p).waitFor({ state: 'hidden' }); };
const PW = 'длинный пароль 123';

const a = await mk(); await a.goto(U);
await shot(a, '01-gate');
await a.fill('[name=password]', 'short'); await a.fill('[name=again]', 'short'); await a.click('#gate [type=submit]');
assert.match(await a.locator('#gate .err').textContent(), /12/);
await a.fill('[name=password]', PW); await a.fill('[name=again]', PW); await a.click('#gate [type=submit]');
await a.locator('text=Начни со счетов').waitFor();
const addAcc = async (n, c, b) => { await a.locator('main [data-act=account]').last().click(); await a.fill('#sheet [name=name]', n); await a.selectOption('#sheet [name=currency]', c); await a.fill('#sheet [name=balance]', b); await save(a); };
await addAcc('Dollaria', 'USD', '3 000'); await addAcc('Pesobank', 'ARS', '1.500.000'); await addAcc('<b>Рублёв</b>', 'RUB', '80000');
await a.waitForTimeout(300);
assert.match(await a.locator('main').innerText(), /<b>Рублёв<\/b>/);
// общий итог: 3000 + 1500000/1744 + 80000/82.4 = 4831
assert.match((await a.locator('.now h1').innerText()).replace(/\s/g, ''), /4831USD/);
// план
await a.click('nav [data-go=plan]'); await a.click('[data-act=rule][data-kind=expense]');
await a.fill('#sheet [name=name]', 'Аренда'); await a.fill('#sheet [name=amount]', '2000000');
await a.locator('#sheet [name=accountId] + span', { hasText: 'Pesobank' }).click();
assert.equal(await a.inputValue('#sheet [name=currency]'), 'ARS');
await a.fill('#sheet [name=start]', '2027-01-10'); await shot(a, '02-rule'); await save(a);
await a.click('nav [data-go=home]');
assert.match(await a.locator('.alert.bad').innerText(), /Pesobank: не хватит 500\s000 ARS/);
await a.click('.alert.bad'); assert.match(await a.inputValue('#sheet [name=amount]'), /500 000/); await a.click('[data-close]');
// перевод
await a.click('[data-act=add]');
await a.locator('#sheet .seg span', { hasText: 'Перевод' }).click();
await a.fill('#sheet [name=amount]', '1000');
await a.locator('#sheet fieldset').nth(1).locator('span', { hasText: 'Pesobank' }).click();
await a.fill('#sheet [name=toAmount]', '1.700.000'); await a.locator('#sheet [name=route] + span', { hasText: 'P2P' }).click();
assert.match(await a.locator('[data-loss]').textContent(), /Потери 2,5%/);
await shot(a, '03-transfer'); await save(a);
assert.equal(await a.locator('.alert.warn').count(), 1); assert.equal(await a.locator('.alert.bad').count(), 0); // февраль всё равно не покрыт
// подтверждение плана
await a.click('.tick-btn'); assert.equal((await a.inputValue('#sheet [name=amount]')), '2 000 000'); await save(a);
await a.click('nav [data-go=ops]'); assert.match(await a.locator('main').innerText(), /Аренда/); assert.match(await a.locator('main').innerText(), /потери 2,5%/);
// перезагрузка: пароль, данные на месте
await a.waitForTimeout(400); await a.reload(); await a.fill('[name=password]', 'не тот пароль'); await a.click('#gate [type=submit]');
await a.locator('#gate .err:not([hidden])').waitFor();
await a.fill('[name=password]', PW); await a.locator('#gate .check span').first().click(); await a.click('#gate [type=submit]'); await a.locator('.now').waitFor();
await a.reload(); await a.locator('.now').waitFor(); // ключ запомнен
// github
await a.click('.gear'); await a.click('[data-x=github]'); await a.fill('#sheet [name=owner]', 'me'); await a.fill('#sheet [name=token]', 'bad'); await a.click('#sheet [type=submit]');
await a.locator('#sheet .err:not([hidden])').waitFor(); await shot(a, '04-github');
await a.fill('#sheet [name=token]', 't0k'); await save(a); await a.locator('.sync.ok').waitFor();
assert.ok(gh.file && !Buffer.from(gh.file, 'base64').toString().includes('Pesobank'));
// второе устройство
const b = await mk(); await b.goto(U); await b.click('[data-g=join]');
await b.fill('[name=owner]', 'me'); await b.fill('[name=token]', 't0k'); await b.fill('[name=password]', PW); await b.click('#gate [type=submit]'); await b.locator('.now').waitFor();
assert.match(await b.locator('main').innerText(), /Dollaria/);
await b.click('[data-act=add]'); await b.fill('#sheet [name=amount]', '12,50'); await b.locator('#sheet [name=accountId] + span', { hasText: 'Dollaria' }).click(); await b.fill('#sheet [name=note]', 'Кофе с B'); await save(b);
await b.locator('.sync.ok').waitFor({ timeout: 8000 }); const n = gh.sha; await b.waitForTimeout(200);
await a.reload(); await a.locator('.sync.ok').waitFor(); await a.click('nav [data-go=ops]'); assert.match(await a.locator('main').innerText(), /Кофе с B/);
// устройство с другим паролем
const c = await mk(); await c.goto(U); await c.fill('[name=password]', 'совсем другой пароль'); await c.fill('[name=again]', 'совсем другой пароль'); await c.click('#gate [type=submit]'); await c.locator('text=Начни со счетов').waitFor();
await c.click('.gear'); await c.click('[data-x=github]'); await c.fill('#sheet [name=owner]', 'me'); await c.fill('#sheet [name=token]', 't0k'); await c.click('#sheet [type=submit]');
await c.locator('#sheet h2', { hasText: 'Пароль от данных' }).waitFor(); await c.fill('#sheet [name=password]', PW); await c.click('#sheet [type=submit]'); await c.locator('main >> text=Dollaria').waitFor();
// копия и восстановление на чистом устройстве
await a.click('.gear'); const [dl] = await Promise.all([a.waitForEvent('download'), a.click('[data-x=backup]')]); const bak = path.join(out, 'backup.json'); await dl.saveAs(bak); await a.click('[data-close]');
assert.ok(!fs.readFileSync(bak, 'utf8').includes('Dollaria'));
const r2 = await mk(); await r2.goto(U); await r2.fill('[name=password]', 'пароль нового телефона'); await r2.fill('[name=again]', 'пароль нового телефона'); await r2.click('#gate [type=submit]'); await r2.locator('text=Начни со счетов').waitFor();
await r2.click('.gear'); await r2.click('[data-x=restore]'); await r2.setInputFiles('#sheet [name=file]', bak); await r2.fill('#sheet [name=password]', 'мимо'); await r2.click('#sheet [type=submit]'); await r2.locator('#sheet .err:not([hidden])').waitFor();
await r2.fill('#sheet [name=password]', PW); await save(r2); await r2.locator('main >> text=Dollaria').waitFor();
// офлайн
await a.context().setOffline(true); await a.reload(); await a.locator('.now').waitFor(); await a.context().setOffline(false);
// пример, светлая и тёмная
for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
  const d = await mk(o); await d.goto(U); await d.click('[data-g=demo]'); await d.locator('.now').waitFor(); await shot(d, `10-home-${k}`, true);
  await d.click('nav [data-go=forecast]'); await shot(d, `11-forecast-${k}`, true);
  if (k === 'light') { await d.locator('.table details').nth(1).click(); await d.locator('.chips.scroll button', { hasText: 'Аргентине' }).click(); await d.locator('#chart svg').hover({ position: { x: 200, y: 80 } }); await shot(d, '12-forecast-acc', true); }
  await d.click('nav [data-go=plan]'); await shot(d, `13-plan-${k}`, true);
  await d.click('nav [data-go=ops]'); await d.locator('[data-k=transfer]').click(); await shot(d, `14-ops-${k}`);
  await d.click('[data-act=add]'); await shot(d, `15-add-${k}`); await d.click('[data-close]');
  await d.click('.gear'); await shot(d, `16-settings-${k}`); await d.click('[data-close]');
  for (const w of [320, 390]) { await d.setViewportSize({ width: w, height: 700 }); for (const t of ['home', 'forecast', 'plan', 'ops']) { await d.click(`nav [data-go=${t}]`); const over = await d.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(over <= 0, `${t}@${w}: ${over}`); } }
}
console.log('errors:', errors); console.log('E2E OK'); await browser.close(); srv.close(); process.exit(errors.length ? 1 : 0);
