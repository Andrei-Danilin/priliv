// Общее для сквозных сценариев: мобильный Chromium, имитация GitHub, Google, Claude, Gemini и курсов, частые действия.
// У каждого процесса свой браузер, свой сервер и свои имитации, поэтому сценарии не мешают друг другу.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { once } from 'node:events'; import { createHmac } from 'node:crypto';
import { deriveVault, seal, open } from '../../js/crypto.js';
import { emptyState, put } from '../../js/domain.js';
const root = path.resolve(import.meta.dirname, '../..');
export const out = path.join(import.meta.dirname, 'shots'); fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let p = new URL(q.url, 'http://x').pathname; if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'text/plain' }); r.end(p === '/js/config.js' ? "export const GOOGLE_CLIENT_ID = 'test-client';" : fs.readFileSync(f)); }).listen(0);
await once(srv, 'listening');
export const U = `http://localhost:${srv.address().port}/`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
export const gh = {};
export const gemini = {};
export const claude = {}; // replies — [блоки ответа, stop_reason]
/** Подключить сервис на открытом листе ключа. */
export const giveKey = async (p, use, key) => { await p.locator('#sheet .seg span', { hasText: use === 'claude' ? 'Claude' : 'Gemini' }).click(); await p.fill(`#sheet [name=key_${use}]`, key); await p.click('#sheet [type=submit]'); };
// Google: вход и Drive. deny — пользователь нажал «Отмена», life — срок токена в секундах
export const gd = {};
export const bybit = {}; // список движений, остаток и ключ, который биржа примет
export const errors = [];
/** Каждый сценарий начинает с чистых имитаций и не зависит от порядка. */
const clean = (o, first) => { for (const k of Object.keys(o)) delete o[k]; Object.assign(o, first); };
export const reset = async () => {
  await Promise.all(browser.contexts().map((c) => c.close()));
  clean(gh, { file: null, sha: 0, inbox: null, docs: new Map() });
  clean(gemini, { answer: null, asked: [] });
  clean(claude, { replies: [], asked: [] });
  clean(bybit, { site: 'com', key: 'KEY1', secret: 'SECRET1', readOnly: 1, expires: '2027-01-02T00:00:00Z', list: [], balance: '0', earn: '0', usdc: '0', log: [], asked: [] });
  clean(gd, { files: new Map(), n: 0, deny: false, life: 3600, logins: [], tokens: 0 });
};
export const stop = async () => { await browser.close(); srv.close(); };
/** Нужное может лежать на соседней вкладке или под «Показать ещё»: сценарий открывает их теми же кнопками, что и человек. */
const reveal = (el) => {
  for (let n = el; n; n = n.parentElement) {
    if (n.hidden && n.dataset.panel) n.parentElement.querySelector(`:scope > .seg > [data-tab=${n.dataset.panel}]`).click();
    if (n.hidden && 'rest' in n.dataset) n.parentElement.nextElementSibling.click();
  }
};
/** Открыть вкладку экрана или листа. */
export const tab = (p, id) => p.click(`[data-tab=${id}]`);
// Суммы и даты сценария посчитаны для этого дня. Часы страницы идут от него, иначе тест сломается в следующем месяце.
export const START = Date.parse('2026-12-26T15:00:00Z');
/** Git внутри GitHub: смена пароля пишет все файлы одним коммитом. gh.halt — выполнить сразу после записи, вместо ответа. */
const git = async (j, r, q) => {
  const at = q.url().split('/git/')[1]; const b = q.method() === 'GET' ? null : q.postDataJSON(); const id = at.split('/').at(-1);
  const docs = [...gh.docs.keys()].map((name) => ({ path: name, type: 'blob', sha: `doc:${name}` }));
  if (q.method() === 'GET') {
    if (at.startsWith('ref/')) return j(r, 200, { object: { sha: `c${gh.sha}` } });
    if (at.startsWith('commits/')) return j(r, 200, { tree: { sha: 'root' } });
    if (at === 'trees/root') return j(r, 200, { sha: 'root', tree: [{ path: 'data.enc.json', type: 'blob', sha: `data${gh.sha}` }, ...(gh.inbox ? [{ path: 'inbox.enc.json', type: 'blob', sha: 'inbox' }] : []), ...(docs.length ? [{ path: 'files', type: 'tree', sha: 'files' }] : [])] });
    if (at === 'trees/files') return j(r, 200, { sha: 'files', tree: docs });
    return j(r, 200, { content: id === 'inbox' ? gh.inbox : id.startsWith('doc:') ? gh.docs.get(id.slice(4)) : gh.file });
  }
  if (at === 'blobs') { gh.made = [...gh.made ?? [], Buffer.from(b.content).toString('base64')]; return j(r, 201, { sha: String(gh.made.length - 1) }); }
  if (at === 'trees') { gh.next = b.tree; return j(r, 201, { sha: 't' }); }
  if (at === 'commits') { gh.parent = b.parents[0]; return j(r, 201, { sha: 'n' }); }
  if (gh.parent !== `c${gh.sha}`) return j(r, 422);
  for (const f of gh.next) { const x = gh.made[f.sha]; if (f.path === 'data.enc.json') gh.file = x; else if (f.path === 'inbox.enc.json') gh.inbox = x; else gh.docs.set(f.path.slice(6), x); }
  gh.sha++;
  if (gh.halt) { await gh.halt(); return undefined; }
  return j(r, 200);
};
export const mk = async (o = {}) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'ru-RU', timezoneId: 'America/Argentina/Buenos_Aires', ...o });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const j = (r, status, b) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(b ?? {}) });
  await c.route('https://open.er-api.com/**', (r) => j(r, 200, { rates: { EUR: 0.934, RUB: 82.4, ARS: 1630, BRL: 5.4 } }));
  await c.route('https://dolarapi.com/**', (r) => j(r, 200, [{ casa: 'cripto', compra: 1744, venta: 1750 }, { casa: 'blue', compra: 1685, venta: 1705 }]));
  await c.route(/^https:\/\/api\.bybit\.(com|eu)\//, (r) => {
    const q = r.request(); const url = new URL(q.url()); const h = q.headers();
    if (q.method() === 'OPTIONS') return j(r, 200);
    const ok = (result, o) => j(r, 200, { retCode: 0, result, ...o });
    if (url.pathname === '/v5/market/time') return ok({}, { time: START });
    bybit.asked.push(url.pathname);
    if (h['x-bapi-api-key'] !== bybit.key || url.host !== `api.bybit.${bybit.site}`) return j(r, 200, { retCode: 10003 });
    const sign = createHmac('sha256', bybit.secret).update(`${h['x-bapi-timestamp']}${bybit.key}${h['x-bapi-recv-window']}${url.search.slice(1)}`).digest('hex');
    if (sign !== h['x-bapi-sign']) return j(r, 200, { retCode: 10004 });
    if (url.pathname === '/v5/user/query-api') return ok({ readOnly: bybit.readOnly, expiredAt: bybit.expires });
    if (url.pathname === '/v5/asset/fundinghistory') { const [a, b] = ['createTimeFrom', 'createTimeTo'].map((k) => Number(url.searchParams.get(k))); return ok({ nextPageCursor: '', list: bybit.list.filter((x) => x.createTime >= a && x.createTime <= b) }); }
    if (url.pathname === '/v5/account/transaction-log') { const [a, b] = ['startTime', 'endTime'].map((k) => Number(url.searchParams.get(k))); return ok({ list: bybit.log.filter((x) => x.transactionTime >= a && x.transactionTime <= b) }); }
    if (url.pathname === '/v5/earn/position') return ok({ list: url.searchParams.get('category') === 'OnChain' ? [] : [{ coin: 'USDT', amount: bybit.earn }] });
    const fund = url.searchParams.get('accountType') === 'FUND';
    return ok({ balance: [{ coin: 'USDT', walletBalance: fund ? bybit.balance : '0' }, { coin: 'USDC', walletBalance: fund ? bybit.usdc : '0' }] });
  });
  await c.route('https://api.github.com/**', async (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return j(r, 204);
    if (gh.wait) await gh.wait; // запрос идёт долго
    if (gh.cut) return r.abort('internetdisconnected');
    if (gh.down) return j(r, 500);
    if (q.headers().authorization !== 'Bearer t0k') return j(r, 401);
    if (q.url().endsWith('/priliv-data')) return j(r, 200, { private: true, default_branch: 'main' });
    if (q.url().includes('/priliv-data/git/')) return git(j, r, q);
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
    if (!/^Bearer g[1-9]\d*$/.test(q.headers().authorization)) return j(r, 401);
    if (gd.broken) return j(r, 403, { error: { errors: [{ reason: 'accessNotConfigured' }] } });
    if (u.pathname.endsWith('/about')) return j(r, 200, { user: { emailAddress: 'me@example.com' } });
    if (q.method() === 'POST') { const made = `f${++gd.n}`; gd.files.set(made, q.postData().split('\r\n\r\n')[2].split('\r\n')[0]); return j(r, 200, { id: made }); }
    if (q.method() === 'PATCH' && !u.pathname.startsWith('/upload')) { gd.files.delete(id); return j(r, 200, { id }); }
    if (q.method() === 'PATCH') { gd.files.set(id, q.postData()); return j(r, 200, { id }); }
    if (!id) return j(r, 200, { files: [...gd.files.keys()].reverse().map((x) => ({ id: x })) });
    return gd.files.has(id) ? r.fulfill({ status: 200, headers: cors, body: gd.files.get(id) }) : j(r, 404);
  });
  await c.clock.install({ time: START + performance.now() });
  const p = await c.newPage();
  const Locator = Object.getPrototypeOf(p.locator('html'));
  if (!Locator.revealed) {
    Locator.revealed = true;
    // Страница могла в этот миг уйти на вход в Google и обратно: тогда ищем уже на новой
    const show = (el) => el.evaluate(reveal).catch((e) => { if (!/context was destroyed/.test(e.message)) throw e; return show(el); });
    for (const act of ['click', 'fill', 'selectOption', 'scrollIntoViewIfNeeded', 'waitFor']) { const own = Locator[act]; Locator[act] = async function (...args) { if (!args[0]?.state) await show(this.first()); return own.apply(this, args); }; }
  }
  for (const act of ['click', 'fill', 'selectOption']) p[act] = (sel, ...args) => p.locator(sel).first()[act](...args);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/404|401|403|500|status of 400|INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text()); });
  return p;
};
export const shot = async (p, n, full = false) => { await p.waitForTimeout(300); return p.screenshot({ path: path.join(out, `${n}.png`), fullPage: full }); };
export const S = (p) => p.locator('#sheet');
/** Закрыть все листы: «Отмена» возвращает на предыдущий лист, пока они есть. */
export const shutAll = async (p) => { while (await S(p).isVisible()) await p.click('#sheet [data-close]'); };
export const save = async (p) => { await S(p).locator('[type=submit]').click(); await S(p).waitFor({ state: 'hidden' }); };
export const PW = 'длинный пароль 123';
export const fresh = async (o) => { const p = await mk(o); await p.goto(U); await p.fill('[name=password]', PW); await p.fill('[name=again]', PW); await p.locator('#gate .check span').first().click(); await p.click('#gate [type=submit]'); await p.locator('text=Начни со счетов').waitFor(); return p; };
/** «Добавить счёт»: на пустом «Обзоре» и у заголовка «Счета». */
export const NEW_ACC = 'main [data-act=account]:not([data-id])';
/** Добавить «плюсом»: он создаёт то, что открыто. id — вкладка «Плана», которую сначала открыть. */
export const plus = async (p, id) => { if (id) await p.click(`main [data-tab=${id}]`); await p.click('nav .plus'); };
/** Кнопка в шапке листа условий и документов добавляет в открытую вкладку: terms или docs. */
export const addPaper = async (p, id) => { await tab(p, id); await p.click('#sheet header [data-new]'); };
export const acc = async (p, n, b) => { await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=balance]', b); await save(p); };
/** Раскрыть организацию на «Обзоре»: счета внутри неё сначала скрыты. */
export const openOrg = async (p, name) => { const org = p.locator('main .bank', { hasText: name }).first(); if (await org.getAttribute('open') === null) await org.locator('summary').click(); return org; };
/** Раскрыть все видимые группы «Плана»: сначала они свёрнуты. */
export const openGroups = async (p) => { const shut = p.locator('main details.tree:not([open]) > summary:visible'); while (await shut.count()) await shut.first().click(); };
export const main = (p) => p.locator('main').innerText();
export const delAcc = async (p, n) => { await p.locator('main [data-act=account]', { hasText: n }).click(); await p.click('#sheet [data-del]'); const sure = await p.locator('#sheet [data-del]').innerText(); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); return sure; };
/** Поле с «+»: есть в списке — выбрать, нет — добавить. */
export const choose = async (p, value, name = 'group') => {
  const el = p.locator(`#sheet [name=${name}]`);
  if (await el.evaluate((x, v) => [...x.options].some((o) => o.value === v), value)) { await el.selectOption(value); return; }
  await p.click(`#sheet [data-more-${name}]`); await p.fill(`#sheet [name=new${name}]`, value); await p.click(`#sheet [data-add-${name}]`);
};
export const pick = (p, name, text) => p.locator(`#sheet [name=${name}] + span`, { hasText: text }).click();
/** Записи в приложение и обратно: через резервную копию, как это делает владелец. */
export const restore = async (p, items) => {
  const text = JSON.stringify(await seal(await deriveVault(PW), items.reduce((s, i) => put(s, i, 1), emptyState())));
  const file = { name: 'agent.json', mimeType: 'application/json', buffer: Buffer.from(text) };
  await p.click('.gear'); await p.click('[data-x=restore]'); await p.setInputFiles('#sheet [name=file]', file); await p.fill('#sheet [name=password]', PW); await save(p);
};
export const savedItems = async (p) => { await p.click('.gear'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('[data-x=backup]')]); await shutAll(p); const env = JSON.parse(fs.readFileSync(await d.path(), 'utf8')); return (await open(await deriveVault(PW, env.salt, env.iter), env)).items; };
export const narrow = async (d, n) => { await shot(d, n); await d.setViewportSize({ width: 320, height: 700 }); assert.ok(await d.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth && [...document.querySelectorAll('.seg button')].every((x) => x.scrollWidth <= x.clientWidth); }), `${n}@320`); await d.setViewportSize({ width: 390, height: 844 }); };
