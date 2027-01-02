// План, цели, группы, напоминания.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { choose, plus, NEW_ACC, tab, mk, shot, S, shutAll, save, fresh, acc, main, pick, restore, savedItems, narrow, openGroups, U } from '../kit.mjs';

export default {
  'порядок: перетаскивание мышкой и пальцем, прокрутка, сохранение': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const E = '[data-panel=expense]';
      const group = (id, name) => ({ id, type: 'group', name }); const rule = (id, name, groupId) => ({ id, type: 'rule', kind: 'expense', name, amount: 10, currency: 'USD', accountId: 'a', freq: 'month', interval: 1, start: '2027-01-05', category: 'Другое', ...(groupId && { groupId }) });
      await restore(p, [{ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 900 }, group('g1', 'Аренда'), group('g2', 'Жизнь'), group('g3', 'Лошади'), rule('r1', 'Дом', 'g1'), rule('r2', 'Еда', 'g2'), rule('r3', 'Кафе', 'g2'), rule('r4', 'Корм', 'g3'), ...[5, 6, 7, 8, 9, 10, 11, 12].map((n) => rule(`r${n}`, `Запись ${String(n).padStart(2, '0')}`))]);
      await shutAll(p); await p.click('nav [data-go=plan]'); await tab(p, 'expense');
      const top = `${E} [data-order=expense]:not(.inner)`; const inner = `${E} [data-key=g2] .inner`;
      const order = (list = top) => p.locator(`${list} > [data-key]`).evaluateAll((xs) => xs.map((x) => x.dataset.key));
      const at = async (key) => { const b = await p.locator(`${E} [data-key=${key}] .main`).first().boundingBox(); return [b.x + 30, b.y + b.height / 2]; };
      const first = await order(); assert.deepEqual(first.slice(0, 4), ['g1', 'g2', 'g3', 'r5']);
      await p.locator(`${E} [data-key=g1]`).evaluate((x) => window.scrollBy(0, x.getBoundingClientRect().top - 200));
      // группы свёрнуты и видны все, раскрытая остаётся раскрытой
      assert.equal(await p.locator(`${E} details.tree[open]`).count(), 0); await shot(p, `99-order-folded-${k}`); await openGroups(p);
      // мышкой внутри группы: запись меняется местами с соседней и не открывается
      let [x, y] = await at('r3'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y - 20); await p.mouse.move(x, y - 70, { steps: 4 }); await p.waitForTimeout(100); await p.mouse.up();
      assert.deepEqual(await order(inner), ['r3', 'r2']); assert.ok(await S(p).isHidden()); assert.deepEqual(await order(), first);
      // пальцем: быстрое движение прокручивает страницу, удержание поднимает строку, страница стоит
      const cdp = await p.context().newCDPSession(p); const touch = (type, ...pt) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pt.length ? [{ x: pt[0], y: pt[1] }] : [] });
      const swipe = async (from, to, n = 8) => { for (let i = 1; i <= n; i++) { await touch('touchMove', from[0], from[1] + ((to - from[1]) * i) / n); await p.waitForTimeout(16); } };
      const scroll = () => p.evaluate(() => window.scrollY);
      let was = await scroll(); let a = await at('g2'); await touch('touchStart', ...a); await swipe(a, a[1] - 120); await touch('touchEnd'); await p.waitForTimeout(200);
      assert.ok(await scroll() > was + 50); assert.deepEqual(await order(), first);
      await p.evaluate((v) => window.scrollTo(0, v), was); a = await at('g2'); await touch('touchStart', ...a); await p.waitForTimeout(500); await p.locator('.held').waitFor();
      was = await scroll(); await swipe(a, (await at('g1'))[1] - 12); await p.waitForTimeout(100); assert.equal(await scroll(), was); await shot(p, `99-order-drag-${k}`); await touch('touchEnd'); await p.waitForTimeout(100);
      assert.deepEqual((await order()).slice(0, 3), ['g2', 'g1', 'g3']); assert.ok(await S(p).isHidden()); assert.equal(await p.locator('.sorting, .held').count(), 0);
      // удержал и отпустил на месте — обычное нажатие; прерванное касание порядок не меняет
      a = await at('g1'); await touch('touchStart', ...a); await p.waitForTimeout(500); await swipe(a, a[1] + 150); await touch('touchCancel'); await p.waitForTimeout(100); assert.deepEqual((await order()).slice(0, 3), ['g2', 'g1', 'g3']);
      // список длиннее экрана: у края страница едет сама
      await p.click(`${E} [data-unfold=plan-expense]`); await p.locator(`${E} [data-key=g2]`).evaluate((n) => window.scrollBy(0, n.getBoundingClientRect().top - 200)); await p.waitForTimeout(50);
      a = await at('g2'); await touch('touchStart', ...a); await p.waitForTimeout(500); await swipe(a, 830); await p.waitForFunction(() => !document.querySelector('.held').nextElementSibling); await touch('touchEnd'); await p.waitForTimeout(100);
      assert.equal((await order()).at(-1), 'g2'); await shot(p, `99-order-after-${k}`, true);
      // порядок пережил перезапуск, записи не изменились
      await p.waitForTimeout(400); await p.reload(); await p.click('nav [data-go=plan]'); await tab(p, 'expense'); assert.equal((await order()).at(-1), 'g2'); assert.deepEqual(await order(inner), ['r3', 'r2']);
      // по месяцам переставляются только группы, и тот же порядок в «Записях»
      const M = '.panel:not([hidden]) details:not(.tree)[open] > .inner[data-order=groups]'; await p.click('main [data-act=by][data-k=month]'); assert.deepEqual(await order(M), ['g1', 'g3', 'g2']);
      const head = async (key) => { const b = await p.locator(`${M} > [data-key=${key}] summary`).first().boundingBox(); return [b.x + 30, b.y + b.height / 2]; };
      await p.locator(`${M} > [data-key=g1]`).first().evaluate((n) => window.scrollBy(0, n.getBoundingClientRect().top - 300)); await shot(p, `99-order-month-${k}`);
      [x, y] = await head('g3'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y - 20); await p.mouse.move(x, y - 70, { steps: 4 }); await p.waitForTimeout(100); await p.mouse.up();
      assert.deepEqual(await order(M), ['g3', 'g1', 'g2']); assert.equal(await p.locator(`${M} details[open]`).count(), 0);
      // запись внутри группы стоит по дате: потянул её — ничего не сдвинулось
      await p.locator(`${M} > [data-key=g2] summary`).first().click(); const b = await p.locator(`${M} > [data-key=g2] [data-act=rule]`).first().boundingBox(); await p.mouse.move(b.x + 30, b.y + 20); await p.mouse.down(); await p.mouse.move(b.x + 30, b.y - 150, { steps: 4 }); assert.equal(await p.locator('.held').count(), 0); await p.mouse.up(); assert.deepEqual(await order(M), ['g3', 'g1', 'g2']);
      await p.click('main [data-act=by][data-k=""]'); assert.deepEqual((await order()).filter((id) => /^g/.test(id)), ['g3', 'g1', 'g2']);
      const items = await savedItems(p); assert.equal(items.r3.updatedAt, 1); assert.equal(items['order-expense'].ids.at(-1), 'g2');
      // «Группы» в настройках стоят так же; новое название порядок не меняет, новая встаёт в конец, удаление остальные не сдвигает
      const B = '#sheet [data-panel=expense] details > summary .main'; const listed = async () => (await p.locator(B).allInnerTexts()).map((t) => t.split('\n')[0]); const parts = async (id) => { const g = p.locator(`#sheet [data-panel=expense] [data-into=${id}]`); await g.locator('summary').first().click(); await g.locator('[data-g]').first().click(); }; const list = (names) => p.waitForFunction((n) => [...document.querySelectorAll('#sheet [data-panel=expense] details > summary .main')].map((x) => x.firstChild.data).join() === n, names.join());
      await p.click('.gear'); await tab(p, 'lists'); await p.click('#sheet [data-x=groups]'); assert.deepEqual(await listed(), ['Лошади', 'Аренда', 'Жизнь']);
      await parts('g2'); await p.fill('#sheet [name=name]', 'Быт'); await p.click('#sheet [type=submit]'); await list(['Лошади', 'Аренда', 'Быт']);
      await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'Авто'); await p.click('#sheet [type=submit]'); await list(['Лошади', 'Аренда', 'Быт', 'Авто']);
      await parts('g1'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await list(['Лошади', 'Быт', 'Авто']); await shutAll(p);
      const kept = (await order()).filter((id) => id !== 'r1'); assert.equal(kept[0], 'g3'); assert.ok(kept.indexOf('g2') < kept.length - 1); assert.deepEqual(await order(inner), ['r3', 'r2']);
    }
  },
  'группы: лист, перенос записи мышкой и пальцем, «Состав» на всех видах и в записи': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const E = '#sheet [data-panel=expense]';
      const group = (id, name, parentId) => ({ id, type: 'group', name, ...(parentId && { parentId }) }); const rule = (id, name, groupId, x = {}) => ({ id, type: 'rule', kind: 'expense', name, amount: 10, currency: 'USD', accountId: 'a', freq: 'month', interval: 1, start: '2027-01-05', category: 'Другое', ...(groupId && { groupId }), ...x });
      await restore(p, [{ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 900 }, group('g1', 'Дети'), group('g2', 'Скалодром', 'g1'), group('g3', 'Работа'), group('g4', 'Жизнь <b>'), group('g5', 'Пустая'), rule('r1', 'Школа', 'g1'), rule('r2', 'Занятия', 'g2'), rule('r3', 'Еда', 'g4'), rule('r4', 'Кружки'), rule('r5', 'Врач'), rule('l', 'Прочее', 'g4', { freq: 'budget', byGroup: true }), rule('i', 'Зарплата', 'g3', { kind: 'income' }), rule('z', 'Старое', 'g5', { freq: 'once', start: '2026-01-05', skips: ['2026-01-05'] }), ...Array.from({ length: 6 }, (_, n) => group(`x${n}`, `Я группа ${n}`))]);
      await shutAll(p); await p.click('nav [data-go=plan]'); await p.click('main [data-act=groups]');
      const tops = () => p.locator(`${E} ul:not(.inner) > [data-into]`).evaluateAll((xs) => xs.map((x) => x.dataset.into));
      assert.deepEqual((await tops()).slice(0, 3), ['g1', 'g4', 'g5']); assert.ok(!(await tops()).includes('g3')); await narrow(p, `150-board-${k}`);
      await p.click('#sheet [data-tab=income]'); assert.match(await p.locator('#sheet [data-panel=income]').innerText(), /Работа\s*1 запись/); await p.click('#sheet [data-tab=expense]');
      const at = async (sel) => { const b = await p.locator(`${E} ${sel}`).first().boundingBox(); return [b.x + 30, b.y + Math.min(b.height / 2, 25)]; };
      const row = (id) => `[data-key=${id}]:not([data-into])`; const inside = (id) => p.locator(`${E} ${row(id)}`).evaluate((n) => n.closest('[data-into]').dataset.into);
      const mouse = async (from, to, mid) => { const [a, b] = [await at(from), await at(to)]; await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(a[0], a[1] - 12); await p.mouse.move(...b, { steps: 6 }); await p.waitForTimeout(80); await mid?.(); await p.mouse.up(); await p.waitForTimeout(60); };
      await p.locator(`${E} [data-into=""]`).scrollIntoViewIfNeeded();
      // мышкой в свёрнутую группу: место подсвечено, форма не открылась
      await mouse(row('r4'), '[data-into=g4] summary', async () => { assert.equal(await p.locator('.into').getAttribute('data-into'), 'g4'); assert.equal(await p.locator('.held').getAttribute('data-to'), 'Жизнь <b>'); await shot(p, `151-board-drag-${k}`); });
      await p.locator('#toast', { hasText: 'Перенесено в «Жизнь <b>»' }).waitFor(); assert.equal(await inside('r4'), 'g4'); assert.equal(await p.locator('#sheet h2').innerText(), 'Группы'); assert.equal(await p.locator('.held, .into, .sorting').count(), 0);
      // пальцем во вложенную группу и обратно, без группы
      await p.locator(`${E} [data-into=g1] summary`).first().click();
      const cdp = await p.context().newCDPSession(p); const touch = (type, ...pt) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pt.length ? [{ x: pt[0], y: pt[1] }] : [] });
      const finger = async (from, to, end = 'touchEnd') => { const [a, b] = [await at(from), await at(to)]; await touch('touchStart', ...a); await p.waitForTimeout(480); for (let i = 1; i <= 8; i++) { await touch('touchMove', a[0], a[1] + ((b[1] - a[1]) * i) / 8); await p.waitForTimeout(16); } await p.waitForTimeout(60); await touch(end); await p.waitForTimeout(100); };
      await p.locator(`${E} [data-into=g1]`).scrollIntoViewIfNeeded();
      await finger(row('r1'), '[data-into=g2] summary', 'touchCancel'); assert.equal(await inside('r1'), 'g1');
      await finger(row('r1'), '[data-into=g2] summary'); assert.equal(await inside('r1'), 'g2');
      // лист едет сам, когда строку подвели к краю
      await p.locator(`${E} [data-into=g2] summary`).click(); await p.locator('#sheet .body').evaluate((n) => { n.scrollTop = 0; });
      const a = await at(row('r1')); await touch('touchStart', ...a); await p.waitForTimeout(480); await touch('touchMove', a[0], a[1] + 20); await touch('touchMove', a[0], 830); await p.waitForFunction(() => { const n = document.querySelector('#sheet [data-panel=expense] section[data-into=""]'); return n.classList.contains('into'); }); await touch('touchEnd'); await p.waitForTimeout(100);
      assert.equal(await inside('r1'), ''); assert.ok(await p.locator('#sheet .body').evaluate((n) => n.scrollTop > 0));
      // лимиту без группы не место; группа переставляется, а не вкладывается
      await p.locator(`${E} [data-into=g4] summary`).click(); await p.locator(`${E} [data-into=g1]`).evaluate((n) => n.scrollIntoView()); await p.locator('#sheet .body').evaluate((n) => n.scrollBy(0, -160)); await mouse(row('l'), '[data-into=g1] summary'); assert.equal(await inside('l'), 'g1');
      await p.locator('#sheet .body').evaluate((n) => { n.scrollTop = 0; }); await mouse('[data-into=g4] summary', '[data-into=g1] summary'); assert.deepEqual((await tops()).slice(0, 2), ['g4', 'g1']);
      // состав и запись открываются поверх, правка видна в списке
      await p.locator(`${E} [data-into=g4] [data-g=g4]`).click(); await p.fill('#sheet [name=name]', 'Быт'); await p.click('#sheet [type=submit]'); await p.locator(`${E} summary`, { hasText: 'Быт' }).waitFor();
      await shutAll(p); const items = await savedItems(p); assert.deepEqual(['r1', 'r4', 'l'].map((id) => items[id].groupId), [undefined, 'g4', 'g1']); assert.equal(items.r2.updatedAt, 1); await shutAll(p);
      // «Состав» по месяцам и по людям, первой строкой группы
      await p.click('main [data-act=by][data-k=month]'); const M = 'main .panel:not([hidden])'; await p.locator(`${M} details.tree summary`, { hasText: 'Быт' }).first().click(); await shot(p, `152-parts-month-${k}`);
      await p.locator(`${M} [data-act=group][data-id=g4]:visible`).first().click(); assert.equal(await p.inputValue('#sheet [name=name]'), 'Быт'); await shutAll(p);
      // из записи: введённое остаётся, а если запись изменили в составе, форма показывает новое
      await p.locator(`${M} [data-act=rule][data-id=r4]:visible`).first().click(); await narrow(p, `153-parts-rule-${k}`); await p.fill('#sheet [name=note]', 'Черновик'); await p.click('#sheet [data-parts-of]'); await p.locator('#sheet [data-parts]').waitFor(); await p.click('#sheet [data-close]'); assert.equal(await p.inputValue('#sheet [name=note]'), 'Черновик');
      await p.click('#sheet [data-parts-of]'); await p.click('#sheet [data-rule=r4]'); await p.fill('#sheet [name=amount]', '77'); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-parts]').waitFor(); await p.click('#sheet [data-close]'); assert.equal(await p.inputValue('#sheet [name=amount]'), '77');
      await p.click('#sheet [data-parts-of]'); await p.click('#sheet [data-rule=r4]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-parts]').waitFor(); await p.click('#sheet [data-close]'); await S(p).waitFor({ state: 'hidden' });
      // с «Обзора»
      await p.click('nav [data-go=home]'); await p.locator('main .due', { hasText: 'Занятия' }).first().locator('.row').click(); await p.click('#sheet [data-x=parts]'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Скалодром'); await shutAll(p);
    }
  },
  'уведомления: срок, сворачивание и новое срочное': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000');
      const own = async (name, date) => { await p.click('.bell'); await plus(p); await p.fill('#sheet [name=name]', name); await p.fill('#sheet [name=start]', date); await save(p); await p.click('nav [data-go=home]'); };
      const names = () => p.locator('.strip b').allInnerTexts();
      await own('Скоро', '2026-12-30'); await own('Через месяц', '2027-01-20'); await own('Через два', '2027-02-10');
      assert.deepEqual(await names(), ['Скоро']); await shot(p, `70-notices-week-${k}`, true);
      await p.click('[data-act=span][data-k=month]'); assert.deepEqual(await names(), ['Скоро', 'Через месяц']);
      await p.click('[data-act=span][data-k=two]'); assert.deepEqual(await names(), ['Скоро', 'Через месяц', 'Через два']);
      // свёрнутое остаётся свёрнутым после перезагрузки, пока нет нового срочного
      await p.click('.box .head'); assert.deepEqual(await names(), []); assert.match(await p.locator('.box').innerText(), /всего 3, ближайший срок 30 дек/);
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); assert.deepEqual(await names(), []);
      await own('Спокойное', '2026-12-31'); assert.deepEqual(await names(), []); await shot(p, `71-notices-folded-${k}`);
      await own('Забытое', '2026-12-20'); assert.deepEqual(await names(), ['Забытое', 'Скоро', 'Спокойное']);
      await p.locator('.strip', { hasText: 'Забытое' }).locator('.tick-btn').click(); assert.deepEqual(await names(), ['Скоро', 'Спокойное']);
      // узкий экран: блок помещается, название не рассыпается по буквам рядом с длинной суммой
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Большая покупка'); await p.fill('#sheet [name=amount]', '1300000'); await p.selectOption('#sheet [name=currency]', 'ARS'); await p.fill('#sheet [name=start]', '2027-01-03'); await pick(p, 'accountId', 'Один'); await save(p);
      await p.click('nav [data-go=home]'); await p.setViewportSize({ width: 320, height: 700 });
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 320)); assert.ok(await p.locator('.due .main').first().evaluate((x) => x.clientWidth) >= 84); await shot(p, `72-notices-320-${k}`, true);
    }
  },
  'составной платёж: в группе и в месяце видно, сколько оплачено и сколько осталось': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const rule = (id, name, amount, start) => ({ id, type: 'rule', kind: 'expense', name, amount, currency: 'ARS', accountId: 'a', freq: 'month', interval: 12, start, category: 'Другое', groupId: 'g' });
      await restore(p, [{ id: 'a', type: 'account', name: 'Банк', currency: 'ARS', opening: 9000000 }, { id: 'g', type: 'group', name: 'Плавание' }, { id: 'rates', type: 'rates', date: '2026-12-26', values: { ARS: { v: 1000 } } }, rule('r1', 'Абонемент', 5330000, '2026-12-30'), rule('r2', 'Предоплата', 2000000, '2026-12-26')]);
      await shutAll(p); await p.click('nav [data-go=home]'); await p.locator('.due', { hasText: 'Предоплата' }).locator('.tick-btn').click(); if (await p.locator('#sheet[open]').count()) await save(p);
      await p.click('nav [data-go=plan]'); await p.click('[data-act=by][data-k=month]'); await p.click('[data-tab=expense]');
      const head = p.locator('[data-panel=expense] .tree > summary').first(); await head.waitFor(); assert.match((await head.innerText()).replace(/\s+/g, ' '), /✓ оплачено 2 000 000 ARS −5 330 000 ARS осталось/);
      await head.click(); assert.match(await p.locator('[data-panel=expense] .inner .inner').first().innerText(), /Предоплата\s+✓ оплачено/); await shot(p, `130-paid-month-${k}`, true);
      await p.locator('[data-panel=expense] [data-act=group]').first().click(); assert.match((await p.locator('#sheet .facts').innerText()).replace(/\s+/g, ' '), /оплачено 2 000 000 ARS .*осталось 5 330 000 ARS/); await narrow(p, `131-paid-group-${k}`);
      const [cancel, title] = [await p.locator('#sheet [data-close]').boundingBox(), await p.locator('#sheet header h2').boundingBox()]; assert.ok(cancel.x + cancel.width <= title.x);
    }
  },
  'оплата раньше срока: подсказка о записи плана, связь видна, снимается и ставится': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт А', '1000'); const go = (to) => p.click(`nav [data-go=${to}]`); const E = '[data-panel=expense]';
      const txs = async () => Object.values(await savedItems(p)).filter((i) => i.type === 'tx' && !i.deleted);
      const paid = async () => { await go('plan'); await tab(p, 'expense'); return p.locator(`${E} .done`).count(); };
      await go('plan'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Подарок <b>'); await p.fill('#sheet [name=amount]', '100'); await p.selectOption('#sheet [name=freq]', 'once'); await p.fill('#sheet [name=start]', '2026-12-31'); await pick(p, 'accountId', 'Счёт А'); await save(p);
      // через «плюс», на пять дней раньше срока
      await go('home'); await p.click('[data-act=add]'); const offer = p.locator('#sheet [data-like-plan]'); assert.ok(await offer.isHidden());
      await p.fill('#sheet [name=amount]', '98'); await offer.waitFor(); assert.match(await offer.innerText(), /Это из плана: Подарок <b>, 31 дек/); await narrow(p, `96-link-offer-${k}`);
      await offer.click(); assert.ok(await offer.isHidden()); assert.match(await p.locator('#sheet [data-planned]').innerText(), /По плану: Подарок <b>, 31 дек\. Там 100 USD, запись закроется целиком/); assert.ok(await p.locator('#sheet [data-r]').isHidden()); await narrow(p, `97-link-on-${k}`); await save(p);
      const [t] = await txs(); assert.deepEqual([t.date, t.ruleDate, t.amount, t.note], ['2026-12-26', '2026-12-31', 98, 'Подарок <b>']);
      assert.equal(await paid(), 1); assert.match(await p.locator(`${E} .done`).innerText(), /✓ оплачено 26 дек/); assert.equal(await p.locator(`${E} details.more`).count(), 0); await shot(p, `98-link-paid-${k}`, true);
      // сняли связь — запись снова ждёт, поставили — закрыта
      const open = async () => { await go('ops'); await p.locator('main [data-act=tx]', { hasText: 'Подарок' }).click(); };
      await open(); await p.selectOption('#sheet [name=due]', ''); await save(p); assert.equal((await txs())[0].ruleId, undefined); assert.equal(await paid(), 0);
      await open(); await offer.click(); await save(p); assert.equal((await txs())[0].ruleId, t.ruleId); assert.equal(await paid(), 1);
      // правка заметки связь не трогает; галочка на «Обзоре» закрывает раньше срока так же
      await open(); await p.fill('#sheet [name=note]', 'Подарок, цветы'); await save(p); assert.equal((await txs())[0].ruleDate, '2026-12-31');
      await go('plan'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Врач'); await p.fill('#sheet [name=amount]', '50'); await p.selectOption('#sheet [name=freq]', 'once'); await p.fill('#sheet [name=start]', '2027-01-05'); await save(p);
      await go('home'); await p.locator('main .due', { hasText: 'Врач' }).first().locator('.tick-btn').click(); assert.match(await p.locator('#sheet [data-planned]').innerText(), /По плану: Врач, 5 янв/); await save(p);
      assert.equal(await paid(), 2);
    }
  },
  'составной расход: группы, оплата, иерархия по месяцам, итоги, удаление': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт А', '5000'); const text = () => p.locator('main').innerText(); const go = (to) => p.click(`nav [data-go=${to}]`);
      const fits = async (n) => { await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n}@320`); await shot(p, `${n}-320`); await p.setViewportSize({ width: 390, height: 844 }); await shot(p, n, true); };
      const E = '[data-panel=expense]'; const openGroup = (n) => p.click(`${E} [data-act=group][aria-label="Состав и итоги: ${n}"]`);
      await go('plan'); await tab(p, 'expense'); await p.click(`${E} [data-act=group][data-kind=expense]`);
      await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Название' }).waitFor();
      await p.fill('#sheet [name=name]', 'Скалодром <b>'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'хотя бы одну часть' }).waitFor();
      await choose(p, 'Ребёнок', 'parent'); await p.fill('#sheet [name=name0]', 'Занятия'); await p.fill('#sheet [name=amount0]', '60'); await p.fill('#sheet [name=start0]', '2027-01-05');
      await p.fill('#sheet [name=name1]', 'Такси'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Такси: введи сумму' }).waitFor();
      await p.fill('#sheet [name=amount1]', '12'); await p.locator('#sheet [data-part="1"] .check').click(); assert.match(await p.locator('#sheet [data-total]').innerText(), /≈ −112 USD в месяц/);
      await p.click('#sheet [data-morepart]'); assert.ok(await p.locator('#sheet [name=name2]').isVisible()); await narrow(p, `90-group-new-${k}`); await save(p);
      // группы свёрнуты, внутри группы и сами записи
      assert.equal(await p.locator(`${E} details.tree[open]`).count(), 0); assert.ok(await p.locator(`${E} [data-act=rule]`, { hasText: 'Такси' }).isHidden()); await openGroups(p);
      assert.match(await text(), /Ребёнок[\s\S]*в мес\.[\s\S]*Скалодром <b>[\s\S]*Такси[\s\S]*Занятия/); assert.equal(await p.locator(`${E} details.tree[open]`).count(), 2); await fits(`91-group-plan-${k}`);
      // свернул — свёрнута и после правки внутри другой записи
      await p.locator(`${E} details.tree summary`).nth(1).click(); assert.ok(await p.locator(`${E} [data-act=rule]`, { hasText: 'Такси' }).isHidden()); await p.locator(`${E} details.tree summary`).nth(1).click();
      // оплата попадает в группу сама
      await go('home'); assert.match(await text(), /Такси[\s\S]*Ребёнок \/ Скалодром <b>/); await p.locator('main .due', { hasText: 'Такси' }).first().locator('.tick-btn').click(); assert.match(await p.locator('#sheet [data-group]').innerText(), /Группа: Ребёнок \/ Скалодром/); await p.fill('#sheet [name=amount]', '13'); await save(p);
      // трата не из плана — выбором
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '7'); await p.fill('#sheet [name=note]', 'Скальники'); await choose(p, 'Ребёнок'); await save(p);
      await go('ops'); await p.click('main [data-k=month]'); assert.match(await text(), /Ребёнок\s*−20 USD[\s\S]*Скалодром <b>\s*−13 USD[\s\S]*Такси[\s\S]*Скальники/); await fits(`92-group-ops-${k}`); await p.click('main [data-act=by][data-k=""]');
      // итоги и операции группы
      await go('plan'); await openGroups(p); await openGroup('Ребёнок'); await tab(p, 'sums'); assert.match(await S(p).innerText(), /≈ −112 USD[\s\S]*Декабрь[\s\S]*−20 USD/); await narrow(p, `93-group-sums-${k}`);
      await p.click('#sheet [data-x=ops]'); await S(p).waitFor({ state: 'hidden' }); assert.match(await text(), /Найдено: 2/); await p.click('main [data-act=findClear]');
      // запись из плана переходит в группу, лист обновляется
      await go('plan'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Школа'); await p.fill('#sheet [name=amount]', '200'); await save(p);
      await openGroups(p); await openGroup('Ребёнок'); await tab(p, 'parts'); await p.click('#sheet [data-x=take]'); assert.match(await S(p).innerText(), /Скалодром <b>/); assert.equal(await p.locator('#sheet .pick b').count(), 0); await p.locator('#sheet .pick', { hasText: 'Школа' }).click(); await p.click('#sheet [type=submit]'); await p.locator('#sheet [data-parts]', { hasText: 'Школа' }).waitFor(); await narrow(p, `94-group-parts-${k}`);
      // внутренняя группа удалена: записи и операции остались уровнем выше
      await p.click('#sheet [data-g]'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Скалодром <b>'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet [data-parts]', { hasText: 'Занятия' }).waitFor(); await shutAll(p);
      const items = Object.values(await savedItems(p)).filter((i) => !i.deleted); const [g, ...rest] = items.filter((i) => i.type === 'group'); assert.deepEqual([g.name, rest.length], ['Ребёнок', 0]);
      assert.deepEqual(items.filter((i) => i.type === 'rule').map((r) => [r.name, r.groupId === g.id]).sort(), [['Занятия', true], ['Такси', true], ['Школа', true]]);
    }
  },
  'цели и примерные траты': async () => {
    const p = await fresh(); await acc(p, 'Банк <b>', '1000'); await acc(p, 'Конверт', '500'); await p.click('nav [data-go=plan]');
    const err = async (re) => { await p.click('#sheet [type=submit]'); await p.locator('#sheet .err:not([hidden])').waitFor(); assert.match(await p.locator('#sheet .err').innerText(), re); };
    const sum = (t) => p.locator('#sheet label.f', { hasText: t }).locator('input'); const now = () => p.locator('.now').innerText();
    await plus(p, 'goals'); await err(/Название/); await p.fill('#sheet [name=name]', 'Ипотека'); await p.fill('#sheet [name=amount]', '5000'); await p.fill('#sheet [name=date]', '2027-06-26'); await p.fill('#sheet [name=note]', 'Копим <i>вместе</i>');
    await sum('Банк <b>').fill('1200'); await err(/можно отложить не больше 1.000 USD/); await sum('Банк <b>').fill('700'); await sum('Конверт').fill('300');
    assert.match(await p.locator('#sheet [data-sum]').innerText(), /Отложено 1.000 USD\. Осталось 4.000 USD, это по 667 USD в месяц/); await save(p);
    assert.match(await p.locator('#goals').innerText(), /Ипотека[\s\S]*Банк <b>: 700 USD[\s\S]*Конверт: 300 USD[\s\S]*<i>вместе/);
    // «Обзор»: без отложенного, но видно, где оно лежит
    await p.click('nav [data-go=home]'); assert.match(await now(), /^500 USD[\s\S]*отложено ещё 1.000 USD, вместе 1.500 USD/);
    assert.match(await p.locator('main [data-act=account]', { hasText: 'Банк <b>' }).innerText(), /всего 1.000, отложено 700[\s\S]*300 USD/);
    // вторая цель видит только свободное, форма счёта показывает весь остаток
    await p.click('nav [data-go=plan]'); await plus(p, 'goals'); await p.fill('#sheet [name=name]', 'Машина'); await sum('Конверт').fill('250'); await err(/не больше 200 USD/); await shutAll(p);
    await p.click('nav [data-go=home]'); await p.locator('main [data-act=account]', { hasText: 'Конверт' }).click(); assert.equal(await p.inputValue('#sheet [name=balance]'), '500'); assert.match(await S(p).innerText(), /отложено на цели 300 USD/);
    // денег на счёте стало меньше отложенного
    await p.fill('#sheet [name=balance]', '100'); await save(p); await p.locator('main .strip', { hasText: 'Конверт: отложено больше, чем есть' }).click(); await sum('Конверт').fill('0'); await save(p); assert.match(await now(), /^400 USD/); assert.equal(await p.locator('main .strip').count(), 0);
    // примерная трата: без счёта, раз в год, в прогнозе со знаком ≈
    await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.selectOption('#sheet [name=freq]', 'month12'); await p.locator('#sheet [data-approx] .check span').first().click(); await pick(p, 'accountId', 'Решу при оплате'); await p.fill('#sheet [name=name]', 'Подарки'); await p.fill('#sheet [name=amount]', '200'); await p.fill('#sheet [name=start]', '2026-12-31'); await save(p);
    assert.match(await p.locator('main [data-panel=expense]').textContent(), /Подарки[\s\S]*≈ 200 USD/);
    await p.click('nav [data-go=forecast]'); assert.match(await main(p), /примерные траты: ≈ [24]00 USD/);
    // две покупки по одной записи, потом закрыть
    const buy = async (n) => { await p.click('nav [data-go=home]'); await p.click('main .tick-btn'); assert.equal(await p.inputValue('#sheet [name=amount]'), ''); await p.fill('#sheet [name=amount]', n); await pick(p, 'accountId', 'Банк <b>'); await save(p); };
    await buy('50'); await buy('30'); const due = p.locator('main .due', { hasText: 'Подарки' }); assert.match(await due.innerText(), /≈ 120 USD[\s\S]*потрачено 80 USD/);
    await due.locator('.row').click(); assert.match(await S(p).innerText(), /Потрачено 80 USD, осталось ≈ 120 USD/); await p.click('#sheet [data-x=skip]'); assert.equal(await due.count(), 0); assert.match(await now(), /^320 USD/);
    // обычный расход можно сделать примерным, бюджет — нельзя
    await p.click('nav [data-go=plan]'); await plus(p, 'expense'); assert.ok(await p.locator('#sheet [data-approx]').isVisible()); await p.selectOption('#sheet [name=freq]', 'budget'); assert.equal(await p.locator('#sheet [data-approx]').isVisible(), false); await shutAll(p);
    // удаление цели возвращает деньги
    await p.locator('#goals .row').click(); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /снова станет доступным/); await p.click('#sheet [data-del]'); await p.click('nav [data-go=home]'); assert.match(await now(), /^1.020 USD\s+на всех счетах/);
    assert.equal(Object.values(await savedItems(p)).filter((i) => i.type === 'reserve' && !i.deleted).length, 0);
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) { const d = await mk(o); await d.goto(U); await d.click('[data-g=demo]'); await shot(d, `70-goals-home-${k}`, true); await d.click('nav [data-go=plan]'); await shot(d, `71-goals-plan-${k}`, true); await d.click('#goals .row'); await narrow(d, `72-goal-${k}`); await shutAll(d); await plus(d, 'expense'); await narrow(d, `73-approx-${k}`); await shutAll(d); await d.click('nav [data-go=forecast]'); await shot(d, `74-goals-forecast-${k}`, true); await d.context().close(); }
  },
  'напоминания: свои, декларация каждый месяц, налог, календарь': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000');
    const bell = async () => { await p.click('.bell'); await p.locator('h1', { hasText: 'Напоминания' }).waitFor(); }; const badge = () => p.locator('.bell b').innerText();
    await bell(); assert.match(await main(p), /Сроков нет/); assert.ok(!(await p.locator('.bell b').isVisible()));
    // своё: разовое и повторяющееся
    const own = async (name, date, freq) => { await plus(p); await p.fill('#sheet [name=name]', name); await p.fill('#sheet [name=start]', date); if (freq) await p.selectOption('#sheet [name=freq]', freq); await save(p); };
    await plus(p); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Название/); await shutAll(p);
    await own('Документ <b>', '2026-12-30'); await own('Анкета', '2026-11-20', 'month1'); assert.equal(await badge(), '2');
    assert.match(await main(p), /Просрочено[\s\S]*20 дек[\s\S]*Анкета[\s\S]*срок прошёл[\s\S]*Ближайшие 30 дней[\s\S]*Документ <b>/);
    await p.click('nav [data-go=home]'); assert.match(await p.locator('.strip.bad').innerText(), /Анкета\s+Срок был 20 декабря/); await p.locator('.strip.info .go', { hasText: 'Документ <b>' }).click(); await p.click('#sheet [data-mark]'); await S(p).waitFor({ state: 'hidden' }); assert.equal(await p.locator('.strip.info').count(), 0);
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
  '«плюс» добавляет то, что открыто, а форма плана переключается на операцию': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); const label = () => p.locator('nav .plus').innerText(); const title = () => p.locator('#sheet h2').innerText();
      const when = (t) => p.locator('#sheet [data-top] .seg span', { hasText: t }).click(); const top = p.locator('#sheet [data-top]');
      const types = async () => Object.values(await savedItems(p)).filter((i) => ['tx', 'rule'].includes(i.type) && !i.deleted).map((i) => `${i.type} ${i.kind} ${i.amount}`).sort();
      assert.equal(await label(), 'Счёт'); await acc(p, 'Один', '1000'); assert.equal(await label(), 'Операция'); await acc(p, 'Два', '10');
      // подпись меняется вместе с вкладкой и фильтром
      await p.click('nav [data-go=plan]');
      for (const [id, name, sheet] of [['income', 'Доход', 'Доход в план'], ['expense', 'Расход', 'Расход в план'], ['subs', 'Подписка', 'Новая подписка'], ['goals', 'Цель', 'Новая цель'], ['transfer', 'Перевод', 'Перевод в план']]) { await tab(p, id); assert.equal(await label(), name); await p.click('nav .plus'); assert.equal(await title(), sheet); await shutAll(p); }
      await p.setViewportSize({ width: 320, height: 700 }); await p.click('.bell'); assert.equal(await label(), 'Напоминание'); await shot(p, `90-plus-reminder-${k}@320`); assert.ok(await p.evaluate(() => document.querySelector('nav').offsetHeight < 72 && [...document.querySelectorAll('nav button')].every((b) => b.scrollWidth <= b.clientWidth) && document.documentElement.scrollWidth <= 320)); await p.setViewportSize({ width: 390, height: 844 });
      await p.click('nav [data-go=ops]'); await p.click('main [data-act=filter][data-k=income]'); assert.equal(await label(), 'Доход'); await p.click('nav .plus'); assert.equal(await title(), 'Новая операция'); assert.equal(await p.inputValue('#sheet [name=kind]:checked'), 'income'); await shutAll(p); await p.click('main [data-act=filter][data-k=""]');
      // расход уже случился: введённое переходит в операцию, «Отмена» возвращает форму плана как была
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Кофе <b>'); await p.fill('#sheet [name=amount]', '7'); await pick(p, 'accountId', 'Два'); await narrow(p, `91-plus-plan-${k}`);
      await when('Уже случилось'); assert.equal(await title(), 'Новая операция'); assert.deepEqual([await p.inputValue('#sheet [name=amount]'), await p.inputValue('#sheet [name=note]')], ['7', 'Кофе <b>']);
      await p.click('#sheet [data-close]'); assert.equal(await title(), 'Расход в план'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Кофе <b>'); assert.equal(await p.inputValue('#sheet [name=when]:checked'), 'plan');
      await when('Уже случилось'); await save(p); assert.deepEqual(await types(), ['tx expense 7']);
      // по неделям, вкладка «Все»: вид записи выбирается вверху, введённое остаётся
      await p.click('main [data-act=by][data-k=week]'); await tab(p, 'all'); assert.equal(await label(), 'В план'); await p.click('nav .plus'); await p.fill('#sheet [name=name]', 'Премия'); await p.fill('#sheet [name=amount]', '50'); await when('Доход'); assert.equal(await title(), 'Доход в план'); assert.equal(await p.inputValue('#sheet [name=name]'), 'Премия'); await narrow(p, `92-plus-kinds-${k}`);
      // напоминание в другую форму не перейдёт, поэтому переключателей после него нет
      await p.click('#sheet [data-r-id=""]'); await p.locator('#sheet [data-text]').first().click(); await p.click('#sheet [type=submit]'); await p.locator('#sheet h2', { hasText: 'Доход в план' }).waitFor(); assert.equal(await top.isVisible(), false);
      await save(p); assert.deepEqual(await types(), ['rule income 50', 'tx expense 7']);
      await p.locator('main [data-act=rule]', { hasText: 'Премия' }).first().click(); assert.equal(await top.count(), 0); await p.context().close(); // у сохранённой записи переключать нечего
    }
  },
  'напоминание из форм: подписка, операция, подтверждение, отмена': async () => {
    const p = await fresh(); await acc(p, 'Один', '1000'); await acc(p, 'Два', '10');
    const add = () => p.locator('#sheet [data-r-id=""]').click(); const title = (t) => p.locator('#sheet h2', { hasText: t }).waitFor(); const submit = () => p.click('#sheet [type=submit]');
    const block = () => p.locator('#sheet [data-remind]').innerText(); const count = async () => { await p.click('.bell'); const n = await p.locator('main [data-act=remind].row').count(); await p.click('nav [data-go=plan]'); return n; };
    // новая подписка: введённое не теряется, напоминание сохраняется только вместе с ней
    await p.click('nav [data-go=plan]');
    const sub = async () => { await plus(p, 'subs'); await p.fill('#sheet [name=name]', 'Музыка <b>'); await p.fill('#sheet [name=amount]', '5'); await p.fill('#sheet [name=start]', '2027-01-10'); await add(); await title('Напоминание'); };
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
    await p.click('nav [data-go=home]'); await plus(p); await p.fill('#sheet [name=amount]', '7'); await p.locator('#sheet .seg span', { hasText: 'Перевод' }).click(); await add(); assert.equal(await p.inputValue('#sheet [name=start]'), '2027-01-26'); await p.locator('#sheet [data-text]', { hasText: 'другим способом' }).click(); await submit(); await title('Новая операция'); assert.equal(await p.inputValue('#sheet [name=amount]'), '7'); await save(p);
    // доход с повтором: напоминание относится к записи плана
    await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '9'); await p.locator('#sheet .seg span', { hasText: 'Доход' }).click(); await p.fill('#sheet [name=note]', 'Проект'); await p.selectOption('#sheet [name=repeat]', 'week1'); await add(); assert.equal(await p.inputValue('#sheet [name=start]'), '2027-01-02'); await p.locator('#sheet [data-text]').first().click(); await submit(); await title('Новая операция'); await save(p);
    await p.click('nav [data-go=plan]'); await p.locator('main [data-act=rule]', { hasText: 'Проект' }).click(); assert.match(await block(), /деньги пришли/);
    // у сохранённой записи — сразу, даже если её форму закрыть; удаление записи его не трогает
    await add(); await p.fill('#sheet [name=name]', 'Сверить сумму'); await submit(); await title('Доход'); await p.click('#sheet [data-close]'); assert.equal(await count(), 5);
    await p.locator('main [data-act=rule]', { hasText: 'Проект' }).click(); await p.click('#sheet [data-del]'); assert.match(await p.locator('#sheet [data-del]').innerText(), /Напоминания останутся/); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); assert.equal(await count(), 5);
  },
  'расход без счёта и оплата через обмен': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Банк <b>', '1000');
      await p.locator(NEW_ACC).click(); await p.fill('#sheet [name=name]', 'Кошелёк'); await p.selectOption('#sheet [name=currency]', 'USDT'); await p.fill('#sheet [name=balance]', '1000'); await save(p);
      const home = async (n) => { await p.click('nav [data-go=home]'); return (await p.locator('main [data-act=account]', { hasText: n }).innerText()).replace(/\s+/g, ' '); };
      const fits = async (n) => { await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet[open] .body') ?? document.documentElement; return b.scrollWidth <= b.clientWidth; }), n); await p.setViewportSize({ width: 390, height: 844 }); };
      const val = (n) => p.inputValue(`#sheet [name=${n}]`);
      // план без счёта
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Школа'); await p.fill('#sheet [name=amount]', '620000'); await p.selectOption('#sheet [name=currency]', 'ARS'); await p.fill('#sheet [name=start]', '2027-01-05'); await p.selectOption('#sheet [name=freq]', 'week2');
      assert.equal(await p.locator('#sheet [data-later]').isVisible(), false); await pick(p, 'accountId', 'Решу при оплате'); assert.equal(await p.locator('#sheet [data-later]').isVisible(), true); assert.equal(await val('currency'), 'ARS'); await shot(p, `50-later-${k}`); await save(p);
      assert.match(await main(p), /счёт при оплате/); assert.doesNotMatch(await main(p), /удалённый/);
      await p.locator('main [data-act=rule][data-id]').click(); assert.equal(await p.locator('#sheet [name=accountId]:checked').getAttribute('value'), ''); await save(p);
      await p.click('nav [data-go=forecast]'); assert.match(await main(p), /Счёт выберешь при оплате[\s\S]*5 янв[\s\S]*Школа[\s\S]*1\s240\s000/); assert.match(await main(p), /На расходы без счёта не хватит/); await fits('прогноз@320'); await shot(p, `51-later-forecast-${k}`, true);
      await p.click('nav [data-go=home]'); await p.locator('.box .btn', { hasText: 'Позже двух месяцев не хватит денег: 1' }).click(); assert.match(await main(p), /На расходы без счёта не хватит/); await p.click('nav [data-go=home]'); assert.equal(await p.locator('.strip', { hasText: 'удалён' }).count(), 0);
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
  'расход и лимит с нескольких счетов': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); for (const [n, b] of [['Банк <b>', '100'], ['Кошелёк', '60'], ['Копилка', '1000']]) await acc(p, n, b);
      const on = () => p.locator('#sheet [name=accountId]:checked + span').allInnerTexts();
      const rule = (n) => p.locator('main [data-act=rule]', { hasText: n });
      const begin = async (n, sum) => { await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=amount]', sum); await p.fill('#sheet [name=start]', '2027-01-05'); };
      await begin('Такси', '120');
      // счёт подставило приложение: первое нажатие выбирает, следующие добавляют
      assert.deepEqual(await on(), ['Банк <b>']); await pick(p, 'accountId', 'Кошелёк'); assert.deepEqual(await on(), ['Кошелёк']); await pick(p, 'accountId', 'Банк'); assert.deepEqual(await on(), ['Банк <b>', 'Кошелёк']);
      assert.ok(await p.locator('#sheet [data-several]').isVisible()); await pick(p, 'accountId', 'Решу при оплате'); assert.deepEqual(await on(), ['Решу при оплате']); assert.ok(await p.locator('#sheet [data-later]').isVisible());
      await pick(p, 'accountId', 'Банк'); await pick(p, 'accountId', 'Банк'); assert.deepEqual(await on(), ['Банк <b>']); await pick(p, 'accountId', 'Кошелёк');
      await p.locator('#sheet [data-several]').scrollIntoViewIfNeeded(); await narrow(p, `95-several-form-${k}`); await save(p);
      assert.match(await rule('Такси').innerText(), /Банк <b> или Кошелёк/); await rule('Такси').click(); assert.deepEqual(await on(), ['Банк <b>', 'Кошелёк']); await save(p);
      // лимит с тех же счетов
      await begin('Еда', '31'); await p.selectOption('#sheet [name=freq]', 'budget'); await p.selectOption('#sheet [name=category]', 'Еда'); await pick(p, 'accountId', 'Банк'); await pick(p, 'accountId', 'Кошелёк'); await save(p);
      const saved = Object.values(await savedItems(p)).filter((i) => i.type === 'rule'); assert.deepEqual(saved.map((r) => [r.accountId, r.accountIds.length]), [[undefined, 2], [undefined, 2]]);
      // 160 на двух счетах, в январе уйдёт 151, в феврале не хватит
      await p.click('nav [data-go=forecast]'); assert.match(await main(p), /Банк <b> и Кошелёк\s*на любой из них, иначе не хватит: Такси, Еда/); assert.doesNotMatch(await main(p), /Счёт выберешь при оплате/); await shot(p, `96-several-forecast-${k}`, true);
      await p.locator('main .chips button', { hasText: 'Кошелёк' }).click(); assert.match(await main(p), /Без расходов, которые можно оплатить и с другого счёта: Такси, Еда/);
      await p.locator('main [data-act=topup]').first().click(); assert.match(await S(p).innerText(), /Перевод в план/); await shutAll(p);
      // при оплате счёт выбирает владелец, отмеченные стоят первыми
      await p.click('nav [data-go=home]'); await p.locator('main .tick-btn').first().click(); assert.deepEqual(await on(), []); await pick(p, 'accountId', 'Кошелёк'); await p.fill('#sheet [name=amount]', '50'); await save(p);
      assert.match(await p.locator('main [data-act=account]', { hasText: 'Кошелёк' }).innerText(), /10 USD/);
      // составной расход: счета общие для всех частей
      await p.click('nav [data-go=plan]'); await tab(p, 'expense'); await p.click('main [data-act=group][data-kind=expense]'); await p.fill('#sheet [name=name]', 'Бассейн'); await p.fill('#sheet [name=name0]', 'Уроки'); await p.fill('#sheet [name=amount0]', '4');
      assert.deepEqual(await on(), ['Банк <b>', 'Кошелёк']); await pick(p, 'accountId', 'Копилка'); assert.deepEqual(await on(), ['Копилка']); await pick(p, 'accountId', 'Кошелёк'); await narrow(p, `97-several-group-${k}`); await save(p);
      await openGroups(p); assert.match(await rule('Уроки').innerText(), /Кошелёк или Копилка/);
    }
  },
  'подписки: период, адрес сервиса, заметка': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000');
      await p.click('nav [data-go=plan]'); await plus(p, 'subs');
      assert.equal(await p.locator('#sheet [name=every]').isVisible(), false); assert.equal(await p.locator('#sheet [name=freq] option[value=once]').count(), 0);
      await p.fill('#sheet [name=name]', 'Облако <b>'); await p.fill('#sheet [name=amount]', '40'); await p.fill('#sheet [name=start]', '2027-01-10');
      await p.selectOption('#sheet [name=freq]', 'custom'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Период/);
      await p.fill('#sheet [name=every]', '4'); await p.fill('#sheet [name=note]', 'Семейный <i>\nвторая строка');
      await p.fill('#sheet [name=url]', 'javascript:alert(1)'); await p.click('#sheet [type=submit]'); assert.match(await p.locator('#sheet .err').innerText(), /Адрес сервиса/);
      await p.fill('#sheet [name=url]', 'example.com/me'); await shot(p, `32-subscription-${k}`);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => { const b = document.querySelector('#sheet .body'); return b.scrollWidth <= b.clientWidth; }), 'подписка@320'); await p.setViewportSize({ width: 390, height: 844 }); await save(p);
      const subs = p.locator('#subs'); const text = await subs.innerText();
      assert.match(text, /10 числа, раз в 4 месяца, Один/); assert.match(text, /спишется 10 янв 2027/); assert.match(text, /Облако <b>/); assert.match(text, /Семейный <i>/); assert.match(await p.locator('.facts').innerText(), /из них подписки\s+10\sUSD\s+120\sUSD в год/);
      const link = subs.locator('a'); assert.equal(await link.getAttribute('href'), 'https://example.com/me'); assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
      // правка возвращает те же значения
      await subs.locator('[data-act=rule]').click(); assert.equal(await p.inputValue('#sheet [name=freq]'), 'custom'); assert.equal(await p.inputValue('#sheet [name=every]'), '4'); assert.equal(await p.inputValue('#sheet [name=note]'), 'Семейный <i>\nвторая строка');
      await p.fill('#sheet [name=every]', '1'); await p.selectOption('#sheet [name=unit]', 'year'); await save(p); assert.match(await subs.innerText(), /раз в год, 10 янв/);
      // у обычного расхода адреса нет, пока не выбрана категория «Подписки»
      await plus(p, 'expense'); assert.equal(await p.locator('#sheet [name=url]').isVisible(), false); await p.selectOption('#sheet [name=category]', 'Подписки'); assert.equal(await p.locator('#sheet [name=url]').isVisible(), true); await shutAll(p);
      await p.click('nav [data-go=home]'); await p.click('[data-act=due]'); assert.equal(await p.locator('#sheet a').getAttribute('href'), 'https://example.com/me'); await shutAll(p);
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); await p.click('nav [data-go=plan]'); assert.match(await subs.innerText(), /Облако <b>/);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'план@320'); await p.setViewportSize({ width: 390, height: 844 });
    }
  },
  'сводка плана: сворачивается и помнит это, «Как посчитано» закрыто до нажатия': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '1000'); const head = p.locator('main [data-act=gist]'); const how = p.locator('.how .strip');
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Аренда'); await p.fill('#sheet [name=amount]', '300'); await p.fill('#sheet [name=start]', '2027-01-05'); await save(p);
      assert.match(await p.locator('.facts').innerText(), /Уходит в месяц\s+300\sUSD[\s\S]*Не хватает\s+300\sUSD/); assert.equal(await how.first().isVisible(), false); await shot(p, `100-gist-${k}`);
      await p.click('.how summary'); assert.equal(await how.first().isVisible(), true); assert.equal(await how.count(), 3);
      await p.click('main [data-act=by][data-k=month]'); assert.equal(await how.count(), 5); assert.equal(await how.first().isVisible(), true); await shot(p, `101-gist-how-${k}`, true);
      await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'сводка@320'); await shot(p, `102-gist-320-${k}`, true); await p.setViewportSize({ width: 390, height: 844 });
      // ушёл и вернулся: пояснения снова закрыты
      await p.click('nav [data-go=home]'); await p.click('nav [data-go=plan]'); assert.equal(await how.first().isVisible(), false);
      await head.click(); assert.equal(await p.locator('.facts').count(), 0); assert.match(await head.innerText(), /не хватает 300\sUSD в месяц/); await shot(p, `103-gist-folded-${k}`);
      await p.waitForTimeout(400); await p.reload(); await p.locator('.now').waitFor(); await p.click('nav [data-go=plan]'); assert.equal(await p.locator('.facts').count(), 0);
      await head.click(); assert.equal(await p.locator('.facts').count(), 1);
    }
  },
  'второй бюджет на ту же категорию не заводится': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Один', '5000');
      const budget = async (n, cat) => { await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', n); await p.fill('#sheet [name=amount]', '300'); await pick(p, 'accountId', 'Один'); await p.selectOption('#sheet [name=freq]', 'budget'); await p.selectOption('#sheet [name=category]', cat); };
      await budget('Продукты', 'Еда'); await save(p);
      await budget('Рынок', 'Еда'); await p.click('#sheet [type=submit]');
      assert.match(await p.locator('#sheet .err').innerText(), /На категорию «Еда» уже есть бюджет «Продукты»/); await p.locator('#sheet .err').scrollIntoViewIfNeeded(); await shot(p, `26-budget-twin-${k}`);
      await p.selectOption('#sheet [name=category]', 'Дом'); await save(p);
      assert.equal(await p.locator('main [data-act=rule]', { hasText: 'Рынок' }).count(), 1); assert.equal(await p.locator('.strip.warn').count(), 0);
      await p.locator('main [data-act=rule]', { hasText: 'Продукты' }).click(); await p.fill('#sheet [name=amount]', '350'); await save(p);
      await p.context().close();
    }
  },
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
};
