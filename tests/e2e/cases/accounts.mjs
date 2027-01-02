// Счета, банки, наличные, документы счёта.
import assert from 'node:assert/strict';
import { choose, plus, NEW_ACC, addPaper, tab, shot, S, shutAll, save, fresh, acc, main, delAcc, pick, savedItems, restore, narrow, openOrg } from '../kit.mjs';

export default {
  'порядок счетов: организации и счета внутри перетаскиваются, порядок остаётся': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const acc = (id, name, currency, serviceId) => ({ id, type: 'account', name, currency, opening: 100, ...(serviceId && { serviceId }) });
      await restore(p, [acc('x', 'Кошелёк', 'USD'), { id: 's', type: 'service', kind: 'bank', name: 'Банк' }, acc('b1', 'Банк USD', 'USD', 's'), acc('b2', 'Банк EUR', 'EUR', 's'), acc('y', 'Запас', 'USD')]); await shutAll(p);
      const order = (list) => p.locator(`main ${list} > [data-key]`).evaluateAll((xs) => xs.map((x) => x.dataset.key));
      const drag = async (key, by) => { const m = p.locator(`main [data-key=${key}] .main`).first(); await m.scrollIntoViewIfNeeded(); const b = await m.boundingBox(); await p.mouse.move(b.x + 20, b.y + 10); await p.mouse.down(); await p.mouse.move(b.x + 20, b.y + 10 + by, { steps: 6 }); await p.waitForTimeout(100); await shot(p, `99-order-accounts-${k}`); await p.mouse.up(); };
      const top = '[data-order=accounts]:not(.inner)'; const inner = '[data-key=s] .inner';
      assert.deepEqual(await order(top), ['x', 's', 'y']);
      await openOrg(p, 'Банк'); await drag('b2', -70); assert.deepEqual(await order(inner), ['b2', 'b1']); assert.ok(await S(p).isHidden());
      await drag('s', -90); assert.deepEqual(await order(top), ['s', 'x', 'y']); assert.ok(await S(p).isHidden());
      assert.ok(await p.locator('main .bank').getAttribute('open') !== null); // перетаскивание не свернуло организацию
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); assert.deepEqual(await order(top), ['s', 'x', 'y']); assert.deepEqual(await order(inner), ['b2', 'b1']);
    }
  },
  'основная валюта банка: её остаток крупно, общая сумма мелко под ним': async () => {
    for (const [k, o] of [['light', { viewport: { width: 320, height: 700 } }], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const acc = (id, currency, opening) => ({ id, type: 'account', name: `Банк ${currency}`, currency, opening, serviceId: 's' });
      await restore(p, [{ id: 's', type: 'service', kind: 'bank', name: 'Банк', country: 'AR' }, acc('b1', 'USD', 1200), acc('b2', 'ARS', 300000)]); await shutAll(p);
      const head = p.locator('main .bank > summary'); const choose1 = async (x) => { await p.click('main [data-act=bank]'); await p.selectOption('#sheet [name=main]', x); await shot(p, `98-main-currency-form-${k}`); await save(p); };
      assert.doesNotMatch(await head.innerText(), /всего/);
      await openOrg(p, 'Банк'); await choose1('ARS');
      assert.match(await head.innerText(), /300\s000\sARS\s+всего 1\s\d{3}\sUSD/); await shot(p, `98-main-currency-${k}`);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await choose1(''); assert.doesNotMatch(await head.innerText(), /всего/);
    }
  },
  'перетаскивание не виснет, на каком бы месте строку ни держали': async () => {
    const p = await fresh(); const acc = (id, currency) => ({ id, type: 'account', name: `Банк ${currency}`, currency, opening: 100, serviceId: 's' });
    await restore(p, [{ id: 's', type: 'service', kind: 'bank', name: 'Банк' }, acc('b1', 'USD'), acc('b2', 'ARS')]); await shutAll(p); await openOrg(p, 'Банк');
    const order = () => p.locator('main .bank .inner > [data-key]').evaluateAll((xs) => xs.map((x) => x.dataset.key).join());
    const b = await p.locator('main [data-key=b2] .main').first().boundingBox(); const [x, y] = [b.x + 20, b.y + 10];
    await p.mouse.move(x, y); await p.mouse.down();
    // по 0,2 пикселя: строки отличаются на толщину линии, и в этом зазоре обе стороны считали обмен своим
    const seen = []; for (let by = 20; by <= 45; by += 0.2) { await p.mouse.move(x, y - by); await p.evaluate(() => new Promise(requestAnimationFrame)); seen.push(await order()); }
    assert.equal(seen.filter((o, i) => i && o !== seen[i - 1]).length, 1); // поменялись один раз и не прыгают туда и обратно
    await p.mouse.up(); assert.equal(await order(), 'b2,b1');
  },
  'сервисы, доступ, тарифы, комиссия и сравнение способов': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '1000');
    const list = async (x) => { await p.click('.gear'); await p.click(`#sheet [data-x=${x}]`); };
    const submit = async () => { await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-new]').waitFor(); };
    await list('services'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Сервис <b>'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Страна/);
    await p.selectOption('#sheet [name=country]', 'BR'); await submit(); assert.match(await S(p).innerText(), /Сервис <b>[\s\S]*Бразилия[\s\S]*0 счетов/); await shutAll(p);
    await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.selectOption('#sheet [name=serviceId]', { label: 'Сервис <b>' }); await save(p);
    // лист, открытый из другого листа, возвращает в него: «Отмена» в тарифе ведёт к списку, в списке — к настройкам, и введённое там цело
    await p.click('.gear'); await p.fill('#sheet [name=categories]', 'Еда\nСвоя'); await p.click('#sheet [data-x=tariffs]'); await p.click('#sheet [data-new]'); await choose(p, 'Черновик', 'name');
    await p.click('#sheet [data-close]'); assert.equal(await p.locator('#sheet h2').innerText(), 'Тарифы переводов'); assert.equal(await p.locator('#sheet [data-id]').count(), 0);
    await p.click('#sheet [data-close]'); assert.equal(await p.locator('#sheet h2').innerText(), 'Настройки'); assert.equal(await p.inputValue('#sheet [name=categories]'), 'Еда\nСвоя'); assert.equal(await p.locator('#sheet [data-x=services]').innerText(), 'Сервисы: 1');
    await shutAll(p);
    await list('tariffs'); await p.click('#sheet [data-new]'); await p.selectOption('#sheet [name=name]', 'SWIFT'); await p.selectOption('#sheet [name=toCurrency]', 'USD'); await p.selectOption('#sheet [name=fromServiceId]', { label: 'Сервис <b>' });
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
      await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', 'Мой <b>'); await p.fill('#sheet [name=balance]', '100'); assert.equal(await p.locator('#sheet [data-about]').isVisible(), false);
      await p.click('#sheet [data-more]'); await p.click('#sheet [data-more]'); await p.selectOption('#sheet [name=currency1]', 'BRL'); await p.fill('#sheet [name=balance1]', '540'); await p.fill('#sheet [name=balance2]', '7');
      await err(/Выбери валюту/); await p.selectOption('#sheet [name=currency2]', 'USD'); await err(/Страна/); await p.selectOption('#sheet [name=country]', 'US'); await err(/«Мой <b> USD» уже есть/); await p.selectOption('#sheet [name=currency2]', 'USDC');
      await shot(p, `40-bank-new-${k}`); await fits('банк@320'); await save(p);
      const group = p.locator('main .bank').first(); await p.waitForFunction(() => /207/.test(document.querySelector('.now').innerText));
      // сначала видна только организация с суммой, счета внутри — по нажатию
      assert.match(await group.innerText(), /Мой <b>[\s\S]*USD, BRL, USDC[\s\S]*207 USD/); assert.equal(await p.locator('main [data-act=account][data-id]:visible').count(), 0); await shot(p, `44-bank-folded-${k}`, true); await openOrg(p, 'Мой <b>'); assert.match(await group.innerText(), /Мой <b>[\s\S]*207 USD[\s\S]*Доллар США[\s\S]*100 USD[\s\S]*Бразильский реал[\s\S]*540 BRL[\s\S]*USDC[\s\S]*7 USDC/);
      assert.equal(await p.locator('.strip', { hasText: 'Нет курса' }).count(), 0); // курс новой валюты загружен сразу
      await p.click('[data-act=add]'); assert.equal(await p.locator('#sheet [name=accountId]').count(), 3); await p.fill('#sheet [name=amount]', '40'); await pick(p, 'accountId', 'Мой <b> BRL'); await shot(p, `41-bank-add-${k}`); await save(p); assert.match(await group.innerText(), /500 BRL/);
      // подписка списывается со счёта в банке и после переименования остаётся на нём
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Облако'); await p.fill('#sheet [name=amount]', '3'); await pick(p, 'accountId', 'Мой <b> BRL'); await p.selectOption('#sheet [name=category]', 'Подписки'); await save(p);
      assert.match(await p.locator('main [data-act=rule]', { hasText: 'Облако' }).innerText(), /Мой <b> BRL[\s\S]*3 BRL/); await p.click('nav [data-go=home]'); assert.equal(await p.locator('main [data-act=bank]').isVisible(), false); await openOrg(p, 'Мой <b>');
      // банк целиком: название и остатки вместе, операция на месте
      await p.click('main [data-act=bank]'); await p.fill('#sheet [name=name]', 'Другой'); await p.fill('#sheet [name=bal0]', '150'); await shot(p, `42-bank-edit-${k}`); await save(p);
      assert.match(await group.innerText(), /Другой[\s\S]*150 USD[\s\S]*500 BRL/); await p.click('nav [data-go=ops]'); assert.match(await main(p), /Другой BRL/); await p.click('nav [data-go=plan]'); assert.match(await p.locator('main [data-act=rule]', { hasText: 'Облако' }).innerText(), /Другой BRL/); await shot(p, `49-bank-plan-${k}`, true); await p.click('nav [data-go=home]');
      // уже внесённые отдельные счета становятся одним банком
      await acc(p, 'Старый USD', '1000'); await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', 'Старый EUR'); await p.selectOption('#sheet [name=currency]', 'EUR'); await p.fill('#sheet [name=balance]', '20'); await save(p); await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '10'); await pick(p, 'accountId', 'Старый USD'); await save(p);
      await open('Старый USD'); await p.click('#sheet [data-bank]'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Старый'); await p.locator('#sheet .seg span', { hasText: 'Кошелёк' }).click(); assert.ok(await p.locator('#sheet details .check', { hasText: 'Старый EUR' }).locator('input').isChecked());
      await p.selectOption('#sheet [name=currency]', 'ARS'); await p.fill('#sheet [name=balance]', '5000'); await shot(p, `43-bank-join-${k}`); await fits('присоединение@320'); await save(p);
      const old = await openOrg(p, 'Старый'); assert.match(await old.innerText(), /Старый[\s\S]*990 USD[\s\S]*20 EUR[\s\S]*5\s000 ARS/); await shot(p, `44-bank-home-${k}`, true); await fits('обзор@320');
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); assert.doesNotMatch(await old.innerText(), /990 USD/); await openOrg(p, 'Старый'); assert.match(await old.innerText(), /990 USD/);
      // название существующего банка само выбирает его
      await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', 'другой'); assert.equal(await p.locator('#sheet [name=serviceId] option:checked').innerText(), 'Другой'); await p.selectOption('#sheet [name=currency]', 'EUR'); await save(p); await openOrg(p, 'Другой'); assert.match(await group.innerText(), /Другой[\s\S]*Евро/);
    }
  },
  'наличные: места, валюты, переложить': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o);
      const add = async (name, rows) => {
        await p.locator(NEW_ACC).click(); await p.locator('#sheet .seg span', { hasText: 'Наличные' }).click(); await p.fill('#sheet [name=name]', name);
        for (const [i, [cur, sum]] of rows.entries()) { if (i) await p.click('#sheet [data-more]'); await p.selectOption(`#sheet [name=currency${i || ''}]`, cur); await p.fill(`#sheet [name=balance${i || ''}]`, sum); }
        assert.equal(await p.locator('#sheet [name=country]').isVisible(), false); await shot(p, `45-cash-new-${k}`); await save(p);
      };
      await add('Дома', [['USD', '900'], ['ARS', '100000']]); await add('', [['USD', '50']]);
      const home = await openOrg(p, 'Дома'); assert.match(await home.innerText(), /Дома\s*наличные[\s\S]*900 USD[\s\S]*100\s000 ARS/);
      const one = p.locator('main [data-act=account]', { hasText: 'Наличные USD' }); assert.match(await one.innerText(), /50 USD/);
      // переложить: счета уже выбраны, остаётся сумма
      await p.click('main [data-act=bank]'); assert.equal(await p.locator('#sheet [data-move]').count(), 1); await shot(p, `46-cash-edit-${k}`); await p.click('#sheet [data-move]'); await p.fill('#sheet [name=amount]', '100'); await shot(p, `47-cash-move-${k}`); await save(p);
      assert.match(await home.innerText(), /800 USD/); assert.match(await one.innerText(), /150 USD/);
      await one.click(); await p.click('#sheet [data-move]'); await p.fill('#sheet [name=amount]', '30'); await save(p); assert.match(await home.innerText(), /830 USD/); assert.match(await one.innerText(), /120 USD/);
      // без названия второй раз: та же «Наличные», новая валюта
      await add('', [['EUR', '10']]); assert.match(await (await openOrg(p, /^\s*Наличные/)).innerText(), /Наличные[\s\S]*120 USD[\s\S]*10 EUR/); await shot(p, `48-cash-home-${k}`, true);
      // уже внесённый отдельный счёт становится наличными, остаток прежний
      await acc(p, 'Сейф', '70'); await p.locator('main [data-act=account]', { hasText: 'Сейф' }).click(); await p.click('#sheet [data-bank]'); await p.locator('#sheet .seg span', { hasText: 'Наличные' }).click(); await save(p); assert.match(await p.locator('main [data-act=account]', { hasText: 'Сейф USD' }).innerText(), /наличные[\s\S]*70 USD/);
    }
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
    assert.match(await p.locator('.strip.warn').innerText(), /Сервис <b>: документы истекли/);
    await p.click('.strip.warn'); assert.match(await body(), /здесь 99% всех денег/); await tab(p, 'seen'); assert.match(await body(), /Неизвестно, правила нет/); assert.match(await body(), /анкета сервиса не внесена/);
    // правило прямо из строки: пара стран уже заполнена
    await p.click('#sheet [data-see]'); assert.equal(await p.inputValue('#sheet [name=country]'), 'FR'); assert.equal(await p.inputValue('#sheet [name=toCountry]'), 'BR'); await p.selectOption('#sheet [name=state]', 'active'); await submit();
    await p.locator('#sheet [data-see]', { hasText: 'Передаётся' }).waitFor(); assert.match(await body(), /не подтверждено/); await shutAll(p);
    await p.click('.gear'); await p.click('#sheet [data-x=services]'); await p.click('#sheet [data-id]'); await p.locator('#sheet .check', { hasText: 'Бразилия' }).click(); await p.fill('#sheet [name=docsUntil]', '2029-01-01'); await submit(); await p.locator('#sheet [data-new]').waitFor(); await shutAll(p);
    assert.equal(await p.locator('.strip.warn').count(), 0);
    // лимит на сервис превышен переводом
    await watch(); await tab(p, 'seen'); assert.doesNotMatch(await body(), /анкета сервиса/); await p.click('#sheet [data-list=limit]'); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Месячный'); await p.fill('#sheet [name=amount]', '100'); await submit(); assert.match(await p.locator('#sheet .err').innerText(), /укажи сервис/);
    await p.selectOption('#sheet [name=target]', { label: 'Сервис: Сервис <b>' }); await submit(); await p.locator('#sheet [data-id]', { hasText: '100 USD в месяц' }).waitFor(); await shutAll(p);
    await p.click('[data-act=add]'); await p.locator('#sheet .seg label', { hasText: 'Перевод' }).click(); await p.fill('#sheet [name=amount]', '150'); await pick(p, 'accountId', 'Один'); await pick(p, 'toAccountId', 'Два'); await save(p);
    assert.match(await p.locator('.strip.warn').innerText(), /Месячный: лимит превышен/);
    await watch(); await p.click('#sheet [data-list=limit]'); await p.click('#sheet [data-id]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); assert.equal(await p.locator('#sheet [data-id]').count(), 0); await shutAll(p); assert.equal(await p.locator('.strip.warn').count(), 0);
  },
  'условия и документы счёта': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000');
    const papers = async () => { await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-papers]'); };
    const submit = async () => { await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-tab=terms]').waitFor(); };
    await papers(); await addPaper(p, 'docs'); await p.fill('#sheet [name=name]', 'Тарифы <b>'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Дата документа/);
    await p.fill('#sheet [name=date]', '2026-12-01'); await submit(); await tab(p, 'docs'); assert.match(await S(p).innerText(), /Тарифы <b>/);
    await addPaper(p, 'terms'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Значение: не заполнено/);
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
  'платежи удалённого счёта не исчезают молча': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '5000'); await acc(p, 'Два', '3000');
      const pay = async (n) => { await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=amount]', '900'); await pick(p, 'accountId', 'Один'); await p.fill('#sheet [name=start]', '2027-01-10'); await save(p); };
      await pay('Аренда'); await pay('Школа'); await p.click('nav [data-go=home]');
      await p.locator('main [data-act=account]', { hasText: 'Один' }).click(); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-del]').scrollIntoViewIfNeeded(); await shot(p, `23-delete-${k}`); await shutAll(p);
      assert.match(await delAcc(p, 'Один'), /выпадут 2 записи плана/);
      assert.match(await p.locator('.strip.warn').innerText(), /2 записи плана без счёта/); await shot(p, `24-orphans-${k}`, true);
      await p.click('nav [data-go=forecast]'); assert.match(await p.locator('.strip.warn').innerText(), /не вошли в прогноз/);
      await p.click('.strip.warn'); assert.equal(await p.locator('main em', { hasText: 'не в прогнозе' }).count(), 2); await shot(p, `25-orphans-plan-${k}`, true);
      const fix = async (n) => { await p.click('nav [data-go=plan]'); await p.locator('main .row[data-act=rule]', { hasText: n }).click(); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Выбери счёт/); await pick(p, 'accountId', 'Два'); await save(p); await p.click('nav [data-go=home]'); };
      await fix('Аренда'); assert.match(await p.locator('.strip.warn', { hasText: 'счёт удалён' }).innerText(), /Школа: счёт удалён/);
      await fix('Школа'); assert.equal(await p.locator('.strip', { hasText: 'счёт удалён' }).count(), 0); await p.click('[data-act=span][data-k=two]'); assert.match(await main(p), /не хватит/);
    }
  },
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
      await openOrg(p, 'Банк <b>'); await p.click('main [data-act=bank]'); await p.fill('#sheet [name=bal0]', '790'); await p.fill('#sheet [name=bal1]', '12'); assert.match(await p.locator('#sheet [data-moved] p').innerText(), /−10 USD, \+2 EUR/); await shot(p, `87-adjust-bank-${k}`); await save(p);
      assert.equal((await txs()).filter((t) => t.adjust).length, 3);
    }
  },
};
