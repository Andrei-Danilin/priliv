// Операции, доходы, выписка, фильтр.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { plus, tab, shot, S, shutAll, save, fresh, acc, main, delAcc, pick, restore, savedItems, narrow, out, bybit } from '../kit.mjs';

export default {
  'доходы, декларации и происхождение денег': async () => {
    const p = await fresh(); await acc(p, 'Один', '0'); await acc(p, 'Два', '0');
    const income = async (sum) => { await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Доход' }).click(); await p.fill('#sheet [name=amount]', sum); await pick(p, 'accountId', 'Один'); };
    await p.click('.gear'); await p.click('#sheet [data-x=laws]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Отчёт <b>'); await p.selectOption('#sheet [name=country]', 'BR');
    await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /срок подачи/);
    await p.fill('#sheet [name=date0]', '2027-01-15'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-id]', { hasText: 'Отчёт <b>' }).waitFor();
    await p.click('#sheet [data-id]'); assert.equal(await p.inputValue('#sheet [name=year1]'), '2027'); await shutAll(p);
    assert.match(await p.locator('.strip.warn').innerText(), /Отчёт <b> за 2026 год: подать\s+15 января, через 20 дней/);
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
    await p.click('nav [data-go=home]'); assert.equal(await p.locator('.strip.warn').count(), 0);
    // перевод 350: 100 и 300 пришли в один день, известно, сколько подтверждено
    await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Перевод' }).click(); await p.fill('#sheet [name=amount]', '400'); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два'); await save(p);
    await p.locator('main [data-act=account]', { hasText: 'Два' }).click(); await p.click('#sheet [data-money]'); assert.match(await S(p).innerText(), /Подтверждено 75%/); assert.equal(await p.locator('#sheet [data-from]').count(), 2);
    await p.locator('#sheet [data-from]', { hasText: 'Аванс' }).click(); assert.equal(await p.inputValue('#sheet [name=proof]'), 'Папка'); await shutAll(p);
    // декларация удалена, доход остался
    await p.click('.gear'); await p.click('#sheet [data-x=laws]'); await p.click('#sheet [data-id]'); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /у доходов: 1/); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-id]').count(), 0);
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
  'сверка: черновики, закрытие, поздняя запись, следующая выписка': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o);
      await restore(p, [{ id: 'a', type: 'account', name: 'Один <b>', currency: 'USD', opening: 1000 }, { id: 'b', type: 'account', name: 'Два', currency: 'USD', opening: 0 },
        { id: 't1', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'a', amount: 4.5, category: 'Кафе', note: 'Café' }, { id: 't2', type: 'tx', kind: 'expense', date: '2026-12-23', accountId: 'a', amount: 80, category: 'Кафе', note: 'Ещё не в банке' },
        { id: 't0', type: 'tx', kind: 'expense', date: '2026-12-10', accountId: 'b', amount: 1, category: 'Здоровье', note: 'Farmacia' },
        { id: 'r', type: 'rule', kind: 'income', name: 'Контракт', amount: 500, currency: 'USD', accountId: 'a', freq: 'once', start: '2026-12-22' }]);
      const bal = async () => { await p.click('nav [data-go=home]'); return p.locator('main [data-act=account]', { hasText: 'Один' }).innerText(); };
      const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const text = () => S(p).innerText();
      const upload = async (files) => { await p.click('#sheet [data-load]'); await title('Выписки из банка'); await p.setInputFiles('#sheet [name=files]', files.map(([name, body]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(body) }))); await p.click('#sheet [type=submit]'); };
      const hub = async () => { await p.click('nav [data-go=home]'); await p.click('main .btn[data-act=statements]'); await title('Сверка с банком'); };
      await hub(); await upload([['x.csv', 'просто текст']]); await p.locator('#sheet .err', { hasText: 'Не нашёл' }).waitFor(); await p.setInputFiles('#sheet [name=files]', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1') }); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'читает агент' }).waitFor(); await shutAll(p);
      const csv = 'Fecha;Concepto;Importe;Saldo\n01/12/2026;Café;-4,50;995,50\n19/12/2026;<b>Tienda</b>;-120,00;875,50\n20/12/2026;Farmacia;-20,00;855,50\n21/12/2026;Comisión;-3,25;852,25\n23/12/2026;Cliente;500,00;1.352,25\n';
      await hub(); await upload([['банк.csv', csv]]); await title('Проверь выписку');
      assert.match(await text(), /Строки сошлись с остатками/); assert.equal(await p.inputValue('#sheet [name=end0]'), '1 352,25'); await narrow(p, `28-import-${k}`);
      await p.click('#sheet summary'); await shot(p, `29-columns-${k}`);
      // другой столбец суммы: видно, что строки не сходятся
      await p.selectOption('#sheet [name=amount]', { label: 'Saldo' }); assert.match(await p.locator('[data-verdict]').innerText(), /не сходятся/); await p.selectOption('#sheet [name=amount]', { label: 'Importe' }); assert.match(await p.locator('[data-verdict]').innerText(), /сошлись/);
      await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Выбери счёт' }).waitFor(); await p.selectOption('#sheet [name=acc0]', 'a'); await p.click('#sheet [type=submit]'); await title('Один <b>');
      assert.match(await text(), /В банке на 23 дек[\s\S]*1\s352,25 USD[\s\S]*В «Приливе»[\s\S]*915,5 USD[\s\S]*Разница[\s\S]*\+436,75 USD/); assert.match(await text(), /4 строк нет у меня, 1 операции нет в банке/);
      assert.deepEqual(await p.locator('#sheet [data-tab] small').allInnerTexts(), ['4', '1', '1']); assert.match(await text(), /<b>Tienda<\/b>/); assert.match(await text(), /Похоже на «Здоровье»/); assert.match(await text(), /По плану: Контракт/); await narrow(p, `30-settle-${k}`);
      // сама загрузка ничего не записала
      await shutAll(p); assert.equal(Object.values(await savedItems(p)).filter((x) => x.type === 'tx').length, 3); await shutAll(p); await hub(); await p.locator('#sheet [data-doc]', { hasText: 'Нет у меня: 4' }).click(); await title('Один <b>');
      await tab(p, 'extra'); assert.match(await text(), /Ещё не в банке/); await tab(p, 'same'); assert.match(await text(), /в банке: Café/); await tab(p, 'missing');
      // галочка записывает сразу, строка открывает заполненную форму
      await p.locator('#sheet li', { hasText: 'Cliente' }).locator('[data-quick]').click(); await p.locator('#sheet [data-tab=missing] small', { hasText: '3' }).waitFor();
      await p.locator('#sheet [data-line]', { hasText: 'Comisión' }).click(); await title('Новая операция'); assert.equal(await p.inputValue('#sheet [name=amount]'), '3,25'); assert.equal(await p.inputValue('#sheet [name=note]'), 'Comisión'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-tab=missing] small', { hasText: '2' }).waitFor();
      await p.click('#sheet [data-end]'); await title('Закрыть сверку'); assert.match(await text(), /Непонятно что[\s\S]*−120 USD[\s\S]*Здоровье[\s\S]*−20 USD[\s\S]*на −140 USD[\s\S]*1\s272,25 USD[\s\S]*Разница −80 USD/); await narrow(p, `31-close-${k}`);
      await p.click('#sheet [type=submit]'); await title('Сверка с банком'); assert.match(await text(), /Сверено по 23 дек[\s\S]*не расписано −140 USD/); await narrow(p, `32-statements-${k}`); await shutAll(p); assert.match(await bal(), /1\s272,25/);
      // строку закрытой сверки расписали позже: остаток тот же, общая операция меньше
      await hub(); await p.locator('#sheet [data-doc]', { hasText: 'Один' }).click(); await p.locator('#sheet [data-quick]').click(); await p.locator('#sheet', { hasText: '−120 USD' }).waitFor(); assert.equal(await p.locator('#sheet [data-line]').count(), 1); assert.match(await p.locator('#sheet [data-file]').innerText(), /банк\.csv/); await shutAll(p); assert.match(await bal(), /1\s272,25/);
      // тот же файл и следующая выписка вместе; столбцы переставлены, но формат знаком, поэтому вопросов нет
      await hub(); await upload([['банк.csv', csv], ['ещё.csv', 'Saldo;Nro;Concepto;Fecha;Importe\n1.352,25;7;Cliente;23/12/2026;500,00\n1.272,25;8;Restaurante;24/12/2026;-80,00\n1.262,25;9;Kiosco;25/12/2026;-10,00\n']]);
      await title('Сверка с банком'); await p.locator('#sheet [data-doc]', { hasText: 'Нет у меня: 1' }).click(); await title('Один <b>'); assert.deepEqual(await p.locator('#sheet [data-tab] small').allInnerTexts(), ['1', '0', '1']); assert.match(await text(), /Разница[\s\S]*−10 USD[\s\S]*Не показано: 1 строка/);
      // удаление: записанное из выписки остаётся
      await p.click('#sheet [data-line]'); await p.click('#sheet [type=submit]'); await p.locator('#sheet', { hasText: 'Всё сошлось' }).waitFor(); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /операции останутся/); await p.click('#sheet [data-del]'); await title('Сверка с банком'); await shutAll(p);
      assert.match(await bal(), /1\s262,25/); await p.click('nav [data-go=ops]'); assert.match(await main(p), /Kiosco/);
    }
  },
  'сверка: две валюты в файле, перевод между своими, напоминание': async () => {
    const p = await fresh(); const old = { type: 'doc', kind: 'statement', name: 'Выписка', from: '2026-10-01', to: '2026-10-31', lines: [] };
    await restore(p, [{ id: 'a', type: 'account', name: 'Доллары', currency: 'USD', opening: 100 }, { id: 'e', type: 'account', name: 'Евро', currency: 'EUR', opening: 50 }, { id: 'c', type: 'account', name: 'Копилка', currency: 'USD', opening: 0 },
      { ...old, id: 'd1', accountId: 'a' }, { ...old, id: 'd2', accountId: 'e' }, { ...old, id: 'd3', accountId: 'c' }]);
    assert.match(await main(p), /Пора сверить с банком: 3 счёта[\s\S]*Сверено по 31 октября/); await p.locator('.strip [data-act=statements]').click();
    await p.click('#sheet [data-load]'); await p.setInputFiles('#sheet [name=files]', [{ name: 'пусто.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Type,Amount,Balance\n2026-12-01,Opening balance,,$0.00\n') }, { name: 'мульти.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Description,Amount,Currency,Balance\n2026-12-01,To savings,-40.00,USD,60.00\n2026-12-02,Shop,-5.00,EUR,45.00\n') }, { name: 'копилка.csv', mimeType: 'text/csv', buffer: Buffer.from('Date;Text;Sum;Balance\n2026-12-02;Top up;40;40\n') }]); await p.click('#sheet [type=submit]');
    await p.locator('#sheet h2', { hasText: 'Проверь' }).waitFor(); assert.match(await p.locator('#toast').innerText(), /«пусто\.csv»: операций за период не было/); assert.equal(await p.locator('#sheet [data-parts] section').count(), 2); await p.selectOption('#sheet [name=acc0]', 'a'); await p.selectOption('#sheet [name=acc1]', 'e'); await p.click('#sheet [type=submit]');
    await p.locator('#sheet', { hasText: 'копилка.csv' }).waitFor(); await p.selectOption('#sheet [name=acc0]', 'c'); await p.click('#sheet [type=submit]');
    await p.locator('#sheet h3', { hasText: 'Не закончены' }).waitFor(); assert.equal(await p.locator('#sheet [data-doc]', { hasText: 'Нет у меня: 1' }).count(), 3); await shot(p, '33-many');
    await p.locator('#sheet [data-doc]', { hasText: 'Копилка' }).first().click(); assert.match(await S(p).innerText(), /Похоже на перевод: Доллары/); await p.click('#sheet [data-quick]'); await p.locator('#sheet', { hasText: 'Всё сошлось' }).waitFor(); await p.click('#sheet [data-close]');
    assert.equal(await p.locator('#sheet [data-doc]', { hasText: 'Все строки записаны' }).count(), 2); await shutAll(p); assert.match(await main(p), /Сверка не закончена: 3/); await shot(p, '34-notice');
    const move = Object.values(await savedItems(p)).find((x) => x.kind === 'transfer'); assert.deepEqual([move.accountId, move.toAccountId, move.amount, move.date], ['a', 'c', 40, '2026-12-01']);
  },
  'Bybit: ключ только на чтение, загрузка в сверку, вывод как обмен': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const text = () => S(p).innerText(); const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor();
      const move = (id, day, dir, amt, type) => ({ memberId: 'MEMBER1', currency: 'USDT', ioDirection: dir, txnAmt: amt, createTime: String(Date.parse(`${day}T12:00:00Z`) / 1000), showBusiTypeEn: type, descriptionEn: type, currcCursor: id });
      Object.assign(bybit, { site: k === 'dark' ? 'eu' : 'com', readOnly: 0, balance: '40', earn: '400', usdc: '25', list: [move('0', '2026-12-23', 'I', '60', 'Earn: Flexible Redemption'), move('2', '2026-12-24', 'O', '100', 'Withdraw <b>'), move('1', '2026-12-22', 'I', '40', 'Deposit')] });
      await restore(p, [{ id: 'sv', type: 'service', kind: 'cash', name: 'Дом' }, { id: 'a', type: 'account', name: 'Биржа', currency: 'USDT', opening: 500 }, { id: 'n', type: 'account', name: 'Песо', currency: 'ARS', opening: 0, serviceId: 'sv' },
        { id: 't1', type: 'tx', kind: 'income', date: '2026-12-22', accountId: 'a', amount: 40, category: 'Прочее' }]);
      await p.click('nav [data-go=home]'); await p.click('main .btn[data-act=statements]'); await title('Сверка с банком'); await p.click('#sheet [data-bybit=key]'); await title('Bybit');
      const connect = async (key, secret) => { await p.fill('#sheet [name=key]', key); await p.fill('#sheet [name=secret]', secret); await p.click('#sheet [type=submit]'); }; const err = (t) => p.locator('#sheet .err', { hasText: t }).waitFor();
      assert.equal(await p.getAttribute('#sheet [name=secret]', 'type'), 'password'); await narrow(p, `35-bybit-key-${k}`);
      await connect('KEY1', ''); await err('и ключ, и секрет'); await connect('ключ', 'x'); await err('латинские'); await connect('KEY1', 'WRONG'); await err('Проверь секрет'); await connect('KEY1', 'SECRET1'); await err('не только читать');
      bybit.readOnly = 1; await p.click('#sheet [type=submit]'); await title('Сверка с банком'); assert.match(await text(), /Ключ действует до 2 янв/); await narrow(p, `36-bybit-hub-${k}`);
      await p.click('#sheet [data-bybit=load]'); await title('Ещё на Bybit'); assert.match(await text(), /есть 25 USDC/); await p.click('#sheet [type=submit]'); await err('записаны ли'); await narrow(p, `39-bybit-coin-${k}`); await p.click('#sheet [data-close]'); await title('Сверка с банком'); await p.click('#sheet [data-doc]'); await title('Биржа'); assert.match(await text(), /Funding 40 USDT, Earn 400 USDT[\s\S]*440 USDT/); assert.doesNotMatch(await text(), /Redemption/); assert.match(await text(), /Withdraw <b>[\s\S]*Похоже на обмен: Песо/); assert.equal(await p.locator('#sheet [data-quick]').count(), 0); await narrow(p, `37-bybit-${k}`);
      // загрузка сама ничего не записала; строка открывает перевод, сколько пришло — вписывает владелец
      await p.click('#sheet [data-line]'); assert.equal(await p.inputValue('#sheet [name=amount]'), '100'); assert.equal(await p.locator('#sheet [name=toAccountId]:checked + span').innerText(), 'Песо'); await shot(p, `38-bybit-swap-${k}`);
      await p.fill('#sheet [name=toAmount]', '150000'); await p.click('#sheet [type=submit]'); await p.locator('#sheet', { hasText: 'Всё сошлось' }).waitFor();
      // ключ переживает перезапуск, на диске и в общих данных его нет открыто; повтор не создаёт вторую сверку
      await shutAll(p); const kept = JSON.stringify(await savedItems(p)); assert.doesNotMatch(kept, /SECRET1|KEY1|MEMBER1/); assert.match(await main(p), /Ключ Bybit действует до 2 января/);
      const disk = await p.evaluate(async () => { const db = await new Promise((ok) => { indexedDB.databases().then(([d]) => { const q = indexedDB.open(d.name); q.onsuccess = () => ok(q.result); }); }); const all = []; for (const n of db.objectStoreNames) all.push(await new Promise((ok) => { const q = db.transaction(n).objectStore(n).getAll(); q.onsuccess = () => ok(q.result); })); return JSON.stringify(all); });
      assert.doesNotMatch(disk, /SECRET1/);
      bybit.list.push(move('3', '2026-12-25', 'O', '7', 'P2P')); bybit.balance = '33';
      await p.locator('.strip', { hasText: 'Ключ Bybit' }).locator('[data-act=statements]').click(); await title('Сверка с банком'); await p.click('#sheet [data-bybit=load]'); await title('Ещё на Bybit'); await pick(p, 'c_USDC', 'Да, на'); await p.click('#sheet [type=submit]'); await title('Сверка с банком'); assert.match(await text(), /Bybit USDC|Биржа USDC/); await p.locator('#sheet [data-doc]', { hasNotText: 'USDC' }).first().click(); await title('Биржа'); assert.match(await text(), /Вместе на Bybit[\s\S]*458 USD/); await narrow(p, `40-bybit-both-${k}`); assert.deepEqual(await p.locator('#sheet [data-tab] small').allInnerTexts(), ['1', '0', '2']);
      await shutAll(p); const docs = Object.values(await savedItems(p)).filter((x) => !x.deleted); assert.equal(docs.filter((x) => x.type === 'doc').length, 2); assert.equal(docs.filter((x) => x.type === 'file').length, 2); assert.equal(docs.find((x) => x.kind === 'transfer').toAmount, 150000);
      assert.deepEqual(docs.filter((x) => x.type === 'account' && x.currency !== 'ARS').map((x) => x.opening).sort((a, b) => a - b), [25, 475]);
      // обе монеты уже со счетами: вопроса больше нет
      await p.click('main .btn[data-act=statements]'); await p.click('#sheet [data-bybit=load]'); await p.locator('#sheet .busy').waitFor({ state: 'detached' }); await title('Сверка с банком'); await p.click('#sheet [data-bybit=key]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet', { hasText: 'Подключить Bybit' }).waitFor();
    }
  },
  'Bybit: обмен USDC на USDT записывается переводом, общая сумма не растёт': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const text = () => S(p).innerText();
      const swap = (id, day, got, gave) => [['USDT', got], ['USDC', -gave]].map(([currency, change]) => ({ id: `${id}${currency}`, orderId: id, type: 'TRADE', currency, change: String(change), transactionTime: String(Date.parse(`${day}T12:00:00Z`)) }));
      Object.assign(bybit, { site: 'com', readOnly: 1, balance: '0', earn: '440', usdc: '460', list: [{ currency: 'USDT', ioDirection: 'O', txnAmt: '5', createTime: String(Date.parse('2026-12-23T12:00:00Z') / 1000), showBusiTypeEn: 'Withdraw', descriptionEn: 'Withdraw', currcCursor: 'w' }], log: swap('x', '2026-12-24', 200, 200.5) });
      await restore(p, [{ id: 'a', type: 'account', name: 'Биржа USDT', currency: 'USDT', opening: 905 }, { id: 't1', type: 'tx', kind: 'expense', date: '2026-12-23', accountId: 'a', amount: 5, category: 'Другое' }]);
      const sums = async () => { await shutAll(p); const x = Object.values(await savedItems(p)).filter((i) => !i.deleted); return [x.filter((i) => i.kind === 'transfer').map((i) => [i.amount, i.toAmount]), x.filter((i) => i.type === 'account').map((i) => i.opening)]; };
      await p.click('nav [data-go=home]'); await p.click('main .btn[data-act=statements]'); await p.click('#sheet [data-bybit=key]'); await p.fill('#sheet [name=key]', 'KEY1'); await p.fill('#sheet [name=secret]', 'SECRET1'); await p.click('#sheet [type=submit]'); await title('Сверка с банком');
      await p.click('#sheet [data-bybit=load]'); await title('Ещё на Bybit'); assert.match(await text(), /обмен между монетами запишется переводом/); await p.click('#sheet [type=submit]'); await title('Сверка с банком'); assert.match(await text(), /Биржа USDC/);
      assert.deepEqual(await sums(), [[[200.5, 200]], [244.5, 660.5]]); await shutAll(p); await p.click('nav [data-go=home]'); await p.click('main .btn[data-act=statements]');
      // новый обмен: закрываем одну сверку, вторая половина списывается сама
      bybit.earn = '540'; bybit.usdc = '360'; bybit.log.push(...swap('y', '2026-12-25', 100, 100));
      await p.click('#sheet [data-bybit=load]'); await p.locator('#sheet .busy').waitFor({ state: 'detached' }); await p.locator('#sheet [data-doc]', { hasText: 'Биржа USDT' }).click(); await title('Биржа USDT'); assert.match(await text(), /Вместе на Bybit/);
      await p.click('#sheet [data-end]'); await title('Закрыть сверку'); assert.match(await text(), /Обмен запишется переводом: 100 USDC → 100 USDT/); await narrow(p, `41-bybit-close-${k}`); await p.click('#sheet [type=submit]'); await title('Сверка с банком');
      assert.deepEqual((await sums())[0], [[200.5, 200], [100, 100]]); await shutAll(p); await p.click('nav [data-go=home]'); assert.match(await main(p), /^\s*900/m);
    }
  },
  'подсказки при вводе: как раньше, категория по названию, сумма и комиссия перевода': async () => {
    const items = [{ id: 'a', type: 'account', name: 'Один', currency: 'USD', opening: 5000 }, { id: 'b', type: 'account', name: 'Два', currency: 'USD', opening: 5000 }, { id: 'c', type: 'account', name: 'Три', currency: 'USD', opening: 0 },
      { id: 'm', type: 'term', kind: 'transfer', accountId: 'b', value: 2, unit: 'pct', min: 5, currency: 'USD', text: 'Исходящий', confirmed: true },
      ...[1, 2].map((n) => ({ id: `e${n}`, type: 'tx', kind: 'expense', date: `2026-12-2${n}`, accountId: 'b', amount: 3, category: 'Транспорт', note: 'Метро <b>' })),
      { id: 't1', type: 'tx', kind: 'transfer', date: '2026-12-20', accountId: 'a', toAccountId: 'b', amount: 100, toAmount: 98, route: 'P2P', loss: 2 },
      { id: 't2', type: 'tx', kind: 'transfer', date: '2026-12-21', accountId: 'a', toAccountId: 'c', amount: 100, toAmount: 100, route: 'SWIFT', loss: (1 - 100 / 101) * 100, fee: 1 }];
    for (const k of ['light', 'dark']) {
      const p = await fresh({ colorScheme: k }); await restore(p, items);
      const type = (n, v) => p.fill(`#sheet [name=${n}]`, v); const val = (n) => p.inputValue(`#sheet [name=${n}]`); const on = (n) => p.locator(`#sheet [name=${n}]:checked + span`).innerText();
      await p.click('[data-act=add]');
      // название стоит над суммой, но курсор сразу на сумме
      assert.deepEqual(await p.evaluate(() => { const { note, amount } = document.querySelector('#sheet form').elements; return [note.closest('label').innerText.trim(), !!(note.compareDocumentPosition(amount) & Node.DOCUMENT_POSITION_FOLLOWING), document.activeElement === amount]; }), ['Название', true, true]);
      await type('amount', '7'); assert.equal(await p.locator('#sheet [data-like]').innerText(), 'Метро <b>'); await shot(p, `50-usual-${k}`);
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
  'правка перевода с удалённым счётом не меняет остаток': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '0');
    await p.click('[data-act=add]'); await p.locator('#sheet .seg span', { hasText: 'Перевод' }).click(); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два');
    await p.fill('#sheet [name=amount]', '100'); await p.fill('#sheet [name=toAmount]', '98'); await save(p);
    await delAcc(p, 'Один'); await p.click('nav [data-go=ops]'); await p.click('main [data-act=tx]'); await shot(p, '20-tx-gone');
    await p.fill('#sheet [name=note]', 'поправил'); await save(p);
    assert.match(await main(p), /удалённый счёт → Два/); assert.match(await main(p), /потери 2%, поправил/); assert.doesNotMatch(await main(p), /undefined/);
    await p.click('nav [data-go=home]'); assert.match(await p.locator('main [data-act=account]', { hasText: 'Два' }).innerText(), /98/);
  },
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
      await p.click('[data-act=findClear]'); await p.click('nav [data-go=ops]'); await p.click('[data-act=by][data-k=month]'); const head = () => p.locator('main details:not(.how) summary').first().innerText();
      assert.match(await head(), /Декабрь\s*этот месяц, 22 записи\s*−4\d\d USD/); assert.equal(await p.locator('main .inner li:visible').count(), 5); await look(`94-by-ops-${k}`);
      await q.fill('рынок'); assert.match(await head(), /2 записи\s*−8\d USD/); await q.fill('');
      await p.click('nav [data-go=plan]'); assert.equal(await p.locator('[data-act=by][data-k=month]').getAttribute('aria-pressed'), 'true'); assert.match(await head(), /Январь 2027\s*10 записей\s*≈ −\d+ USD/); await look(`95-by-plan-${k}`);
      await p.click('[data-act=by][data-k=week]'); assert.match(await head(), /28 дек – 3 янв 2027/); await p.locator('main details:not(.how) summary:visible').nth(1).click(); await p.locator('main .panel:not([hidden]) details[open]').nth(1).waitFor();
      await p.locator('main .panel:not([hidden]) details').nth(1).locator('.inner .row').first().click(); await p.fill('#sheet [name=amount]', '77'); await save(p); assert.equal(await p.locator('main .panel:not([hidden]) details').nth(1).getAttribute('open'), ''); assert.match(await main(p), /77 USD/); await look(`96-by-plan-week-${k}`);
      await p.click('.bell'); assert.match(await main(p), /28 дек – 3 янв 2027[\s\S]*Кружок 1/); await look(`97-by-reminders-${k}`); await p.click('[data-act=by][data-k=""]'); assert.match(await main(p), /Ближайшие 30 дней/);
      await p.context().close();
    }
  },
};
