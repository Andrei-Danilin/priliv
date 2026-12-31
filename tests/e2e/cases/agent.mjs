// Агент, чат, документы, база знаний.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { deriveVault, seal, open } from '../../../js/crypto.js';
import { emptyState, put } from '../../../js/domain.js';
import { plus, NEW_ACC, addPaper, giveKey, mk, shot, S, shutAll, save, PW, fresh, acc, main, pick, savedItems, narrow, gh, gemini, claude, U, reset } from '../kit.mjs';

export default {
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
      const read = async (name, mimeType) => { await p.click('#sheet [data-new=read]'); await title('PDF или фото'); await p.setInputFiles('#sheet [name=file]', { name, mimeType, buffer: Buffer.from('файл') }); };
      const go = () => p.click('#sheet [type=submit]');
      // без ключа сначала просим ключ; неверный ключ виден сразу при чтении
      await papers(); await p.click('#sheet [data-new=read]'); await title('Ключ агента'); await narrow(p, `33-key-${k}`); await giveKey(p, 'gemini', 'bad'); await title('PDF или фото');
      await p.setInputFiles('#sheet [name=file]', { name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('файл') }); await shot(p, `34-read-${k}`); await go(); await err(/не принял ключ/); await shutAll(p);
      await p.click('[data-act=settings]'); await p.click('#sheet [data-x=ai]'); await giveKey(p, 'gemini', 'g-key'); await title('Настройки'); assert.equal(await p.locator('#sheet [data-x=ai]').innerText(), 'Агент: Gemini'); await shutAll(p); await p.reload(); await p.locator('.now').waitFor();
      gemini.answer = { name: 'Тарифы <b>', date: '2026-11-01', terms: [{ kind: 'transfer', value: 1.125, unit: 'pct', min: 10, max: null, currency: 'USD', text: 'SWIFT', page: 3, quote: '1,125 %' }, { kind: 'upkeep', value: 5, unit: 'sum', min: null, max: null, currency: null, text: null, page: 1, quote: '5 в месяц' }] };
      await papers(); await read('a.pdf', 'application/pdf'); await go(); await title('Проверь правки'); assert.match(await p.locator('[data-sum]').innerText(), /Отмечено 2 из 3/); assert.match(await S(p).innerText(), /Валюта: не заполнено/); await shot(p, `35-terms-${k}`);
      await go(); await p.locator('#sheet [data-term]').waitFor(); assert.match(await p.locator('#sheet [data-term]').innerText(), /1,125%, не меньше 10 USD/); assert.match(await p.locator('#sheet [data-term]').innerText(), /не проверено/); assert.match(await p.locator('#sheet [data-doc]').innerText(), /Тарифы <b>/);
      await p.click('#sheet [data-doc]'); await p.locator('#sheet [data-file]', { hasText: 'a.pdf' }).waitFor(); await p.click('#sheet [data-close]'); // исходник остался при документе
      await shutAll(p); await papers(); await p.click('#sheet [data-new=csv]'); await title('Выписки из банка'); assert.match(await S(p).innerText(), /уйдут в Google/);
      gemini.answer = { balances: [{ currency: 'USD', opening: 1000, closing: 1100 }], rows: [{ date: '2026-12-10', text: 'Tienda', amount: -1500, currency: 'USD' }, { date: '2026-12-11', text: 'Cliente', amount: 1500.5, currency: 'USD' }] };
      await p.setInputFiles('#sheet [name=files]', { name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 1]) }); await go(); await title('Проверь выписку'); assert.match(await S(p).innerText(), /не сходятся с остатками выписки на 99,5/); assert.match(await p.locator('#sheet [data-parts]').innerText(), /−1\s500 USD[\s\S]*\+1\s500,5 USD/); await shot(p, `36-photo-${k}`);
      await go(); await title('Один'); assert.match(await S(p).innerText(), /Нет у меня/); await shutAll(p);
      const [pdf, jpg] = gemini.asked; assert.equal(gemini.asked.length, 2); assert.equal(pdf.input[0].type, 'document'); assert.equal(jpg.input[0].type, 'image'); assert.ok(!JSON.stringify(gemini.asked).includes('Один')); // кроме файла ничего не уходит
      // незнакомая таблица: агенту уходит только её начало, столбцы он называет номерами, суммы считает приложение
      gemini.answer = { head: 0, date: 1, text: 2, amount: null, debit: 3, credit: 4, currency: null, balance: 5, fee: null, state: null, order: 'dmy', flip: false };
      await papers(); await p.click('#sheet [data-new=csv]'); await p.setInputFiles('#sheet [name=files]', { name: 'b.csv', mimeType: 'text/csv', buffer: Buffer.from('Nro;Alta;Que;Sale;Entra;Queda\n1;14/12/2026;Kiosco;10,00;;990,00\n2;15/12/2026;Cobro;;30,00;1.020,00\n') }); await go(); await title('Проверь выписку');
      assert.match(await p.locator('[data-verdict]').innerText(), /сошлись[\s\S]*Прочитал агент/); assert.match(await p.locator('#sheet [data-parts]').innerText(), /−10 USD[\s\S]*\+30 USD/); assert.match(JSON.stringify(gemini.asked.at(-1)), /Entra/); await shutAll(p);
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
      await p.click('#sheet [data-term]'); await title('Условие'); await go(); await title('Чайник'); await addPaper(p, 'docs'); await title('Новый документ'); await p.fill('#sheet [name=name]', 'Гарантия'); await p.fill('#sheet [name=date]', '2026-12-20'); await go(); await title('Чайник'); assert.equal(await p.locator('#sheet [data-doc]').count(), 2); await p.click('#sheet [data-close]');
      // удаление операции уносит документы
      await title('Операция'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /её документы/); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' });
      items = Object.values(await savedItems(p)).filter((i) => !i.deleted); assert.ok(!items.some((i) => ['doc', 'term', 'file', 'tx'].includes(i.type)));
      // доход в другой валюте: сумма сама не ставится, по курсу берётся кнопкой; без условий сохраняется сам документ
      await p.click('nav [data-go=home]'); await p.click('[data-act=add]'); await kind('Доход'); await p.click('#sheet [data-ask=doc]'); await title('Из документа'); await p.setInputFiles('#sheet [name=file]', png);
      reply({ name: 'Проект', amount: 93.4, currency: 'EUR', date: '2026-12-22', quote: '93.40' }); await go(); await title('Новая операция'); assert.equal(await val('amount'), ''); assert.match(await S(p).innerText(), /93,4 EUR, а счёт в другой валюте/); await narrow(p, `83-receipt-rate-${k}`);
      await p.click('#sheet [data-take]'); assert.equal(await val('amount'), '100'); await go(); await title('Проверь правки'); await go(); await S(p).waitFor({ state: 'hidden' });
      items = Object.values(await savedItems(p)).filter((i) => !i.deleted); assert.deepEqual([items.find((i) => i.type === 'tx').kind, items.filter((i) => i.txId).map((i) => i.type)], ['income', ['doc']]);
      // счёт сменили — сумма из чека не остаётся числом в чужой валюте, а при возврате встаёт снова
      await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', 'Евро'); await p.selectOption('#sheet [name=currency]', 'EUR'); await p.fill('#sheet [name=balance]', '10'); await save(p);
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
      const more = async (name, currency, balance) => { await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', name); await p.selectOption('#sheet [name=currency]', currency); await p.fill('#sheet [name=balance]', balance); await save(p); };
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
      const sub = async () => { await p.click('nav [data-go=plan]'); await plus(p, 'subs'); await title('Новая подписка'); };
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
      await p.locator('#sheet [data-term]', { hasText: 'не вернут' }).click(); await title('Условие'); assert.equal(await p.locator('#sheet a.btn').getAttribute('href'), url); await go(); await title('Музыка'); await addPaper(p, 'terms'); await p.fill('#sheet [name=value]', '5'); await go(); await title('Музыка'); assert.equal(await p.locator('#sheet [data-term]').count(), 4); await p.click('#sheet [data-close]');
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
      // страница прошлого прохода ещё синхронизируется и записала бы сюда свои данные
      await reset();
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
  },
};
