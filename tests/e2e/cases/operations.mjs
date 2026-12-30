// Операции, доходы, выписка, фильтр.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { plus, shot, S, shutAll, save, fresh, acc, main, delAcc, pick, restore, savedItems, narrow, out } from '../kit.mjs';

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
  'выписка CSV: загрузка, повтор, отмена': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000');
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '4,50'); await p.fill('#sheet [name=date]', '2026-12-20'); await save(p);
      await p.click('nav [data-go=plan]'); await plus(p, 'income'); await p.fill('#sheet [name=name]', 'Контракт'); await p.fill('#sheet [name=amount]', '500'); await p.fill('#sheet [name=start]', '2026-12-22'); await save(p);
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
