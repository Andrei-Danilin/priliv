// Сквозной сценарий в мобильном Chromium с имитацией GitHub и источников курсов.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { once } from 'node:events';
import { deriveVault, seal, open } from '../../js/crypto.js';
import { emptyState, put } from '../../js/domain.js';
const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(import.meta.dirname, 'shots'); fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = new URL(q.url, 'http://x').pathname; if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'text/plain' }); r.end(p === '/js/config.js' ? "export const GOOGLE_CLIENT_ID = 'test-client';" : fs.readFileSync(f)); }).listen(0);
await once(srv, 'listening');
const U = `http://localhost:${srv.address().port}/`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const gh = { file: null, sha: 0, inbox: null, docs: new Map() };
const gemini = { answer: null, asked: [] };
const claude = { replies: [], asked: [] }; // replies — [блоки ответа, stop_reason]
/** Подключить сервис на открытом листе ключа. */
const giveKey = async (p, use, key) => { await p.locator('#sheet .seg span', { hasText: use === 'claude' ? 'Claude' : 'Gemini' }).click(); await p.fill(`#sheet [name=key_${use}]`, key); await p.click('#sheet [type=submit]'); };
// Google: вход и Drive. deny — пользователь нажал «Отмена», life — срок токена в секундах
const gd = { files: new Map(), n: 0, deny: false, life: 3600, logins: [], tokens: 0 };
const errors = [];
/** Нужное может лежать на соседней вкладке или под «Показать ещё»: сценарий открывает их теми же кнопками, что и человек. */
const reveal = (el) => {
  for (let n = el; n; n = n.parentElement) {
    if (n.hidden && n.dataset.panel) n.parentElement.querySelector(`:scope > .seg > [data-tab=${n.dataset.panel}]`).click();
    if (n.hidden && 'rest' in n.dataset) n.parentElement.nextElementSibling.click();
  }
};
/** Открыть вкладку экрана или листа. */
const tab = (p, id) => p.click(`[data-tab=${id}]`);
// Суммы и даты сценария посчитаны для этого дня. Часы страницы идут от него, иначе тест сломается в следующем месяце.
const START = Date.parse('2026-12-26T15:00:00Z');
const mk = async (o = {}) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'ru-RU', timezoneId: 'America/Argentina/Buenos_Aires', ...o });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const j = (r, status, b) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(b ?? {}) });
  await c.route('https://open.er-api.com/**', (r) => j(r, 200, { rates: { EUR: 0.934, RUB: 82.4, ARS: 1630, BRL: 5.4 } }));
  await c.route('https://dolarapi.com/**', (r) => j(r, 200, [{ casa: 'cripto', compra: 1744, venta: 1750 }, { casa: 'blue', compra: 1685, venta: 1705 }]));
  await c.route('https://api.github.com/**', (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return j(r, 204);
    if (gh.down) return j(r, 500);
    if (q.headers().authorization !== 'Bearer t0k') return j(r, 401);
    if (q.url().endsWith('/priliv-data')) return j(r, 200, { private: true });
    if (q.url().endsWith('/inbox.enc.json')) { if (q.method() === 'PUT') { gh.inbox = q.postDataJSON().content; return j(r, 200); } return gh.inbox ? j(r, 200, { sha: 'x', content: gh.inbox }) : j(r, 404); }
    if (q.url().endsWith('/contents/files')) return gh.docs.size ? j(r, 200, [...gh.docs.keys()].map((name) => ({ name, sha: name }))) : j(r, 404);
    if (q.url().includes('/contents/files/')) {
      const name = q.url().split('/files/')[1];
      if (q.method() === 'PUT') { gh.docs.set(name, q.postDataJSON().content); return j(r, 201); }
      if (q.method() === 'DELETE') { gh.docs.delete(name); return j(r, 200); }
      return gh.docs.has(name) ? j(r, 200, { sha: name, content: gh.docs.get(name) }) : j(r, 404);
    }
    if (q.method() === 'PUT') { const b = q.postDataJSON(); if (gh.file && b.sha !== String(gh.sha)) return j(r, 409); gh.file = b.content; gh.sha++; return j(r, 200); }
    return gh.file ? j(r, 200, { sha: String(gh.sha), content: gh.file }) : j(r, 404);
  });
  await c.route('https://generativelanguage.googleapis.com/**', async (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return j(r, 204);
    if (q.headers()['x-goog-api-key'] !== 'g-key') return j(r, 400, [{ error: { details: [{ reason: 'API_KEY_INVALID' }] } }]);
    gemini.asked.push(q.postDataJSON());
    if (gemini.wait) await gemini.wait;
    if (gemini.steps?.length) return j(r, 200, { status: 'completed', steps: gemini.steps.shift() });
    return j(r, 200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(gemini.answer) }] }] });
  });
  await c.route('https://api.anthropic.com/**', (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return j(r, 204);
    if (q.headers()['x-api-key'] !== 'c-key') return j(r, 401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    claude.asked.push(q.postDataJSON());
    const [blocks, stop = 'end_turn'] = claude.replies.shift();
    const events = [...blocks.flatMap((b, index) => (b.type === 'text' ? [{ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index, delta: { type: 'text_delta', text: b.text } }] : [{ type: 'content_block_start', index, content_block: b }])), { type: 'message_delta', delta: { stop_reason: stop } }, { type: 'message_stop' }];
    return r.fulfill({ status: 200, headers: cors, contentType: 'text/event-stream', body: events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('') });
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
    if (gd.broken) return j(r, 403, { error: { errors: [{ reason: 'accessNotConfigured' }] } });
    if (u.pathname.endsWith('/about')) return j(r, 200, { user: { emailAddress: 'me@example.com' } });
    if (q.method() === 'POST') { const made = `f${++gd.n}`; gd.files.set(made, q.postData().split('\r\n\r\n')[2].split('\r\n')[0]); return j(r, 200, { id: made }); }
    if (q.method() === 'PATCH') { gd.files.set(id, q.postData()); return j(r, 200, { id }); }
    if (!id) return j(r, 200, { files: [...gd.files.keys()].reverse().map((x) => ({ id: x })) });
    return gd.files.has(id) ? r.fulfill({ status: 200, headers: cors, body: gd.files.get(id) }) : j(r, 404);
  });
  await c.clock.install({ time: START + performance.now() });
  const p = await c.newPage();
  const Locator = Object.getPrototypeOf(p.locator('html'));
  if (!Locator.revealed) {
    Locator.revealed = true;
    for (const act of ['click', 'fill', 'selectOption', 'scrollIntoViewIfNeeded', 'waitFor']) { const own = Locator[act]; Locator[act] = async function (...args) { if (!args[0]?.state) await this.first().evaluate(reveal); return own.apply(this, args); }; }
  }
  for (const act of ['click', 'fill', 'selectOption']) p[act] = (sel, ...args) => p.locator(sel).first()[act](...args);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/404|401|403|500|status of 400/.test(m.text())) errors.push(m.text()); });
  return p;
};
const shot = async (p, n, full = false) => { await p.waitForTimeout(300); return p.screenshot({ path: path.join(out, `${n}.png`), fullPage: full }); };
const S = (p) => p.locator('#sheet');
/** Закрыть все листы: «Отмена» возвращает на предыдущий лист, пока они есть. */
const shutAll = async (p) => { while (await S(p).isVisible()) await p.click('#sheet [data-close]'); };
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
await a.click('.alert.bad'); assert.match(await a.inputValue('#sheet [name=amount]'), /500 000/); await shutAll(a);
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
await a.click('.gear'); const [dl] = await Promise.all([a.waitForEvent('download'), a.click('[data-x=backup]')]); const bak = path.join(out, 'backup.json'); await dl.saveAs(bak); await shutAll(a);
assert.ok(!fs.readFileSync(bak, 'utf8').includes('Dollaria'));
// модуль «Операции в CSV»: список, лист модуля, файл
await a.click('.gear'); await a.click('[data-x=modules]'); await a.click('#sheet [data-module=ops-csv]');
{ const [csv] = await Promise.all([a.waitForEvent('download'), a.click('#sheet [data-run]')]); assert.equal(csv.suggestedFilename(), 'priliv-2026-12-26.csv'); assert.match(fs.readFileSync(await csv.path(), 'utf8'), /^\ufeffdate,kind,account/); }
await shutAll(a);
// модуль «Файл для анализа»: предупреждение рядом с кнопкой, файл
await a.click('.gear'); await a.click('[data-x=modules]'); await a.click('#sheet [data-module=analysis]'); await a.locator('#sheet [data-run]').waitFor(); assert.match(await a.locator('#sheet [data-notes]').innerText(), /не зашифрован/);
{ const [txt] = await Promise.all([a.waitForEvent('download'), a.click('#sheet [data-run]')]); assert.equal(txt.suggestedFilename(), 'priliv-analysis-2026-12-26.txt'); assert.match(fs.readFileSync(await txt.path(), 'utf8'), /^# Личные финансы: данные на 2026-12-26[^]*Dollaria/); }
await shutAll(a);
const r2 = await mk(); await r2.goto(U); await r2.fill('[name=password]', 'пароль нового телефона'); await r2.fill('[name=again]', 'пароль нового телефона'); await r2.click('#gate [type=submit]'); await r2.locator('text=Начни со счетов').waitFor();
await r2.click('.gear'); await r2.click('[data-x=restore]'); await r2.setInputFiles('#sheet [name=file]', bak); await r2.fill('#sheet [name=password]', 'мимо'); await r2.click('#sheet [type=submit]'); await r2.locator('#sheet .err:not([hidden])').waitFor();
await r2.fill('#sheet [name=password]', PW); await save(r2); await r2.locator('main >> text=Dollaria').waitFor();
// та же копия второй раз: приложение говорит, что нового в ней нет
await r2.click('.gear'); await r2.click('[data-x=restore]'); await r2.setInputFiles('#sheet [name=file]', bak); await r2.fill('#sheet [name=password]', PW); await r2.click('#sheet [type=submit]'); await r2.locator('#toast', { hasText: 'нет ничего новее' }).waitFor();
// офлайн
await a.context().setOffline(true); await a.reload(); await a.locator('.now').waitFor(); await a.context().setOffline(false);
// ---------- потеря данных и искажение сумм ----------
const fresh = async (o) => { const p = await mk(o); await p.goto(U); await p.fill('[name=password]', PW); await p.fill('[name=again]', PW); await p.locator('#gate .check span').first().click(); await p.click('#gate [type=submit]'); await p.locator('text=Начни со счетов').waitFor(); return p; };
const acc = async (p, n, b) => { await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=balance]', b); await save(p); };
const main = (p) => p.locator('main').innerText();
const delAcc = async (p, n) => { await p.locator('main [data-act=account]', { hasText: n }).click(); await p.click('#sheet [data-del]'); const sure = await p.locator('#sheet [data-del]').innerText(); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); return sure; };
const pick = (p, name, text) => p.locator(`#sheet [name=${name}] + span`, { hasText: text }).click();
/** Записи в приложение и обратно: через резервную копию, как это делает владелец. */
const restore = async (p, items) => {
  const file = path.join(out, 'agent.json'); fs.writeFileSync(file, JSON.stringify(await seal(await deriveVault(PW), items.reduce((s, i) => put(s, i, 1), emptyState()))));
  await p.click('.gear'); await p.click('[data-x=restore]'); await p.setInputFiles('#sheet [name=file]', file); await p.fill('#sheet [name=password]', PW); await save(p);
};
const savedItems = async (p) => { await p.click('.gear'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('[data-x=backup]')]); await shutAll(p); const env = JSON.parse(fs.readFileSync(await d.path(), 'utf8')); return (await open(await deriveVault(PW, env.salt, env.iter), env)).items; };
const narrow = async (d, n) => { await shot(d, n); await d.setViewportSize({ width: 320, height: 700 }); assert.ok(await d.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth && [...document.querySelectorAll('.seg button')].every((x) => x.scrollWidth <= x.clientWidth); }), `${n}@320`); await d.setViewportSize({ width: 390, height: 844 }); };
const CASES = {
  'составной расход: группы, оплата, иерархия по месяцам, итоги, удаление': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт А', '5000'); const text = () => p.locator('main').innerText(); const go = (to) => p.click(`nav [data-go=${to}]`);
      const fits = async (n) => { await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n}@320`); await shot(p, `${n}-320`); await p.setViewportSize({ width: 390, height: 844 }); await shot(p, n, true); };
      const E = '[data-panel=expense]'; const openGroup = (n) => p.click(`${E} [data-act=group][aria-label="Состав и итоги: ${n}"]`);
      await go('plan'); await tab(p, 'expense'); await p.click(`${E} [data-act=group][data-kind=expense]`);
      await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Название' }).waitFor();
      await p.fill('#sheet [name=name]', 'Скалодром <b>'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'хотя бы одну часть' }).waitFor();
      await p.fill('#sheet [name=parent]', 'Ребёнок'); await p.fill('#sheet [name=name0]', 'Занятия'); await p.fill('#sheet [name=amount0]', '60'); await p.fill('#sheet [name=start0]', '2027-01-05');
      await p.fill('#sheet [name=name1]', 'Такси'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Такси: введи сумму' }).waitFor();
      await p.fill('#sheet [name=amount1]', '12'); await p.locator('#sheet [data-part="1"] .check').click(); assert.match(await p.locator('#sheet [data-total]').innerText(), /≈ −112 USD в месяц/);
      await p.click('#sheet [data-morepart]'); assert.ok(await p.locator('#sheet [name=name2]').isVisible()); await narrow(p, `90-group-new-${k}`); await save(p);
      // вся иерархия видна сразу, внизу сами записи
      assert.match(await text(), /Ребёнок[\s\S]*в мес\.[\s\S]*Скалодром <b>[\s\S]*Такси[\s\S]*Занятия/); assert.equal(await p.locator(`${E} details.tree[open]`).count(), 2); await fits(`91-group-plan-${k}`);
      // свернул — свёрнута и после правки внутри другой записи
      await p.locator(`${E} details.tree summary`).nth(1).click(); assert.ok(await p.locator(`${E} [data-act=rule]`, { hasText: 'Такси' }).isHidden()); await p.locator(`${E} details.tree summary`).nth(1).click();
      // оплата попадает в группу сама
      await go('home'); assert.match(await text(), /Такси[\s\S]*Ребёнок \/ Скалодром <b>/); await p.locator('main .due', { hasText: 'Такси' }).first().locator('.tick-btn').click(); assert.match(await p.locator('#sheet [data-group]').innerText(), /Группа: Ребёнок \/ Скалодром/); await p.fill('#sheet [name=amount]', '13'); await save(p);
      // трата не из плана — выбором
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '7'); await p.fill('#sheet [name=note]', 'Скальники'); await p.selectOption('#sheet [name=groupId]', { label: 'Ребёнок' }); await save(p);
      await go('ops'); await p.click('main [data-k=month]'); assert.match(await text(), /Ребёнок\s*−20 USD[\s\S]*Скалодром <b>\s*−13 USD[\s\S]*Такси[\s\S]*Скальники/); await fits(`92-group-ops-${k}`); await p.click('main [data-act=by][data-k=""]');
      // итоги и операции группы
      await go('plan'); await openGroup('Ребёнок'); await tab(p, 'sums'); assert.match(await S(p).innerText(), /≈ −112 USD[\s\S]*Декабрь[\s\S]*−20 USD/); await narrow(p, `93-group-sums-${k}`);
      await p.click('#sheet [data-x=ops]'); await S(p).waitFor({ state: 'hidden' }); assert.match(await text(), /Найдено: 2/); await p.click('main [data-act=findClear]');
      // запись из плана переходит в группу, лист обновляется
      await go('plan'); await p.click(`${E} [data-act=rule][data-kind=expense]`); await p.fill('#sheet [name=name]', 'Школа'); await p.fill('#sheet [name=amount]', '200'); await save(p);
      await openGroup('Ребёнок'); await tab(p, 'parts'); await p.click('#sheet [data-x=take]'); await p.locator('#sheet .pick', { hasText: 'Школа' }).click(); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-parts]', { hasText: 'Школа' }).waitFor(); await narrow(p, `94-group-parts-${k}`);
      // внутренняя группа удалена: записи и операции остались уровнем выше
      await p.click('#sheet [data-g]'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Скалодром <b>'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-parts]', { hasText: 'Занятия' }).waitFor(); await shutAll(p);
      const items = Object.values(await savedItems(p)).filter((i) => !i.deleted); const [g, ...rest] = items.filter((i) => i.type === 'group'); assert.deepEqual([g.name, rest.length], ['Ребёнок', 0]);
      assert.deepEqual(items.filter((i) => i.type === 'rule').map((r) => [r.name, r.groupId === g.id]).sort(), [['Занятия', true], ['Такси', true], ['Школа', true]]);
    }
  },
  'база знаний: запись, поиск, переход в другие разделы': async () => {
    const p = await fresh(); const found = () => p.locator('#sheet [data-found]').innerText();
    await acc(p, 'Счёт А', '100'); await p.click('.book'); assert.match(await found(), /Запиши сюда/);
    await p.click('#sheet [data-new]'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Заголовок' }).waitFor();
    await p.fill('#sheet [name=name]', '<b>Комиссии</b> биржи'); assert.equal(await p.getAttribute('#sheet [name=text]', 'maxlength'), '4000'); await p.fill('#sheet [name=text]', 'Вывод стоит дороже ввода'); await p.fill('#sheet [name=topic]', 'Моя тема');
    await p.selectOption('#sheet [name=target]', { label: 'Счёт: Счёт А' }); await p.fill('#sheet [name=to]', '2026-12-01'); await p.fill('#sheet [name=source]', 'https://example.com/x');
    await p.click('#sheet summary'); await p.fill('#sheet [name=page]', '7'); await p.fill('#sheet [name=quote]', 'Комиссия за вывод'); await p.click('#sheet [type=submit]');
    await p.locator('#sheet h2', { hasText: 'База знаний' }).waitFor(); assert.match(await found(), /Счёт А[^]*<b>Комиссии<\/b> биржи[^]*было верно до/);
    // поиск переживает правку записи
    await p.fill('#sheet [name=q]', 'комиссия вывод'); assert.match(await found(), /биржи/); await p.click('#sheet [data-id]'); assert.equal(await p.getAttribute('#sheet a.btn', 'href'), 'https://example.com/x');
    await p.fill('#sheet [name=to]', ''); await p.click('#sheet [type=submit]'); await p.locator('#sheet [name=q]').waitFor(); assert.equal(await p.inputValue('#sheet [name=q]'), 'комиссия вывод'); assert.doesNotMatch(await found(), /было верно/);
    await p.fill('#sheet [name=q]', 'налог'); assert.match(await found(), /Ничего не нашлось/); await shutAll(p);
    const [n] = Object.values(await savedItems(p)).filter((i) => i.type === 'note'); assert.deepEqual([n.page, n.quote, n.topic, n.to, !!n.accountId], [7, 'Комиссия за вывод', 'Моя тема', undefined, true]);
    // вся база одним нажатием и правка от агента обратно
    await p.click('.book'); const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-export]')]); const data = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    const mine = data.items.find((i) => i.type === 'note'); assert.equal(mine.quote, 'Комиссия за вывод'); assert.ok(data.items.some((i) => i.type === 'account') && data.guide.length);
    await p.click('#sheet [data-agent]'); await p.fill('#sheet [name=text]', JSON.stringify({ format: 'priliv-changes', v: 1, title: 'Проверка', changes: [{ id: mine.id, base: mine.updatedAt, set: { text: 'Исправлено агентом' } }] })); await p.click('#sheet [type=submit]');
    await p.locator('#sheet h2', { hasText: 'Проверь правки' }).waitFor(); await p.click('#sheet [type=submit]'); await p.locator('#toast', { hasText: 'Принята' }).waitFor(); await shutAll(p);
    // чат: без отметки запись не уходит, с отметкой — уходит
    const chat = async () => {
      gemini.asked = []; gemini.steps = [[{ type: 'function_call', id: 'c', name: 'knowledge', arguments: { query: 'биржи' } }], [{ type: 'model_output', content: [{ type: 'text', text: 'Готово' }] }]];
      await p.fill('#sheet [name=question]', 'Что с выводом?'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .talk').waitFor(); assert.match(await p.locator('#sheet .talk').innerText(), /База знаний/); await shutAll(p); return JSON.stringify(gemini.asked);
    };
    await p.click('.gear'); await p.click('#sheet [data-x=chat]'); await giveKey(p, 'gemini', 'g-key'); await p.locator('#sheet [name=question]').waitFor(); assert.doesNotMatch(await chat(), /Исправлено агентом/);
    await p.click('.book'); await p.click('#sheet [data-id]'); await p.locator('#sheet .check span', { hasText: 'Агенту можно читать' }).click(); await p.click('#sheet [type=submit]'); await p.locator('#sheet [name=q]').waitFor(); await shutAll(p);
    await p.click('main [data-act=chat]'); assert.match(await chat(), /Исправлено агентом/);
    // удаление
    await p.click('.book'); assert.match(await found(), /Исправлено агентом/); await shutAll(p);
    await p.click('.book'); await p.click('#sheet [data-id]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet h2', { hasText: 'База знаний' }).waitFor(); assert.match(await found(), /Запиши сюда/);
    // сведения других разделов открываются в своих формах
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const d = await mk(o); await d.goto(U); await d.click('[data-g=demo]'); await d.click('.book'); await narrow(d, `50-knowledge-${k}`);
      for (const [id, title] of [['r1', 'Тариф перевода'], ['s1', 'Сервис'], ['c1', 'Условие'], ['d1', 'Документ'], ['p1', 'Резидентство'], ['l1', 'Декларация'], ['l2', 'Правило обмена'], ['l3', 'Лимит'], ['k1', 'Запись']]) {
        // запись внутри свёрнутой группы: раскрыть, потом группа остаётся раскрытой и после возврата
        const shutGroup = d.locator('#sheet details.group:not([open])').filter({ has: d.locator(`[data-id=${id}]`) }); if (await shutGroup.count()) await shutGroup.locator('summary').click();
        await d.click(`#sheet [data-id=${id}]`); await d.locator('#sheet h2').getByText(title, { exact: true }).waitFor(); if (id === 'k1') { await narrow(d, `51-note-${k}`); await d.click('#sheet summary'); await d.locator('#sheet [data-del]').scrollIntoViewIfNeeded(); await narrow(d, `51-note-end-${k}`); } await d.click('#sheet [data-close]'); await d.locator('#sheet h2').getByText('База знаний', { exact: true }).waitFor();
      }
      assert.ok(await d.locator('#sheet details.group[open]').count() > 1); await narrow(d, `50-knowledge-open-${k}`);
      await d.locator('#sheet [name=topic] + span', { hasText: 'Налоги' }).click(); assert.doesNotMatch(await d.locator('#sheet [data-found]').innerText(), /SWIFT/); await shot(d, `52-knowledge-topic-${k}`);
      // поиск и тема целы после формы другого раздела
      await d.fill('#sheet [name=q]', 'деклар'); const before = await d.locator('#sheet [data-found]').innerText(); await d.locator('#sheet [data-id]').last().click(); await d.locator('#sheet [name=q]').waitFor({ state: 'detached' }); await d.click('#sheet [data-close]'); await d.locator('#sheet [name=q]').waitFor();
      assert.equal(await d.inputValue('#sheet [name=q]'), 'деклар'); assert.equal(await d.locator('#sheet [name=topic]:checked').inputValue(), 'Налоги'); assert.equal(await d.locator('#sheet [data-found]').innerText(), before);
    }
  },
  'курс песо в настройках: источник виден сразу, ручной курс и другие правки целы': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const ars = () => p.inputValue('#sheet [name=rate_ARS]'); const says = (from, text) => p.locator(`#sheet [data-from=${from}]`, { hasText: text }).waitFor();
      const open = async () => { await p.click('.gear'); await p.locator('#sheet [name=arsSource]').waitFor(); };
      await p.waitForTimeout(300); await open(); assert.equal(await ars(), '1744');
      // выбор сразу меняет поле, «Отмена» ничего не сохраняет
      await p.selectOption('#sheet [name=arsSource]', 'blue'); await says('source', 'Курс загружен'); assert.equal(await ars(), '1685');
      await p.locator('#sheet [name=arsSource]').scrollIntoViewIfNeeded(); await shot(p, `32-ars-source-${k}`);
      await shutAll(p); await open(); assert.equal(await ars(), '1744'); assert.equal(await p.inputValue('#sheet [name=arsSource]'), 'cripto');
      // источник не ответил: прежние выбор и курс, сообщение в форме
      await p.selectOption('#sheet [name=arsSource]', 'bolsa'); await says('source', 'MEP: источник не ответил'); assert.doesNotMatch(await p.locator('#sheet [data-from=source]').innerText(), /Курс загружен/); assert.equal(await p.inputValue('#sheet [name=arsSource]'), 'cripto'); assert.equal(await ars(), '1744');
      await shot(p, `33-ars-failed-${k}`);
      // «Обновить курсы» видит несохранённый выбор и не трогает остальные правки
      await p.selectOption('#sheet [name=arsSource]', 'blue'); await p.fill('#sheet [name=rate_EUR]', '0,9'); await p.fill('#sheet [name=routes]', 'Мой способ');
      await p.click('#sheet [data-x=rates]'); await says('button', 'не изменено: EUR'); assert.equal(await ars(), '1685'); assert.equal(await p.inputValue('#sheet [name=rate_EUR]'), '0,9'); assert.equal(await p.inputValue('#sheet [name=routes]'), 'Мой способ');
      await save(p); await open(); assert.equal(await ars(), '1685'); assert.equal(await p.inputValue('#sheet [name=arsSource]'), 'blue');
      const hint = (c) => p.locator('#sheet label.f', { has: p.locator(`[name=rate_${c}]`) }).locator('small').count(); assert.equal(await hint('ARS'), 0); assert.equal(await hint('EUR'), 1);
      // ручной курс при смене источника остаётся, очищенный снова автоматический
      await p.fill('#sheet [name=rate_ARS]', '1500'); await save(p); await open(); assert.equal(await hint('ARS'), 1);
      await p.selectOption('#sheet [name=arsSource]', 'cripto'); await says('source', 'не изменено: ARS'); assert.equal(await ars(), '1500');
      await p.fill('#sheet [name=rate_ARS]', ''); await p.click('#sheet [data-x=rates]'); await says('button', 'Курс загружен'); assert.equal(await ars(), '1744'); await save(p); await open(); assert.equal(await ars(), '1744'); assert.equal(await hint('ARS'), 0); await shutAll(p);
      // сохранили, не дождавшись ответа
      let go; const wait = new Promise((r) => { go = r; }); await p.route('https://dolarapi.com/**', async (r) => { await wait; await r.fallback(); });
      await open(); await p.selectOption('#sheet [name=arsSource]', 'blue'); await save(p); go(); await p.waitForTimeout(500); await open(); assert.equal(await ars(), '1685'); await shutAll(p);
      await p.context().close();
    }
  },
  'свои валюты и способы перевода, правка не теряет поля вне формы': async () => {
    const p = await fresh();
    await p.click('.gear'); await p.fill('#sheet [name=currencies]', 'USD\nреал'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').first().innerText(), /РЕАЛ/);
    await p.fill('#sheet [name=currencies]', 'USD\nbrl'); await p.fill('#sheet [name=routes]', 'Мой способ\nSWIFT'); await p.locator('#sheet [name=routes]').scrollIntoViewIfNeeded(); await shot(p, '26-lists'); await save(p);
    await p.waitForTimeout(500); await p.click('.gear'); assert.equal(await p.inputValue('#sheet [name=rate_BRL]'), '5,4'); assert.equal(await p.locator('#sheet [name=arsSource]').count(), 0); await shutAll(p);
    // запись с полями, которых нет в форме: их внёс агент или новая версия
    const items = [{ id: 'a1', type: 'account', name: 'Реальный', currency: 'BRL', opening: 1000, serviceId: 's1' }, { id: 'a2', type: 'account', name: 'Песо', currency: 'ARS', opening: 0 },
      { id: 't1', type: 'tx', kind: 'transfer', date: '2026-12-20', accountId: 'a1', toAccountId: 'a2', amount: 100, toAmount: 30000, route: 'SWIFT', routeId: 'r1', loss: 1, fee: 2, feeCurrency: 'SOL', future: 'x' },
      { id: 'p1', type: 'rule', kind: 'expense', name: 'Аренда', amount: 10, currency: 'BRL', accountId: 'a1', freq: 'month', interval: 1, start: '2027-01-10', category: 'Дом', skips: ['2027-02-10'], future: 'y' }];
    await restore(p, items);
    await p.click('nav [data-go=plan]'); await p.locator('main [data-act=rule]', { hasText: 'Аренда' }).click(); await p.fill('#sheet [name=amount]', '20'); await save(p);
    await p.click('nav [data-go=ops]'); await p.click('main [data-act=tx]'); assert.equal(await p.locator('#sheet [name=route]').count(), 2); await p.fill('#sheet [name=note]', 'поправил'); await save(p);
    let s = await savedItems(p); const { updatedAt, ...tx } = s.t1; assert.deepEqual(tx, { ...items[2], note: 'поправил' });
    assert.equal(s.p1.future, 'y'); assert.deepEqual(s.p1.skips, ['2027-02-10']); assert.equal(s.p1.amount, 20); assert.equal(s.a1.serviceId, 's1');
    // другой способ: описание прежнего больше не подходит
    await p.click('main [data-act=tx]'); await pick(p, 'route', 'Мой способ'); await save(p); s = await savedItems(p); assert.equal(s.t1.routeId, undefined); assert.equal(s.t1.fee, 2);
  },
  'нажатие мимо окна и Escape не стирают введённое': async () => {
    const p = await fresh({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false }); await acc(p, 'Один', '1000');
    const miss = async () => { await p.mouse.click(20, 20); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(100); };
    const kept = async (name, value) => { await p.fill(`#sheet [name=${name}]`, value); await miss(); assert.equal(await p.evaluate(() => document.activeElement.name), name); assert.equal(await p.inputValue(`#sheet [name=${name}]`), value); assert.ok(await S(p).isVisible()); };
    await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await kept('name', 'Другой'); await shot(p, '60-desktop-form'); await shutAll(p);
    await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Доход' }).click(); await kept('amount', '250'); await pick(p, 'accountId', 'Один'); await save(p);
    assert.match(await p.locator('main [data-act=account]', { hasText: 'Один' }).innerText(), /1\s250/);
    // форма поверх списка: остаются и она, и настройки под ней. Список без ввода закрывается на шаг назад
    await p.click('.gear'); await p.fill('#sheet [name=categories]', 'Своя'); await p.click('#sheet [data-x=services]'); await p.click('#sheet [data-new]'); await kept('name', 'Черновик'); await p.click('#sheet [data-close]');
    await p.locator('#sheet [data-new]').waitFor(); await p.mouse.click(20, 20); await p.locator('#sheet [name=categories]').waitFor(); await miss(); assert.equal(await p.inputValue('#sheet [name=categories]'), 'Своя'); await shutAll(p);
    // окно без ввода закрывается как раньше
    for (const close of [() => p.mouse.click(20, 20), () => p.keyboard.press('Escape')]) { await p.click('.book'); await p.locator('#sheet [name=q]').waitFor(); await close(); await S(p).waitFor({ state: 'hidden' }); }
    await p.context().close();
  },
  'цели и примерные траты': async () => {
    const p = await fresh(); await acc(p, 'Банк <b>', '1000'); await acc(p, 'Конверт', '500'); await p.click('nav [data-go=plan]');
    const err = async (re) => { await p.click('#sheet [type=submit]'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), re); };
    const sum = (t) => p.locator('#sheet label.f', { hasText: t }).locator('input'); const now = () => p.locator('.now').innerText();
    await p.click('main [data-act=goal]'); await err(/Название/); await p.fill('#sheet [name=name]', 'Ипотека'); await p.fill('#sheet [name=amount]', '5000'); await p.fill('#sheet [name=date]', '2027-06-26'); await p.fill('#sheet [name=note]', 'Копим <i>вместе</i>');
    await sum('Банк <b>').fill('1200'); await err(/можно отложить не больше 1.000 USD/); await sum('Банк <b>').fill('700'); await sum('Конверт').fill('300');
    assert.match(await p.locator('#sheet [data-sum]').innerText(), /Отложено 1.000 USD\. Осталось 4.000 USD, это по 667 USD в месяц/); await save(p);
    assert.match(await p.locator('#goals').innerText(), /Ипотека[\s\S]*Банк <b>: 700 USD[\s\S]*Конверт: 300 USD[\s\S]*<i>вместе/);
    // «Обзор»: без отложенного, но видно, где оно лежит
    await p.click('nav [data-go=home]'); assert.match(await now(), /^500 USD[\s\S]*отложено ещё 1.000 USD, вместе 1.500 USD/);
    assert.match(await p.locator('main [data-act=account]', { hasText: 'Банк <b>' }).innerText(), /всего 1.000, отложено 700[\s\S]*300 USD/);
    // вторая цель видит только свободное, форма счёта показывает весь остаток
    await p.click('nav [data-go=plan]'); await p.click('#goals .btn'); await p.fill('#sheet [name=name]', 'Машина'); await sum('Конверт').fill('250'); await err(/не больше 200 USD/); await shutAll(p);
    await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Конверт' }).click(); assert.equal(await p.inputValue('#sheet [name=balance]'), '500'); assert.match(await S(p).innerText(), /отложено на цели 300 USD/);
    // денег на счёте стало меньше отложенного
    await p.fill('#sheet [name=balance]', '100'); await save(p); await p.locator('main .alert', { hasText: 'Конверт: отложено больше, чем есть' }).click(); await sum('Конверт').fill('0'); await save(p); assert.match(await now(), /^400 USD/); assert.equal(await p.locator('main .alert').count(), 0);
    // примерная трата: без счёта, раз в год, в прогнозе со знаком ≈
    await p.click('nav [data-go=plan]'); await p.click('main [data-act=approx]'); assert.equal(await p.locator('#sheet h2').innerText(), 'Примерная трата'); assert.equal(await p.inputValue('#sheet [name=freq]'), 'month12'); await p.fill('#sheet [name=name]', 'Подарки'); await p.fill('#sheet [name=amount]', '200'); await p.fill('#sheet [name=start]', '2026-12-31'); await save(p);
    assert.match(await p.locator('main [data-panel=expense]').textContent(), /Подарки[\s\S]*≈ 200 USD/);
    await p.click('nav [data-go=forecast]'); assert.match(await main(p), /примерные траты: ≈ [24]00 USD/);
    // две покупки по одной записи, потом закрыть
    const buy = async (n) => { await p.click('nav [data-go=home]'); await p.click('main .tick-btn'); assert.equal(await p.inputValue('#sheet [name=amount]'), ''); await p.fill('#sheet [name=amount]', n); await pick(p, 'accountId', 'Банк <b>'); await save(p); };
    await buy('50'); await buy('30'); const due = p.locator('main .due', { hasText: 'Подарки' }); assert.match(await due.innerText(), /≈ 120 USD[\s\S]*потрачено 80 USD/);
    await due.locator('.row').click(); assert.match(await S(p).innerText(), /Потрачено 80 USD, осталось ≈ 120 USD/); await p.click('#sheet [data-x=skip]'); assert.equal(await due.count(), 0); assert.match(await now(), /^320 USD/);
    // обычный расход можно сделать примерным, бюджет — нельзя
    await p.click('nav [data-go=plan]'); await p.locator('main [data-act=rule][data-kind=expense]').click(); assert.ok(await p.locator('#sheet [data-approx]').isVisible()); await p.selectOption('#sheet [name=freq]', 'budget'); assert.equal(await p.locator('#sheet [data-approx]').isVisible(), false); await shutAll(p);
    // удаление цели возвращает деньги
    await p.locator('#goals .row').click(); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /снова станет доступным/); await p.click('#sheet [data-del]'); await p.click('nav [data-go=home]'); assert.match(await now(), /^1.020 USD\s+на всех счетах/);
    assert.equal(Object.values(await savedItems(p)).filter((i) => i.type === 'reserve' && !i.deleted).length, 0);
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) { const d = await mk(o); await d.goto(U); await d.click('[data-g=demo]'); await shot(d, `70-goals-home-${k}`, true); await d.click('nav [data-go=plan]'); await shot(d, `71-goals-plan-${k}`, true); await d.click('#goals .row'); await narrow(d, `72-goal-${k}`); await shutAll(d); await d.click('main [data-act=approx]'); await narrow(d, `73-approx-${k}`); await shutAll(d); await d.click('nav [data-go=forecast]'); await shot(d, `74-goals-forecast-${k}`, true); await d.context().close(); }
  },
  'сервисы, доступ, тарифы, комиссия и сравнение способов': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '1000');
    const list = async (x) => { await p.click('.gear'); await p.click(`#sheet [data-x=${x}]`); };
    const submit = async () => { await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-new]').waitFor(); };
    await list('services'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Сервис <b>'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Страна/);
    await p.selectOption('#sheet [name=country]', 'BR'); await submit(); assert.match(await S(p).innerText(), /Сервис <b>[\s\S]*Бразилия[\s\S]*0 счетов/); await shutAll(p);
    await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.selectOption('#sheet [name=serviceId]', { label: 'Сервис <b>' }); await save(p);
    // лист, открытый из другого листа, возвращает в него: «Отмена» в тарифе ведёт к списку, в списке — к настройкам, и введённое там цело
    await p.click('.gear'); await p.fill('#sheet [name=categories]', 'Еда\nСвоя'); await p.click('#sheet [data-x=tariffs]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Черновик');
    await p.click('#sheet [data-close]'); assert.equal(await p.locator('#sheet h2').innerText(), 'Тарифы переводов'); assert.equal(await p.locator('#sheet [data-id]').count(), 0);
    await p.click('#sheet [data-close]'); assert.equal(await p.locator('#sheet h2').innerText(), 'Настройки'); assert.equal(await p.inputValue('#sheet [name=categories]'), 'Еда\nСвоя'); assert.equal(await p.locator('#sheet [data-x=services]').innerText(), 'Сервисы: 1');
    await shutAll(p);
    await list('tariffs'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'SWIFT'); await p.selectOption('#sheet [name=toCurrency]', 'USD'); await p.selectOption('#sheet [name=fromServiceId]', { label: 'Сервис <b>' });
    await p.fill('#sheet [name=feePct]', 'x'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Комиссия: введи число/);
    await p.fill('#sheet [name=feePct]', '1'); await p.fill('#sheet [name=feeFixed]', '5'); await p.fill('#sheet [name=markupPct]', '0'); await submit(); assert.match(await S(p).innerText(), /не подтверждено/); await shutAll(p);
    // перевод с отдельной комиссией: списана со счёта отправки и вошла в потери
    await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Перевод' }).click(); await p.fill('#sheet [name=amount]', '100'); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два'); await pick(p, 'route', 'SWIFT');
    assert.match(await p.locator('#sheet [data-tariff]').innerText(), /По тарифу около 6%/);
    await p.fill('#sheet [name=toAmount]', '100'); await p.click('#sheet summary'); await p.fill('#sheet [name=fee]', '-1'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Комиссия/);
    await p.fill('#sheet [name=fee]', '25'); assert.match(await p.locator('#sheet [data-loss]').innerText(), /Потери 20%, это 25 USD/); await save(p);
    await p.click('nav [data-go=home]'); assert.match(await p.locator('main [data-act=account]', { hasText: 'Один' }).innerText(), /875/);
    await p.click('nav [data-go=ops]'); await p.locator('[data-k=transfer]').click(); assert.match(await main(p), /комиссия 25 USD/);
    await p.click('[data-act=compare]'); assert.match(await p.locator('#sheet [data-offers]').innerText(), /6%[\s\S]*20%|20%[\s\S]*6%/);
    await p.selectOption('#sheet [name=to]', { label: 'Один, USD' }); assert.match(await p.locator('#sheet [data-offers]').innerText(), /два разных/); await shutAll(p);
    // заблокированный счёт в сумме есть, в «доступно» нет
    await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.selectOption('#sheet [name=access]', 'blocked'); assert.ok(await p.locator('#sheet [data-blocked]').isVisible()); await save(p);
    assert.match(await main(p), /заблокирован/); assert.match(await p.locator('.now').innerText(), /1\s100/);
    // сервис удалён: тариф удалён с ним, счёт остался
    await list('services'); await p.click('#sheet [data-id]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-id]').count(), 0); await shutAll(p);
    await list('tariffs'); assert.equal(await p.locator('#sheet [data-id]').count(), 0); await shutAll(p); assert.equal(await p.locator('main [data-act=account]', { hasText: 'Один' }).count(), 1);
  },
  'банк с несколькими валютами': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const fits = async (n) => { await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet .body'); return (!b || b.scrollWidth <= b.clientWidth) && document.documentElement.scrollWidth <= innerWidth; }), n); await p.setViewportSize({ width: 390, height: 844 }); };
      const err = async (re) => { await p.click('#sheet [type=submit]'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), re); };
      const open = (t) => p.locator('main [data-act=account]', { hasText: t }).click();
      // одной формой: три валюты, одной из них ещё не было в списке
      await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', 'Мой <b>'); await p.fill('#sheet [name=balance]', '100'); assert.equal(await p.locator('#sheet [data-about]').isVisible(), false);
      await p.click('#sheet [data-more]'); await p.click('#sheet [data-more]'); await p.selectOption('#sheet [name=currency1]', 'BRL'); await p.fill('#sheet [name=balance1]', '540'); await p.fill('#sheet [name=balance2]', '7');
      await err(/Выбери валюту/); await p.selectOption('#sheet [name=currency2]', 'USD'); await err(/Страна/); await p.selectOption('#sheet [name=country]', 'US'); await err(/«Мой <b> USD» уже есть/); await p.selectOption('#sheet [name=currency2]', 'USDC');
      await shot(p, `40-bank-new-${k}`); await fits('банк@320'); await save(p);
      const group = p.locator('main .bank').first(); await p.waitForFunction(() => /207/.test(document.querySelector('.now').innerText)); assert.match(await group.innerText(), /Мой <b>[\s\S]*207 USD[\s\S]*Доллар США[\s\S]*100 USD[\s\S]*Бразильский реал[\s\S]*540 BRL[\s\S]*USDC[\s\S]*7 USDC/);
      assert.equal(await p.locator('.alert', { hasText: 'Нет курса' }).count(), 0); // курс новой валюты загружен сразу
      await p.click('[data-act=add]'); assert.equal(await p.locator('#sheet [name=accountId]').count(), 3); await p.fill('#sheet [name=amount]', '40'); await pick(p, 'accountId', 'Мой <b> BRL'); await shot(p, `41-bank-add-${k}`); await save(p); assert.match(await group.innerText(), /500 BRL/);
      // подписка списывается со счёта в банке и после переименования остаётся на нём
      await p.click('nav [data-go=plan]'); await p.locator('main [data-act=rule][data-kind=expense]').first().click(); await p.fill('#sheet [name=name]', 'Облако'); await p.fill('#sheet [name=amount]', '3'); await pick(p, 'accountId', 'Мой <b> BRL'); await p.selectOption('#sheet [name=category]', 'Подписки'); await save(p);
      assert.match(await p.locator('main [data-act=rule]', { hasText: 'Облако' }).innerText(), /Мой <b> BRL[\s\S]*3 BRL/); await p.click('nav [data-go=home]');
      // банк целиком: название и остатки вместе, операция на месте
      await p.click('main [data-act=bank]'); await p.fill('#sheet [name=name]', 'Другой'); await p.fill('#sheet [name=bal0]', '150'); await shot(p, `42-bank-edit-${k}`); await save(p);
      assert.match(await group.innerText(), /Другой[\s\S]*150 USD[\s\S]*500 BRL/); await p.click('nav [data-go=ops]'); assert.match(await main(p), /Другой BRL/); await p.click('nav [data-go=plan]'); assert.match(await p.locator('main [data-act=rule]', { hasText: 'Облако' }).innerText(), /Другой BRL/); await shot(p, `49-bank-plan-${k}`, true); await p.click('nav [data-go=home]');
      // уже внесённые отдельные счета становятся одним банком
      await acc(p, 'Старый USD', '1000'); await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', 'Старый EUR'); await p.selectOption('#sheet [name=currency]', 'EUR'); await p.fill('#sheet [name=balance]', '20'); await save(p); await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '10'); await pick(p, 'accountId', 'Старый USD'); await save(p);
      await open('Старый USD'); await p.click('#sheet [data-bank]'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Старый'); await p.locator('#sheet .seg span', { hasText: 'Кошелёк' }).click(); assert.ok(await p.locator('#sheet details .check', { hasText: 'Старый EUR' }).locator('input').isChecked());
      await p.selectOption('#sheet [name=currency]', 'ARS'); await p.fill('#sheet [name=balance]', '5000'); await shot(p, `43-bank-join-${k}`); await fits('присоединение@320'); await save(p);
      const old = p.locator('main .bank').nth(1); assert.match(await old.innerText(), /Старый[\s\S]*990 USD[\s\S]*20 EUR[\s\S]*5\s000 ARS/); await shot(p, `44-bank-home-${k}`, true); await fits('обзор@320');
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); assert.match(await old.innerText(), /990 USD/);
      // название существующего банка само выбирает его
      await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', 'другой'); assert.equal(await p.locator('#sheet [name=serviceId] option:checked').innerText(), 'Другой'); await p.selectOption('#sheet [name=currency]', 'EUR'); await save(p); assert.match(await group.innerText(), /Другой[\s\S]*Евро/);
    }
  },
  'наличные: места, валюты, переложить': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o);
      const add = async (name, rows) => {
        await p.locator('main [data-act=account]').last().click(); await p.locator('#sheet .seg span', { hasText: 'Наличные' }).click(); await p.fill('#sheet [name=name]', name);
        for (const [i, [cur, sum]] of rows.entries()) { if (i) await p.click('#sheet [data-more]'); await p.selectOption(`#sheet [name=currency${i || ''}]`, cur); await p.fill(`#sheet [name=balance${i || ''}]`, sum); }
        assert.equal(await p.locator('#sheet [name=country]').isVisible(), false); await shot(p, `45-cash-new-${k}`); await save(p);
      };
      await add('Дома', [['USD', '900'], ['ARS', '100000']]); await add('', [['USD', '50']]);
      const home = p.locator('main .bank').first(); assert.match(await home.innerText(), /Дома\s*наличные[\s\S]*900 USD[\s\S]*100\s000 ARS/);
      const one = p.locator('main [data-act=account]', { hasText: 'Наличные USD' }); assert.match(await one.innerText(), /50 USD/);
      // переложить: счета уже выбраны, остаётся сумма
      await p.click('main [data-act=bank]'); assert.equal(await p.locator('#sheet [data-move]').count(), 1); await shot(p, `46-cash-edit-${k}`); await p.click('#sheet [data-move]'); await p.fill('#sheet [name=amount]', '100'); await shot(p, `47-cash-move-${k}`); await save(p);
      assert.match(await home.innerText(), /800 USD/); assert.match(await one.innerText(), /150 USD/);
      await one.click(); await p.click('#sheet [data-move]'); await p.fill('#sheet [name=amount]', '30'); await save(p); assert.match(await home.innerText(), /830 USD/); assert.match(await one.innerText(), /120 USD/);
      // без названия второй раз: та же «Наличные», новая валюта
      await add('', [['EUR', '10']]); assert.match(await p.locator('main .bank').nth(1).innerText(), /Наличные[\s\S]*120 USD[\s\S]*10 EUR/); await shot(p, `48-cash-home-${k}`, true);
      // уже внесённый отдельный счёт становится наличными, остаток прежний
      await acc(p, 'Сейф', '70'); await p.locator('main [data-act=account]', { hasText: 'Сейф' }).click(); await p.click('#sheet [data-bank]'); await p.locator('#sheet .seg span', { hasText: 'Наличные' }).click(); await save(p); assert.match(await p.locator('main [data-act=account]', { hasText: 'Сейф USD' }).innerText(), /наличные[\s\S]*70 USD/);
    }
  },
  'доходы, декларации и происхождение денег': async () => {
    const p = await fresh(); await acc(p, 'Один', '0'); await acc(p, 'Два', '0');
    const income = async (sum) => { await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Доход' }).click(); await p.fill('#sheet [name=amount]', sum); await pick(p, 'accountId', 'Один'); };
    await p.click('.gear'); await p.click('#sheet [data-x=laws]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Отчёт <b>'); await p.selectOption('#sheet [name=country]', 'BR');
    await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /срок подачи/);
    await p.fill('#sheet [name=date0]', '2027-01-15'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-id]', { hasText: 'Отчёт <b>' }).waitFor();
    await p.click('#sheet [data-id]'); assert.equal(await p.inputValue('#sheet [name=year1]'), '2027'); await shutAll(p);
    assert.match(await p.locator('.alert.warn').innerText(), /Отчёт <b> за 2026 год: подать до 15 янв/);
    // доход с подтверждением и без
    await p.click('[data-act=add]'); assert.ok(!(await p.locator('#sheet [data-i]').isVisible())); await shutAll(p); // происхождение есть только у дохода
    await income('300'); await p.click('#sheet [data-i] summary'); await p.selectOption('#sheet [name=origin]', 'contract'); await p.fill('#sheet [name=proof]', 'Папка'); await p.locator('#sheet .check', { hasText: 'Отчёт <b>' }).click(); await save(p);
    await income('100'); await save(p);
    await p.click('nav [data-go=ops]'); await p.locator('[data-k=income]').click(); await p.click('main [data-act=incomes]');
    assert.match(await S(p).innerText(), /1 доход: 300 USD/); assert.equal(await p.locator('#sheet [data-tx]').count(), 1); assert.match(await p.locator('#sheet [data-tx]').innerText(), /происхождение, подтверждение, декларация/);
    // правка дохода ничего не теряет
    await shutAll(p); await p.locator('main [data-act=tx]', { hasText: '300' }).click(); assert.equal(await p.inputValue('#sheet [name=proof]'), 'Папка'); await p.fill('#sheet [name=note]', 'Аванс'); await save(p);
    // отчёт за год — модуль: без курса доход не входит в итог, с курсом входит
    const report = async () => { await p.click('main [data-act=incomes]'); await p.click('#sheet [data-decl]'); await p.click('#sheet [data-report]'); await p.locator('#sheet [data-run]').first().waitFor(); };
    await report(); assert.equal(await p.inputValue('#sheet [name=year]'), '2026'); assert.match(await S(p).innerText(), /не указана валюта/); await shutAll(p);
    await p.click('.gear'); await p.click('#sheet [data-x=laws]'); await p.click('#sheet [data-id]'); await p.selectOption('#sheet [name=currency]', 'EUR'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-new]').waitFor(); await shutAll(p);
    await report(); assert.match(await S(p).innerText(), /не войдут в итог: .*Аванс/); await shutAll(p);
    await p.locator('main [data-act=tx]', { hasText: '300' }).click();
    assert.match(await p.locator('#sheet [data-fx=EUR]').innerText(), /сколько EUR за 1 USD/); await p.fill('#sheet [name=fx_EUR]', 'x'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Курс EUR/);
    await p.fill('#sheet [name=fx_EUR]', '0,934'); await p.fill('#sheet [name=withheld]', '20'); await save(p);
    await report(); assert.match(await S(p).innerText(), /итого 298,88 EUR/); await p.selectOption('#sheet [name=lang]', 'en'); await p.fill('#sheet [name=person]', 'Ann'); await p.locator('#sheet [name=person]').blur();
    const [pdf] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-run="0"]')]); assert.equal(pdf.suggestedFilename(), 'priliv-2026-en.pdf'); await pdf.saveAs(path.join(out, 'report.pdf')); assert.match(fs.readFileSync(path.join(out, 'report.pdf'), 'latin1'), /^%PDF-1\.7[\s\S]*%%EOF\n$/);
    const [csv] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-run="1"]')]); assert.equal(csv.suggestedFilename(), 'priliv-2026-en.csv'); assert.match(fs.readFileSync(await csv.path(), 'utf8'), /Аванс,Contract,Один,,USD,320,20,0\.934,298\.88,Папка/); await shutAll(p);
    // подача
    await p.click('main [data-act=incomes]'); await p.click('#sheet [data-decl]'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-decl]', { hasText: 'подана 26 дек 2026' }).waitFor(); await shutAll(p);
    await p.click('nav [data-go=home]'); assert.equal(await p.locator('.alert.warn').count(), 0);
    // перевод 350: 100 и 300 пришли в один день, известно, сколько подтверждено
    await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Перевод' }).click(); await p.fill('#sheet [name=amount]', '400'); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два'); await save(p);
    await p.locator('main [data-act=account]', { hasText: 'Два' }).click(); await p.click('#sheet [data-money]'); assert.match(await S(p).innerText(), /Подтверждено 75%/); assert.equal(await p.locator('#sheet [data-from]').count(), 2);
    await p.locator('#sheet [data-from]', { hasText: 'Аванс' }).click(); assert.equal(await p.inputValue('#sheet [name=proof]'), 'Папка'); await shutAll(p);
    // декларация удалена, доход остался
    await p.click('.gear'); await p.click('#sheet [data-x=laws]'); await p.click('#sheet [data-id]'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /у доходов: 1/); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-id]').count(), 0);
  },
  'начальный остаток: отметка, документы и риски': async () => {
    for (const [k, v] of [['light', {}], ['dark', { colorScheme: 'dark' }], ['320', { viewport: { width: 320, height: 640 } }]]) {
      const p = await fresh(v); await acc(p, 'Один', '500'); await acc(p, 'Два', '0');
      const open = async () => { await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); }; const btn = p.locator('#sheet [data-opening]');
      await open(); assert.match(await btn.innerText(), /не подтверждён/); await p.fill('#sheet [name=name]', 'Один <b>'); await btn.click();
      await p.locator('#sheet .check', { hasText: 'Деньги получены законно' }).click(); await p.fill('#sheet [name=note]', 'Зарплата за прошлые годы'); await p.click('#sheet [type=submit]');
      // введённое в счёте цело, и сохранение счёта не стирает отметку
      assert.match(await btn.innerText(), /легален, без документов/); assert.equal(await p.inputValue('#sheet [name=name]'), 'Один <b>'); await save(p);
      await open(); await p.click('#sheet [data-money]'); assert.match(await S(p).innerText(), /Подтверждено 0%[\s\S]*100% отмечено легальным без документов/);
      await p.click('#sheet [data-from]'); assert.equal(await p.inputValue('#sheet [name=note]'), 'Зарплата за прошлые годы'); assert.ok(await p.isChecked('#sheet [name=legal]'));
      // документ добавляется поверх, введённое остаётся, ссылка открывается
      await p.fill('#sheet [name=note]', 'Продажа'); await p.click('#sheet [data-add]'); await p.fill('#sheet [name=name]', 'Договор <i>'); await p.fill('#sheet [name=date]', '2020-05-01'); await p.fill('#sheet [name=original]', 'https://example.com/doc'); await p.click('#sheet [type=submit]');
      const doc = p.locator('#sheet .check', { hasText: 'Договор <i>' }); await doc.waitFor(); assert.ok(await doc.locator('input').isChecked()); assert.equal(await p.inputValue('#sheet [name=note]'), 'Продажа'); assert.equal(await p.getAttribute('#sheet [data-docs] a', 'href'), 'https://example.com/doc');
      assert.ok(await p.evaluate(() => document.querySelector('#sheet').scrollWidth <= innerWidth)); await shot(p, `60-opening-${k}`);
      await p.click('#sheet [type=submit]'); assert.match(await S(p).innerText(), /Подтверждено 100%/); await shutAll(p);
      // документ сняли — остаётся только отметка, и об этом говорит лист рисков
      await open(); assert.match(await btn.innerText(), /есть подтверждение/); await btn.click(); await doc.click(); await p.click('#sheet [type=submit]'); assert.match(await btn.innerText(), /легален, без документов/); await shutAll(p);
      await p.click('nav [data-go=home]'); await p.locator('[data-act=watch]').first().click(); await p.locator('#sheet [data-opening]', { hasText: 'Один <b>' }).waitFor(); assert.equal(await p.locator('#sheet [data-opening]').count(), 1); await shot(p, `61-opening-risk-${k}`);
      await p.click('#sheet [data-opening]'); await p.locator('#sheet [name=legal]').waitFor(); await shutAll(p);
    }
  },
  'исходники документов: два устройства, без сети, удаление, выписка': async () => {
    gh.inbox = null; gh.docs.clear();
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); const pdf = Buffer.from('%PDF-1.4 секретный договор');
    const papers = async (p) => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); };
    const one = await fresh(); await acc(one, 'Один', '1000');
    // до подключения GitHub файл уже хранится и открывается
    await papers(one); await one.click('#sheet [data-new=doc]'); await one.fill('#sheet [name=name]', 'Договор'); await one.fill('#sheet [name=date]', '2020-05-01');
    await one.setInputFiles('#sheet [name=files]', { name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10e6 + 1) }); await one.click('#sheet [type=submit]'); await one.locator('#sheet .err', { hasText: 'больше 10 МБ' }).waitFor(); assert.equal(await one.inputValue('#sheet [name=name]'), 'Договор');
    await one.setInputFiles('#sheet [name=files]', [{ name: 'фото <b>.png', mimeType: 'image/png', buffer: png }, { name: 'договор.pdf', mimeType: 'application/pdf', buffer: pdf }]); await one.click('#sheet [type=submit]');
    await one.locator('#sheet [data-doc]', { hasText: 'Договор' }).click(); assert.equal(await one.locator('#sheet [data-file]').count(), 2); await shot(one, '62-doc-files');
    await one.locator('#sheet [data-file]', { hasText: 'фото <b>.png' }).click(); await one.locator('#sheet img.scan').waitFor(); assert.match(await S(one).innerText(), /только на этом устройстве/); await shot(one, '63-file'); await shutAll(one);
    // без GitHub стирание предупреждает об исходниках, удалённый файл сразу пропадает с устройства
    await one.click('.gear'); await one.click('[data-x=wipe]'); await one.locator('[data-x=wipe]', { hasText: 'нет на GitHub: 2' }).waitFor(); await shutAll(one);
    const blobs = () => one.evaluate(() => new Promise((ok) => { const r = indexedDB.open('priliv'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => { r.result.close(); ok(q.result.filter((k) => k.startsWith('file:')).length); }; }; }));
    await papers(one); await one.click('#sheet [data-doc]'); await one.setInputFiles('#sheet [name=files]', { name: 'лишний.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await one.click('#sheet [type=submit]'); await one.locator('#sheet [data-new=doc]').waitFor(); assert.equal(await blobs(), 3);
    await one.click('#sheet [data-doc]'); await one.locator('#sheet [data-file]', { hasText: 'лишний' }).click(); await one.click('#sheet [data-del]'); await one.click('#sheet [data-del]'); assert.equal(await one.locator('#sheet [data-file]').count(), 2); await one.waitForTimeout(500); assert.equal(await blobs(), 2); await shutAll(one);
    gh.file = null; await one.click('.gear'); await one.click('[data-x=github]'); await one.fill('#sheet [name=owner]', 'me'); await one.fill('#sheet [name=token]', 't0k'); await save(one);
    for (let i = 0; gh.docs.size < 2 && i < 100; i++) await one.waitForTimeout(100);
    assert.equal(gh.docs.size, 2); assert.ok([...gh.docs.values()].every((x) => !Buffer.from(x, 'base64').toString().includes('PDF'))); await one.locator('.sync.ok').waitFor();
    // второе устройство: файл приходит по запросу, потом открывается и без сети
    const two = await mk(); await two.goto(U); await two.click('[data-g=join]'); await two.fill('[name=owner]', 'me'); await two.fill('[name=token]', 't0k'); await two.fill('[name=password]', PW); await two.locator('#gate .check span').first().click(); await two.click('#gate [type=submit]'); await two.locator('.sync.ok').waitFor();
    const look = async () => { await papers(two); await two.locator('#sheet [data-doc]', { hasText: 'Договор' }).click(); await two.locator('#sheet [data-file]', { hasText: 'договор.pdf' }).click(); };
    await look(); const [got] = await Promise.all([two.waitForEvent('download'), two.click('#sheet [data-save]')]); assert.ok(fs.readFileSync(await got.path()).equals(pdf)); assert.doesNotMatch(await S(two).innerText(), /не отправлен/); await shutAll(two);
    gh.down = true; await look(); await two.locator('#sheet [data-save]').waitFor(); await shutAll(two);
    await papers(two); await two.locator('#sheet [data-doc]', { hasText: 'Договор' }).click(); await two.locator('#sheet [data-file]', { hasText: 'фото' }).click(); await two.locator('#sheet .err', { hasText: 'GitHub ответил 500' }).waitFor(); gh.down = false; await shutAll(two);
    // выписка сохраняет исходник, удаление документа убирает его и на GitHub
    await papers(one); await one.click('#sheet [data-new=csv]'); await one.setInputFiles('#sheet [name=file]', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('Date;Amount;Text\n2026-12-20;-5;Кофе\n2026-12-21;-7;Чай\n') }); await one.click('#sheet [type=submit]'); await one.locator('#sheet h2', { hasText: 'Проверь строки' }).waitFor(); await one.click('#sheet [type=submit]');
    await one.locator('#sheet [data-doc]', { hasText: 'Выписка' }).click(); await one.locator('#sheet [data-file]', { hasText: 'x.csv' }).waitFor(); await one.click('#sheet [data-close]');
    await one.locator('#sheet [data-doc]', { hasText: 'Договор' }).click(); await one.click('#sheet [data-del]'); await one.click('#sheet [data-del]'); await shutAll(one);
    for (let i = 0; gh.docs.size !== 1 && i < 150; i++) await one.waitForTimeout(100);
    assert.equal(gh.docs.size, 1); await one.locator('.sync.ok').waitFor(); gh.file = null; gh.docs.clear();
  },
  'напоминания: свои, декларация каждый месяц, налог, календарь': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000');
    const bell = async () => { await p.click('.bell'); await p.locator('h1', { hasText: 'Напоминания' }).waitFor(); }; const badge = () => p.locator('.bell b').innerText();
    await bell(); assert.match(await main(p), /Сроков нет/); assert.ok(!(await p.locator('.bell b').isVisible()));
    // своё: разовое и повторяющееся
    const own = async (name, date, freq) => { await p.click('main .btn[data-act=remind]'); await p.fill('#sheet [name=name]', name); await p.fill('#sheet [name=start]', date); if (freq) await p.selectOption('#sheet [name=freq]', freq); await save(p); };
    await p.click('main .btn[data-act=remind]'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Название/); await shutAll(p);
    await own('Документ <b>', '2026-12-30'); await own('Анкета', '2026-11-20', 'month1'); assert.equal(await badge(), '2');
    assert.match(await main(p), /Просрочено[\s\S]*20 дек[\s\S]*Анкета[\s\S]*срок прошёл[\s\S]*Ближайшие 30 дней[\s\S]*Документ <b>/);
    await p.click('nav [data-go=home]'); assert.match(await p.locator('.alert.bad').innerText(), /Анкета: 20 дек/); await p.locator('.alert.warn', { hasText: 'Документ <b>' }).click(); await p.click('#sheet [data-mark]'); await S(p).waitFor({ state: 'hidden' }); assert.equal(await p.locator('.alert.warn').count(), 0);
    await bell(); await p.locator('main .tick-btn').first().click(); assert.match(await p.locator('#toast').innerText(), /следующий раз 20 янв 2027/); assert.doesNotMatch(await main(p), /Просрочено/); assert.ok(!(await p.locator('.bell b').isVisible()));
    await p.click('main summary'); await p.locator('main details [data-act=remind]').click(); await p.click('#sheet [data-mark]'); await S(p).waitFor({ state: 'hidden' }); assert.equal(await badge(), '1');
    // правка заметки не сбивает дату повторяющегося
    await p.locator('main .due', { hasText: 'Анкета' }).locator('.row').click(); assert.equal(await p.inputValue('#sheet [name=start]'), '2027-01-20'); await p.fill('#sheet [name=note]', 'через сайт'); await save(p); assert.match(await p.locator('main .due', { hasText: 'Анкета' }).innerText(), /20 янв[\s\S]*20 числа, через сайт/);
    // декларация каждый месяц с налогом
    await p.click('main [data-act=laws]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Сбор'); await p.selectOption('#sheet [name=country]', 'BR'); await p.selectOption('#sheet [name=every]', 'month'); assert.ok(!(await p.locator('#sheet [name=date0]').isVisible()));
    await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /срок подачи/); await p.fill('#sheet [name=start]', '2026-12-28'); assert.match(await p.locator('#sheet [data-first]').innerText(), /за ноябрь 2026, подать до 28 дек/);
    await p.locator('#sheet .check', { hasText: 'нужно платить' }).click(); await p.fill('#sheet [name=payAfter]', '2'); await shot(p, '51-law-month'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-id]', { hasText: 'каждый месяц' }).waitFor();
    await p.click('#sheet [data-id]'); assert.equal(await p.inputValue('#sheet [name=start]'), '2026-12-28'); assert.equal(await p.inputValue('#sheet [name=payAfter]'), '2'); await shutAll(p);
    await p.locator('main [data-k=law]').click(); assert.equal(await p.locator('main .due').count(), 2); assert.match(await main(p), /подать за ноябрь 2026[\s\S]*30 дек[\s\S]*налог за ноябрь 2026, сумма не указана/);
    // подали, сумма известна: платёж уходит в план и прогноз
    await p.locator('main .due').first().locator('.row').click(); await p.fill('#sheet [name=taxAmount]', '120'); await shot(p, '52-filing-tax'); await p.click('#sheet [type=submit]'); await S(p).waitFor({ state: 'hidden' });
    assert.doesNotMatch(await main(p), /за ноябрь/); await p.locator('main [data-k=rule]').click(); assert.match(await main(p), /30 дек[\s\S]*Налог: Сбор за ноябрь 2026[\s\S]*120 USD[\s\S]*счёт при оплате/);
    // «Оплачено» открывает готовый расход, остаток уменьшается
    await p.click('main .tick-btn'); await pick(p, 'accountId', 'Один'); await save(p); assert.match(await main(p), /Сроков нет/); await p.click('nav [data-go=home]'); assert.match(await p.locator('main [data-act=account]', { hasText: 'Один' }).innerText(), /880 USD/);
    await p.click('nav [data-go=ops]'); await p.locator('[data-k=income]').click(); await p.click('main [data-act=incomes]'); assert.match(await p.locator('#sheet [data-decl]', { hasText: 'ноябрь' }).innerText(), /подана 26 дек 2026[\s\S]*налог оплачен/);
    await p.locator('#sheet [data-decl]', { hasText: 'ноябрь' }).click(); assert.match(await S(p).innerText(), /Оплачен 26 дек 2026: 120 USD/); await shutAll(p);
    // файл для календаря
    await bell(); await p.locator('main [data-act=dueFilter][data-k=""]').click(); await p.click('main [data-act=calendar]'); const [f] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-run]')]); assert.equal(f.suggestedFilename(), 'priliv-2026-12-26.ics'); assert.match(fs.readFileSync(await f.path(), 'utf8'), /BEGIN:VCALENDAR[\s\S]*Документ <b>[\s\S]*END:VCALENDAR/); await shutAll(p);
    await p.locator('main .due', { hasText: 'Анкета' }).locator('.row').click(); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); assert.doesNotMatch(await main(p), /Анкета/);
  },
  'напоминание из форм: подписка, операция, подтверждение, отмена': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '10');
    const add = () => p.locator('#sheet [data-r-id=""]').click(); const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const submit = () => p.click('#sheet [type=submit]');
    const block = () => p.locator('#sheet [data-remind]').innerText(); const count = async () => { await p.click('.bell'); const n = await p.locator('main [data-act=remind].row').count(); await p.click('nav [data-go=plan]'); return n; };
    // новая подписка: введённое не теряется, напоминание сохраняется только вместе с ней
    await p.click('nav [data-go=plan]');
    const sub = async () => { await p.click('[data-act=subscription]'); await p.fill('#sheet [name=name]', 'Музыка <b>'); await p.fill('#sheet [name=amount]', '5'); await p.fill('#sheet [name=start]', '2027-01-10'); await add(); await title('Напоминание'); };
    await sub(); assert.equal(await p.inputValue('#sheet [name=start]'), '2027-01-10'); await p.locator('#sheet [data-text]').first().click(); await submit(); await title('Новая подписка'); await p.click('#sheet [data-close]'); assert.equal(await count(), 0);
    await sub(); await p.locator('#sheet [data-text]', { hasText: 'дату списания' }).click(); await p.locator('#sheet .check', { hasText: 'примерная' }).click(); await shot(p, '60-remind-from-form'); await submit(); await title('Новая подписка');
    assert.equal(await p.inputValue('#sheet [name=name]'), 'Музыка <b>'); assert.match(await block(), /10 янв 2027: Проверить дату списания[\s\S]*Ещё/);
    // черновик можно поправить и удалить
    await add(); await p.fill('#sheet [name=name]', 'Лишнее'); await submit(); await title('Новая подписка'); await p.locator('#sheet [data-r-id]', { hasText: 'Лишнее' }).click(); assert.equal(await p.locator('#sheet [data-mark]').count(), 0); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await title('Новая подписка'); assert.doesNotMatch(await block(), /Лишнее/);
    await add(); await p.fill('#sheet [name=name]', 'Пополнить картой'); await p.selectOption('#sheet [name=freq]', 'month1'); await submit(); await title('Новая подписка'); await p.locator('#sheet [data-remind]').scrollIntoViewIfNeeded(); await narrow(p, '61-remind-block'); await save(p);
    await p.click('.bell'); const text = await main(p); assert.match(text, /Проверить дату списания \(Музыка <b>\)[\s\S]*дата примерная/); assert.match(text, /Пополнить картой \(Музыка <b>\)[\s\S]*10 числа/);
    // из напоминания открывается сама подписка, в ней видны оба
    await p.locator('main .due', { hasText: 'дату списания' }).locator('.row').click(); await p.click('#sheet [data-source]'); await title('Подписка'); assert.match(await block(), /дату списания[\s\S]*Пополнить картой/); await shutAll(p);
    // разовая операция: через месяц; перевод тоже
    await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '7'); await p.locator('#sheet .seg span', { hasText: 'Перевод' }).click(); await add(); assert.equal(await p.inputValue('#sheet [name=start]'), '2027-01-26'); await p.locator('#sheet [data-text]', { hasText: 'другим способом' }).click(); await submit(); await title('Новая операция'); assert.equal(await p.inputValue('#sheet [name=amount]'), '7'); await save(p);
    // доход с повтором: напоминание относится к записи плана
    await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '9'); await p.locator('#sheet .seg span', { hasText: 'Доход' }).click(); await p.fill('#sheet [name=note]', 'Проект'); await p.selectOption('#sheet [name=repeat]', 'week1'); await add(); assert.equal(await p.inputValue('#sheet [name=start]'), '2027-01-02'); await p.locator('#sheet [data-text]').first().click(); await submit(); await title('Новая операция'); await save(p);
    await p.click('nav [data-go=plan]'); await p.locator('main [data-act=rule]', { hasText: 'Проект' }).click(); assert.match(await block(), /деньги пришли/);
    // у сохранённой записи — сразу, даже если её форму закрыть; удаление записи его не трогает
    await add(); await p.fill('#sheet [name=name]', 'Сверить сумму'); await submit(); await title('Доход'); await p.click('#sheet [data-close]'); assert.equal(await count(), 5);
    await p.locator('main [data-act=rule]', { hasText: 'Проект' }).click(); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /Напоминания останутся/); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); assert.equal(await count(), 5);
  },
  'обмен данными, анкета сервиса, лимиты и риски': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '10');
    const body = () => S(p).innerText(); const watch = async () => { await p.click('main [data-act=watch]'); }; const submit = () => p.click('#sheet [type=submit]');
    await watch(); await tab(p, 'seen'); assert.match(await body(), /Добавь налоговое резидентство/); assert.match(await body(), /Страна не указана, обмен неизвестен: Один, Два/);
    await p.click('#sheet [data-status]'); await p.locator('#sheet h2').getByText('Обо мне', { exact: true }).waitFor(); await shutAll(p);
    // вносятся в настройках, у гражданства и резидентства свои кнопки
    await p.click('.gear'); const me = p.locator('#sheet [data-x=status]'); assert.equal(await me.innerText(), 'Гражданство и резидентство: 0'); await me.click();
    await p.click('#sheet [data-new=citizenship]'); await p.locator('#sheet h2').getByText('Гражданство', { exact: true }).waitFor(); await p.selectOption('#sheet [name=country]', 'CL'); await submit(); await p.locator('#sheet section', { hasText: 'Добавить гражданство' }).locator('[data-id]', { hasText: 'Чили' }).waitFor();
    await p.click('#sheet [data-new=residency]'); await p.selectOption('#sheet [name=country]', 'BR'); await submit(); assert.match(await p.locator('#sheet .err').innerText(), /Действует с/);
    await p.fill('#sheet [name=from]', '2024-01-01'); await submit(); await p.locator('#sheet section', { hasText: 'Добавить резидентство' }).locator('[data-id]', { hasText: 'Бразилия' }).waitFor();
    await p.click('#sheet [data-close]'); await me.waitFor(); assert.equal(await me.innerText(), 'Гражданство и резидентство: 2'); await shutAll(p);
    // сервис: резидентства в анкете ещё нет
    await p.click('.gear'); await p.click('#sheet [data-x=services]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Сервис <b>'); await p.selectOption('#sheet [name=country]', 'FR'); await p.fill('#sheet [name=docsUntil]', '2026-12-01'); await submit(); await p.locator('#sheet [data-id]').waitFor(); await shutAll(p);
    await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.selectOption('#sheet [name=serviceId]', { label: 'Сервис <b>' }); await save(p);
    assert.match(await p.locator('.alert.warn').innerText(), /Сервис <b>: документы истекли/);
    await p.click('.alert.warn'); assert.match(await body(), /здесь 99% всех денег/); await tab(p, 'seen'); assert.match(await body(), /Неизвестно, правила нет/); assert.match(await body(), /анкета сервиса не внесена/);
    // правило прямо из строки: пара стран уже заполнена
    await p.click('#sheet [data-see]'); assert.equal(await p.inputValue('#sheet [name=country]'), 'FR'); assert.equal(await p.inputValue('#sheet [name=toCountry]'), 'BR'); await p.selectOption('#sheet [name=state]', 'active'); await submit();
    await p.locator('#sheet [data-see]', { hasText: 'Передаётся' }).waitFor(); assert.match(await body(), /не подтверждено/); await shutAll(p);
    await p.click('.gear'); await p.click('#sheet [data-x=services]'); await p.click('#sheet [data-id]'); await p.locator('#sheet .check', { hasText: 'Бразилия' }).click(); await p.fill('#sheet [name=docsUntil]', '2029-01-01'); await submit(); await p.locator('#sheet [data-new]').waitFor(); await shutAll(p);
    assert.equal(await p.locator('.alert.warn').count(), 0);
    // лимит на сервис превышен переводом
    await watch(); await tab(p, 'seen'); assert.doesNotMatch(await body(), /анкета сервиса/); await p.click('#sheet [data-list=limit]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Месячный'); await p.fill('#sheet [name=amount]', '100'); await submit(); assert.match(await p.locator('#sheet .err').innerText(), /укажи сервис/);
    await p.selectOption('#sheet [name=target]', { label: 'Сервис: Сервис <b>' }); await submit(); await p.locator('#sheet [data-id]', { hasText: '100 USD в месяц' }).waitFor(); await shutAll(p);
    await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Перевод' }).click(); await p.fill('#sheet [name=amount]', '150'); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два'); await save(p);
    assert.match(await p.locator('.alert.warn').innerText(), /Месячный: лимит превышен/);
    await watch(); await p.click('#sheet [data-list=limit]'); await p.click('#sheet [data-id]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-id]').count(), 0); await shutAll(p); assert.equal(await p.locator('.alert.warn').count(), 0);
  },
  'условия и документы счёта': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000');
    const papers = async () => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); };
    const submit = async () => { await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-new=term]').waitFor(); };
    await papers(); await p.click('#sheet [data-new=doc]'); await p.fill('#sheet [name=name]', 'Тарифы <b>'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Дата документа/);
    await p.fill('#sheet [name=date]', '2026-12-01'); await submit(); await tab(p, 'docs'); assert.match(await S(p).innerText(), /Тарифы <b>/);
    await p.click('#sheet [data-new=term]'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Значение: не заполнено/);
    assert.equal(await p.locator('#sheet [name=currency]').isVisible(), false);
    await p.fill('#sheet [name=value]', '1,125'); await p.fill('#sheet [name=min]', '10'); assert.equal(await p.locator('#sheet [name=currency]').isVisible(), true);
    await p.fill('#sheet [name=text]', 'Только SWIFT'); await p.click('#sheet summary'); await p.selectOption('#sheet [name=docId]', { label: 'Тарифы <b>' }); await p.fill('#sheet [name=page]', '3'); await shot(p, '27-term'); await submit();
    const row = p.locator('#sheet [data-term]'); assert.match(await row.innerText(), /1,125%, не меньше 10 USD/); assert.match(await row.innerText(), /Тарифы <b>, с\. 3/);
    // правка без изменения числа его не портит
    await row.click(); await p.fill('#sheet [name=to]', '2026-12-20'); await submit(); assert.match(await row.innerText(), /1,125%/); assert.match(await row.innerText(), /Действовало до 20 дек/);
    // документ удалён, условие осталось
    await p.click('#sheet [data-doc]'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /Условия из него останутся/); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-doc]').count(), 0); assert.equal(await row.count(), 1);
    await shutAll(p); await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); await papers(); assert.equal(await row.count(), 1); await shutAll(p);
    assert.match(await delAcc(p, 'Один'), /Удалятся условия и документы: 1/);
  },
  'расход без счёта и оплата через обмен': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Банк <b>', '1000');
      await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', 'Кошелёк'); await p.selectOption('#sheet [name=currency]', 'USDT'); await p.fill('#sheet [name=balance]', '1000'); await save(p);
      const home = async (n) => { await p.click('nav [data-go=home]'); return (await p.locator('main [data-act=account]', { hasText: n }).innerText()).replace(/\s+/g, ' '); };
      const fits = async (n) => { await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet[open] .body') ?? document.documentElement; return b.scrollWidth <= b.clientWidth; }), n); await p.setViewportSize({ width: 390, height: 844 }); };
      const val = (n) => p.inputValue(`#sheet [name=${n}]`);
      // план без счёта
      await p.click('nav [data-go=plan]'); await p.click('[data-act=rule][data-kind=expense]'); await p.fill('#sheet [name=name]', 'Школа'); await p.fill('#sheet [name=amount]', '620000'); await p.selectOption('#sheet [name=currency]', 'ARS'); await p.fill('#sheet [name=start]', '2027-01-05'); await p.selectOption('#sheet [name=freq]', 'week2');
      assert.equal(await p.locator('#sheet [data-later]').isVisible(), false); await pick(p, 'accountId', 'Решу при оплате'); assert.equal(await p.locator('#sheet [data-later]').isVisible(), true); assert.equal(await val('currency'), 'ARS'); await shot(p, `50-later-${k}`); await save(p);
      assert.match(await main(p), /счёт при оплате/); assert.doesNotMatch(await main(p), /удалённый/);
      await p.locator('main [data-act=rule][data-id]').click(); assert.equal(await p.locator('#sheet [name=accountId]:checked').getAttribute('value'), ''); await save(p);
      await p.click('nav [data-go=forecast]'); assert.match(await main(p), /Счёт выберешь при оплате[\s\S]*5 янв[\s\S]*Школа[\s\S]*1\s240\s000/); assert.match(await main(p), /На расходы без счёта не хватит/); await fits('прогноз@320'); await shot(p, `51-later-forecast-${k}`, true);
      await p.click('nav [data-go=home]'); assert.match(await main(p), /На расходы без счёта не хватит/); assert.equal(await p.locator('.alert', { hasText: 'удалён' }).count(), 0);
      // счёт выбирают при оплате, сумма пересчитывается в его валюту
      const tick = () => p.locator('.tick-btn').first().click();
      await tick(); assert.equal(await val('amount'), '620 000'); assert.equal(await p.locator('#sheet [name=accountId]:checked').count(), 0);
      await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Выбери счёт/);
      await pick(p, 'accountId', 'Банк'); assert.equal(await val('amount'), '355,5');
      // обмен: курс → сколько отдать, больше отдал → сдача
      await p.locator('#sheet .check', { hasText: 'Сначала обменял' }).click(); assert.equal(await val('amount'), '620 000'); assert.equal(await p.locator('#sheet [name=accountId]:checked').getAttribute('value'), 'new');
      await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /с какого счёта обменял/); await pick(p, 'exFrom', 'Кошелёк');
      await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /укажи курс/);
      assert.match(await S(p).innerText(), /Курс, ARS за 1 USDT/); await p.fill('#sheet [name=exRate]', '1480'); assert.equal(await val('exSent'), '418,92'); assert.equal(await val('exGot'), '620 000');
      await p.fill('#sheet [name=exSent]', '500'); assert.equal(await val('exGot'), '740 000'); assert.match(await p.locator('[data-xnote]').innerText(), /Потери 15,1%\. Сдача 120\s000 ARS останется на счёте «Наличные ARS»/);
      await p.selectOption('#sheet [name=exRoute]', 'P2P'); await p.locator('#sheet [name=exFrom]').first().evaluate((x) => x.closest('[data-x]').scrollIntoView()); await fits('обмен@320'); await shot(p, `52-exchange-${k}`); await save(p);
      assert.match(await home('Кошелёк'), / 500 USDT/); assert.match(await home('Наличные ARS'), /120 000 ARS/); assert.match(await home('Банк'), /1 000 USD/);
      await p.click('nav [data-go=ops]'); assert.match(await main(p), /Школа, через обмен|через обмен/); assert.match(await main(p), /P2P, курс [^,]+(,\d+)? [A-Z]+ за 1 [A-Z]+, потери 15,1%/); await shot(p, `53-exchange-ops-${k}`, true);
      // исправить: обменник округлил
      const open1 = () => p.locator('main [data-act=tx]', { hasText: 'через обмен' }).first().click();
      await open1(); assert.equal(await val('exRate'), '1480'); await p.fill('#sheet [name=exGot]', '739000'); assert.equal(await val('exRate'), '1478'); await save(p); assert.match(await home('Наличные'), /119 000 ARS/);
      // следующий платёж помнит счёт и способ, но не курс
      await tick(); assert.equal(await p.locator('#sheet [name=via]').isChecked(), true); assert.equal(await val('exRate'), ''); assert.equal(await val('exRoute'), 'P2P'); assert.equal(await p.locator('#sheet [name=accountId][value=new]').count(), 0); await p.fill('#sheet [name=exRate]', '1550'); assert.equal(await val('exSent'), '400'); await save(p);
      assert.match(await home('Кошелёк'), / 100 USDT/); assert.match(await home('Наличные'), /119 000 ARS/);
      // снять отметку: обмена не было, деньги вернулись в кошелёк
      await p.click('nav [data-go=ops]'); await open1(); await p.locator('#sheet .check', { hasText: 'Сначала обменял' }).click(); await pick(p, 'accountId', 'Банк'); await p.fill('#sheet [name=amount]', '360'); await save(p); assert.match(await home('Кошелёк'), / 500 USDT/); assert.match(await home('Банк'), /640 USD/);
      // удалить: возвращается и обмен
      await p.click('nav [data-go=ops]'); await open1(); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /Обмен тоже удалится/); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' });
      assert.match(await home('Кошелёк'), /1 000 USDT/); assert.match(await home('Наличные'), / 0 ARS/);
    }
  },
  'повтор прямо из новой операции': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '5000'); await acc(p, 'Два', '0');
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '900'); await pick(p, 'accountId', 'Один'); await pick(p, 'category', 'Аренда');
      await p.fill('#sheet [name=note]', 'Аренда <b>'); await p.selectOption('#sheet [name=repeat]', 'month1');
      assert.match(await p.locator('#sheet [data-next]').innerText(), /Следующий раз 26 янв 2027/);
      await p.locator('#sheet [data-next]').scrollIntoViewIfNeeded(); await shot(p, `30-repeat-${k}`);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.querySelector('#sheet .body').scrollWidth <= document.querySelector('#sheet .body').clientWidth)); await p.setViewportSize({ width: 390, height: 844 });
      // у перевода повтора нет, даже если он был выбран до смены вида
      await p.locator('#sheet .seg span', { hasText: 'Перевод' }).click(); assert.equal(await p.locator('#sheet [name=repeat]').isVisible(), false);
      await p.locator('#sheet .seg span', { hasText: 'Расход' }).click(); await save(p);
      assert.match(await main(p), /4\s100/); assert.equal(await p.locator('.tick-btn').count(), 0);
      await p.click('nav [data-go=plan]'); assert.match(await main(p), /Аренда <b>/); await shot(p, `31-repeat-plan-${k}`, true);
      // записанную операцию повторить второй раз нельзя
      await p.click('nav [data-go=ops]'); assert.equal(await p.locator('main [data-act=tx]').count(), 1); await p.click('main [data-act=tx]'); assert.equal(await p.locator('#sheet [name=repeat]').count(), 0); await shutAll(p);
      // без повтора план не меняется
      await p.click('[data-act=add]'); await p.locator('#sheet .seg span', { hasText: 'Доход' }).click(); assert.equal(await p.locator('#sheet [name=repeat]').isVisible(), true); await p.fill('#sheet [name=amount]', '10'); await save(p);
      await p.click('nav [data-go=plan]'); assert.equal(await p.locator('main [data-act=rule][data-id]').count(), 1);
    }
  },
  'подписки: период, адрес сервиса, заметка': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000');
      await p.click('nav [data-go=plan]'); await p.click('[data-act=subscription]');
      assert.equal(await p.locator('#sheet [name=every]').isVisible(), false); assert.equal(await p.locator('#sheet [name=freq] option[value=once]').count(), 0);
      await p.fill('#sheet [name=name]', 'Облако <b>'); await p.fill('#sheet [name=amount]', '40'); await p.fill('#sheet [name=start]', '2027-01-10');
      await p.selectOption('#sheet [name=freq]', 'custom'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Период/);
      await p.fill('#sheet [name=every]', '4'); await p.fill('#sheet [name=note]', 'Семейный <i>\nвторая строка');
      await p.fill('#sheet [name=url]', 'javascript:alert(1)'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Адрес сервиса/);
      await p.fill('#sheet [name=url]', 'example.com/me'); await shot(p, `32-subscription-${k}`);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth; }), 'подписка@320'); await p.setViewportSize({ width: 390, height: 844 }); await save(p);
      const subs = p.locator('#subs'); const text = await subs.innerText();
      assert.match(text, /10 числа, раз в 4 месяца, Один/); assert.match(text, /спишется 10 янв 2027/); assert.match(text, /Облако <b>/); assert.match(text, /Семейный <i>/); assert.match(text, /10\sUSD в месяц, 120\sUSD в год/);
      const link = subs.locator('a'); assert.equal(await link.getAttribute('href'), 'https://example.com/me'); assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
      // правка возвращает те же значения
      await subs.locator('[data-act=rule]').click(); assert.equal(await p.inputValue('#sheet [name=freq]'), 'custom'); assert.equal(await p.inputValue('#sheet [name=every]'), '4'); assert.equal(await p.inputValue('#sheet [name=note]'), 'Семейный <i>\nвторая строка');
      await p.fill('#sheet [name=every]', '1'); await p.selectOption('#sheet [name=unit]', 'year'); await save(p); assert.match(await subs.innerText(), /раз в год, 10 янв/);
      // у обычного расхода адреса нет, пока не выбрана категория «Подписки»
      await p.click('[data-act=rule][data-kind=expense]'); assert.equal(await p.locator('#sheet [name=url]').isVisible(), false); await p.selectOption('#sheet [name=category]', 'Подписки'); assert.equal(await p.locator('#sheet [name=url]').isVisible(), true); await shutAll(p);
      await p.click('nav [data-go=home]'); await p.click('[data-act=due]'); assert.equal(await p.locator('#sheet a').getAttribute('href'), 'https://example.com/me'); await shutAll(p);
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); await p.click('nav [data-go=plan]'); assert.match(await subs.innerText(), /Облако <b>/);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'план@320'); await p.setViewportSize({ width: 390, height: 844 });
    }
  },
  'выписка CSV: загрузка, повтор, отмена': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000');
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '4,50'); await p.fill('#sheet [name=date]', '2026-12-20'); await save(p);
      await p.click('nav [data-go=plan]'); await p.click('[data-act=rule][data-kind=income]'); await p.fill('#sheet [name=name]', 'Контракт'); await p.fill('#sheet [name=amount]', '500'); await p.fill('#sheet [name=start]', '2026-12-22'); await save(p);
      const upload = async (text) => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); await p.click('#sheet [data-new=csv]'); await p.setInputFiles('#sheet [name=file]', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from(text) }); await p.click('#sheet [type=submit]'); };
      await upload('просто текст'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), /Не нашёл/); await shutAll(p);
      const csv = 'Fecha;Concepto;Importe;Saldo\n19/12/2026;Café;-4,50;995,50\n20/12/2026;<b>Tienda</b>;-1.200,00;0\n21/12/2026;Comisión;-3,25;0\n23/12/2026;Cliente;500,00;0\n';
      await upload(csv); const list = p.locator('#sheet [data-list] li'); await list.nth(3).waitFor();
      assert.match(await list.nth(0).innerText(), /уже внесено/); assert.match(await list.nth(1).innerText(), /<b>Tienda<\/b>[\s\S]*−1\s200 USD/); assert.match(await list.nth(3).innerText(), /По плану: Контракт/);
      assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 3 из 4. Комиссии: 3,25 USD/); assert.match(await p.locator('[data-balance]').innerText(), /Сейчас 995,5 USD, после загрузки будет 995,5 USD/);
      await p.selectOption('#sheet [name=balance]', 'move'); assert.match(await p.locator('[data-balance]').innerText(), /будет 292,25 USD/); await p.selectOption('#sheet [name=balance]', 'keep');
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth; }), 'выписка@320'); await p.setViewportSize({ width: 390, height: 844 });
      await shot(p, `28-import-${k}`); await p.click('#sheet summary'); await shot(p, `29-columns-${k}`);
      // другой столбец суммы пересчитывает строки
      await p.selectOption('#sheet [name=amount]', { label: 'Saldo' }); assert.match(await p.locator('[data-sum]').innerText(), /Не прочитаны 3 строки/); await p.selectOption('#sheet [name=amount]', { label: 'Importe' });
      await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-doc]').waitFor(); await shutAll(p);
      const bal = () => p.locator('main [data-act=account]', { hasText: 'Один' }).innerText(); assert.match(await bal(), /995,5/);
      assert.equal(await p.locator('.due em', { hasText: 'опаздывает' }).count(), 0); // доход из плана подтверждён выпиской
      await upload(csv); await list.nth(3).waitFor(); assert.match(await S(p).innerText(), /уже загружали/); assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 0 из 4/); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /хотя бы одну/); await shutAll(p);
      await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); await p.click('#sheet [data-doc]'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /Удалятся и 3 операции/); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-new=csv]').waitFor(); await shutAll(p);
      assert.match(await bal(), /995,5/); await p.click('nav [data-go=ops]'); assert.doesNotMatch(await main(p), /Tienda/);
    }
  },
  'правки агента: просмотр, принятие, отмена': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000');
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '4,50'); await p.fill('#sheet [name=note]', 'Кофе'); await save(p);
      const openAgent = async () => { await p.click('[data-act=settings]'); await p.click('#sheet [data-x=agent]'); };
      const send = async (changes) => { await openAgent(); await p.fill('#sheet [name=text]', JSON.stringify({ format: 'priliv-changes', v: 1, title: 'Тарифы <b>', by: 'Агент', changes })); await p.click('#sheet [type=submit]'); };
      await openAgent(); await p.fill('#sheet [name=text]', 'привет'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), /не удалось прочитать/); await shutAll(p);
      const account = await p.locator('main [data-act=account]', { hasText: 'Один' }).getAttribute('data-id'); await p.click('nav [data-go=ops]'); const tx = await p.locator('main [data-act=tx]').getAttribute('data-id'); await p.click('nav [data-go=home]');
      const changes = [{ type: 'service', id: 'new-1', set: { name: 'Банк <i>', kind: 'bank', country: 'AR' } }, { id: account, set: { serviceId: 'new-1', access: 'limited' } }, { id: tx, set: { amount: 6.125 } }, { id: account, remove: true }, { id: tx, set: { summa: 1 } }];
      await send(changes); const rows = p.locator('#sheet .rows li'); await rows.nth(4).waitFor();
      assert.match(await rows.nth(1).innerText(), /Изменить: Счёт «Один»[\s\S]*Сервис: пусто → Банк <i>[\s\S]*Доступ: пусто → Ограничен/); assert.match(await rows.nth(2).innerText(), /Сумма: 4,5 → 6,125/); assert.match(await rows.nth(4).innerText(), /Неизвестное поле «summa»/);
      assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 3 из 5\. С ошибками: 2/); await shot(p, `30-changes-${k}`);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth; }), 'правки@320'); await p.setViewportSize({ width: 390, height: 844 });
      // счёт ссылается на новый сервис: по отдельности принять нельзя, ничего не записано
      await rows.nth(0).locator('input').uncheck(); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), /Сервис: такой записи нет/); await rows.nth(0).locator('input').check();
      await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-log]').waitFor(); await shutAll(p);
      const bal = () => p.locator('main [data-act=account]', { hasText: 'Один' }).innerText(); assert.match(await bal(), /993,8[78]/);
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); assert.match(await bal(), /993,8[78]/);
      await openAgent(); await shot(p, `31-log-${k}`);
      const [file] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-give=file]')]); const given = JSON.parse(fs.readFileSync(await file.path(), 'utf8')); assert.equal(file.suggestedFilename(), 'priliv-agent-2026-12-26.json'); assert.equal(given.items.find((i) => i.id === tx).amount, 6.125); assert.ok(!given.items.some((i) => i.type === 'log')); await p.click('#sheet [data-log]'); assert.match(await p.locator('#sheet .rows').innerText(), /Изменено: Операция «Кофе»/); await shot(p, `32-undo-${k}`);
      await p.click('#sheet [data-undo]'); await p.click('#sheet [data-undo]'); await p.locator('#sheet [data-log]').waitFor(); assert.match(await p.locator('#sheet [data-log]').innerText(), /отменено/); await p.click('#sheet [data-log]'); assert.equal(await p.locator('#sheet [data-undo]').count(), 0); await shutAll(p);
      assert.match(await bal(), /995,5/);
    }
  },
  'подсказки при вводе: как раньше, категория по заметке, сумма и комиссия перевода': async () => {
    const items = [{ id: 'a', type: 'account', name: 'Один', currency: 'USD', opening: 5000 }, { id: 'b', type: 'account', name: 'Два', currency: 'USD', opening: 5000 }, { id: 'c', type: 'account', name: 'Три', currency: 'USD', opening: 0 },
      { id: 'm', type: 'term', kind: 'transfer', accountId: 'b', value: 2, unit: 'pct', min: 5, currency: 'USD', text: 'Исходящий', confirmed: true },
      ...[1, 2].map((n) => ({ id: `e${n}`, type: 'tx', kind: 'expense', date: `2026-12-2${n}`, accountId: 'b', amount: 3, category: 'Транспорт', note: 'Метро <b>' })),
      { id: 't1', type: 'tx', kind: 'transfer', date: '2026-12-20', accountId: 'a', toAccountId: 'b', amount: 100, toAmount: 98, route: 'P2P', loss: 2 },
      { id: 't2', type: 'tx', kind: 'transfer', date: '2026-12-21', accountId: 'a', toAccountId: 'c', amount: 100, toAmount: 100, route: 'SWIFT', loss: (1 - 100 / 101) * 100, fee: 1 }];
    for (const k of ['light', 'dark']) {
      const p = await fresh({ colorScheme: k }); await restore(p, items);
      const type = (n, v) => p.fill(`#sheet [name=${n}]`, v); const val = (n) => p.inputValue(`#sheet [name=${n}]`); const on = (n) => p.locator(`#sheet [name=${n}]:checked + span`).innerText();
      await p.click('[data-act=add]'); await type('amount', '7'); assert.equal(await p.locator('#sheet [data-like]').innerText(), 'Метро <b>'); await shot(p, `50-usual-${k}`);
      await pick(p, 'accountId', 'Один'); await type('note', 'метро <b>'); assert.equal(await on('category'), 'Транспорт'); await type('note', 'другое'); assert.equal(await p.locator('#sheet [name=category]:checked').count(), 0);
      await pick(p, 'category', 'Еда'); await type('note', 'Метро <b>'); assert.equal(await on('category'), 'Еда'); // свой выбор не меняем
      await p.click('#sheet [data-like]'); assert.equal(await on('category'), 'Транспорт'); assert.equal(await on('accountId'), 'Два'); await save(p);
      await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Перевод' }).click(); assert.ok(!(await p.locator('#sheet [data-usual]').isVisible()));
      await type('amount', '200'); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Три'); assert.equal(await on('route'), 'SWIFT'); await pick(p, 'toAccountId', 'Два'); assert.equal(await on('route'), 'P2P');
      assert.match(await p.locator('#sheet [data-tariff]').innerText(), /терялось около 2%/); await p.locator('#sheet [data-got]').click(); assert.equal(await val('toAmount'), '196');
      await type('amount', '300'); assert.equal(await val('toAmount'), '294'); await type('toAmount', '290'); await type('amount', '400'); assert.equal(await val('toAmount'), '290');
      await pick(p, 'toAccountId', 'Три'); await pick(p, 'route', 'SWIFT'); await p.locator('#sheet [data-fee]').click(); assert.equal(await val('fee'), '1'); await type('fee', '');
      // комиссия по условиям счёта: 2 %, не меньше 5 USD
      await pick(p, 'accountId', 'Два'); await type('toAmount', ''); await type('amount', '100'); assert.match(await p.locator('#sheet [data-fee]').innerText(), /комиссию 5 USD[\s\S]*Исходящий/);
      await p.locator('#sheet [data-hints]').scrollIntoViewIfNeeded(); await narrow(p, `51-hints-${k}`); await p.click('#sheet [data-fee]'); assert.equal(await val('fee'), '5'); await save(p);
      const last = Object.values(await savedItems(p)).sort((x, y) => y.updatedAt - x.updatedAt)[0]; assert.equal(last.fee, 5); assert.equal(last.feeCurrency, undefined);
    }
  },
  'чат с агентом: уходит только нужное, видно что, переписка не сохраняется': async () => {
    for (const k of ['light', 'dark']) {
      const p = await fresh({ colorScheme: k }); await acc(p, 'Счёт <b>', '1234'); await acc(p, 'Другой', '50'); gemini.asked = [];
      assert.equal(await p.locator('[data-act=chat]').count(), 0); await p.click('.gear'); await p.click('#sheet [data-x=chat]'); await giveKey(p, 'gemini', 'g-key');
      await p.locator('#sheet [name=question]').waitFor(); await p.click('#sheet [data-examples] button'); assert.match(await p.inputValue('#sheet [name=question]'), /три месяца/); await narrow(p, `52-chat-${k}`); assert.ok(await p.locator('#sheet [data-examples]').evaluate((b) => b.scrollWidth <= b.clientWidth));
      gemini.steps = [[{ type: 'thought', signature: 's' }, { type: 'function_call', id: 'c', name: 'accounts', arguments: {} }], [{ type: 'model_output', content: [{ type: 'text', text: 'На счёте <i>1234 USD</i>.\nВсего 1284 USD.' }] }]];
      await p.fill('#sheet [name=question]', 'Сколько <u>денег</u>?'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .talk').waitFor();
      assert.match(await p.locator('#sheet .talk').innerText(), /Сколько <u>денег<\/u>\?[\s\S]*<i>1234 USD<\/i>[\s\S]*Ушло в Google: Счета и остатки/); await p.click('#sheet .talk summary'); assert.match(await p.locator('#sheet .talk pre').innerText(), /Счёт <b>/); await narrow(p, `53-answer-${k}`);
      const [one, two] = gemini.asked; assert.ok(!JSON.stringify(one).includes('Счёт <b>')); assert.ok(!JSON.stringify(one).includes('1234')); assert.match(JSON.stringify(two.input.at(-1)), /1234/); assert.ok(!JSON.stringify(gemini.asked).includes('g-key'));
      await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Напиши вопрос/);
      await shutAll(p); await p.click('main [data-act=chat]'); assert.equal(await p.locator('#sheet .talk').count(), 0);
      const before = gemini.asked.length; let go; gemini.wait = new Promise((r) => { go = r; }); gemini.steps = [[{ type: 'function_call', id: 'c', name: 'accounts', arguments: {} }]];
      await p.fill('#sheet [name=question]', 'Сколько?'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .busy', { hasText: 'Gemini думает' }).waitFor();
      // пока агент думает, экран закрыт; «Отменить» возвращает к вопросу, и остатки не уходят
      assert.ok(await p.locator('#sheet header').evaluate((n) => n.inert)); await p.keyboard.press('Escape'); assert.ok(await p.locator('#sheet .busy').isVisible()); await narrow(p, `54-busy-${k}`);
      await p.click('#sheet [data-stop]'); await p.locator('#sheet .busy').waitFor({ state: 'detached' }); assert.equal(await p.inputValue('#sheet [name=question]'), 'Сколько?'); assert.ok(await p.locator('#sheet .err').isHidden()); assert.ok(!(await p.locator('#sheet header').evaluate((n) => n.inert))); go(); gemini.wait = null;
      await p.getByText('В Google уже ушло: вопрос').waitFor(); assert.equal(gemini.asked.length, before + 1);
    }
  },
  'Gemini: ключ, тарифы из PDF, выписка с фото': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000'); gemini.asked = [];
      const papers = async () => { await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); };
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor();
      const err = async (re) => { await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), re); };
      const read = async (name, mimeType, kind) => { await p.click('#sheet [data-new=read]'); await title('PDF или фото'); if (kind) await p.locator('#sheet .seg span', { hasText: kind }).click(); await p.setInputFiles('#sheet [name=file]', { name, mimeType, buffer: Buffer.from('файл') }); };
      const go = () => p.click('#sheet [type=submit]');
      // без ключа сначала просим ключ; неверный ключ виден сразу при чтении
      await papers(); await p.click('#sheet [data-new=read]'); await title('Ключ агента'); await narrow(p, `33-key-${k}`); await giveKey(p, 'gemini', 'bad'); await title('PDF или фото');
      await p.setInputFiles('#sheet [name=file]', { name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('файл') }); await shot(p, `34-read-${k}`); await go(); await err(/не принял ключ/); await shutAll(p);
      await p.click('[data-act=settings]'); await p.click('#sheet [data-x=ai]'); await giveKey(p, 'gemini', 'g-key'); await title('Настройки'); assert.equal(await p.locator('#sheet [data-x=ai]').innerText(), 'Агент: Gemini'); await shutAll(p); await p.reload(); await p.locator('.now').waitFor();
      gemini.answer = { name: 'Тарифы <b>', date: '2026-11-01', terms: [{ kind: 'transfer', value: 1.125, unit: 'pct', min: 10, max: null, currency: 'USD', text: 'SWIFT', page: 3, quote: '1,125 %' }, { kind: 'upkeep', value: 5, unit: 'sum', min: null, max: null, currency: null, text: null, page: 1, quote: '5 в месяц' }] };
      await papers(); await read('a.pdf', 'application/pdf'); await go(); await title('Проверь правки'); assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 2 из 3/); assert.match(await S(p).innerText(), /Валюта: не заполнено/); await shot(p, `35-terms-${k}`);
      await go(); await p.locator('#sheet [data-term]').waitFor(); assert.match(await p.locator('#sheet [data-term]').innerText(), /1,125%, не меньше 10 USD/); assert.match(await p.locator('#sheet [data-term]').innerText(), /не проверено/); assert.match(await p.locator('#sheet [data-doc]').innerText(), /Тарифы <b>/);
      await p.click('#sheet [data-doc]'); await p.locator('#sheet [data-file]', { hasText: 'a.pdf' }).waitFor(); await p.click('#sheet [data-close]'); // исходник остался при документе
      gemini.answer = { opening: 1000, closing: 1100, rows: [{ date: '2026-12-10', text: 'Tienda', amount: -1500, currency: 'USD' }, { date: '2026-12-11', text: 'Cliente', amount: 1500.5, currency: 'USD' }] };
      await read('a.jpg', 'image/jpeg', 'Выписка'); await go(); await title('Проверь строки'); assert.match(await S(p).innerText(), /не сходятся с остатками выписки на 99,5/); assert.match(await p.locator('#sheet [data-list]').innerText(), /−1\s500 USD[\s\S]*\+1\s500,5 USD/); await shot(p, `36-photo-${k}`);
      await go(); await p.locator('#sheet [data-doc]').nth(1).waitFor(); await shutAll(p);
      const [pdf, jpg] = gemini.asked; assert.equal(gemini.asked.length, 2); assert.equal(pdf.input[0].type, 'document'); assert.equal(jpg.input[0].type, 'image'); assert.ok(!JSON.stringify(gemini.asked).includes('Один')); // кроме файла ничего не уходит
      // тариф по ссылке: заполняет форму, сохраняет владелец
      await p.click('.gear'); await p.click('#sheet [data-x=tariffs]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Обмен'); assert.match(await p.locator('#sheet [data-hint]').innerText(), /^Gemini откроет страницу/); await p.fill('#sheet [name=source]', 'сайт банка'); await p.click('#sheet [data-fill]'); await err(/Вставь в «Источник» ссылку/);
      gemini.answer = { found: true, feePct: 0.125, feeFixed: 2, feeCurrency: 'USD', markupPct: null, min: 10, max: null, daysMin: null, daysMax: null, quote: 'Fee <i>0.125% + 2 USD</i>' };
      await p.fill('#sheet [name=source]', 'https://example.com/fees'); await p.click('#sheet [data-fill]'); await p.locator('#sheet [data-hint]', { hasText: 'Заполнено' }).waitFor(); assert.match(await p.locator('#sheet [data-hint]').innerText(), /<i>0\.125% \+ 2 USD<\/i>/);
      assert.deepEqual([await p.inputValue('#sheet [name=feePct]'), await p.inputValue('#sheet [name=feeFixed]'), await p.inputValue('#sheet [name=min]'), await p.inputValue('#sheet [name=markupPct]')], ['0,125', '2', '10', '']);
      await p.locator('#sheet [data-hint]').scrollIntoViewIfNeeded(); await shot(p, `41-fill-${k}`); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet [data-id]').innerText(), /0,125% \+ 2 USD/); await shutAll(p);
      assert.deepEqual(gemini.asked.pop().tools, [{ type: 'url_context' }]);
      const leak = await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('priliv'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('ai'); q.onsuccess = () => { r.result.close(); ok(JSON.stringify(q.result)); }; }; })); assert.ok(leak && !leak.includes('g-key'));
    }
  },
  'Claude: ключ, документ, чат, возврат на Gemini': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000'); claude.asked = []; gemini.asked = [];
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const go = () => p.click('#sheet [type=submit]');
      const stored = () => p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('priliv'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('ai'); q.onsuccess = () => { r.result.close(); ok(JSON.stringify(q.result)); }; }; }));
      const settings = async () => { await p.click('.gear'); await p.click('#sheet [data-x=ai]'); await title('Ключ агента'); };
      const papers = async () => { await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); await p.click('#sheet [data-new=read]'); await title('PDF или фото'); await p.setInputFiles('#sheet [name=file]', { name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('файл') }); };
      // Claude предлагается первым, неверный ключ виден при чтении
      await settings(); assert.ok(await p.locator('#sheet [name=key_claude]').isVisible()); assert.ok(!(await p.locator('#sheet [name=key_gemini]').isVisible())); await narrow(p, `60-claude-key-${k}`);
      await giveKey(p, 'claude', 'bad'); await title('Настройки'); assert.equal(await p.locator('#sheet [data-x=ai]').innerText(), 'Агент: Claude'); await shutAll(p);
      await papers(); assert.match(await S(p).innerText(), /уйдёт в Anthropic, модели Claude/); await go(); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), /Claude не принял ключ/); await shutAll(p);
      await settings(); await giveKey(p, 'claude', 'c-key'); await title('Настройки'); await shutAll(p); await p.reload(); await p.locator('.now').waitFor();
      claude.replies = [[[{ type: 'text', text: JSON.stringify({ name: 'Тарифы', date: '2026-11-01', terms: [{ kind: 'transfer', value: 1.125, unit: 'pct', min: 10, max: null, currency: 'USD', text: 'SWIFT', from: null, to: null, page: 3, quote: '1,125 %' }], notes: [] }) }]]];
      await papers(); await go(); await title('Проверь правки'); assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 2 из 2/); assert.match(await S(p).innerText(), /По смыслу сравнит Claude: в Anthropic уйдут/); await go(); await p.locator('#sheet [data-term]').waitFor(); await shutAll(p);
      assert.equal(claude.asked[0].messages[0].content[0].type, 'document'); assert.ok(!JSON.stringify(claude.asked).includes('Один'));
      claude.asked = []; claude.replies = [[[{ type: 'tool_use', id: 't', name: 'accounts', input: {} }], 'tool_use'], [[{ type: 'text', text: 'Всего 1000 USD.' }]]];
      await p.click('main [data-act=chat]'); await p.fill('#sheet [name=question]', 'Сколько?'); await go(); await p.locator('#sheet .talk').waitFor(); assert.match(await p.locator('#sheet .talk').innerText(), /Всего 1000 USD[\s\S]*Ушло в Anthropic: Счета и остатки/); assert.ok(!JSON.stringify(claude.asked[0]).includes('1000')); assert.match(JSON.stringify(claude.asked[1].messages.at(-1)), /1000/); await narrow(p, `61-claude-chat-${k}`); await shutAll(p);
      // запасной сервис: оба ключа хранятся, после удаления одного отвечает другой
      await settings(); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-del]').innerText(), 'Точно удалить ключ?'); await giveKey(p, 'gemini', 'g-key'); await title('Настройки'); assert.equal(await p.locator('#sheet [data-x=ai]').innerText(), 'Агент: Gemini');
      await p.click('#sheet [data-x=ai]'); await title('Ключ агента'); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-del]').innerText(), 'Точно удалить? Отвечать будет Claude'); await p.locator('#sheet .seg span', { hasText: 'Claude' }).click(); assert.equal(await p.locator('#sheet [data-del]').innerText(), 'Удалить'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]');
      await p.getByText('Ключ Claude удалён. Отвечает Gemini').waitFor(); await title('Настройки'); assert.equal(await p.locator('#sheet [data-x=ai]').innerText(), 'Агент: Gemini'); await shutAll(p);
      assert.equal(gemini.asked.length, 0); const leak = await stored(); assert.ok(leak && !leak.includes('g-key') && !leak.includes('c-key'));
    }
  },
  'разовая операция из чека или снимка': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Личный счёт', '1000'); claude.asked = [];
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const go = () => p.click('#sheet [type=submit]'); const val = (n) => p.inputValue(`#sheet [name=${n}]`);
      const kind = (t) => p.locator('#sheet .seg span', { hasText: t }).click(); const png = { name: 'чек.png', mimeType: 'image/png', buffer: Buffer.from('снимок') };
      const reply = (plan, more) => { claude.replies = [[[{ type: 'text', text: JSON.stringify({ name: 'Чек', date: null, terms: [], notes: [], plan: { name: null, amount: null, currency: null, date: null, quote: null, ...plan }, ...more }) }]]]; };
      await p.click('[data-act=add]'); await kind('Расход');
      // чек читается, поля заполняются, вид записи остаётся выбором владельца
      await p.click('#sheet [data-ask=doc]'); await title('Ключ агента'); await giveKey(p, 'claude', 'c-key'); await title('Из документа'); await p.setInputFiles('#sheet [name=file]', png);
      reply({ name: 'Чайник <b>', amount: 40, currency: 'USD', date: '2026-12-20', quote: 'Total 40.00' }, { terms: [{ kind: 'deadline', value: 30, unit: 'days', min: null, max: null, currency: null, text: 'Возврат товара', warn: null, from: null, to: null, page: 1, quote: 'Returns within 30 days' }] });
      await go(); await title('Новая операция'); assert.deepEqual([await val('note'), await val('amount'), await val('date')], ['Чайник <b>', '40', '2026-12-20']); await narrow(p, `80-receipt-filled-${k}`);
      assert.ok(!JSON.stringify(claude.asked).includes('Личный'));
      await go(); await title('Проверь правки'); await go(); await S(p).waitFor({ state: 'hidden' }); assert.match(await main(p), /960/);
      let items = Object.values(await savedItems(p)).filter((i) => !i.deleted); const tx = items.find((i) => i.type === 'tx'); assert.deepEqual([tx.amount, tx.date, tx.note], [40, '2026-12-20', 'Чайник <b>']);
      assert.deepEqual(items.filter((i) => i.txId === tx.id).map((i) => i.type).sort(), ['doc', 'term']); assert.equal(items.filter((i) => i.type === 'file').length, 1);
      // в базе знаний — группа с названием операции, документы открываются и из самой операции
      await p.click('.book'); assert.match(await p.locator('#sheet [data-group]').innerText(), /^Чайник <b>[\s\S]*20 дек 2026/); await narrow(p, `81-receipt-knowledge-${k}`); await shutAll(p);
      await p.click('nav [data-go=ops]'); await p.locator('main [data-act=tx]').first().click(); await p.click('#sheet [data-papers]'); await title('Чайник'); assert.equal(await p.locator('#sheet [data-new=web], #sheet [data-new=read], #sheet [data-new=csv]').count(), 0); await narrow(p, `82-receipt-papers-${k}`);
      await p.click('#sheet [data-term]'); await title('Условие'); await go(); await title('Чайник'); await p.click('#sheet [data-new=doc]'); await title('Новый документ'); await p.fill('#sheet [name=name]', 'Гарантия'); await p.fill('#sheet [name=date]', '2026-12-20'); await go(); await title('Чайник'); assert.equal(await p.locator('#sheet [data-doc]').count(), 2); await p.click('#sheet [data-close]');
      // удаление операции уносит документы
      await title('Операция'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /её документы/); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' });
      items = Object.values(await savedItems(p)).filter((i) => !i.deleted); assert.ok(!items.some((i) => ['doc', 'term', 'file', 'tx'].includes(i.type)));
      // доход в другой валюте: сумма сама не ставится, по курсу берётся кнопкой; без условий сохраняется сам документ
      await p.click('nav [data-go=home]'); await p.click('[data-act=add]'); await kind('Доход'); await p.click('#sheet [data-ask=doc]'); await title('Из документа'); await p.setInputFiles('#sheet [name=file]', png);
      reply({ name: 'Проект', amount: 93.4, currency: 'EUR', date: '2026-12-22', quote: '93.40' }); await go(); await title('Новая операция'); assert.equal(await val('amount'), ''); assert.match(await S(p).innerText(), /93,4 EUR, а счёт в другой валюте/); await narrow(p, `83-receipt-rate-${k}`);
      await p.click('#sheet [data-take]'); assert.equal(await val('amount'), '100'); await go(); await title('Проверь правки'); await go(); await S(p).waitFor({ state: 'hidden' });
      items = Object.values(await savedItems(p)).filter((i) => !i.deleted); assert.deepEqual([items.find((i) => i.type === 'tx').kind, items.filter((i) => i.txId).map((i) => i.type)], ['income', ['doc']]);
      // счёт сменили — сумма из чека не остаётся числом в чужой валюте, а при возврате встаёт снова
      await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', 'Евро'); await p.selectOption('#sheet [name=currency]', 'EUR'); await p.fill('#sheet [name=balance]', '10'); await save(p);
      await p.click('[data-act=add]'); await kind('Расход'); await pick(p, 'accountId', 'Личный счёт'); await p.click('#sheet [data-ask=doc]'); await title('Из документа'); await p.setInputFiles('#sheet [name=file]', png);
      reply({ name: 'Книга', amount: 20, currency: 'USD' }); await go(); await title('Новая операция'); assert.equal(await val('amount'), '20'); await pick(p, 'accountId', 'Евро'); assert.equal(await val('amount'), ''); assert.match(await S(p).innerText(), /20 USD, а счёт в другой валюте/);
      await pick(p, 'accountId', 'Личный счёт'); assert.equal(await val('amount'), '20'); await p.fill('#sheet [name=amount]', '21'); await pick(p, 'accountId', 'Евро'); assert.equal(await val('amount'), '21'); await shutAll(p);
      // с повтором документ относится к записи плана
      await p.click('[data-act=add]'); await kind('Расход'); await p.click('#sheet [data-ask=doc]'); await title('Из документа'); await p.setInputFiles('#sheet [name=file]', png);
      reply({ name: 'Связь', amount: 10, currency: 'USD' }); await go(); await title('Новая операция'); await p.selectOption('#sheet [name=repeat]', 'month1'); await go(); await title('Проверь правки'); await go(); await S(p).waitFor({ state: 'hidden' });
      items = Object.values(await savedItems(p)).filter((i) => !i.deleted); assert.equal(items.filter((i) => i.type === 'doc' && i.ruleId).length, 1);
    }
  },
  'обмен со снимка: перевод, счета и курс сделки': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Личный счёт', '1000'); claude.asked = [];
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const go = () => p.click('#sheet [type=submit]'); const val = (n) => p.inputValue(`#sheet [name=${n}]`);
      const at = (n) => p.locator(`#sheet [name=${n}]:checked`).evaluate((e) => e.closest('label').innerText);
      const kind = (t) => p.locator('#sheet .seg span', { hasText: t }).click();
      const more = async (name, currency, balance) => { await p.locator('main [data-act=account]').last().click(); await p.fill('#sheet [name=name]', name); await p.selectOption('#sheet [name=currency]', currency); await p.fill('#sheet [name=balance]', balance); await save(p); };
      await more('Example биржа', 'USDT', '1000'); await more('Super Pago', 'ARS', '0');
      const plan = { sent: 250, sentCurrency: 'USDT', got: 400000, gotCurrency: 'ARS', rate: 1600, fee: null, feeCurrency: null, date: '2026-12-20', from: 'Example', to: 'Superpago', way: 'P2P', quote: 'Sold 250 USDT' };
      const read = async (what) => { await p.click('#sheet [data-ask=doc]'); if (!claude.asked.length) { await title('Ключ агента'); await giveKey(p, 'claude', 'c-key'); } await title('Из документа'); await p.setInputFiles('#sheet [name=file]', { name: 'обмен.png', mimeType: 'image/png', buffer: Buffer.from('снимок') }); claude.replies = [[[{ type: 'text', text: JSON.stringify({ name: 'Обмен', date: null, terms: [], notes: [], plan: what }) }]]]; await go(); await title('Новая операция'); };
      await p.click('[data-act=add]'); await kind('Перевод'); await read(plan);
      assert.deepEqual([await at('accountId'), await at('toAccountId'), await at('route')].map((x) => x.split('\n')[0].trim()), ['Example биржа', 'Super Pago', 'P2P']); assert.deepEqual([await val('amount'), (await val('toAmount')).replace(/\s/g, ' '), await val('date')], ['250', '400 000', '2026-12-20']);
      assert.equal(await val('rate'), '1600'); assert.match(await p.locator('#sheet [data-rate]').innerText(), /Курс, ARS за 1 USDT[\s\S]*По курсу приложения 1\s744 ARS за 1 USDT/); await narrow(p, `84-exchange-filled-${k}`); await p.locator('#sheet [data-rate]').scrollIntoViewIfNeeded(); await shot(p, `85-exchange-rate-${k}`);
      assert.ok(!/Super Pago|биржа|Личный/.test(JSON.stringify(claude.asked))); // свои счета агенту не уходят
      // счёт в другой валюте: сумма из снимка не остаётся на нём, при возврате встаёт снова
      await pick(p, 'toAccountId', 'Личный счёт'); assert.equal(await val('toAmount'), ''); await pick(p, 'toAccountId', 'Super Pago'); assert.equal((await val('toAmount')).replace(/\s/g, ' '), '400 000');
      await go(); await title('Проверь правки'); await go(); await S(p).waitFor({ state: 'hidden' });
      const items = Object.values(await savedItems(p)).filter((i) => !i.deleted); const tx = items.find((i) => i.type === 'tx'); assert.deepEqual([tx.kind, tx.amount, tx.toAmount, tx.route, tx.date], ['transfer', 250, 400000, 'P2P', '2026-12-20']); assert.ok(tx.loss > 0); assert.equal(items.filter((i) => i.type === 'doc' && i.txId === tx.id).length, 1);
      await p.click('nav [data-go=ops]'); assert.match(await main(p), /P2P, курс 1\s600 ARS за 1 USDT, потери/); await shot(p, `86-exchange-list-${k}`);
      // выбранный руками счёт не меняется, предложенный берётся кнопкой вместе с суммой
      await p.click('nav [data-go=home]'); await p.click('[data-act=add]'); await kind('Перевод'); await pick(p, 'accountId', 'Super Pago'); await pick(p, 'accountId', 'Личный счёт'); await read(plan); assert.equal(await val('amount'), ''); await p.click('#sheet [data-take]'); assert.match(await at('accountId'), /Example биржа/); assert.equal(await val('amount'), '250'); await shutAll(p);
      // курс руками: «Пришло» считается по нему и следит за суммой, при другой паре валют курс стирается
      const got = async () => (await val('toAmount')).replace(/\s/g, ' ');
      await p.click('[data-act=add]'); await kind('Перевод'); await pick(p, 'accountId', 'Example биржа'); await pick(p, 'toAccountId', 'Super Pago'); await p.fill('#sheet [name=rate]', '1700,5'); assert.equal(await got(), '');
      await p.fill('#sheet [name=amount]', '10'); assert.equal(await got(), '17 005'); await p.fill('#sheet [name=amount]', '100'); assert.deepEqual([await got(), await val('rate')], ['170 050', '1700,5']); await narrow(p, `87-rate-typed-${k}`);
      await p.fill('#sheet [name=toAmount]', '160000'); assert.equal(await val('rate'), '1600'); await p.fill('#sheet [name=rate]', '1650'); assert.equal(await got(), '165 000'); await p.fill('#sheet [name=rate]', ''); assert.equal(await got(), ''); await p.fill('#sheet [name=rate]', '1650');
      await pick(p, 'accountId', 'Super Pago'); await pick(p, 'toAccountId', 'Example биржа'); assert.deepEqual([await got(), await val('rate')], ['', '']); await p.fill('#sheet [name=amount]', '165000'); await p.fill('#sheet [name=rate]', '1650'); assert.equal(await got(), '100');
      await pick(p, 'toAccountId', 'Личный счёт'); await pick(p, 'accountId', 'Example биржа'); await p.fill('#sheet [name=rate]', '0,98'); await p.fill('#sheet [name=amount]', '100'); assert.equal(await got(), '98'); await save(p); assert.match(Object.values(await savedItems(p)).filter((i) => i.type === 'tx').map((i) => i.toAmount).join(), /98/);
      // будущий перевод: вписанный курс ждёт в плане и подставляется при оплате
      await p.click('[data-act=add]'); await kind('Перевод'); await pick(p, 'accountId', 'Example биржа'); await pick(p, 'toAccountId', 'Super Pago'); await p.fill('#sheet [name=amount]', '10'); await p.fill('#sheet [name=rate]', '1650'); assert.equal(await got(), '16 500');
      await p.fill('#sheet [name=note]', 'Обмен заранее'); await p.fill('#sheet [name=date]', '2027-01-03'); assert.equal(await p.locator('#sheet [type=submit]').innerText(), 'Запланировать'); await save(p);
      await p.click('nav [data-go=home]'); await p.locator('main .due', { hasText: 'Обмен заранее' }).locator('.tick-btn').click(); assert.deepEqual([await got(), await val('rate')], ['16 500', '1650']); await shutAll(p);
      // обмен прочитали как доход: сумма не ставится, есть подсказка
      await p.click('[data-act=add]'); await kind('Доход'); await read({ name: 'Обмен', amount: 400000, currency: 'ARS', date: null, exchange: true, quote: null }); assert.equal(await val('amount'), ''); assert.match(await S(p).innerText(), /Похоже на обмен/); await shutAll(p);
    }
  },
  'условия в форме: документ, проверка в интернете, важное': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Личный счёт', '1000'); claude.asked = []; gemini.asked = [];
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const go = () => p.click('#sheet [type=submit]'); const val = (n) => p.inputValue(`#sheet [name=${n}]`);
      const say = (x) => ({ type: 'text', text: JSON.stringify(x) });
      const term = (x) => ({ kind: 'other', value: null, unit: null, min: null, max: null, currency: null, text: 'Продление', warn: null, from: null, to: null, ...x });
      const plan = { name: 'Музыка <b>', amount: 11.99, currency: 'USD', freq: 'month', interval: 12, start: '2026-01-15', end: null, site: 'music.example', quote: 'USD 11.99 per year' };
      const sub = async () => { await p.click('nav [data-go=plan]'); await p.locator('main [data-act=subscription]').first().click(); await title('Новая подписка'); };
      // документ: ключ спрашивается по дороге, пустые поля заполняются, введённая сумма остаётся
      await sub(); await p.fill('#sheet [name=amount]', '10'); await p.click('#sheet [data-ask=doc]'); await title('Ключ агента'); await giveKey(p, 'claude', 'c-key'); await title('Из документа');
      await p.setInputFiles('#sheet [name=file]', { name: 'terms.pdf', mimeType: 'application/pdf', buffer: Buffer.from('файл') });
      // снимок из буфера и брошенный файл попадают в то же поле; чужой вид файла отклонён, брошенный мимо листа ничего не открывает
      const give = (type, files, text, on = '#sheet') => p.evaluate(([type, files, text, on]) => {
        const data = new DataTransfer(); for (const [name, mime] of files) data.items.add(new File(['x'], name, { type: mime })); if (text) data.setData('text/plain', text);
        return !document.querySelector(on).dispatchEvent(new (type === 'paste' ? ClipboardEvent : DragEvent)(type, { bubbles: true, cancelable: true, [type === 'paste' ? 'clipboardData' : 'dataTransfer']: data }));
      }, [type, files, text, on]);
      const picked = () => p.locator('#sheet [name=file]').evaluate((n) => [...n.files].map((f) => f.name));
      const png = ['image.png', 'image/png'];
      assert.equal(await give('paste', [png], 'из таблицы', '#sheet [name=text]'), false); assert.deepEqual(await picked(), ['terms.pdf']);
      assert.equal(await give('paste', [png], '', '#sheet [name=text]'), true); assert.deepEqual(await picked(), ['Снимок экрана.png']);
      await give('dragover', [png]); assert.equal(await p.locator('#sheet form.drop').count(), 1); await narrow(p, `70-plan-drop-${k}`);
      assert.equal(await give('drop', [['a.xls', 'application/vnd.ms-excel']]), true); await p.locator('#sheet .err', { hasText: 'сюда не подходит' }).waitFor(); assert.equal(await p.locator('#sheet form.drop').count(), 0);
      assert.equal(await give('drop', [['terms.pdf', 'application/pdf']]), true); assert.deepEqual(await picked(), ['terms.pdf']); assert.ok(await p.locator('#sheet .err').isHidden()); await narrow(p, `70-plan-doc-${k}`);
      claude.replies = [[[say({ name: 'Условия «Музыка»', date: '2026-01-01', terms: [term({ text: 'Обычное', page: 2, quote: 'plain' }), term({ warn: 'Продлевается само, отказаться нужно за 24 часа', page: 3, quote: 'Renews automatically' })], notes: [], plan })]]];
      await go(); await title('Новая подписка'); assert.equal(await val('name'), 'Музыка <b>'); assert.equal(await val('amount'), '10'); assert.equal(await val('start'), '2027-01-15'); assert.equal(await val('freq'), 'month12'); assert.equal(await val('url'), 'https://music.example');
      assert.match(await p.locator('#sheet [data-important]').innerText(), /Важно[\s\S]*за 24 часа/); await narrow(p, `71-plan-filled-${k}`);
      await p.click('#sheet [data-take]'); assert.equal(await val('amount'), '11,99'); assert.equal(await p.locator('#sheet [data-take]').count(), 0);
      assert.ok(!JSON.stringify(claude.asked).includes('Личный'));
      // сохранение: подписка записана, условия на листе правок, важное первым, исходник при документе
      await go(); await title('Проверь правки'); assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 3 из 3\. Важных: 1/); assert.match(await p.locator('#sheet .rows li').first().innerText(), /Важно\. Продлевается само/); await narrow(p, `72-plan-review-${k}`);
      const first = p.locator('#sheet .rows li').first(); assert.doesNotMatch(await S(p).innerText(), /Renews automatically|Страница/); await first.locator('[data-more]').click(); assert.match(await first.innerText(), /Страница: 3[\s\S]*Цитата: Renews automatically/); assert.ok(await first.locator('input').isChecked()); await narrow(p, `72-plan-more-${k}`); await go(); await S(p).waitFor({ state: 'hidden' });
      const items = Object.values(await savedItems(p)); const rule = items.find((i) => i.type === 'rule'); assert.equal(rule.amount, 11.99); assert.equal(items.filter((i) => i.ruleId === rule.id).length, 3); assert.equal(items.filter((i) => i.type === 'file').length, 1);
      // в базе знаний всё это под названием подписки, после переименования — под новым
      const heading = async () => { await p.click('.book'); const t = await p.locator('#sheet [data-group] .main').first().innerText(); assert.equal(await p.locator('#sheet details.group').first().locator('[data-id]').count(), 3); if (k === 'light') await narrow(p, '77-knowledge-sub'); await shutAll(p); return t; };
      const rename = async (from, to) => { await p.locator('main [data-act=rule]', { hasText: from }).click(); await p.fill('#sheet [name=name]', to); await go(); await S(p).waitFor({ state: 'hidden' }); };
      // общий разбор документа тоже умеет отнести его к записи плана
      await p.click('.book'); await p.click('#sheet [data-agent]'); await p.click('#sheet [data-read]'); await title('Документ'); assert.ok((await p.locator('#sheet [name=place] option').allInnerTexts()).includes('Расход: Музыка <b>')); await shutAll(p);
      assert.match(await heading(), /^Музыка <b>\n/); await rename('Музыка', 'Песни'); assert.match(await heading(), /^Песни\n/); await rename('Песни', 'Музыка <b>');
      // проверка в интернете той же подписки: уходит только лист, непроверенный источник отброшен, повтор найден
      claude.asked = []; const url = 'https://music.example/terms';
      claude.replies = [[[{ type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'Музыка условия' } }, { type: 'web_fetch_tool_result', tool_use_id: 'f', content: { type: 'web_fetch_result', url, content: { type: 'document', source: { type: 'text', data: 'Costs USD 14 per year. No refunds after trial.' } } } },
        say({ found: true, terms: [term({ text: 'Возврат', warn: 'После пробного срока деньги не вернут', url, quote: 'No refunds after trial' }), term({ text: 'Чужое', url: 'https://evil.example', quote: 'x' })], plan: { ...plan, amount: 14, quote: 'USD 14 per year', url } })]]];
      await p.locator('main [data-act=rule]', { hasText: 'Музыка' }).click(); assert.match(await p.locator('#sheet [data-important]').innerText(), /за 24 часа/); await shot(p, `73-plan-saved-${k}`);
      await p.click('#sheet [data-ask=web]'); await title('Проверка условий'); assert.equal(await val('site'), 'music.example'); await narrow(p, `74-web-${k}`); await go(); await title('Подписка');
      assert.equal(await val('amount'), '11,99'); assert.match(await S(p).innerText(), /на сайте 14 USD, у тебя иначе[\s\S]*Отброшено без подтверждения: 1/); await narrow(p, `75-web-found-${k}`);
      assert.ok(!/11[.,]99|Личный/.test(JSON.stringify(claude.asked))); assert.deepEqual(claude.asked[0].tools[0].allowed_domains, ['music.example']);
      await go(); await title('Проверь правки'); assert.match(await S(p).innerText(), /После пробного срока деньги не вернут/); assert.doesNotMatch(await S(p).innerText(), /Чужое|цитаты на странице нет/); await go(); await S(p).waitFor({ state: 'hidden' });
      // условия подписки списком, ссылка на страницу, правка вручную
      await p.locator('main [data-act=rule]', { hasText: 'Музыка' }).click(); await p.click('#sheet [data-papers]'); await title('Музыка'); assert.equal(await p.locator('#sheet [data-term]').count(), 3); assert.equal(await p.locator('#sheet [data-new=csv]').count(), 0); await narrow(p, `76-plan-papers-${k}`);
      await p.locator('#sheet [data-term]', { hasText: 'не вернут' }).click(); await title('Условие'); assert.equal(await p.locator('#sheet a.btn').getAttribute('href'), url); await go(); await title('Музыка'); await p.click('#sheet [data-new=term]'); await p.fill('#sheet [name=value]', '5'); await go(); await title('Музыка'); assert.equal(await p.locator('#sheet [data-term]').count(), 4); await p.click('#sheet [data-close]');
      // удаление подписки уносит условия
      await title('Подписка'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /условия с документами/); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); assert.ok(!Object.values(await savedItems(p)).some((i) => !i.deleted && ['term', 'doc', 'file', 'rule'].includes(i.type)));
      // со счёта: найденное сразу на листе правок
      claude.replies = [[[{ type: 'web_fetch_tool_result', tool_use_id: 'f', content: { type: 'web_fetch_result', url, content: { type: 'document', source: { type: 'text', data: 'Fee 2%' } } } }, say({ found: true, terms: [term({ kind: 'withdrawal', value: 2, unit: 'pct', text: 'Снятие', url, quote: 'Fee 3%' })] })]]];
      await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Личный' }).click(); await p.click('#sheet [data-papers]'); await p.click('#sheet [data-new=web]'); assert.equal(await val('name'), ''); await p.fill('#sheet [name=name]', 'Банк'); await go(); await title('Проверь правки'); assert.match(await S(p).innerText(), /такой цитаты на странице нет/); await go(); await p.locator('#sheet [data-term]').waitFor(); await shutAll(p);
      // два документа подряд: отказ от условий первого не отменяет второй, валюта из документа не сбивается выбором счёта
      await sub();
      for (const n of ['Первое', 'Второе']) { await p.click('#sheet [data-ask=doc]'); await title('Из документа'); await p.fill('#sheet [name=text]', n); claude.replies = [[[say({ name: n, date: '2026-01-01', terms: [term({ text: n, page: 1, quote: n })], notes: [], plan: { ...plan, name: 'Облако', currency: 'EUR' } })]]]; await go(); await title('Новая подписка'); }
      await pick(p, 'accountId', 'Решу при оплате'); await pick(p, 'accountId', 'Личный'); assert.equal(await val('currency'), 'EUR');
      await go(); await title('Проверь правки'); assert.match(await S(p).innerText(), /Первое/); assert.equal(await p.locator('#sheet [data-close]').innerText(), 'Пропустить'); await p.click('#sheet [data-close]');
      await p.locator('#sheet .rows', { hasText: 'Второе' }).waitFor(); await go(); await S(p).waitFor({ state: 'hidden' }); assert.deepEqual(Object.values(await savedItems(p)).filter((i) => i.type === 'term' && !i.deleted && i.ruleId).map((i) => i.text), ['Второе']);
      // Gemini искать не умеет, и приложение не притворяется
      await p.click('.gear'); await p.click('#sheet [data-x=ai]'); await giveKey(p, 'gemini', 'g-key'); await title('Настройки'); await shutAll(p); await sub(); await p.click('#sheet [data-ask=web]'); assert.match(await S(p).innerText(), /умеет только Claude/); await p.click('#sheet [data-close]'); await title('Новая подписка'); await shutAll(p); assert.equal(gemini.asked.length, 0);
    }
  },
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
    for (const p of [one, two]) { await p.click('.gear'); assert.equal(await p.inputValue('#sheet [name=rate_ARS]'), '1500'); await tab(p, 'money'); assert.match(await S(p).innerText(), /Задан вручную/); await shutAll(p); }
  },
  'разбор документа: инструкция, повторы и противоречия, сравнение по смыслу, текст через Gemini': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000'); gemini.asked = [];
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const go = () => p.click('#sheet [type=submit]');
      const openAgent = async () => { await p.click('[data-act=settings]'); await p.click('#sheet [data-x=agent]'); await title('Правки агента'); };
      const send = async (changes) => { await openAgent(); await p.fill('#sheet [name=text]', JSON.stringify({ format: 'priliv-changes', v: 1, title: 'Условия', by: 'Claude', changes })); await go(); await title('Проверь правки'); };
      const rows = p.locator('#sheet .rows > li'); const sum = () => p.locator('[data-sum]').innerText();
      const doc = (name, date) => [{ type: 'service', id: 's', set: { name: 'Биржа <i>', kind: 'exchange', country: 'AR' } }, { type: 'doc', id: 'd', set: { kind: 'terms', name, date, serviceId: 's' } }];
      const term = (value, text, more) => ({ type: 'term', set: { kind: 'withdrawal', value, unit: 'pct', text, serviceId: 's', docId: 'd', page: 7, quote: `Fee ${value}%`, ...more } });
      await send([...doc('Условия 1', '2026-01-01'), term(1, 'Вывод на карту'), term(3, 'Снятие в банкомате')]); assert.equal(await p.locator('[data-rival]').count(), 0); await go(); await p.locator('#sheet [data-log]').waitFor(); await shutAll(p);
      // новая редакция: сервис уже есть, одна комиссия другая, число одной не из цитаты
      const second = [...doc('Условия 2', '2026-12-01'), term(1.5, 'Вывод на карту'), { ...term(2, 'Вывод по реквизитам'), set: { ...term(2, 'Вывод по реквизитам').set, quote: 'Fee 5%' } }];
      await send(second); assert.match(await sum(), /Спорных: 2, без решения: 1/); assert.match(await rows.nth(2).innerText(), /Расходится\. Значение: 1 → 1,5[\s\S]*Прежняя запись/); assert.match(await rows.nth(3).innerText(), /числа 2 нет в цитате/); assert.match(await rows.nth(0).innerText(), /Такая запись уже есть/);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth; }), 'спорные@320'); await p.setViewportSize({ width: 390, height: 844 });
      await go(); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), /без решения/); await shot(p, `50-rival-${k}`);
      await rows.nth(2).locator('span', { hasText: 'Заменить прежнюю новой' }).last().click(); assert.match(await sum(), /все решены/); await go(); await p.locator('#sheet [data-log]').first().waitFor();
      const given = async () => { const [f] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-give=file]')]); return JSON.parse(fs.readFileSync(await f.path(), 'utf8')).items; };
      let items = await given(); assert.equal(items.filter((i) => i.type === 'service').length, 1); assert.deepEqual(items.filter((i) => i.type === 'term').map((t) => t.value).sort(), [1.5, 2, 3]);
      // инструкция с названиями, без остатков
      const [g] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-guide=file]')]); const text = fs.readFileSync(await g.path(), 'utf8'); assert.match(text, /Подготовка документа/); assert.match(text, /Биржа <i>/); assert.doesNotMatch(text, /1000,|"opening"/);
      await shot(p, `51-agent-${k}`); await shutAll(p);
      // по смыслу: ключ, запрос, найденная пара; уже сделанный выбор не теряется
      await p.click('[data-act=settings]'); await p.click('#sheet [data-x=ai]'); await giveKey(p, 'gemini', 'g-key'); await title('Настройки'); await shutAll(p);
      await send([second[0], { ...second[1], set: { ...second[1].set, name: 'Условия 3' } }, term(4, 'Перечисление на пластик'), { type: 'service', id: 'x', set: { name: 'Кошелёк', kind: 'wallet' } }]);
      await rows.nth(3).locator('input').uncheck(); gemini.answer = { pairs: [{ new: 2, with: 'old', n: 0, verdict: 'conflict', why: 'Обе записи о выводе на карту' }, { new: 2, with: 'old', n: 99, verdict: 'repeat', why: 'x' }] };
      await p.click('#sheet [data-ai]'); await p.getByText('Gemini сравнил новых').waitFor(); assert.match(await rows.nth(2).innerText(), /Противоречие: Обе записи о выводе на карту/); assert.equal(await rows.nth(3).locator('input').isChecked(), false);
      const asked = JSON.stringify(gemini.asked); assert.ok(!asked.includes('Один') && !asked.includes('1000')); await shot(p, `52-meaning-${k}`);
      await rows.nth(2).locator('span', { hasText: 'Оставить обе' }).last().click(); await go(); await p.locator('#sheet [data-log]').first().waitFor(); items = await given(); assert.equal(items.filter((i) => i.type === 'term').length, 4); assert.equal(items.filter((i) => i.type === 'service').length, 1);
      // текст беседы через Gemini: выдуманная цитата и пропущенное число видны
      gemini.answer = { name: 'Беседа', date: null, terms: [{ kind: 'deadline', value: 3, unit: 'days', min: null, max: null, currency: null, text: 'Зачисление перевода', from: null, to: null, page: 1, quote: 'зачисляют за 3 дня' }, { kind: 'deadline', value: 9, unit: 'days', min: null, max: null, currency: null, text: 'Возврат', from: null, to: null, page: 1, quote: 'возврат за 9 дней' }], notes: [{ name: 'Как ускорить проверку', text: 'Приложить договор сразу', page: 1, quote: 'лучше сразу приложить договор' }] };
      assert.equal(await p.locator('#sheet [data-read]').innerText(), 'Разобрать здесь через Gemini'); await p.click('#sheet [data-read]'); await title('Документ'); await p.click('#sheet [data-close]'); await title('Правки агента'); await p.click('#sheet [data-read]'); await title('Документ'); await p.fill('#sheet [name=text]', 'Поддержка сказала, что зачисляют за 3 дня.\nКомиссия 7 USD.\nЛучше сразу приложить договор.'); await shot(p, `53-read-${k}`); await go(); await title('Проверь правки');
      const all = await S(p).innerText(); assert.match(all, /такой цитаты в документе нет/); assert.match(all, /нет в записях: 1/); assert.match(all, /Как ускорить проверку/); await shot(p, `54-talk-${k}`); await go(); await p.locator('#sheet [data-log]').first().waitFor(); await shutAll(p);
    }
  },
  'предложения внешнего агента: принять, отменить, отклонить': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      // страницы прошлых сценариев ещё синхронизируются и записали бы сюда свои данные
      for (const old of browser.contexts()) await old.close();
      gh.file = null; gh.inbox = null;
      const p = await fresh(o); await acc(p, 'Один', '1000'); await p.click('.gear'); await p.click('[data-x=github]'); await p.fill('#sheet [name=owner]', 'me'); await p.fill('#sheet [name=token]', 't0k'); await save(p); await p.locator('.sync.ok').waitFor();
      assert.equal(gh.inbox, null); // пустой файл предложений не создаётся
      const env = () => JSON.parse(Buffer.from(gh.file, 'base64').toString()); const vault = await deriveVault(PW, env().salt);
      const inbox = async () => open(vault, JSON.parse(Buffer.from(gh.inbox, 'base64').toString()));
      const send = async (item) => { const s = gh.inbox ? await inbox() : emptyState(); gh.inbox = Buffer.from(JSON.stringify(await seal(vault, put(s, { ...item, type: 'offer', by: 'Claude <b>', date: '2026-12-26' })))).toString('base64'); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.locator('[data-act=offers]').waitFor(); };
      const settled = async (id) => { for (let i = 0; i < 80; i++) { const x = (await inbox()).items[id]; if (x.result) return x; await p.waitForTimeout(100); } throw new Error('отметка не дошла'); };
      const add = (title) => ({ format: 'priliv-changes', v: 1, title, changes: [{ type: 'service', id: 'n', set: { name: 'Кошелёк', kind: 'wallet' } }] });
      await send({ id: 'o1', file: add('Новый сервис') }); assert.match(await p.locator('[data-act=offers]').innerText(), /предлагает правки: 1/); await shot(p, `37-offer-${k}`);
      await p.click('[data-act=offers]'); await shot(p, `38-offers-${k}`); await p.click('#sheet [data-offer]'); await p.locator('#sheet [data-decline]').waitFor(); await shot(p, `39-offer-review-${k}`);
      await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-log]').waitFor(); assert.equal(await p.locator('#sheet [data-offer]').count(), 0); await shutAll(p); assert.equal(await p.locator('[data-act=offers]').count(), 0);
      assert.deepEqual([(await settled('o1')).result, (await settled('o1')).file], ['accepted', undefined]);
      const saved = Object.values((await open(vault, env())).items); const log = saved.find((i) => i.type === 'log'); assert.equal(log.from, 'o1'); assert.ok(saved.some((i) => i.type === 'service'));
      await send({ id: 'o2', undo: log.id }); await p.click('[data-act=offers]'); await p.click('#sheet [data-offer]'); assert.match(await S(p).innerText(), /предлагает отменить/); await shot(p, `40-offer-undo-${k}`);
      await p.click('#sheet [data-undo]'); await p.click('#sheet [data-undo]'); assert.match(await p.locator('#sheet [data-log]').innerText(), /отменено/); await shutAll(p); assert.equal((await settled('o2')).result, 'accepted');
      await send({ id: 'o3', file: add('Ещё сервис') }); await p.click('[data-act=offers]'); await p.click('#sheet [data-offer]'); await p.click('#sheet [data-decline]'); await shutAll(p); assert.equal((await settled('o3')).result, 'declined'); assert.equal(await p.locator('[data-act=offers]').count(), 0);
      if (k === 'light') { // без связи: решение остаётся на устройстве и после перезапуска, на GitHub уходит позже
        await send({ id: 'o4', file: add('Без связи') }); gh.down = true; await p.click('[data-act=offers]'); await p.click('#sheet [data-offer]'); await p.click('#sheet [data-decline]'); await shutAll(p);
        await p.reload(); await p.locator('.now').waitFor(); assert.equal(await p.locator('[data-act=offers]').count(), 0); assert.equal((await inbox()).items.o4.result, undefined);
        gh.down = false; await p.evaluate(() => window.dispatchEvent(new Event('online'))); assert.equal((await settled('o4')).result, 'declined');
      }
    }
    gh.file = null; gh.inbox = null;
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
    await p.click('.gear'); assert.match(await S(p).locator('section .err').innerText(), /Не удалось сохранить/); await p.locator('#sheet section .err').scrollIntoViewIfNeeded(); await shot(p, '22-unsaved-settings'); await shutAll(p);
    await p.evaluate(() => { window.idb.broken = false; }); await p.locator('.sync.off').waitFor({ timeout: 12000 });
    await p.reload(); await p.locator('.now').waitFor(); assert.match(await main(p), /Без базы/);
  },
  'второй бюджет на ту же категорию не заводится': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '5000');
      const budget = async (n, cat) => { await p.click('nav [data-go=plan]'); await p.click('[data-act=rule][data-kind=expense]'); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=amount]', '300'); await pick(p, 'accountId', 'Один'); await p.selectOption('#sheet [name=freq]', 'budget'); await p.selectOption('#sheet [name=category]', cat); };
      await budget('Продукты', 'Еда'); await save(p);
      await budget('Рынок', 'Еда'); await p.click('#sheet [type=submit]');
      assert.match(await p.locator('#sheet .err').innerText(), /На категорию «Еда» уже есть бюджет «Продукты»/); await p.locator('#sheet .err').scrollIntoViewIfNeeded(); await shot(p, `26-budget-twin-${k}`);
      await p.selectOption('#sheet [name=category]', 'Дом'); await save(p);
      assert.equal(await p.locator('main [data-act=rule]', { hasText: 'Рынок' }).count(), 1); assert.equal(await p.locator('.alert.warn').count(), 0);
      await p.locator('main [data-act=rule]', { hasText: 'Продукты' }).click(); await p.fill('#sheet [name=amount]', '350'); await save(p);
      await p.context().close();
    }
  },
  'платежи удалённого счёта не исчезают молча': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '5000'); await acc(p, 'Два', '3000');
      const pay = async (n) => { await p.click('nav [data-go=plan]'); await p.click('[data-act=rule][data-kind=expense]'); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=amount]', '900'); await pick(p, 'accountId', 'Один'); await p.fill('#sheet [name=start]', '2027-01-10'); await save(p); };
      await pay('Аренда'); await pay('Школа'); await p.click('nav [data-go=home]');
      await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-del]').scrollIntoViewIfNeeded(); await shot(p, `23-delete-${k}`); await shutAll(p);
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
const only = process.argv[2]; // npm run test:e2e -- чат: одни сценарии с этим словом в названии
Object.assign(CASES, {
  'Google Drive: подключение, второе устройство, истёкший вход': async () => {
    const one = await fresh(); await acc(one, 'Один', '1000'); await one.waitForTimeout(400);
    // отказ в доступе ничего не меняет
    gd.deny = true; await one.click('.gear'); await shot(one, '30-drive-connect'); await one.click('[data-x=google]');
    await one.locator('#toast.on', { hasText: 'не выдан' }).waitFor(); assert.match(await main(one), /Один/); gd.deny = false;
    await one.click('.gear'); await one.click('[data-x=google]'); await one.locator('.sync.ok', { hasText: 'на Drive' }).waitFor();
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
    await one.click('.gear'); await tab(one, 'data'); assert.match(await S(one).innerText(), /Вход в Google истёк/); await shot(one, '34-drive-login-settings'); await one.click('[data-close]');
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
  'Google Drive: переход с GitHub и обратно без потерь': async () => {
    gh.file = null; gh.inbox = null; gd.files.clear();
    const joined = async (p) => { await p.click('.gear'); await p.click('[data-x=github]'); await p.fill('#sheet [name=owner]', 'me'); await p.fill('#sheet [name=token]', 't0k'); await save(p); await p.locator('.sync.ok', { hasText: 'GitHub' }).waitFor(); };
    const one = await fresh(); await acc(one, 'Один', '1000'); await joined(one);
    const two = await mk(); await two.goto(U); await two.click('[data-g=join]'); await two.fill('[name=owner]', 'me'); await two.fill('[name=token]', 't0k'); await two.fill('[name=password]', PW); await two.locator('#gate .check span').first().click(); await two.click('#gate [type=submit]'); await two.locator('.sync.ok').waitFor();
    // второе устройство дописало, первое об этом ещё не знает
    let n = gh.sha; await acc(two, 'Два', '5'); while (gh.sha === n) await two.waitForTimeout(100);
    assert.doesNotMatch(await main(one), /Два/);
    // отказ в Google оставляет GitHub
    gd.deny = true; await one.click('.gear'); await one.click('[data-x=google]'); await shot(one, '37-drive-move'); await one.click('#sheet [type=submit]');
    await one.locator('#toast.on', { hasText: 'не выдан' }).waitFor(); await one.locator('.sync.ok', { hasText: 'GitHub' }).waitFor(); assert.equal(gd.files.size, 0); gd.deny = false;
    // Drive не ответил — GitHub тоже остаётся
    gd.broken = true; await one.click('.gear'); await one.click('[data-x=google]'); await one.click('#sheet [type=submit]');
    await one.locator('#toast.on', { hasText: 'не включён' }).waitFor(); await one.locator('.sync.ok', { hasText: 'GitHub' }).waitFor(); gd.broken = false;
    // GitHub не отвечает: предупреждение, данные на месте
    gh.down = true; await one.click('.gear'); await one.click('[data-x=google]'); await one.click('#sheet [type=submit]'); await one.locator('#sheet .err', { hasText: 'Не удалось забрать' }).waitFor(); await shot(one, '38-drive-move-error'); gh.down = false; await one.click('[data-close]'); await one.click('[data-close]');
    const before = gh.file; n = gh.sha;
    await one.click('.gear'); await one.click('[data-x=google]'); await one.click('#sheet [type=submit]'); await one.locator('.sync.ok', { hasText: 'на Drive' }).waitFor();
    assert.match(await main(one), /Один/); assert.match(await main(one), /Два/); assert.equal(gh.file, before); assert.equal(gh.sha, n); assert.equal(gd.files.size, 1);
    const vault = await deriveVault(PW, JSON.parse([...gd.files.values()][0]).salt); const sent = Object.values((await open(vault, JSON.parse([...gd.files.values()][0]))).items);
    assert.deepEqual(sent.filter((i) => i.type === 'account').map((i) => i.name).sort(), ['Два', 'Один']);
    // правка на Drive, потом обратно без токена
    await acc(one, 'Три', '7'); await one.waitForTimeout(3500); await one.locator('.sync.ok').waitFor(); assert.equal(gh.sha, n);
    await one.click('.gear'); await one.click('[data-x=github]'); assert.equal(await one.inputValue('#sheet [name=owner]'), 'me'); await save(one); await one.locator('.sync.ok', { hasText: 'GitHub' }).waitFor(); assert.ok(gh.sha > n);
    await two.reload(); await two.locator('.sync.ok').waitFor(); assert.match(await main(two), /Три/);
    await one.setViewportSize({ width: 320, height: 700 }); assert.ok(await one.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  },
});
Object.assign(CASES, {
  'длинные списки: вкладки, «Показать ещё», ничего важного не скрыто': async () => {
    const p = await fresh(); await acc(p, 'Банк', '9000');
    const rule = (i, name, o = {}) => ({ id: `r${i}`, type: 'rule', kind: 'expense', name, amount: 10 + i, currency: 'USD', freq: 'month', interval: 1, start: `2027-01-${String(i + 1).padStart(2, '0')}`, ...o });
    await restore(p, [...Array.from({ length: 12 }, (_, i) => rule(i, `Сервис ${i + 1}`, { category: 'Подписки' })), ...Array.from({ length: 7 }, (_, i) => rule(i + 12, `Кружок ${i + 1}`)), rule(20, 'Без счёта', { category: 'Подписки', accountId: 'нет' })]);
    await p.click('nav [data-go=plan]');
    const seen = () => p.locator('main .panel:not([hidden]) li:visible').count(); const bar = p.locator('main .seg.many');
    // сначала открыта первая непустая вкладка, семь строк показаны целиком
    assert.equal(await p.locator('main [data-tab=expense]').getAttribute('aria-pressed'), 'true'); assert.equal(await seen(), 7); assert.equal(await p.locator('main [data-unfold]:visible').count(), 0);
    assert.match(await bar.innerText(), /Доходы\s*0\s*Расходы\s*7\s*Подписки\s*без счёта: 1/);
    await tab(p, 'subs'); assert.equal(await seen(), 6); assert.match(await main(p), /Без счёта/); // пять первых и выпавшая из прогноза
    const more = p.locator('main [data-unfold]:visible'); assert.equal(await more.innerText(), 'Показать ещё 7');
    for (const w of [320, 390]) { await p.setViewportSize({ width: w, height: 844 }); assert.ok(await p.evaluate(() => [...document.querySelectorAll('.seg button')].every((b) => b.scrollWidth <= b.clientWidth) && document.documentElement.scrollWidth <= innerWidth), `вкладки@${w}`); }
    await more.click(); assert.equal(await seen(), 13); assert.equal(await more.innerText(), 'Свернуть');
    // правка перерисовывает экран: вкладка и раскрытый список остаются
    await p.locator('main [data-act=rule]:visible', { hasText: 'Сервис 9' }).click(); await p.fill('#sheet [name=amount]', '99'); await save(p); assert.equal(await seen(), 13);
    await more.click(); assert.equal(await seen(), 6);
    // настройки: введённое на скрытой вкладке сохраняется
    await p.click('.gear'); await tab(p, 'lists'); await p.fill('#sheet [name=routes]', 'Курьер'); await p.locator('#sheet [data-tab=data]').click(); assert.ok(await p.locator('#sheet [name=routes]').isHidden()); await save(p);
    await p.click('.gear'); assert.equal(await p.locator('#sheet [data-tab=data]').getAttribute('aria-pressed'), 'true'); assert.equal(await p.inputValue('#sheet [name=routes]'), 'Курьер'); await shutAll(p);
  },
});
Object.assign(CASES, {
  'фильтр: текст, сумма, валюта и счёт в операциях, плане и напоминаниях': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Банк', '9000');
      const bank = Object.values(await savedItems(p)).find((i) => i.name === 'Банк').id; const peso = 'peso';
      const look = async (n) => { await shot(p, n, true); await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.seg button, .find .btn')].every((x) => x.scrollWidth <= x.clientWidth)), `${n}@320`); await p.setViewportSize({ width: 390, height: 844 }); };
      const tx = (i, note, amount, accountId = bank) => ({ id: `t${i}`, type: 'tx', kind: 'expense', date: '2026-12-20', accountId, amount, note, category: 'Еда' });
      const rule = (i, name, amount, x = {}) => ({ id: `r${i}`, type: 'rule', kind: 'expense', name, amount, currency: 'USD', accountId: bank, freq: 'month', interval: 1, start: `2027-01-${String(i + 1).padStart(2, '0')}`, ...x });
      await p.click('nav [data-go=ops]'); assert.equal(await p.locator('.find').count(), 0); // короткому списку фильтр не нужен
      await restore(p, [{ id: peso, type: 'account', name: 'Песо <b>', currency: 'ARS', opening: 900000 }, ...Array.from({ length: 20 }, (_, i) => tx(i, `Кафе ${i + 1}`, 10 + i)), tx(20, 'Рынок', 45000, peso), tx(21, 'Рынок', 60),
        ...Array.from({ length: 8 }, (_, i) => rule(i, `Кружок ${i + 1}`, 20 + i)), rule(9, 'Подарки', 300, { approx: true, accountId: undefined }), rule(10, 'Облако', 15, { category: 'Подписки' })]);
      await p.click('nav [data-go=ops]'); const rows = () => p.locator('main .day li').count(); const count = async () => (await p.locator('main .found span').innerText());
      const q = p.locator('.find [name=q]'); const sum = async () => (await p.locator('main .sum:visible').innerText()).replace(/\s+/g, ' ');
      assert.match(await sum(), /Сумма: 22 записи по сегодняшнему курсу −\d+ USD/); // без фильтра и вместе с тем, что под «Показать ещё»
      // поле не теряет ввод и фокус, пока экран обновляется вокруг
      await q.click(); await p.keyboard.type('рынк', { delay: 20 }); assert.equal(await q.inputValue(), 'рынк'); assert.equal(await count(), 'Найдено: 0'); assert.match(await main(p), /Ничего не нашлось/);
      await q.fill('рынок'); assert.ok(await q.evaluate((n) => n === document.activeElement)); assert.equal(await count(), 'Найдено: 2'); assert.equal(await rows(), 2); assert.match(await sum(), /2 записи/);
      await p.click('[data-act=findOpen]'); await p.selectOption('.find [name=currency]', 'ARS'); assert.equal(await rows(), 1); assert.match(await p.locator('main .day').innerText(), /45.000/); assert.match(await sum(), /1 запись −45 000 ARS/);
      await look(`90-filter-ops-${k}`);
      await p.selectOption('.find [name=currency]', ''); await p.selectOption('.find [name=accountId]', { label: 'Банк' }); assert.equal(await rows(), 1);
      await p.click('[data-act=findOpen]'); assert.equal(await p.locator('[data-act=findOpen]').innerText(), 'Фильтр: 1');
      await q.focus(); await p.click('[data-act=findClear]'); assert.equal(await q.inputValue(), ''); assert.equal(await rows(), 15); assert.equal(await p.locator('main .found').count(), 0);
      await p.click('[data-act=findOpen]'); await p.fill('.find [name=min]', '25'); await p.fill('.find [name=max]', '60'); assert.equal(await count(), 'Найдено: 6');
      // другой экран открывается без прежнего фильтра; примерная трата стоит среди расходов
      await p.click('nav [data-go=plan]'); assert.equal(await q.inputValue(), ''); assert.equal(await p.locator('main [data-tab=approx]').count(), 0); assert.match(await p.locator('main [data-panel=expense]').textContent(), /Подарки[\s\S]*≈ 300/);
      await look(`91-plan-expense-${k}`);
      await q.fill('облако'); assert.match((await p.locator('main .tabs > .seg').innerText()).replace(/\s+/g, ' '), /Расходы 0 Подписки 1/); await p.locator('main [data-tab=expense]').click(); assert.match(await main(p), /посмотри другие вкладки/); await shot(p, `92-plan-none-${k}`, true);
      await q.fill('подар'); assert.match(await main(p), /Найдено: 1[\s\S]*Подарки/); assert.match(await sum(), /1 запись.* ≈ −300 USD/);
      await p.click('.bell'); await p.click('[data-act=findOpen]'); await p.fill('.find [name=min]', '300'); assert.equal(await count(), 'Найдено: 1'); await look(`93-filter-reminders-${k}`);
      // группировка одна на всех списках: суммы в заголовках, выбор переживает перезагрузку экрана и действует везде
      await p.click('[data-act=findClear]'); await p.click('nav [data-go=ops]'); await p.click('[data-act=by][data-k=month]'); const head = () => p.locator('main summary').first().innerText();
      assert.match(await head(), /Декабрь\s*этот месяц, 22 записи\s*−4\d\d USD/); assert.equal(await p.locator('main .inner li:visible').count(), 5); await look(`94-by-ops-${k}`);
      await q.fill('рынок'); assert.match(await head(), /2 записи\s*−8\d USD/); await q.fill('');
      await p.click('nav [data-go=plan]'); assert.equal(await p.locator('[data-act=by][data-k=month]').getAttribute('aria-pressed'), 'true'); assert.match(await head(), /Январь 2027\s*10 записей\s*≈ −\d+ USD/); await look(`95-by-plan-${k}`);
      await p.click('[data-act=by][data-k=week]'); assert.match(await head(), /28 дек – 3 янв 2027/); await p.locator('main summary:visible').nth(1).click(); await p.locator('main .panel:not([hidden]) details[open]').nth(1).waitFor();
      await p.locator('main .panel:not([hidden]) details').nth(1).locator('.inner .row').first().click(); await p.fill('#sheet [name=amount]', '77'); await save(p); assert.equal(await p.locator('main .panel:not([hidden]) details').nth(1).getAttribute('open'), ''); assert.match(await main(p), /77 USD/); await look(`96-by-plan-week-${k}`);
      await p.click('.bell'); assert.match(await main(p), /28 дек – 3 янв 2027[\s\S]*Кружок 1/); await look(`97-by-reminders-${k}`); await p.click('[data-act=by][data-k=""]'); assert.match(await main(p), /Ближайшие 30 дней/);
      await p.context().close();
    }
  },
});
Object.assign(CASES, {
  'сбой расчёта: экран сообщает о нём, настройки и копия доступны': async () => {
    const p = await fresh(); await acc(p, 'Банк', '9000');
    // такой период приложение само не запишет, он возможен только в старой или чужой копии
    await restore(p, [{ id: 'r1', type: 'rule', kind: 'expense', name: 'Сбой', amount: 10, currency: 'USD', freq: 'week', interval: 1e15, start: '2027-01-05' }]);
    assert.match(await main(p), /Этот экран не удалось показать[\s\S]*Данные на месте/);
    assert.ok((await savedItems(p)).r1, 'копия сохраняется');
    await p.click('.gear'); await p.click('#sheet [data-x=agent]'); await S(p).locator('h2', { hasText: 'Правки агента' }).waitFor(); await shutAll(p);
    await p.reload(); await p.locator('main h2', { hasText: 'не удалось показать' }).waitFor(); // после перезапуска приложение открывается, а не остаётся пустым
    await p.click('nav [data-go=ops]'); await p.click('.gear'); await S(p).locator('[data-x=backup]').waitFor(); await shutAll(p);
  },
});
Object.assign(CASES, {
  'будущие траты: форма пишет в план, прежние операции переносятся кнопкой': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Банк', '1000');
      const button = () => p.locator('#sheet [type=submit]').innerText();
      await p.click('[data-act=add]'); assert.equal(await button(), 'Сохранить');
      await p.fill('#sheet [name=amount]', '35'); await p.fill('#sheet [name=note]', 'Поездка <b>'); await p.locator('#sheet [name=category] + span', { hasText: 'Транспорт' }).click();
      await p.fill('#sheet [name=date]', '2027-01-03'); assert.equal(await button(), 'Запланировать'); assert.match(await p.locator('#sheet [data-ahead]').innerText(), /уйдёт в план/);
      assert.ok(await p.locator('#sheet [data-x]').first().isHidden()); assert.ok(await p.evaluate(() => { const [h, b] = ['h2', '[type=submit]'].map((q) => document.querySelector(`#sheet header ${q}`).getBoundingClientRect()); return h.right <= b.left; })); await p.locator('#sheet [data-ahead]').scrollIntoViewIfNeeded(); await narrow(p, `80-ahead-form-${k}`); await save(p);
      assert.match(await p.locator('#toast').innerText(), /Запланировано на 3 янв/);
      assert.match(await p.locator('main .due').innerText(), /3 янв[\s\S]*Поездка <b>/); assert.match((await p.locator('.now h1').innerText()).replace(/\s/g, ''), /^1000USD/);
      await p.click('nav [data-go=plan]'); assert.match(await main(p), /Поездка <b>\s*один раз, 3 янв/);
      await p.click('nav [data-go=ops]'); assert.match(await main(p), /Операций пока нет/);
      // прежние версии писали такие траты операциями
      await restore(p, [{ id: 'old', type: 'tx', kind: 'expense', date: '2027-01-04', accountId: Object.values(await savedItems(p)).find((i) => i.type === 'account').id, amount: 50, category: 'Досуг', note: 'Билеты' }]);
      await p.click('nav [data-go=home]'); await p.locator('main [data-act=ahead]').click(); assert.match(await S(p).innerText(), /4 янв[\s\S]*Билеты[\s\S]*50 USD/); await narrow(p, `81-ahead-move-${k}`); await save(p);
      assert.equal(await p.locator('main [data-act=ahead]').count(), 0); assert.equal(await p.locator('main .due').count(), 2); await shot(p, `82-ahead-home-${k}`, true);
      // оплата: только теперь появляется операция и меняется остаток
      await p.locator('main .due', { hasText: 'Поездка' }).locator('.tick-btn').click(); assert.equal(await button(), 'Сохранить'); assert.equal(await p.inputValue('#sheet [name=amount]'), '35'); await save(p);
      assert.match((await p.locator('.now h1').innerText()).replace(/\s/g, ''), /^965USD/); await p.click('nav [data-go=ops]'); assert.match(await main(p), /Поездка <b>/);
    }
  },
});
Object.assign(CASES, {
  'выравнивание: правка остатка пишет операцию с пометкой': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Банк <b>', '1000');
      const txs = async () => Object.values(await savedItems(p)).filter((i) => i.type === 'tx' && !i.deleted);
      const total = async () => (await p.locator('.now h1').innerText()).replace(/\s/g, '');
      const open = async () => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Банк <b>' }).click(); };
      await p.click('nav [data-go=ops]'); assert.equal(await p.locator('main [data-k=adjust]').count(), 0);
      // опечатка при заведении счёта: операции нет
      await open(); assert.ok(await p.locator('#sheet [data-moved]').isHidden()); await p.fill('#sheet [name=balance]', '900'); assert.match(await p.locator('#sheet [data-moved] p').innerText(), /запишется выравнивание: −100 USD/);
      await p.locator('#sheet [data-moved] .check').click(); assert.match(await p.locator('#sheet [data-moved] p').innerText(), /Начальный остаток изменится: −100 USD/); await save(p); assert.equal(await total(), '900USD'); assert.deepEqual(await txs(), []);
      // обычная правка: расход, вторая правка в тот же день меняет его же
      await open(); await p.fill('#sheet [name=balance]', '850'); await p.locator('#sheet [data-moved]').scrollIntoViewIfNeeded(); await narrow(p, `83-adjust-account-${k}`); await save(p); assert.match(await p.locator('#toast').innerText(), /разница записана/); assert.equal(await total(), '850USD');
      await open(); await p.fill('#sheet [name=balance]', '780'); await save(p); assert.equal(await total(), '780USD');
      assert.deepEqual((await txs()).map((t) => [t.kind, t.amount, t.adjust, t.category, t.date]), [['expense', 120, true, 'Выравнивание', '2026-12-26']]);
      // обычная трата рядом: в списке выравниваний её нет
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '5'); await p.fill('#sheet [name=note]', 'Кофе'); await save(p);
      await p.click('nav [data-go=ops]'); assert.match(await main(p), /Выравнивание[\s\S]*без подробностей/); await shot(p, `84-adjust-ops-${k}`); await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('main .seg button')].every((x) => x.scrollWidth <= x.clientWidth))); await p.setViewportSize({ width: 390, height: 844 });
      await p.locator('main [data-k=adjust]').click(); assert.match(await main(p), /без записи прошло: −120 USD/); assert.equal(await p.locator('main [data-act=tx]').count(), 1);
      // вспомнил часть: категория вписана, пометка осталась; следующая правка остатка эту запись не трогает
      await p.locator('main [data-act=tx]').click(); await p.locator('#sheet [data-adjust]').scrollIntoViewIfNeeded(); await narrow(p, `85-adjust-form-${k}`);
      await p.locator('#sheet [data-adjust] .check').click(); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), /Выбери категорию/); await p.locator('#sheet [data-adjust] .check').click();
      await pick(p, 'category', 'Еда'); await save(p); assert.match(await main(p), /Еда[\s\S]*выравнивание/);
      await open(); await p.fill('#sheet [name=balance]', '800'); await save(p); assert.equal(await total(), '800USD');
      await p.click('nav [data-go=ops]'); assert.match(await main(p), /−120 USD, \+25 USD/); await shot(p, `86-adjust-list-${k}`);
      // доход-выравнивание не просит происхождения и деклараций, но станет обычным доходом, если снять отметку
      await p.locator('main [data-act=tx]', { hasText: '+25' }).click(); assert.ok(await p.locator('#sheet [data-i]').isHidden()); await p.locator('#sheet [data-adjust] .check').click(); assert.ok(await p.locator('#sheet [data-i]').isVisible()); await save(p);
      assert.equal(await p.locator('main [data-act=tx]').count(), 1); assert.equal((await txs()).find((t) => t.kind === 'income').adjust, undefined);
      // банк с несколькими валютами: то же самое из общей формы
      await open(); await p.click('#sheet [data-bank]'); await p.selectOption('#sheet [name=currency]', 'EUR'); await p.fill('#sheet [name=balance]', '10'); await p.selectOption('#sheet [name=country]', 'US'); assert.ok(await p.locator('#sheet [data-moved]').isHidden()); await save(p); await shutAll(p);
      await p.click('main [data-act=bank]'); await p.fill('#sheet [name=bal0]', '790'); await p.fill('#sheet [name=bal1]', '12'); assert.match(await p.locator('#sheet [data-moved] p').innerText(), /−10 USD, \+2 EUR/); await shot(p, `87-adjust-bank-${k}`); await save(p);
      assert.equal((await txs()).filter((t) => t.adjust).length, 3);
    }
  },
});
const failed = [];
for (const [name, run] of Object.entries(CASES).filter(([n]) => !only || n.includes(only))) try { await run(); console.log('✓', name); } catch (e) { failed.push(name); console.log('✗', name, '\n ', e.message.split('\n').slice(0, 6).join('\n  ')); }
assert.deepEqual(failed, []);
if (only) { console.log('errors:', errors); process.exit(errors.length ? 1 : 0); }
// пример, светлая и тёмная
for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
  const d = await mk(o); await d.goto(U); await d.click('[data-g=demo]'); await d.locator('.now').waitFor(); await shot(d, `10-home-${k}`, true);
  await d.click('nav [data-go=forecast]'); await shot(d, `11-forecast-${k}`, true);
  if (k === 'light') { await d.locator('.table details').nth(1).click(); await d.locator('.chips.scroll button', { hasText: 'Аргентине' }).click(); await d.locator('#chart svg').hover({ position: { x: 200, y: 80 } }); await shot(d, '12-forecast-acc', true); }
  await d.click('nav [data-go=home]'); await d.locator('main [data-act=account]', { hasText: 'Аргентине' }).click(); await shot(d, `18-account-${k}`); await d.click('#sheet [data-papers]'); await shot(d, `19-papers-${k}`); await d.setViewportSize({ width: 320, height: 700 }); assert.ok(await d.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth; }), 'условия@320'); await d.setViewportSize({ width: 390, height: 844 }); await shutAll(d);
  await d.click('main [data-act=watch]'); await narrow(d, `45-watch-${k}`); await d.locator('#sheet [data-status]').scrollIntoViewIfNeeded(); await narrow(d, `46-watch-end-${k}`); await d.click('#sheet [data-see]'); await narrow(d, `47-exchange-${k}`); await shutAll(d);
  await d.click('main [data-act=watch]'); await d.click('#sheet [data-list=limit]'); await narrow(d, `48-limits-${k}`); await d.click('#sheet [data-id]'); await narrow(d, `49-limit-${k}`); await shutAll(d);
  await d.click('.gear'); await narrow(d, `57-settings-${k}`); await d.click('#sheet [data-x=status]'); await narrow(d, `58-status-${k}`); await d.click('#sheet [data-id]'); await narrow(d, `59-status-form-${k}`); await shutAll(d);
  await d.click('.bell'); await shot(d, `53-reminders-${k}`, true); await d.click('main .btn[data-act=remind]'); await narrow(d, `54-reminder-${k}`); await shutAll(d);
  await d.click('main [data-act=filing]'); await narrow(d, `55-tax-${k}`); await shutAll(d); await d.click('main [data-act=calendar]'); await d.locator('#sheet [data-run]').waitFor(); await narrow(d, `56-calendar-${k}`); await shutAll(d);
  await d.click('nav [data-go=plan]'); await shot(d, `13-plan-${k}`, true);
  await d.locator('#subs [data-act=rule]', { hasText: 'Музыка' }).click(); await d.locator('#sheet [data-remind]').scrollIntoViewIfNeeded(); await narrow(d, `62-remind-rule-${k}`); await d.click('#sheet [data-r-id=""]'); await narrow(d, `63-remind-form-${k}`); await shutAll(d);
  await d.click('nav [data-go=ops]'); await d.locator('[data-k=transfer]').click(); await shot(d, `14-ops-${k}`);
  await d.click('[data-act=compare]'); await d.selectOption('#sheet [name=from]', { label: 'Счёт в США, USD' }); await d.selectOption('#sheet [name=to]', { label: 'Банк в Аргентине, ARS' }); await d.fill('#sheet [name=amount]', '1000'); await narrow(d, `32-compare-${k}`); await shutAll(d);
  await d.click('main [data-act=tx]'); await d.click('#sheet summary'); await narrow(d, `33-transfer-${k}`); await shutAll(d);
  await d.click('[data-act=add]'); await shot(d, `15-add-${k}`); await shutAll(d);
  await d.locator('[data-k=income]').click(); await d.click('[data-act=incomes]'); await narrow(d, `40-incomes-${k}`); await d.click('#sheet [data-decl]'); await narrow(d, `41-filing-${k}`); await d.click('#sheet [data-report]'); await d.locator('#sheet [data-run]').first().waitFor(); await narrow(d, `50-report-${k}`); await shutAll(d);
  await d.locator('main [data-act=tx]').last().click(); await d.locator('#sheet [name=note]').scrollIntoViewIfNeeded(); await narrow(d, `42-income-${k}`); await shutAll(d);
  await d.locator('[data-k=transfer]').click(); await d.locator('main [data-act=tx]').last().click(); await d.click('#sheet [data-money]'); await narrow(d, `43-money-${k}`); await shutAll(d);
  await d.click('.gear'); await d.click('#sheet [data-x=modules]'); await narrow(d, `51-modules-${k}`); await d.click('#sheet [data-module=analysis]'); await d.locator('#sheet [data-run]').waitFor(); await narrow(d, `52-analysis-${k}`); await shutAll(d);
  await d.click('.gear'); await d.click('#sheet [data-x=laws]'); await d.click('#sheet [data-id]'); await narrow(d, `44-law-${k}`); await shutAll(d);
  for (const [i, x, row] of [[34, 'services', 's1'], [36, 'tariffs', 'r1']]) { await d.click('.gear'); await d.click(`#sheet [data-x=${x}]`); await narrow(d, `${i}-${x}-${k}`); await d.click(`#sheet [data-id=${row}]`); await narrow(d, `${i + 1}-${x}-form-${k}`); await shutAll(d); }
  await d.click('.gear'); await shot(d, `16-settings-${k}`); await d.locator('#sheet [name=routes]').scrollIntoViewIfNeeded(); await shot(d, `17-lists-${k}`); await shutAll(d);
  for (const w of [320, 390]) { await d.setViewportSize({ width: w, height: 700 }); for (const t of ['home', 'forecast', 'plan', 'ops', 'reminders']) { await d.click(`:is(nav, .top) [data-go=${t}]`); const over = await d.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(over <= 0, `${t}@${w}: ${over}`); } }
}
console.log('errors:', errors); console.log('E2E OK'); await browser.close(); srv.close(); process.exit(errors.length ? 1 : 0);
