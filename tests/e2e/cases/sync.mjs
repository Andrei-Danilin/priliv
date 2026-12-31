// GitHub, Google Drive, вкладки, локальная база.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { deriveVault, open } from '../../../js/crypto.js';
import { addPaper, tab, mk, shot, S, shutAll, save, PW, fresh, acc, main, gh, gd, U, START } from '../kit.mjs';

export default {
  'исходники документов: два устройства, без сети, удаление, выписка': async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); const pdf = Buffer.from('%PDF-1.4 секретный договор');
    const papers = async (p) => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); };
    const one = await fresh(); await acc(one, 'Один', '1000');
    // до подключения GitHub файл уже хранится и открывается
    await papers(one); await addPaper(one, 'docs'); await one.fill('#sheet [name=name]', 'Договор'); await one.fill('#sheet [name=date]', '2020-05-01');
    await one.setInputFiles('#sheet [name=files]', { name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10e6 + 1) }); await one.click('#sheet [type=submit]'); await one.locator('#sheet .err', { hasText: 'больше 10 МБ' }).waitFor(); assert.equal(await one.inputValue('#sheet [name=name]'), 'Договор');
    await one.setInputFiles('#sheet [name=files]', [{ name: 'фото <b>.png', mimeType: 'image/png', buffer: png }, { name: 'договор.pdf', mimeType: 'application/pdf', buffer: pdf }]); await one.click('#sheet [type=submit]');
    await one.locator('#sheet [data-doc]', { hasText: 'Договор' }).click(); assert.equal(await one.locator('#sheet [data-file]').count(), 2); await shot(one, '62-doc-files');
    await one.locator('#sheet [data-file]', { hasText: 'фото <b>.png' }).click(); await one.locator('#sheet img.scan').waitFor(); assert.match(await S(one).innerText(), /только на этом устройстве/); await shot(one, '63-file'); await shutAll(one);
    // без GitHub стирание предупреждает об исходниках, удалённый файл сразу пропадает с устройства
    await one.click('.gear'); await one.click('[data-x=wipe]'); await one.locator('[data-x=wipe]', { hasText: 'нет на GitHub: 2' }).waitFor(); await shutAll(one);
    const blobs = () => one.evaluate(() => new Promise((ok) => { const r = indexedDB.open('priliv'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => { r.result.close(); ok(q.result.filter((k) => k.startsWith('file:')).length); }; }; }));
    await papers(one); await one.click('#sheet [data-doc]'); await one.setInputFiles('#sheet [name=files]', { name: 'лишний.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await one.click('#sheet [type=submit]'); await one.locator('#sheet [data-tab=docs]').waitFor(); assert.equal(await blobs(), 3);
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
    await papers(one); await one.click('#sheet [data-new=csv]'); await one.setInputFiles('#sheet [name=files]', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('Date;Amount;Text\n2026-12-20;-5;Кофе\n2026-12-21;-7;Чай\n') }); await one.click('#sheet [type=submit]'); await one.locator('#sheet h2', { hasText: 'Проверь выписку' }).waitFor(); await one.click('#sheet [type=submit]'); await one.locator('#sheet [data-end]').waitFor(); await one.click('#sheet [data-close]');
    await one.locator('#sheet [data-doc]', { hasText: 'Выписка' }).click(); await one.locator('#sheet [data-file]', { hasText: 'x.csv' }).waitFor(); await one.click('#sheet [data-close]');
    await one.locator('#sheet [data-doc]', { hasText: 'Договор' }).click(); await one.click('#sheet [data-del]'); await one.click('#sheet [data-del]'); await shutAll(one);
    for (let i = 0; gh.docs.size !== 1 && i < 150; i++) await one.waitForTimeout(100);
    assert.equal(gh.docs.size, 1); await one.locator('.sync.ok').waitFor();
  },
  'второе устройство не стирает ручной курс': async () => {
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
    const p = await fresh(); await acc(p, 'Свой', '1'); await p.waitForTimeout(400);
    // на Drive уже лежит файл другого устройства с паролем PW
    const own = await fresh(); await acc(own, 'Один', '1000'); await own.waitForTimeout(400); await own.click('.gear'); await own.click('[data-x=google]'); await own.locator('.sync.ok').waitFor(); const before = gd.files.size; assert.equal(before, 1);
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
  'синхронизация идёт в фоне: сообщение, ошибка листом, правка во время отправки': async () => {
    const failed = (p) => p.locator('#sheet h2', { hasText: 'Не отправлено' });
    const toast = (p) => p.locator('#toast.on', { hasText: 'Синхронизировано с GitHub' });
    const p = await fresh(); await acc(p, 'Один', '1000'); await p.click('.gear'); await p.click('[data-x=github]'); await p.fill('#sheet [name=owner]', 'me'); await p.fill('#sheet [name=token]', 't0k'); await save(p); await toast(p).waitFor(); await p.locator('.sync.ok').waitFor();
    await p.locator('#toast:not(.on)').waitFor({ state: 'attached' });
    // пока идёт запрос, экран свободен: добавленный счёт не теряется и уходит следом
    let free; gh.wait = new Promise((ok) => { free = ok; }); let n = gh.sha;
    await p.click('#sync'); await p.locator('.sync.busy').waitFor(); assert.equal(await S(p).isVisible(), false);
    await acc(p, 'Два', '5'); assert.match(await main(p), /Два/); assert.equal(gh.sha, n); assert.equal(await p.locator('.sync.busy').count(), 1);
    gh.wait = null; free(); await toast(p).waitFor(); assert.equal(gh.sha, n + 1); await shot(p, '90-sync-toast');
    const sent = JSON.parse(Buffer.from(gh.file, 'base64')); const names = Object.values((await open(await deriveVault(PW, sent.salt), sent)).items).filter((i) => i.type === 'account').map((i) => i.name).sort(); assert.deepEqual(names, ['Два', 'Один']);
    // ошибка в фоне не закрывает начатый ввод, лист с ней появляется после
    gh.down = true; await acc(p, 'Три', '7'); await p.click('.plus'); await p.fill('#sheet [name=amount]', '12'); await p.locator('.sync.error').waitFor({ state: 'attached', timeout: 8000 }); await p.waitForTimeout(300);
    assert.equal(await p.inputValue('#sheet [name=amount]'), '12'); assert.equal(await failed(p).count(), 0); await p.click('#sheet [data-close]'); await failed(p).waitFor(); assert.match(await S(p).innerText(), /GitHub ответил 500/); assert.match(await S(p).innerText(), /сохранены на этом устройстве/); await shot(p, '91-sync-error');
    // та же ошибка сама второй раз не появляется, на нажатие — отвечает
    await p.click('#sheet [data-close]'); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(800); assert.equal(await S(p).isVisible(), false); await p.click('#sync'); await failed(p).waitFor();
    gh.down = false; n = gh.sha; await p.click('#sheet [data-x=again]'); await toast(p).waitFor(); assert.equal(gh.sha, n + 1); assert.equal(await S(p).isVisible(), false);
    // из настроек: введённое остаётся, строка о состоянии обновляется, ответ виден поверх листа
    gh.down = true; await p.click('.gear'); await p.fill('#sheet [name=rate_ARS]', '1500'); await tab(p, 'data'); await p.click('#sheet [data-x=now]'); await failed(p).waitFor(); gh.down = false; await p.click('#sheet [data-x=again]'); await toast(p).waitFor(); await p.locator('#sheet [data-sync]', { hasText: 'Всё сохранено' }).waitFor(); await shot(p, '92-sync-settings');
    assert.ok(await p.evaluate(() => document.querySelector('#toast').matches(':popover-open'))); assert.equal(await p.inputValue('#sheet [name=rate_ARS]'), '1500'); await shutAll(p);
    // без сети: сама молчит, на нажатие отвечает
    await p.locator('#toast:not(.on)').waitFor({ state: 'attached' }); gh.cut = true; await acc(p, 'Четыре', '9'); await p.waitForTimeout(3500); assert.equal(await S(p).isVisible(), false); assert.equal(await p.locator('.sync.wait').count(), 1);
    await p.emulateMedia({ colorScheme: 'dark' }); await p.click('#sync'); await failed(p).waitFor(); assert.match(await S(p).innerText(), /уйдут сами/); await shot(p, '93-sync-offline-dark');
    n = gh.sha; await p.click('#sheet [data-close]'); gh.cut = false; await p.evaluate(() => window.dispatchEvent(new Event('online'))); await toast(p).waitFor(); assert.equal(gh.sha, n + 1); await shot(p, '94-sync-toast-dark');
  },
  'смена пароля: GitHub, исходники, второе устройство, обрыв': async () => {
    const NEW = 'мята кресло туман якорь'; const THIRD = 'якорь туман кресло мята';
    const connect = async (p) => { await p.click('.gear'); await p.click('[data-x=github]'); await p.fill('#sheet [name=owner]', 'me'); await p.fill('#sheet [name=token]', 't0k'); await save(p); await p.locator('.sync.ok').waitFor(); };
    const change = async (p, pw) => { await p.click('.gear'); await p.click('[data-x=password]'); await p.fill('#sheet [name=password]', pw); await p.fill('#sheet [name=again]', pw); await p.click('#sheet [type=submit]'); };
    const enter = async (p, pw) => { await p.locator('#sheet h2', { hasText: 'Пароль от данных' }).waitFor(); await p.fill('#sheet [name=password]', pw); await p.click('#sheet [type=submit]'); await p.locator('.sync.ok').waitFor(); };
    const salts = () => new Set([gh.file, ...gh.docs.values()].map((x) => JSON.parse(Buffer.from(x, 'base64')).salt));
    const doc = async (p) => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); await tab(p, 'docs'); };
    const one = await fresh(); await acc(one, 'Один', '1000');
    await doc(one); await addPaper(one, 'docs'); await one.fill('#sheet [name=name]', 'Договор'); await one.fill('#sheet [name=date]', '2020-05-01'); await one.setInputFiles('#sheet [name=files]', { name: 'д.txt', mimeType: 'text/plain', buffer: Buffer.from('секрет') }); await one.click('#sheet [type=submit]'); await one.locator('#sheet [data-doc]').waitFor(); await shutAll(one);
    // без подключения пароль меняется на устройстве, исходник открывается
    await one.click('.gear'); await one.click('[data-x=password]'); await one.fill('#sheet [name=password]', '123456789012345'); await one.click('#sheet [type=submit]'); await one.locator('#sheet .err', { hasText: 'легко подобрать' }).waitFor();
    await one.click('#sheet [data-random]'); await one.locator('#sheet [data-made]', { hasText: 'KeePass' }).waitFor(); assert.match(await one.inputValue('#sheet [name=password]'), /^\S{29}$/); await shot(one, '90-password');
    await one.click('#sheet [type=submit]'); await one.locator('#sheet .err', { hasText: 'не совпадают' }).waitFor(); await shutAll(one);
    await change(one, 'первый временный пароль'); await one.locator('#toast.on', { hasText: 'Пароль изменён' }).waitFor(); await shutAll(one);
    const read = async (p) => { await doc(p); await p.locator('#sheet [data-doc]').click(); await p.locator('#sheet [data-file]').click(); const [d] = await Promise.all([p.waitForEvent('download'), p.click('#sheet [data-save]')]); assert.equal(fs.readFileSync(await d.path(), 'utf8'), 'секрет'); await shutAll(p); };
    await read(one); await one.reload(); await one.locator('.now').waitFor(); await read(one);
    // GitHub: второе устройство подключено и ничего не знает о смене
    await connect(one); for (let i = 0; gh.docs.size < 1 && i < 100; i++) await one.waitForTimeout(100); await one.locator('.sync.ok').waitFor();
    const two = await mk({ colorScheme: 'dark' }); await two.goto(U); await shot(two, '91-password-new-dark', true); await two.click('[data-g=join]'); await two.fill('[name=owner]', 'me'); await two.fill('[name=token]', 't0k'); await two.fill('[name=password]', 'первый временный пароль'); await two.locator('#gate .check span').first().click(); await two.click('#gate [type=submit]'); await two.locator('.sync.ok').waitFor();
    // GitHub не ответил: пароль прежний, ввод на месте
    gh.down = true; const was = [...salts()]; await change(one, NEW); await one.locator('#sheet .err', { hasText: 'GitHub ответил 500' }).waitFor(); assert.deepEqual([...salts()], was); gh.down = false;
    await one.click('#sheet [type=submit]'); await one.locator('#toast.on', { hasText: 'Пароль изменён' }).waitFor(); await shutAll(one); await one.locator('.sync.ok').waitFor();
    assert.equal(salts().size, 1); assert.notEqual([...salts()][0], was[0]);
    await read(one); await acc(one, 'После', '5');
    await two.locator('main').waitFor(); await acc(two, 'Со второго', '7'); await enter(two, NEW); assert.match(await main(two), /Со второго/); await read(two);
    // вход: прежний пароль не подходит, новый открывает
    await one.click('.gear'); await one.click('[data-x=lock]'); await one.locator('#gate [name=password]').waitFor(); await one.fill('[name=password]', PW); await one.click('#gate [type=submit]'); await one.locator('#gate .err', { hasText: 'не подошёл' }).waitFor();
    await one.fill('[name=password]', NEW); await one.locator('#gate .check span').first().click(); await one.click('#gate [type=submit]'); await one.locator('.sync.ok').waitFor(); assert.match(await main(one), /После/); assert.match(await main(one), /Со второго/);
    // приложение закрыли сразу после записи на GitHub: устройство спросит новый пароль, всё на месте
    let closed; const halted = new Promise((ok) => { closed = ok; }); gh.halt = async () => { gh.halt = null; closed(); };
    await change(one, THIRD); await halted; await one.reload(); await enter(one, THIRD); assert.match(await main(one), /После/); await read(one); assert.equal(salts().size, 1);
  },
  'смена пароля: Google Drive и два устройства': async () => {
    const NEW = 'мята кресло туман якорь';
    const one = await fresh(); await acc(one, 'Один', '1000'); await one.click('.gear'); await one.click('[data-x=google]'); await one.locator('.sync.ok').waitFor();
    const two = await mk(); await two.goto(U); await two.click('[data-g=drive]'); await two.fill('[name=password]', PW); await two.locator('#gate .check span').first().click(); await two.click('#gate [type=submit]'); await two.locator('.sync.ok').waitFor(); await acc(two, 'Два', '5'); await two.waitForTimeout(3500); assert.equal(gd.files.size, 2);
    await one.click('.gear'); await one.click('[data-x=password]'); await one.fill('#sheet [name=password]', NEW); await one.fill('#sheet [name=again]', NEW); await one.click('#sheet [type=submit]'); await one.locator('#toast.on', { hasText: 'Пароль изменён' }).waitFor(); await shutAll(one); await one.locator('.sync.ok').waitFor();
    assert.match(await main(one), /Два/); assert.equal(gd.files.size, 1);
    await acc(two, 'Три', '7'); await two.locator('#sheet h2', { hasText: 'Пароль от данных' }).waitFor(); await two.fill('#sheet [name=password]', NEW); await two.click('#sheet [type=submit]'); await two.locator('.sync.ok').waitFor(); assert.equal(gd.files.size, 2);
    await one.reload(); await one.locator('.sync.ok').waitFor(); await one.locator('main >> text=Три').waitFor(); assert.equal(gd.files.size, 2);
  },
};
