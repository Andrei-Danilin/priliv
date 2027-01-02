// Люди и доли: одна сумма на нескольких, оплата не за всех, вид «Люди», разложить и разделить уже внесённое.
import assert from 'node:assert/strict';
import { choose, S, acc, fresh, narrow, openGroups, pick, plus, save, savedItems, shot, shutAll, tab } from '../kit.mjs';

const live = async (p) => Object.values(await savedItems(p)).filter((i) => !i.deleted);
const chip = (p, name, n = '') => p.locator(`#sheet [data-who="${n}"] .chips label`, { hasText: name }).click();
const person = async (p, name, n = '') => { await p.click(`#sheet [data-who="${n}"] [data-more-who]`); await p.fill(`#sheet [name=newwho${n}]`, name); await p.click(`#sheet [data-who="${n}"] [data-add-who]`); };
const mode = (p, value, n = '') => p.locator(`#sheet [name=split${n}][value=${value}] + span`).click();
const text = (p) => p.locator('main').innerText();
const fits = async (p, n) => { await p.setViewportSize({ width: 320, height: 700 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n}@320`); await shot(p, `${n}-320`, true); await p.setViewportSize({ width: 390, height: 844 }); await shot(p, n, true); };

export default {
  'люди: одна сумма с долями, следующая часть, оплата не за всех, вид «Люди»': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт', '5000');
      await p.click('nav [data-go=plan]'); assert.equal(await p.locator('main [data-act=by][data-k=people]').count(), 0);
      await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Занятия'); await p.fill('#sheet [name=start]', '2026-12-26');
      await person(p, 'Аня <b>'); await person(p, 'Боря'); await p.fill('#sheet [name=amount]', '56');
      assert.match(await p.locator('#sheet [data-share]').innerText(), /2 × 56 = 112 USD/); assert.equal(await p.locator('#sheet [data-sumname]').innerText(), 'Сумма каждому');
      await narrow(p, `120-people-form-${k}`);
      // «Разные»: общая сумма складывается, остаток общий
      await mode(p, 'own'); assert.equal(await p.inputValue('#sheet [name=amount]'), '112'); await p.fill('#sheet [name=own_1]', '60'); assert.equal(await p.inputValue('#sheet [name=amount]'), '116');
      await p.fill('#sheet [name=amount]', '120'); assert.match(await p.locator('#sheet [data-share]').innerText(), /Поделено 116 из 120 USD, остальное общее/); await narrow(p, `121-people-own-${k}`);
      await p.fill('#sheet [name=amount]', '100'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'больше суммы' }).waitFor();
      await p.fill('#sheet [name=amount]', '112'); await mode(p, 'each'); assert.equal(await p.inputValue('#sheet [name=amount]'), '56');
      // следующая часть: группа обязательна и переходит вместе с людьми, сумма общая
      await p.click('#sheet [data-more-part]'); await p.locator('#sheet .err', { hasText: 'Выбери группу' }).waitFor(); await choose(p, 'Дети / Скалодром'); await p.click('#sheet [data-more-part]');
      await p.waitForFunction(() => document.querySelector('#sheet [name=name]').value === ''); assert.equal(await p.inputValue('#sheet [name=group]'), 'Дети / Скалодром');
      await p.fill('#sheet [name=name]', 'Такси'); await p.fill('#sheet [name=amount]', '16'); assert.match(await p.locator('#sheet [data-share]').innerText(), /общая/); await save(p);
      await openGroups(p); assert.match(await text(p), /Дети[\s\S]*Скалодром[\s\S]*Занятия[\s\S]*Аня <b> и Боря по 56 USD[\s\S]*−112/); await fits(p, `122-people-plan-${k}`);
      const plan = await live(p); const rule = plan.find((i) => i.name === 'Занятия'); assert.equal(rule.amount, 112); assert.deepEqual(rule.people.map((x) => x.amount), [56, 56]);
      assert.equal(plan.filter((i) => i.type === 'person').length, 2); assert.equal(plan.filter((i) => i.type === 'group').length, 2); assert.ok(!plan.find((i) => i.name === 'Такси').people[0].amount);
      // правка без изменений ничего не портит
      await p.locator('main [data-act=rule]', { hasText: 'Занятия' }).click(); assert.equal(await p.inputValue('#sheet [name=amount]'), '56'); await save(p);
      assert.deepEqual((await live(p)).find((i) => i.name === 'Занятия').people, rule.people);
      await p.click('main [data-act=by][data-k=people]'); assert.ok(await p.locator('main [data-act=rule]', { hasText: 'Занятия' }).first().isHidden()); await openGroups(p);
      assert.match(await text(p), /Аня <b>[\s\S]*Занятия[\s\S]*из 112 USD[\s\S]*−56[\s\S]*Боря[\s\S]*Аня <b> и Боря вместе[\s\S]*Такси/); await fits(p, `123-people-view-${k}`);
      // оплата: за одного, доля второго ждёт
      await p.click('nav [data-go=home]'); await p.locator('main .due', { hasText: 'Занятия' }).first().locator('.tick-btn').click(); assert.equal(await p.inputValue('#sheet [name=amount]'), '56');
      await chip(p, 'Боря'); assert.match(await p.locator('#sheet [data-left]').innerText(), /Боря: оплата останется в плане/); await narrow(p, `124-people-pay-${k}`); await save(p);
      const row = p.locator('main .due', { hasText: 'Занятия' }).first(); assert.match(await row.innerText(), /−56[\s\S]*Боря 56/); assert.match(await p.locator('.now h1').innerText(), /4.944/);
      await row.locator('.tick-btn').click(); assert.equal(await p.inputValue('#sheet [name=amount]'), '56'); await save(p); assert.match(await p.locator('.now h1').innerText(), /4.888/);
      assert.equal(await p.locator('main .due', { hasText: 'Занятия' }).count(), 0);
      // операции по людям, карточка человека
      await p.click('nav [data-go=ops]'); assert.match(await text(p), /Аня <b>[\s\S]*−56 USD\s*декабрь/i); await fits(p, `125-people-ops-${k}`);
      await p.locator('main [data-act=person]').first().click(); assert.match(await S(p).innerText(), /Только его доли[\s\S]*−56 USD/); await narrow(p, `126-person-${k}`);
      await p.fill('#sheet [name=name]', 'Боря'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'уже есть' }).waitFor();
      await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await S(p).waitFor({ state: 'hidden' }); assert.ok(!(await text(p)).includes('Аня'));
      const after = await live(p); assert.equal(after.filter((i) => i.type === 'tx').length, 2); assert.equal(after.find((i) => i.name === 'Занятия').amount, 112);
      // в напоминаниях вида «Люди» нет
      await p.click('.bell'); assert.equal(await p.locator('main [data-act=by][data-k=people]').count(), 0); assert.equal(await p.locator('main [data-act=by][aria-pressed=true]').getAttribute('data-k'), '');
    }
  },
  'категория из формы, группы и люди в настройках': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт', '5000'); await acc(p, 'Карта', '100');
      const chosen = () => p.locator('#sheet [name=category]:checked').getAttribute('value');
      const typed = async (name) => { await p.click('#sheet [data-more-category]'); await p.fill('#sheet [name=newcategory]', name); };
      const cats = async () => (await live(p)).find((i) => i.type === 'settings')?.categories;
      const open = async (x) => { await p.click('.gear'); await tab(p, 'lists'); if (x) await p.click(`#sheet [data-x=${x}]`); };
      const submit = async (title) => { await p.click('#sheet [type=submit]'); await p.locator('#sheet h2', { hasText: title }).waitFor(); };
      // операция: вписали и не добавили — ошибка; отменили — в списке ничего нового; записали — категория в списке
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '10'); await typed('Кафе <b>'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'рядом с категорией' }).waitFor();
      await narrow(p, `140-category-new-${k}`); await p.click('#sheet [data-add-category]'); assert.equal(await chosen(), 'Кафе <b>'); await shutAll(p); assert.ok(!(await cats())?.includes('Кафе <b>'));
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '10'); await typed('еда'); await p.press('#sheet [name=newcategory]', 'Enter'); assert.equal(await chosen(), 'Еда');
      await typed('Кафе <b>'); await p.press('#sheet [name=newcategory]', 'Enter'); assert.equal(await chosen(), 'Кафе <b>'); await save(p);
      assert.equal((await live(p)).find((i) => i.type === 'tx').category, 'Кафе <b>'); assert.equal((await cats()).at(-1), 'Кафе <b>'); assert.equal((await cats()).length, 11);
      // план: выпадающий список; новая переходит в операцию через «Уже случилось»
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Корм'); await p.fill('#sheet [name=amount]', '20'); await typed('Питомцы'); await narrow(p, `141-category-plan-${k}`); await p.click('#sheet [data-add-category]');
      assert.equal(await p.inputValue('#sheet [name=category]'), 'Питомцы'); await p.locator('#sheet [name=when][value=fact] + span').click(); await p.locator('#sheet h2', { hasText: 'Новая операция' }).waitFor(); assert.equal(await chosen(), 'Питомцы'); await save(p);
      assert.equal((await cats()).at(-1), 'Питомцы');
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Врач'); await p.fill('#sheet [name=amount]', '20'); await pick(p, 'accountId', 'Карта'); await typed('Ветеринар'); await p.click('#sheet [data-add-category]'); await pick(p, 'accountId', 'Счёт'); assert.equal(await p.inputValue('#sheet [name=category]'), 'Ветеринар'); await choose(p, 'Дом / Кот'); await person(p, 'Аня'); await save(p);
      assert.equal((await cats()).at(-1), 'Ветеринар'); const vet = (await live(p)).find((i) => i.name === 'Врач'); assert.equal(vet.category, 'Ветеринар'); assert.equal(vet.accountIds.length, 2);
      // группы: завести, тёзка, переименовать, удалить — записи остаются
      await open(); await narrow(p, `142-lists-${k}`); await p.click('#sheet [data-x=groups]'); const into = async (...names) => { for (const n of names) await p.locator('#sheet [data-panel=expense] summary', { hasText: n }).click(); await p.locator(`#sheet [data-panel=expense] [data-g][aria-label="Состав и итоги: ${names.at(-1)}"]`).click(); }; assert.match(await S(p).innerText(), /Дом\s*1 запись/);
      await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'дом'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'уже есть' }).waitFor();
      await narrow(p, `143-group-new-${k}`); await p.fill('#sheet [name=name]', 'Машина'); await submit('Группы'); await narrow(p, `144-groups-${k}`); assert.match(await S(p).innerText(), /Машина\s*пока пусто/);
      await into('Дом', 'Кот'); await p.fill('#sheet [name=name]', 'Кошка'); await submit('Группы'); assert.match(await S(p).innerText(), /Кошка/);
      await p.click('#sheet [data-panel=expense] [data-g][aria-label="Состав и итоги: Кошка"]'); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet h2', { hasText: 'Группы' }).waitFor(); assert.match(await S(p).innerText(), /Дом[\s\S]*Врач/); assert.doesNotMatch(await S(p).innerText(), /Кошка/);
      await p.click('#sheet [data-close]'); assert.equal(await p.locator('#sheet [data-x=groups]').innerText(), 'Группы: 2');
      // люди: то же самое
      await p.click('#sheet [data-x=people]'); assert.match(await S(p).innerText(), /Аня\s*1 запись/); await p.click('#sheet [data-new]'); await p.fill('#sheet [name=name]', 'аня'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'уже есть' }).waitFor();
      await p.fill('#sheet [name=name]', 'Боря'); await submit('Люди'); await narrow(p, `145-people-list-${k}`); await p.locator('#sheet [data-id]', { hasText: 'Аня' }).click(); await p.fill('#sheet [name=name]', 'Анна'); await submit('Люди'); assert.match(await S(p).innerText(), /Анна\s*1 запись[\s\S]*Боря\s*записей пока нет/);
      await p.locator('#sheet [data-id]', { hasText: 'Анна' }).click(); await p.click('#sheet [data-del]'); await p.click('#sheet [data-del]'); await p.locator('#sheet h2', { hasText: 'Люди' }).waitFor(); await shutAll(p);
      const after = (await live(p)).find((i) => i.name === 'Врач'); assert.equal(after.people, undefined); assert.equal(after.amount, 20); assert.ok(after.groupId);
      await p.context().close();
    }
  },
  'группа: выбрать из списка или добавить, в операции, плане, составном и на частях': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт', '5000');
      const opts = (name = 'group') => p.locator(`#sheet [name=${name}] option`).allInnerTexts();
      const now = (name = 'group') => p.inputValue(`#sheet [name=${name}]`);
      const typed = async (text, name = 'group') => { await p.click(`#sheet [data-more-${name}]`); await p.fill(`#sheet [name=new${name}]`, text); };
      // вписали и не добавили — ошибка; «Отмена» группу не оставляет
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '10'); assert.deepEqual(await opts(), ['Без группы']);
      await typed('Дети / Школа <b>'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'рядом с группой' }).waitFor(); await narrow(p, `146-group-add-${k}`);
      await p.click('#sheet [data-add-group]'); assert.equal(await now(), 'Дети / Школа <b>'); await shutAll(p); assert.ok(!(await live(p)).some((i) => i.type === 'group'));
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '10'); await typed('Дети / Школа <b>'); await p.press('#sheet [name=newgroup]', 'Enter'); await save(p);
      // план: прежние в списке, короткое название другими буквами находит вложенную, а не заводит вторую
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Форма'); await p.fill('#sheet [name=amount]', '20'); assert.deepEqual(await opts(), ['Без группы', 'Дети', 'Дети / Школа <b>']);
      await typed('школа <b>'); await p.click('#sheet [data-add-group]'); assert.equal(await now(), 'Дети / Школа <b>'); await narrow(p, `147-group-pick-${k}`);
      // новая переходит в операцию через «Уже случилось»
      await typed('Кот'); await p.click('#sheet [data-add-group]'); await p.locator('#sheet [name=when][value=fact] + span').click(); await p.locator('#sheet h2', { hasText: 'Новая операция' }).waitFor(); assert.equal(await now(), 'Кот');
      await p.selectOption('#sheet [name=group]', 'Дети'); await save(p); assert.deepEqual((await live(p)).filter((i) => i.type === 'group').map((g) => g.name).sort(), ['Дети', 'Школа <b>']);
      // снять группу
      await p.click('nav [data-go=ops]'); await p.locator('main [data-act=tx]', { hasText: 'Форма' }).click(); assert.equal(await now(), 'Дети'); await p.selectOption('#sheet [name=group]', ''); await save(p);
      // на части: добавленная в одной части есть и в другой
      await p.locator('main [data-act=tx]', { hasText: 'Форма' }).click(); await p.click('#sheet [data-cut]'); await typed('Секция', 'group0'); await p.click('#sheet [data-add-group0]'); assert.equal(await now('group0'), 'Секция'); assert.equal(await now('group1'), '');
      await p.selectOption('#sheet [name=group1]', 'Секция'); await p.fill('#sheet [name=amount1]', '5'); await narrow(p, `148-group-split-${k}`); await p.click('#sheet [type=submit]'); await S(p).waitFor({ state: 'hidden' });
      const items = await live(p); const cut = items.find((i) => i.name === 'Секция'); assert.equal(items.filter((i) => i.groupId === cut.id).length, 2);
      // составной: верхняя группа из списка, вложенных там нет
      await p.click('nav [data-go=plan]'); await tab(p, 'expense'); await p.click('main [data-act=group]:not([data-id])'); assert.deepEqual(await opts('parent'), ['Никуда, сама по себе', 'Дети', 'Секция']);
      await p.selectOption('#sheet [name=parent]', 'Дети'); await p.fill('#sheet [name=name]', 'Кружок'); await p.fill('#sheet [name=name0]', 'Взнос'); await p.fill('#sheet [name=amount0]', '9'); await narrow(p, `149-group-parent-${k}`); await save(p);
      const end = await live(p); assert.equal(end.find((i) => i.name === 'Кружок').parentId, end.find((i) => i.name === 'Дети').id); assert.equal(end.filter((i) => i.type === 'group').length, 4);
      await p.context().close();
    }
  },
  'лимит на группу: ставится из группы, уменьшают траты любой категории': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт', '5000');
      await p.click('nav [data-go=plan]'); await plus(p, 'expense');
      await p.fill('#sheet [name=name]', 'Еда на вынос'); await p.fill('#sheet [name=amount]', '30'); await p.fill('#sheet [name=start]', '2026-12-27'); await p.selectOption('#sheet [name=freq]', 'week1'); await choose(p, 'Жизнь'); await save(p); await openGroups(p);
      await p.locator('main [data-act=group]', { hasText: 'Состав и итоги' }).click(); await narrow(p, `130-limit-group-${k}`); await p.click('#sheet [data-x=limit]');
      await p.waitForFunction(() => document.querySelector('#sheet [name=byGroup]')?.checked); assert.equal(await p.inputValue('#sheet [name=group]'), 'Жизнь');
      assert.equal(await p.locator('#sheet [name=category]').isVisible(), false); assert.match(await p.locator('#sheet [data-counts]').innerText(), /каждая трата/);
      await p.fill('#sheet [name=amount]', '310'); await p.fill('#sheet [name=start]', '2026-12-01');
      // без группы лимиту следить не за чем
      await choose(p, ''); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Выбери группу' }).waitFor(); await choose(p, 'Жизнь'); await narrow(p, `131-limit-form-${k}`);
      await p.click('#sheet [type=submit]'); await p.waitForFunction(() => /лимит на всю группу/.test(document.querySelector('#sheet [data-parts]')?.innerText)); assert.equal(await p.locator('#sheet [data-x=limit]').count(), 0); await save(p);
      await p.click('nav [data-go=ops]'); await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '40'); await p.fill('#sheet [name=note]', 'Полка'); await choose(p, 'Жизнь'); await save(p);
      await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', '25'); await p.fill('#sheet [name=note]', 'Лампа'); await choose(p, 'Жизнь'); await p.fill('#sheet [name=date]', '2026-12-29');
      assert.match(await p.locator('#sheet [data-ahead]').innerText(), /войдёт в «Прочие траты»/); await save(p);
      await p.click('nav [data-go=plan]'); await openGroups(p); assert.match(await text(p), /Прочие траты\s*лимит на всю группу[\s\S]*потрачено 40 из 310 USD/); await fits(p, `132-limit-plan-${k}`);
      await p.locator('main [data-act=rule]', { hasText: 'Лампа' }).click(); assert.equal(await p.locator('#sheet [name=inBudget]').isChecked(), true); assert.match(await p.locator('#sheet [data-inbudget]').innerText(), /Входит в «Прочие траты»/); await save(p);
      const items = await live(p); assert.equal(items.find((i) => i.byGroup).groupId, items.find((i) => i.type === 'group').id);
    }
  },
  'люди: разложить старые операции и разделить одну на части': async () => {
    for (const [k, o] of [['light', {}], ['dark', { colorScheme: 'dark' }]]) {
      const p = await fresh(o); await acc(p, 'Счёт', '5000');
      const spend = async (note, amount) => { await p.click('[data-act=add]'); await p.fill('#sheet [name=amount]', amount); await p.fill('#sheet [name=note]', note); await save(p); };
      await p.click('nav [data-go=ops]'); await spend('Скалодром', '128'); await spend('Форма', '30'); await spend('Кофе', '4');
      await p.click('main [data-act=arrange]'); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'Отметь' }).waitFor();
      await p.locator('#sheet .pick', { hasText: 'Форма' }).click(); await p.fill('#sheet [name=q]', 'скало'); assert.equal(await p.locator('#sheet [data-list=tx] .pick').count(), 1); await p.fill('#sheet [name=q]', '');
      assert.ok(await p.locator('#sheet .pick', { hasText: 'Форма' }).locator('input').isChecked());
      await choose(p, 'Школа'); await person(p, 'Аня'); await person(p, 'Боря'); await narrow(p, `127-arrange-${k}`);
      await p.click('#sheet [type=submit]'); await p.waitForFunction(() => document.querySelectorAll('#sheet [data-list=tx] .pick').length === 2); assert.equal(await p.inputValue('#sheet [name=group]'), 'Школа'); await shutAll(p);
      let items = await live(p); const school = items.find((i) => i.name === 'Школа'); const form = items.find((i) => i.note === 'Форма'); assert.equal(form.groupId, school.id); assert.deepEqual(form.people.map((x) => x.amount), [15, 15]);
      // разделить: первая часть — остаток
      await p.locator('main [data-act=tx]', { hasText: 'Скалодром' }).click(); await p.click('#sheet [data-cut]'); await p.fill('#sheet [name=note1]', 'Такси'); await p.fill('#sheet [name=amount1]', '16'); assert.equal(await p.inputValue('#sheet [name=amount0]'), '112');
      await choose(p, 'Скалолазание', 'group0'); await choose(p, 'Скалолазание', 'group1'); await chip(p, 'Аня', '0'); await chip(p, 'Боря', '0'); await mode(p, 'each', '0'); assert.equal(await p.inputValue('#sheet [name=amount0]'), '56');
      assert.equal(await p.locator('#sheet [data-left]').innerText(), ''); await narrow(p, `128-split-${k}`);
      await p.fill('#sheet [name=amount1]', '20'); assert.equal(await p.inputValue('#sheet [name=amount0]'), '54'); await p.fill('#sheet [name=amount0]', '56'); assert.match(await p.locator('#sheet [data-left]').innerText(), /Лишние 4/); await p.click('#sheet [type=submit]'); await p.locator('#sheet .err', { hasText: 'совпасть' }).waitFor();
      await p.fill('#sheet [name=amount1]', '16'); await p.click('#sheet [type=submit]'); await S(p).waitFor({ state: 'hidden' });
      items = await live(p); const parts = items.filter((i) => i.splitId); assert.deepEqual(parts.map((i) => i.amount).sort((a, b) => a - b), [16, 112]); assert.equal(items.filter((i) => i.name === 'Скалолазание').length, 1); assert.equal(new Set(parts.map((i) => i.groupId)).size, 1);
      await p.click('nav [data-go=home]'); assert.match(await p.locator('.now h1').innerText(), /4.838/);
      // у оплаты с общим остатком снятый человек уносит только свою долю
      await p.click('nav [data-go=plan]'); await plus(p, 'expense'); await p.fill('#sheet [name=name]', 'Лагерь'); await p.fill('#sheet [name=start]', '2026-12-27'); await p.fill('#sheet [name=amount]', '100'); await chip(p, 'Аня'); await chip(p, 'Боря'); await mode(p, 'own');
      await p.fill('#sheet [name=own_0]', '50'); await p.fill('#sheet [name=own_1]', '60'); await p.fill('#sheet [name=amount]', '120'); await save(p); await p.click('nav [data-go=home]'); const camp = p.locator('main .due', { hasText: 'Лагерь' }).first(); await camp.locator('.tick-btn').click();
      await chip(p, 'Боря'); assert.equal(await p.inputValue('#sheet [name=amount]'), '50'); await chip(p, 'Боря'); assert.equal(await p.inputValue('#sheet [name=amount]'), '120'); await chip(p, 'Боря'); await save(p); assert.match(await camp.innerText(), /−70/);
      // составной расход: люди первой части переходят в следующие, там сумма общая
      await p.click('nav [data-go=plan]'); await tab(p, 'expense'); await p.click('main [data-act=group][data-kind=expense]'); await p.fill('#sheet [name=name]', 'Бассейн'); await p.fill('#sheet [name=name0]', 'Уроки'); await p.fill('#sheet [name=amount0]', '40'); await chip(p, 'Аня', '0'); await chip(p, 'Боря', '0');
      await p.fill('#sheet [name=name1]', 'Дорога'); await p.fill('#sheet [name=amount1]', '5'); await narrow(p, `129-composite-${k}`); await save(p);
      items = await live(p); assert.equal(items.find((i) => i.name === 'Уроки').amount, 80); const road = items.find((i) => i.name === 'Дорога'); assert.equal(road.amount, 5); assert.equal(road.people.length, 2);
    }
  },
};
