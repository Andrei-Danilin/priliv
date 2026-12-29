// Вымышленные данные для знакомства с приложением. Никуда не сохраняются.
import { emptyState, put, addDays, addMonths, monthOf } from './domain.js';

export const demoState = (today) => {
  const next = (dayNo) => { const d = `${monthOf(today)}-${String(dayNo).padStart(2, '0')}`; return d >= today ? d : addMonths(d, 1); };
  const ago = (n) => addDays(today, -n);
  const acc = (id, name, currency, opening, locked = false, o = {}) => ({ id, type: 'account', name, currency, opening, locked, ...o });
  const rule = (id, kind, name, amount, currency, accountId, start, o = {}) => ({ id, type: 'rule', kind, name, amount, currency, accountId, start, freq: 'month', interval: 1, ...o });
  const tx = (id, kind, date, accountId, amount, o = {}) => ({ id, type: 'tx', kind, date, accountId, amount, ...o });
  const items = [
    { id: 'settings', type: 'settings', base: 'USD' },
    { id: 'rates', type: 'rates', date: today, arsSource: 'cripto', values: { ARS: { v: 1744 }, EUR: { v: 0.934 }, RUB: { v: 82.4 } } },
    { id: 's1', type: 'service', name: 'Банк в США', kind: 'bank', country: 'US', docsUntil: addDays(today, 40), residencies: ['ES'] },
    { id: 's2', type: 'service', name: 'Банк в Аргентине', kind: 'bank', country: 'AR', residencies: ['ES'], docsUntil: addMonths(today, 20) },
    { id: 's3', type: 'service', name: 'Кошелёк', kind: 'wallet' },
    acc('us', 'Счёт в США', 'USD', 200, false, { serviceId: 's1' }), acc('ar', 'Банк в Аргентине', 'ARS', 650000, false, { serviceId: 's2' }), acc('eu', 'Счёт в Европе', 'EUR', 1250),
    acc('ru', 'Банк в России', 'RUB', 212000, true, { access: 'limited' }), acc('usdt', 'Кошелёк USDT', 'USDT', 640, false, { serviceId: 's3' }), acc('usdc', 'Кошелёк USDC', 'USDC', 150, false, { serviceId: 's3' }),
    { id: 'r1', type: 'route', name: 'SWIFT', fromServiceId: 's1', toServiceId: 's2', fromCurrency: 'USD', toCurrency: 'ARS', feePct: 0.5, feeFixed: 25, feeCurrency: 'USD', markupPct: 3.5, min: 100, daysMin: 2, daysMax: 4, source: 'Тарифы банка', checkedOn: ago(20) },
    { id: 'r2', type: 'route', name: 'Обменник', fromCurrency: 'USD', toCurrency: 'ARS', feePct: 2, max: 500, daysMin: 1, daysMax: 1 },
    { id: 'r3', type: 'route', name: 'P2P', fromCurrency: 'USDT', toCurrency: 'ARS', feePct: 0, markupPct: 1.2, source: 'Объявления на бирже', checkedOn: ago(400) },
    rule('i1', 'income', 'Основной контракт', 4200, 'USD', 'us', next(5), { delay: 4 }),
    rule('i2', 'income', 'Проект в Европе', 900, 'EUR', 'eu', next(20), { delay: 7, end: addMonths(next(20), 3) }),
    rule('i3', 'income', 'Сдача квартиры', 45000, 'RUB', 'ru', next(12)),
    rule('i4', 'income', 'Местная зарплата', 1300000, 'ARS', 'ar', next(3), { delay: 2 }),
    rule('e1', 'expense', 'Аренда', 1450000, 'ARS', 'ar', next(10), { category: 'Аренда', index: { pct: 8, every: 3, next: addMonths(next(10), 2) } }),
    rule('e2', 'expense', 'Школа', 620000, 'ARS', 'ar', next(8), { category: 'Школа' }),
    rule('e3', 'expense', 'Кружки', 180000, 'ARS', 'ar', next(6), { category: 'Кружки' }),
    rule('e4', 'expense', 'Еда', 800, 'USD', 'ar', `${monthOf(today)}-01`, { category: 'Еда', freq: 'budget' }),
    rule('e5', 'expense', 'Облако', 20, 'USD', 'us', next(15), { category: 'Подписки', url: 'https://example.com/cloud', note: 'Семейный тариф' }),
    rule('e6', 'expense', 'Музыка', 11, 'EUR', 'eu', next(22), { category: 'Подписки', url: 'https://example.com/music' }),
    rule('e7', 'expense', 'Домен', 18, 'USD', 'us', addMonths(next(2), 4), { category: 'Подписки', interval: 12 }),
    rule('e8', 'expense', 'Подарки детям', 300, 'USD', undefined, addDays(today, 12), { category: 'Досуг', interval: 12, approx: true }),
    rule('e9', 'expense', 'Отпуск', 1500, 'USD', undefined, addMonths(next(15), 2), { category: 'Досуг', freq: 'once', approx: true, note: 'Билеты и жильё, даты ещё не решили' }),
    { id: 'g1', type: 'goal', name: 'Первый взнос за квартиру', amount: 12000, currency: 'USD', date: addMonths(today, 18), note: 'Банк просит не меньше 20 %' },
    { id: 'reserve-g1-eu', type: 'reserve', goalId: 'g1', accountId: 'eu', amount: 900 }, { id: 'reserve-g1-usdt', type: 'reserve', goalId: 'g1', accountId: 'usdt', amount: 400 },
    rule('t1', 'transfer', 'Пополнить песо', 1200, 'USD', 'us', next(11), { toAccountId: 'ar', loss: 1.5 }),
    { id: 'd2', type: 'doc', kind: 'other', name: 'Договор продажи', accountId: 'us', date: ago(700), original: 'Папка «Документы»' },
    { id: 'd1', type: 'doc', kind: 'terms', name: 'Тарифы счёта', accountId: 'ar', date: ago(40), original: 'Папка «Банк»' },
    { id: 'c1', type: 'term', kind: 'transfer', accountId: 'ar', value: 1.2, unit: 'pct', min: 10, currency: 'USD', text: 'Входящий SWIFT', docId: 'd1', page: 3, quote: 'Комиссия 1,2 %, минимум 10 USD', confirmed: true },
    { id: 'c2', type: 'term', kind: 'upkeep', accountId: 'ar', value: 0, unit: 'sum', currency: 'ARS', text: 'Пока приходит зарплата', docId: 'd1', page: 1, quote: 'Обслуживание бесплатно при зачислении зарплаты', confirmed: true },
    { id: 'p1', type: 'status', kind: 'residency', country: 'ES', from: '2023-01-01' },
    { id: 'p2', type: 'status', kind: 'residency', country: 'PT', from: '2015-01-01', to: '2022-12-31' },
    { id: 'l2', type: 'law', kind: 'exchange', name: 'FATCA: US → ES', country: 'US', toCountry: 'ES', system: 'fatca', state: 'unclear' },
    { id: 'l3', type: 'law', kind: 'limit', name: 'Лимит SWIFT', routeId: 'r1', amount: 5000, currency: 'USD', period: 'month', source: 'Тарифы банка', checkedOn: ago(20) },
    { id: 'l1', type: 'law', kind: 'declaration', name: 'Годовая декларация', country: 'ES', scope: 'all', currency: 'EUR', due: [{ year: +today.slice(0, 4), date: `${+today.slice(0, 4) + 1}-06-15` }], source: 'Сайт налоговой', checkedOn: ago(15) },
    { id: 'l4', type: 'law', kind: 'declaration', name: 'Ежемесячная декларация', country: 'AR', scope: 'income', currency: 'ARS', due: [], every: 'month', start: next(28), lag: 1, pay: true, payAfter: 2, source: 'Сайт налоговой', checkedOn: ago(15) },
    { id: 'n1', type: 'reminder', name: 'Продлить паспорт', start: addDays(today, 5), freq: 'once', before: 14, note: 'Записаться заранее' },
    { id: 'n2', type: 'reminder', name: 'Обновить анкету в банке', start: addDays(today, 70), freq: 'month', interval: 12, before: 7 },
    { id: 'n3', type: 'reminder', name: 'Проверить цену и условия', start: addDays(today, 24), freq: 'month', interval: 6, approx: true, ruleId: 'e6' },
    { id: 'k1', type: 'note', name: 'Как подтвердить доход для банка', text: 'Просят договор и выписку за три месяца. Перевод документов не нужен, если они на английском.', topic: 'Банк', serviceId: 's1', source: 'Ответ поддержки в чате', checkedOn: ago(30) },
    { id: 'k2', type: 'note', name: 'Отчётность ИП за квартал', text: 'Сдать отчёт до 20-го числа и приложить список счетов клиентам.', topic: 'ИП', country: 'ES', source: 'https://example.com/report', checkedOn: ago(400) },
    { id: 'k3', type: 'note', name: 'Перевод через кошелёк по шагам', text: 'Сначала пробная сумма, потом остальное. Сеть отправки и получения должна совпадать.', topic: 'Переводы', serviceId: 's3', checkedOn: ago(12) },
    { id: 'd3', type: 'doc', kind: 'terms', name: 'Домен: страница регистратора', ruleId: 'e7', date: ago(5) },
    { id: 'c3', type: 'term', kind: 'upkeep', ruleId: 'e7', value: 18, unit: 'sum', currency: 'USD', text: 'Продление за год', warn: 'Автопродление включено, деньги спишутся сами', docId: 'd3', page: 1, quote: 'Renewal price $18.00', confirmed: true },
    { id: 'k4', type: 'note', name: 'Где отключить автопродление', text: 'Переключатель на странице домена, в разделе с датами.', ruleId: 'e7', docId: 'd3', page: 1, source: 'Домен: страница регистратора', checkedOn: ago(5) },
    { id: 'k5', type: 'note', name: 'Перенос к другому регистратору', text: 'Сначала снять блокировку переноса и получить код.', ruleId: 'e7', docId: 'd3', page: 1, source: 'Домен: страница регистратора', checkedOn: ago(5) },
    tx('y1', 'income', ago(35), 'us', 3200, { note: 'Аванс по контракту', origin: 'contract', proof: 'Папка «Договоры»', declarationIds: ['l1'], withheld: 160, taxRates: { EUR: 0.93 } }),
    tx('y2', 'income', ago(24), 'ar', 1300000, { note: 'Местная зарплата', origin: 'salary' }),
    tx('x1', 'transfer', ago(9), 'us', 700, { toAccountId: 'usdt', toAmount: 693, route: 'USDT', loss: 1 }),
    tx('x2', 'transfer', ago(8), 'usdt', 500, { toAccountId: 'ar', toAmount: 860000, route: 'P2P', loss: 1.4 }),
    tx('x3', 'transfer', ago(30), 'us', 1000, { toAccountId: 'ar', toAmount: 1650000, route: 'SWIFT', loss: 5.4 }),
    tx('x4', 'expense', ago(1), 'ar', 86400, { category: 'Еда', note: 'Супермаркет' }),
    tx('x5', 'expense', ago(2), 'ar', 23500, { category: 'Транспорт' }),
    tx('x6', 'expense', ago(4), 'ar', 142000, { category: 'Еда' }),
    tx('x7', 'expense', ago(5), 'us', 20, { category: 'Подписки', note: 'Облако' }),
    tx('x8', 'expense', ago(6), 'ar', 38000, { category: 'Выравнивание', adjust: true }),
  ];
  return items.reduce((s, i, n) => put(s, i, n + 1), emptyState());
};
