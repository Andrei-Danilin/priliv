// Настройки, списки, окна.
import assert from 'node:assert/strict';
import { tab, shot, S, shutAll, save, fresh, acc, main, pick, restore, savedItems } from '../kit.mjs';

export default {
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
};
