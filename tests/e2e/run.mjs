// Сквозной сценарий в мобильном Chromium с имитацией GitHub и источников курсов.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { once } from 'node:events';
const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(import.meta.dirname, 'shots'); fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = new URL(q.url, 'http://x').pathname; if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'text/plain' }); r.end(p === '/js/config.js' ? "export const GOOGLE_CLIENT_ID = 'test-client';" : fs.readFileSync(f)); }).listen(0);
await once(srv, 'listening');
const U = `http://localhost:${srv.address().port}/`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const gh = { file: null, sha: 0 };
// Google: вход и Drive. deny — пользователь нажал «Отмена», life — срок токена в секундах
const gd = { files: new Map(), n: 0, deny: false, life: 3600, logins: [], tokens: 0 };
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
  await c.route('https://accounts.google.com/**', (r) => {
    const q = new URL(r.request().url()).searchParams; gd.logins.push(Object.fromEntries(q));
    const back = new URLSearchParams(gd.deny ? { error: 'access_denied', state: q.get('state') } : { access_token: `g${++gd.tokens}`, token_type: 'Bearer', expires_in: String(gd.life), scope: q.get('scope'), state: q.get('state') });
    return r.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(`${q.get('redirect_uri')}#${back}`)})</script>` });
  });
  await c.route('https://www.googleapis.com/**', (r) => {
    const q = r.request(); const u = new URL(q.url()); const id = u.pathname.split('/files/')[1];
    if (q.method() === 'OPTIONS') return j(r, 204);
    if (q.headers().authorization !== `Bearer g${gd.tokens}`) return j(r, 401);
    if (u.pathname.endsWith('/about')) return j(r, 200, { user: { emailAddress: 'me@example.com' } });
    if (q.method() === 'POST') { const made = `f${++gd.n}`; gd.files.set(made, q.postData().split('\r\n\r\n')[2].split('\r\n')[0]); return j(r, 200, { id: made }); }
    if (q.method() === 'PATCH') { gd.files.set(id, q.postData()); return j(r, 200, { id }); }
    if (!id) return j(r, 200, { files: [...gd.files.keys()].reverse().map((x) => ({ id: x })) });
    return gd.files.has(id) ? r.fulfill({ status: 200, headers: cors, body: gd.files.get(id) }) : j(r, 404);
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
// ---------- потеря данных и искажение сумм ----------
const fresh = async (o) => { const p = await mk(o); await p.goto(U); await p.fill('[name=password]', PW); await p.fill('[name=again]', PW); await p.locator('#gate .check span').first().click(); await p.click('#gate [type=submit]'); await p.locator('text=Начни со счетов').waitFor(); return p; };
const acc = async (p, n, b) => { await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=balance]', b); await save(p); };
const main = (p) => p.locator('main').innerText();
const delAcc = async (p, n) => { await p.locator('main [data-act=account]', { hasText: n }).click(); await p.click('#sheet [data-del]'); const sure = await p.locator('#sheet [data-del]').innerText(); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); return sure; };
const pick = (p, name, text) => p.locator(`#sheet [name=${name}] + span`, { hasText: text }).click();
const CASES = {
  'правка перевода с удалённым счётом не меняет остаток': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '0');
    await p.click('[data-act=add]'); await p.locator('#sheet .seg span', { hasText: 'Перевод' }).click(); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два');
    await p.fill('#sheet [name=amount]', '100'); await p.fill('#sheet [name=toAmount]', '98'); await save(p);
    await delAcc(p, 'Один'); await p.click('nav [data-go=ops]'); await p.click('main [data-act=tx]'); await shot(p, '20-tx-gone');
    await p.fill('#sheet [name=note]', 'поправил'); await save(p);
    assert.match(await main(p), /удалённый счёт → Два/); assert.match(await main(p), /потери 2%, поправил/); assert.doesNotMatch(await main(p), /undefined/);
    await p.click('nav [data-go=home]'); assert.match(await p.locator('main [data-act=account]', { hasText: 'Два' }).innerText(), /98/);
  },
  'второе устройство не стирает ручной курс': async () => {
    gh.file = null;
    const connect = async (p) => { await p.click('.gear'); await p.click('[data-x=github]'); await p.fill('#sheet [name=owner]', 'me'); await p.fill('#sheet [name=token]', 't0k'); await save(p); await p.locator('.sync.ok').waitFor(); };
    const one = await fresh(); await acc(one, 'Один', '1000'); await connect(one);
    const two = await mk(); await two.goto(U); await two.click('[data-g=join]'); await two.fill('[name=owner]', 'me'); await two.fill('[name=token]', 't0k'); await two.fill('[name=password]', PW); await two.locator('#gate .check span').first().click(); await two.click('#gate [type=submit]'); await two.locator('.sync.ok').waitFor();
    await one.click('.gear'); await one.fill('#sheet [name=rate_ARS]', '1500'); let n = gh.sha; await save(one);
    while (gh.sha === n) await one.waitForTimeout(100);
    // следующий день: второе устройство обновляет курсы, ещё не получив правку с первого
    await two.clock.setSystemTime(START + 86400000);
    await two.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await two.waitForTimeout(4000); await two.locator('.sync.ok').waitFor();
    await one.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await one.waitForTimeout(1500);
    for (const p of [one, two]) { await p.click('.gear'); assert.equal(await p.inputValue('#sheet [name=rate_ARS]'), '1500'); assert.match(await S(p).innerText(), /Задан вручную/); await p.click('[data-close]'); }
  },
  'две вкладки не затирают данные друг друга': async () => {
    const p = await fresh(); await p.waitForTimeout(500); const q = await p.context().newPage(); await q.goto(U); await q.locator('text=Начни со счетов').waitFor();
    await acc(p, 'Первая', '10'); await p.waitForTimeout(500); await acc(q, 'Вторая', '20'); await q.waitForTimeout(500);
    assert.match(await main(q), /Первая/); // видно сразу, без перезагрузки
    await p.reload(); await p.locator('.now').waitFor(); assert.match(await main(p), /Первая/); assert.match(await main(p), /Вторая/);
    // стёртое в одной вкладке не возвращается при переходе в другую
    await p.click('.gear'); await p.click('[data-x=wipe]'); await p.click('[data-x=wipe]'); await p.locator('#gate [name=again]').waitFor();
    await q.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await q.waitForTimeout(700); await p.reload(); await p.locator('#gate [type=submit]').waitFor(); assert.equal(await p.locator('#gate [name=again]').count(), 1);
  },
  'второе хранилище в соседней вкладке не заменяет первое': async () => {
    const p = await mk(); await p.goto(U); const q = await p.context().newPage(); await q.goto(U);
    const create = async (x, pw) => { await x.fill('[name=password]', pw); await x.fill('[name=again]', pw); await x.click('#gate [type=submit]'); };
    await create(p, PW); await p.locator('text=Начни со счетов').waitFor(); await acc(p, 'Первая', '10'); await p.waitForTimeout(500);
    await create(q, 'совсем другой пароль'); await q.locator('#gate .err:not([hidden])').waitFor(); assert.match(await q.locator('#gate .err').innerText(), /другой вкладке/);
    await p.reload(); await p.fill('[name=password]', PW); await p.click('#gate [type=submit]'); await p.locator('.now').waitFor(); assert.match(await main(p), /Первая/);
  },
  'обрыв связи с локальной базой': async () => {
    const p = await mk();
    await p.addInitScript(() => {
      const open = IDBFactory.prototype.open; const tx = IDBDatabase.prototype.transaction; window.idb = { all: [], broken: false };
      IDBFactory.prototype.open = function (...a) { const r = open.apply(this, a); r.addEventListener('success', () => window.idb.all.push(r.result)); return r; };
      IDBDatabase.prototype.transaction = function (...a) { if (window.idb.broken) throw new DOMException('lost', 'InvalidStateError'); return tx.apply(this, a); };
    });
    await p.goto(U); await p.fill('[name=password]', PW); await p.fill('[name=again]', PW); await p.locator('#gate .check span').first().click(); await p.click('#gate [type=submit]'); await p.locator('text=Начни со счетов').waitFor();
    await p.waitForTimeout(500); await p.evaluate(() => window.idb.all.forEach((d) => d.close()));
    await acc(p, 'После обрыва', '10'); await p.waitForTimeout(500); await p.reload(); await p.locator('.now').waitFor(); assert.match(await main(p), /После обрыва/);
    // база не отвечает совсем: отметка остаётся, пока запись не пройдёт
    await p.evaluate(() => { window.idb.broken = true; }); await acc(p, 'Без базы', '20');
    await p.locator('.sync.error', { hasText: 'Не сохранено на устройстве' }).waitFor(); await p.waitForTimeout(3000); assert.equal(await p.locator('.sync.error').count(), 1); await shot(p, '21-unsaved');
    await p.click('.gear'); assert.match(await S(p).locator('section .err').innerText(), /Не удалось сохранить/); await p.locator('#sheet section .err').scrollIntoViewIfNeeded(); await shot(p, '22-unsaved-settings'); await p.click('[data-close]');
    await p.evaluate(() => { window.idb.broken = false; }); await p.locator('.sync.off').waitFor({ timeout: 12000 });
    await p.reload(); await p.locator('.now').waitFor(); assert.match(await main(p), /Без базы/);
  },
  'платежи удалённого счёта не исчезают молча': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '5000'); await acc(p, 'Два', '3000');
      const pay = async (n) => { await p.click('nav [data-go=plan]'); await p.click('[data-act=rule][data-kind=expense]'); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=amount]', '900'); await pick(p, 'accountId', 'Один'); await p.fill('#sheet [name=start]', '2027-01-10'); await save(p); };
      await pay('Аренда'); await pay('Школа'); await p.click('nav [data-go=home]');
      await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-del]').scrollIntoViewIfNeeded(); await shot(p, `23-delete-${k}`); await p.click('[data-close]');
      assert.match(await delAcc(p, 'Один'), /выпадут 2 записи плана/);
      assert.match(await p.locator('.alert.warn').innerText(), /2 записи плана без счёта/); await shot(p, `24-orphans-${k}`, true);
      await p.click('nav [data-go=forecast]'); assert.match(await p.locator('.alert.warn').innerText(), /не вошли в прогноз/);
      await p.click('.alert.warn'); assert.equal(await p.locator('main em', { hasText: 'не в прогнозе' }).count(), 2); await shot(p, `25-orphans-plan-${k}`, true);
      const fix = async (n) => { await p.click('nav [data-go=plan]'); await p.locator('main [data-act=rule]', { hasText: n }).click(); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Выбери счёт/); await pick(p, 'accountId', 'Два'); await save(p); await p.click('nav [data-go=home]'); };
      await fix('Аренда'); assert.match(await p.locator('.alert.warn', { hasText: 'счёт удалён' }).innerText(), /Школа: счёт удалён/);
      await fix('Школа'); assert.equal(await p.locator('.alert', { hasText: 'счёт удалён' }).count(), 0); assert.match(await main(p), /не хватит/);
    }
  },
};
Object.assign(CASES, {
  'Google Drive: подключение, второе устройство, истёкший вход': async () => {
    const one = await fresh(); await acc(one, 'Один', '1000'); await one.waitForTimeout(400);
    // отказ в доступе ничего не меняет
    gd.deny = true; await one.click('.gear'); await shot(one, '30-drive-connect'); await one.click('[data-x=google]');
    await one.locator('#toast.on', { hasText: 'не выдан' }).waitFor(); assert.match(await main(one), /Один/); gd.deny = false;
    await one.click('.gear'); await one.click('[data-x=google]'); await one.locator('.sync.ok', { hasText: 'Google Drive' }).waitFor();
    assert.equal(one.url(), U, 'токен убран из адреса'); assert.equal(gd.logins.at(-1).redirect_uri, U);
    const cached = await one.evaluate(async () => { const all = []; for (const k of await caches.keys()) all.push(...(await (await caches.open(k)).keys()).map((r) => r.url)); return all.join(' '); });
    assert.doesNotMatch(cached, /access_token/);
    assert.equal(gd.files.size, 1); assert.ok(![...gd.files.values()].join('').includes('Один'));
    // второе устройство
    const two = await mk(); await two.goto(U); await shot(two, '31-drive-gate'); await two.click('[data-g=drive]'); await two.locator('h1', { hasText: 'Данные на Google Drive' }).waitFor(); await shot(two, '32-drive-join');
    await two.fill('[name=password]', PW); await two.locator('#gate .check span').first().click(); await two.click('#gate [type=submit]'); await two.locator('.sync.ok').waitFor(); assert.match(await main(two), /Один/);
    await acc(two, 'Два', '5'); await two.waitForTimeout(3500); await two.locator('.sync.ok').waitFor(); assert.equal(gd.files.size, 2);
    // токен первого устройства истёк: правка остаётся на месте и уходит после входа в одно касание
    await one.clock.setSystemTime(START + 2 * 3600000); await acc(one, 'Три', '7'); await one.locator('.sync.login').waitFor({ timeout: 8000 }); await shot(one, '33-drive-login');
    await one.click('.gear'); assert.match(await S(one).innerText(), /Вход в Google истёк/); await shot(one, '34-drive-login-settings'); await one.click('[data-close]');
    await one.reload(); await one.locator('.sync.login').waitFor(); assert.match(await main(one), /Три/);
    await one.click('#sync'); await one.locator('.sync.ok').waitFor(); assert.equal(gd.logins.at(-1).login_hint, 'me@example.com');
    assert.match(await main(one), /Два/); assert.equal(gd.files.size, 2);
    // без сети на страницу Google не уходим
    await one.clock.setSystemTime(START + 4 * 3600000); await one.reload(); await one.locator('.sync.login').waitFor(); await one.context().setOffline(true); await one.click('#sync'); await one.locator('#toast.on', { hasText: 'Нет сети' }).waitFor(); assert.equal(one.url(), U); await one.context().setOffline(false);
  },
  'Google Drive: чужой ответ не принимается, другой пароль спрашивается': async () => {
    const p = await fresh(); await acc(p, 'Свой', '1'); await p.waitForTimeout(400); const before = gd.files.size;
    await p.goto(`${U}?x#access_token=evil&state=1&scope=x`); await p.locator('#toast.on', { hasText: 'в другом окне' }).waitFor(); assert.ok(!p.url().includes('evil')); assert.equal(await p.locator('.sync.off').count(), 1); assert.equal(gd.files.size, before);
    const q = await mk({ colorScheme: 'dark' }); await q.goto(U); await q.fill('[name=password]', 'совсем другой пароль'); await q.fill('[name=again]', 'совсем другой пароль'); await q.click('#gate [type=submit]'); await q.locator('text=Начни со счетов').waitFor(); await q.waitForTimeout(400);
    await q.click('.gear'); await shot(q, '35-drive-connect-dark'); await q.click('[data-x=google]');
    // ключ не запомнен: после возвращения нужен пароль, вход при этом не теряется
    await q.locator('#gate [name=password]').waitFor(); assert.equal(await q.locator('#gate [name=again]').count(), 0); await q.fill('[name=password]', 'совсем другой пароль'); await q.click('#gate [type=submit]');
    await q.locator('#sheet h2', { hasText: 'Пароль от данных' }).waitFor(); await shot(q, '36-drive-password-dark'); await q.fill('#sheet [name=password]', PW); await q.click('#sheet [type=submit]');
    await q.locator('main >> text=Один').waitFor(); await q.locator('.sync.ok').waitFor();
    // переход на GitHub
    gh.file = null; await q.click('.gear'); await q.click('[data-x=github]'); await q.fill('#sheet [name=owner]', 'me'); await q.fill('#sheet [name=token]', 't0k'); await save(q); await q.locator('.sync.ok', { hasText: 'GitHub' }).waitFor(); assert.ok(gh.file);
  },
});
const failed = [];
for (const [name, run] of Object.entries(CASES)) try { await run(); console.log('✓', name); } catch (e) { failed.push(name); console.log('✗', name, '\n ', e.message.split('\n').slice(0, 6).join('\n  ')); }
assert.deepEqual(failed, []);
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
