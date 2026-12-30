// Основной сценарий и пример целиком.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mk, shot, shutAll, save, PW, restore, narrow, gh, out, U } from '../kit.mjs';

export default {
  'основной сценарий: вход, план, перевод, второе устройство, копия, офлайн': async () => {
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
    // до нехватки 15 дней: на неделе её ещё нет
    assert.match(await a.locator('main').innerText(), /До 2 января ничего не требуется/); await a.click('[data-act=span][data-k=month]');
    assert.match(await a.locator('.strip.warn').innerText(), /Pesobank: не хватит 500\s000 ARS/);
    await a.click('.strip.warn .go'); assert.match(await a.inputValue('#sheet [name=amount]'), /500 000/); await shutAll(a);
    // перевод
    await a.click('[data-act=add]');
    await a.locator('#sheet .seg span', { hasText: 'Перевод' }).click();
    await a.fill('#sheet [name=amount]', '1000');
    await a.locator('#sheet fieldset').nth(1).locator('span', { hasText: 'Pesobank' }).click();
    await a.fill('#sheet [name=toAmount]', '1.700.000'); await a.locator('#sheet [name=route] + span', { hasText: 'P2P' }).click();
    assert.match(await a.locator('[data-loss]').textContent(), /Потери 2,5%/);
    await shot(a, '03-transfer'); await save(a);
    assert.equal(await a.locator('.strip').count(), 0); await a.click('[data-act=span][data-k=two]'); assert.equal(await a.locator('.strip.warn').count(), 1); assert.equal(await a.locator('.strip.bad').count(), 0); // февраль всё равно не покрыт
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
  },
  ...Object.fromEntries([['light', {}], ['dark', { colorScheme: 'dark' }]].map(([k, o]) => [`пример: все экраны, ${k}`, async () => {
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
  }])),
};
