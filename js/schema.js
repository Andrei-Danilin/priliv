// Описание данных: какие бывают записи, какие у них поля и что обязательно.
// Из него строятся проверка записей и справочник docs/fields.md. Без данных, DOM и сети.
//
// Поле: { t — вид значения, label, hint, req, kinds, def, agent, private }
//   req      true или функция от записи
//   kinds    поле есть только у записей этих видов (item.kind)
//   int      только целое число
// Числа, по которым считаются даты (период, задержка, индексация), ограничены сверху: иначе расчёт выйдет за пределы календаря.
//   max      у текста — сколько знаков принимает правка агента
//   def      начальное значение, если поле пустое
//   agent    агент обязан заполнить, человек может оставить пустым; true или функция от записи
//   owner    ставит только приложение или владелец, правки агента это поле не меняют
//   private  агент видит, только если владелец отдельно разрешил
// Незнакомое поле — не ошибка: его могла записать более новая версия приложения.

const text = (label, o) => ({ t: 'text', label, ...o });
const num = (label, o) => ({ t: 'num', label, min: 0, ...o });
const date = (label, o) => ({ t: 'date', label, ...o });
const bool = (label, o) => ({ t: 'bool', label, ...o });
const country = (label, o) => ({ t: 'country', label, ...o });
const currency = (label, o) => ({ t: 'currency', label, ...o });
const ref = (to, label, o) => ({ t: 'ref', to, label, ...o });
const url = (label, o) => ({ t: 'url', label, ...o });
const pick = (label, options, o) => ({ t: 'enum', label, options, ...o });
const list = (of, label, o) => ({ t: 'list', of, label, ...o });

const NAME = text('Название', { req: true });
/** Откуда сведения и когда их проверить снова. */
const CHECKED = {
  source: text('Источник', { agent: true, hint: 'Ссылка или описание' }),
  checkedOn: date('Проверено', { agent: true }),
  checkAgain: date('Проверить снова'),
};
/** Разрешение владельца на одну личную запись. Без него её не видят ни чат, ни внешний агент. */
const SHARE = { share: bool('Агенту можно читать', { owner: true }) };
export const isShared = (i) => i?.share === true && Object.hasOwn(TYPES[i.type]?.fields ?? {}, 'share');
const PERIOD = { from: date('Действует с'), to: date('Действует по', { hint: 'Пусто — действует сейчас' }) };

/** Документ и условие относятся к сервису, счёту или записи плана. */
const PEOPLE = { t: 'people', label: 'Для кого', kinds: ['income', 'expense'], hint: 'Записи { id, amount } о людях person. Сумма есть у всех — у каждого своя доля в валюте записи, вместе не больше суммы записи; остаток общий. Сумм нет — трата общая на всех перечисленных. Меняешь сумму записи — поменяй и доли' };
/** Доли не больше суммы записи, а у бюджета их нет: он считается целиком. */
const shared = (i) => {
  const own = Array.isArray(i.people) ? i.people.filter((p) => p?.amount) : [];
  if (own.length && i.freq === 'budget') return 'Для кого: у траты «понемногу весь месяц» долей не бывает';
  if (i.byGroup && !(i.freq === 'budget' && i.groupId)) return 'Лимит на всю группу: нужны группа и «Понемногу весь месяц»';
  return own.reduce((s, p) => s + p.amount, 0) > i.amount * (1 + 1e-6) + 1e-7 ? 'Для кого: доли вместе больше суммы' : '';
};

/** У записи плана либо один счёт, либо несколько на выбор. */
const paying = (i) => (i.accountId && i.accountIds?.length ? 'Счёт: укажи либо accountId, либо accountIds' : shared(i));

const placed = (i) => (!i.serviceId && !i.accountId && !i.ruleId && !i.txId ? 'Укажи сервис, счёт, запись плана или операцию' : '');

export const TYPES = {
  person: {
    label: 'Человек', private: true,
    fields: { name: text('Имя', { req: true, max: 40, hint: 'Тот, на кого тратят или кто получает: ребёнок, супруг, ты сам' }), ...SHARE },
  },
  status: {
    label: 'Гражданство или резидентство', private: true, order: [Object.keys(PERIOD)],
    fields: {
      kind: pick('Вид', { citizenship: 'Гражданство', residency: 'Налоговое резидентство' }, { req: true }),
      country: country('Страна', { req: true }),
      ...PERIOD, from: date('Действует с', { req: (i) => i.kind === 'residency', hint: 'Обязательно для резидентства' }),
      ...SHARE,
    },
  },
  service: {
    label: 'Сервис',
    fields: {
      name: NAME,
      kind: pick('Вид', { bank: 'Банк', broker: 'Брокер', exchange: 'Биржа', wallet: 'Свой кошелёк', cash: 'Наличные' }, { req: true }),
      country: country('Страна', { req: (i) => i.kind !== 'wallet' && i.kind !== 'cash', hint: 'Где открыт счёт. Не нужна для кошелька и наличных' }),
      residencies: list('country', 'Известные сервису резидентства', { private: true, hint: 'Страны, указанные в анкете' }),
      mainCurrency: currency('Основная валюта', { owner: true, hint: 'Её остаток стоит первым в строке банка на «Обзоре», общая сумма — под ним' }),
      docsUntil: date('Документы до', { hint: 'Когда истекает ближайший документ, который есть у сервиса' }),
    },
  },
  account: {
    label: 'Счёт',
    fields: {
      name: NAME, currency: currency('Валюта', { req: true }),
      opening: num('Начальный остаток', { min: -Infinity, hint: 'До первой операции' }),
      locked: bool('Деньги трудно вывести'),
      serviceId: ref('service', 'Сервис'),
      access: pick('Доступ', { ok: 'Работает', limited: 'Ограничен', blocked: 'Заблокирован' }, { def: 'ok' }),
      proof: text('Подтверждение начального остатка', { private: true, hint: 'Где лежит документ' }),
      proofIds: list('ref', 'Документы о начальном остатке', { to: 'doc', private: true, owner: true }),
      openingLegal: bool('Начальный остаток получен законно', { private: true, owner: true, hint: 'Слова владельца. Без документа подтверждением не считается' }),
      openingNote: text('Откуда начальный остаток', { private: true, max: 500, hint: 'Своими словами: зарплата, продажа, подарок, за какие годы' }),
    },
  },
  route: {
    label: 'Способ перевода', order: [['min', 'max'], ['daysMin', 'daysMax']],
    fields: {
      name: NAME,
      fromServiceId: ref('service', 'Откуда', { hint: 'Пусто — любой сервис' }), toServiceId: ref('service', 'Куда', { hint: 'Пусто — любой сервис' }),
      fromCurrency: currency('Валюта отправки', { req: true }), toCurrency: currency('Валюта получения', { req: true }),
      network: text('Сеть', { hint: 'Для криптовалют, например Solana или Tron' }),
      feePct: num('Комиссия, %', { req: true, max: 100, hint: 'Можно 0' }),
      feeFixed: num('Фиксированная комиссия'), feeCurrency: currency('Валюта комиссии', { req: (i) => i.feeFixed > 0, hint: 'Нужна, если есть фиксированная комиссия' }),
      markupPct: num('Наценка в курсе, %', { min: -100, max: 100, hint: 'К рыночному курсу. Пусто — цена с пометкой «неполная»' }),
      min: num('Сумма от', { hint: 'В валюте отправки' }), max: num('Сумма до', { hint: 'В валюте отправки' }),
      daysMin: num('Срок от, дней'), daysMax: num('Срок до, дней'),
      ...CHECKED,
    },
  },
  quote: {
    label: 'Свой курс',
    fields: {
      from: currency('Отдаёшь', { req: true }), to: currency('Получаешь', { req: true }),
      rate: num('Курс', { req: true, above: 0, hint: 'Сколько получаешь за единицу' }),
      place: text('Где', { req: true }), date: date('Когда', { req: true }),
      use: bool('Использовать в итогах', { hint: 'В первой версии только для пар с долларом' }),
    },
  },
  law: {
    label: 'Правило', order: [Object.keys(PERIOD)],
    fields: {
      name: NAME,
      kind: pick('Вид', { exchange: 'Автообмен', declaration: 'Декларация', limit: 'Лимит', note: 'Заметка' }, { req: true }),
      ...PERIOD,
      country: country('Страна', { kinds: ['exchange', 'declaration', 'limit'], req: (i) => i.kind !== 'limit', hint: 'Для автообмена — страна счёта' }),
      toCountry: country('Страна-получатель', { kinds: ['exchange'], req: true }),
      system: pick('Система', { crs: 'CRS', fatca: 'FATCA', carf: 'CARF', other: 'Другая' }, { kinds: ['exchange'], req: true }),
      state: pick('Состояние', { active: 'Передаётся', absent: 'Нет в списке', paused: 'Приостановлено', unclear: 'Неясно' }, { kinds: ['exchange'], req: true }),
      scope: pick('Чего касается', { income: 'Доходы', accounts: 'Счета', all: 'Всё' }, { kinds: ['declaration'], req: true }),
      due: list('due', 'Срок подачи за каждый год', { kinds: ['declaration'], req: (i) => !i.every, hint: 'Записи { year, date }: отчётный год и крайняя дата. Для подачи раз в месяц или квартал не нужен' }),
      every: pick('Подаётся чаще раза в год', { month: 'Каждый месяц', quarter: 'Каждый квартал' }, { kinds: ['declaration'], hint: 'Пусто — раз в год, по списку due' }),
      start: date('Первый срок подачи', { kinds: ['declaration'], req: (i) => !!i.every, hint: 'Остальные сроки считаются от него' }),
      lag: num('На сколько периодов отчёт раньше срока', { kinds: ['declaration'], int: true, max: 12, def: 1, hint: '1 — в декабре за ноябрь, 0 — в декабре за декабрь. Квартальный период считается в кварталах' }),
      pay: bool('После подачи нужно платить налог', { kinds: ['declaration'], hint: 'Приложение напомнит и о платеже' }),
      payAfter: num('Платёж позже подачи, дней', { kinds: ['declaration'], int: true, max: 366, def: 0 }),
      serviceId: ref('service', 'Сервис', { kinds: ['limit'] }), routeId: ref('route', 'Способ перевода', { kinds: ['limit'] }),
      amount: num('Сумма', { kinds: ['limit'], req: true, above: 0 }), currency: currency('Валюта', { kinds: ['limit', 'declaration'], req: (i) => i.kind === 'limit', hint: 'У декларации — в какой валюте её подают' }),
      period: pick('Период', { day: 'День', month: 'Месяц', year: 'Год' }, { kinds: ['limit'], req: true }),
      text: text('Текст', { kinds: ['note'], req: true, hint: 'Вид прежних версий. Для новых заметок есть запись note' }),
      ...CHECKED, share: bool('Чату можно читать', { kinds: ['exchange', 'declaration', 'note'], owner: true, hint: 'Лимиты чат видит всегда' }),
    },
    check: (i) => (i.kind === 'limit' && !i.serviceId && !i.routeId && !i.country ? 'Лимит: укажи сервис, способ перевода или страну' : ''),
  },
  note: {
    label: 'Запись базы знаний', private: true, order: [Object.keys(PERIOD)],
    fields: {
      name: text('Заголовок', { req: true }), text: text('Текст', { req: true, max: 4000, hint: 'До 4000 знаков, своими словами или выжимка из документа. В расчётах не участвует' }),
      topic: text('Тема', { hint: 'Например «Переводы», «Комиссии», «Банк», «Налоги», «ИП», «Гражданство» или своя' }),
      country: country('Страна'), serviceId: ref('service', 'Сервис'), accountId: ref('account', 'Счёт'), ruleId: ref('rule', 'Запись плана', { hint: 'Например, подписка' }), txId: ref('tx', 'Операция', { hint: 'Например, чек к разовой покупке' }),
      docId: ref('doc', 'Документ'), page: num('Страница', { min: 1 }), quote: text('Цитата', { hint: 'Место в документе, на котором основана запись. Без номеров счетов и документов' }),
      ...CHECKED, from: date('Верно с'), to: date('Верно до', { hint: 'Последний день, когда это верно' }),
      ...SHARE,
    },
  },
  filing: {
    label: 'Подача декларации', private: true,
    fields: {
      lawId: ref('law', 'Декларация', { req: true }), year: num('За какой год', { req: true, min: 1900, max: 9999 }),
      month: num('Первый месяц периода', { int: true, min: 1, max: 12, hint: 'Только у декларации раз в месяц или квартал' }),
      date: date('Дата подачи', { req: true }), due: date('Какой был срок', { hint: 'Остаётся в истории, если расписание потом изменится' }),
      noTax: bool('Платить нечего'), ...SHARE,
    },
  },
  reminder: {
    label: 'Напоминание', private: true,
    fields: {
      name: NAME, start: date('Дата', { req: true, hint: 'У повторяющегося — первая' }),
      freq: pick('Как часто', { once: 'Один раз', week: 'По неделям', month: 'По месяцам' }, { req: true }),
      interval: num('Раз в сколько недель или месяцев', { int: true, min: 1, max: 1200, def: 1 }),
      before: num('Предупредить за, дней', { int: true, max: 366, def: 7 }), note: text('Заметка'),
      approx: bool('Дата примерная'),
      ruleId: ref('rule', 'К записи плана'), txId: ref('tx', 'К операции', { hint: 'Если её нет в плане' }),
      doneTo: date('Сделано по', { owner: true, hint: 'Все даты до этой включительно отмечены' }),
    },
  },
  tx: {
    label: 'Операция',
    fields: {
      kind: pick('Вид', { income: 'Доход', expense: 'Расход', transfer: 'Перевод' }, { req: true }),
      date: date('Дата', { req: true, hint: 'Не позже сегодняшней. Будущее, даже разовое, — запись плана rule с freq once' }), accountId: ref('account', 'Счёт', { req: true }),
      amount: num('Сумма', { req: true, above: 0, hint: 'В валюте счёта' }), note: text('Название'),
      category: text('Категория', { kinds: ['expense'], req: true }),
      toAccountId: ref('account', 'На счёт', { kinds: ['transfer'], req: true }),
      toAmount: num('Пришло', { kinds: ['transfer'], req: true, above: 0, hint: 'В валюте счёта получения' }),
      route: text('Как переводил', { kinds: ['transfer'] }), routeId: ref('route', 'Способ перевода', { kinds: ['transfer'] }),
      loss: num('Потери, %', { kinds: ['transfer'], min: -Infinity, hint: 'По курсу на момент записи, потом не пересчитываются' }),
      fee: num('Комиссия, списанная отдельно', { kinds: ['transfer'], hint: 'Не входит в сумму операции' }),
      feeCurrency: currency('Валюта комиссии', { kinds: ['transfer'], hint: 'Пусто — валюта счёта отправки. У сетей бывает своя, например SOL' }),
      feeAccountId: ref('account', 'Счёт комиссии', { kinds: ['transfer'], hint: 'Пусто: комиссия в валюте счёта отправки списывается с него, в другой валюте — входит только в цену и не меняет остатки' }),
      origin: pick('Происхождение', { salary: 'Зарплата', contract: 'Контракт', sale: 'Продажа', gift: 'Подарок', other: 'Другое' }, { kinds: ['income'] }),
      proof: text('Подтверждение', { kinds: ['income'], private: true, hint: 'Где лежит документ' }),
      declarationIds: list('ref', 'В какие декларации входит', { to: 'law', kinds: ['income'], private: true }),
      exchangeId: ref('tx', 'Обмен перед оплатой', { kinds: ['expense'], hint: 'Перевод на счёт оплаты, внесённый вместе с этим расходом' }),
      withheld: num('Удержанный налог', { kinds: ['income'], private: true, hint: 'В валюте счёта, сверх суммы, которая пришла' }),
      taxRates: { t: 'fx', label: 'Курсы для деклараций', kinds: ['income'], private: true, hint: 'Объект { валюта декларации: сколько её единиц за единицу валюты счёта на дату дохода }' },
      ruleId: ref('rule', 'Запись плана'), ruleDate: date('Дата по плану'),
      inBudget: bool('Входит в месячный бюджет', { kinds: ['expense'], hint: 'Для оплаты по записи плана с такой же отметкой: она уменьшает бюджет категории или лимит группы. Остальные операции плана их не уменьшают' }),
      adjust: bool('Выравнивание', { kinds: ['income', 'expense'], owner: true, hint: 'Владелец поправил остаток счёта, это разница. Что это было, неизвестно, и настоящим доходом она не считается' }),
      docId: ref('doc', 'Выписка', { owner: true, hint: 'Из какой выписки загружена операция' }),
      groupId: ref('group', 'Группа', { kinds: ['income', 'expense'], hint: 'Для операции не из плана. Операция с ruleId входит в группу своей записи плана сама' }),
      people: { ...PEOPLE, hint: `${PEOPLE.hint}. Пусто у операции с ruleId — как в записи плана` },
      partial: bool('Оплачено не за всех', { kinds: ['income', 'expense'], owner: true, hint: 'Доли остальных ждут оплаты в плане' }),
      splitId: ref('tx', 'Часть операции', { kinds: ['income', 'expense'], owner: true, hint: 'Одно списание, которое владелец разделил на несколько операций' }),
    },
    check: shared,
  },
  rule: {
    label: 'Запись плана', order: [['start', 'end']],
    fields: {
      kind: pick('Вид', { income: 'Доход', expense: 'Расход', transfer: 'Перевод' }, { req: true }),
      name: NAME, amount: num('Сумма', { req: true, above: 0 }), currency: currency('Валюта', { req: true }),
      accountId: ref('account', 'Счёт', { req: (i) => i.kind !== 'expense', hint: 'У расхода можно не указывать: счёт выбирают при оплате' }),
      accountIds: list('ref', 'Счета, с любого из которых платят', { to: 'account', kinds: ['expense'], hint: 'Два и больше, вместо accountId. Прогноз вычитает расход из общей суммы и следит, хватит ли этих счетов вместе' }), toAccountId: ref('account', 'На счёт', { kinds: ['transfer'], req: true }),
      freq: pick('Как часто', { once: 'Один раз', week: 'По неделям', month: 'По месяцам', budget: 'Понемногу весь месяц' }, { req: true }),
      interval: num('Раз в сколько недель или месяцев', { int: true, min: 1, max: 1200, def: 1 }),
      start: date('Ближайшая дата', { req: true }), end: date('Последняя дата'), paused: bool('На паузе'),
      from: date('Расписание действует с', { hint: 'Ставит приложение при смене расписания' }), skips: list('date', 'Пропущенные даты'),
      category: text('Категория', { kinds: ['expense'], hint: 'Регулярные расходы с категорией «Подписки» приложение показывает отдельным списком' }),
      approx: bool('Сумма примерная', { kinds: ['expense'], hint: 'Подарки, отпуск: точной суммы нет. Трат по такой записи может быть несколько, каждая уменьшает остаток суммы' }),
      inBudget: bool('Входит в месячный бюджет', { kinds: ['expense'], hint: 'Только для разовой траты: бюджет её категории или лимит её группы уменьшается на её сумму' }),
      byGroup: bool('Лимит на всю группу', { kinds: ['expense'], hint: 'Только для freq budget с groupId: сумму уменьшают траты этой группы не из плана, любой категории. Без отметки — траты категории записи' }),
      groupId: ref('group', 'Группа', { kinds: ['income', 'expense'], hint: 'Частью какого составного расхода или дохода это является. Категория при этом своя' }),
      people: PEOPLE,
      url: url('Адрес сервиса', { kinds: ['expense'], hint: 'Полный адрес с https://, без логина и пароля' }), note: text('Заметка'),
      delay: num('Может задержаться, дней', { kinds: ['income'], int: true, max: 366 }),
      loss: num('Потери на переводе, %', { kinds: ['transfer'], max: 99 }),
      index: { t: 'index', label: 'Индексация', hint: '{ pct, every, next }: рост в % (больше −100 и до 1000), раз в сколько месяцев (целое, до 120), ближайшее повышение' },
      draft: { t: 'draft', label: 'Подробности для операции', private: true, owner: true, hint: 'Поля операции, которую внесли будущей датой: происхождение, декларации, способ, комиссия, курс перевода. Подставляются при оплате' },
    },
    check: paying,
  },
  group: {
    label: 'Группа',
    fields: {
      name: text('Название', { req: true, max: 60, hint: 'Составной расход или доход, например «Скалодром», или тот, на кого тратят. Своей суммы нет: она складывается из записей плана' }),
      parentId: ref('group', 'Входит в', { hint: 'Группа верхнего уровня, например «Ребёнок». Глубже двух уровней вкладывать нельзя' }),
    },
  },
  goal: {
    label: 'Цель',
    fields: {
      name: NAME, amount: num('Сколько нужно', { above: 0, hint: 'Пусто — сумма пока неизвестна' }), currency: currency('Валюта', { req: true }),
      date: date('К какой дате'), note: text('Комментарий', { max: 500 }),
    },
  },
  reserve: {
    label: 'Отложено на цель',
    fields: {
      goalId: ref('goal', 'Цель', { req: true }), accountId: ref('account', 'Счёт', { req: true }),
      amount: num('Сумма', { req: true, above: 0, hint: 'В валюте счёта. Деньги остаются на счёте, но в общую сумму, «доступно» и прогноз не входят' }),
    },
  },
  doc: {
    label: 'Документ', order: [Object.keys(PERIOD)],
    fields: {
      name: NAME,
      kind: pick('Вид', { terms: 'Условия', statement: 'Выписка', other: 'Другое' }, { req: true }),
      serviceId: ref('service', 'Сервис'), accountId: ref('account', 'Счёт'), ruleId: ref('rule', 'Запись плана', { hint: 'Например, подписка' }), txId: ref('tx', 'Операция', { hint: 'Например, чек к разовой покупке' }),
      date: date('Дата документа', { kinds: ['terms', 'other'], req: true }),
      from: date('Начало периода', { kinds: ['statement'], req: true }), to: date('Конец периода', { kinds: ['statement'], req: true }),
      original: text('Где лежит оригинал', { private: true, hint: 'Папка или ссылка. Сам файл прикладывается отдельно, запись file' }),
      hash: text('Отпечаток файла', { owner: true, hint: 'Ставит приложение при загрузке, чтобы не принять файл дважды' }),
      opening: num('Остаток на начало', { kinds: ['statement'], min: undefined, owner: true }), closing: num('Остаток на конец', { kinds: ['statement'], min: undefined, owner: true, hint: 'Остаток в банке на конец периода, с ним сверяется счёт' }),
      since: date('Сверка с', { kinds: ['statement'], owner: true, hint: 'Строки раньше этого дня в сверку не входят' }), open: bool('Сверка не закончена', { kinds: ['statement'], owner: true }),
      feed: pick('Загружено напрямую', { bybit: 'Bybit' }, { kinds: ['statement'], owner: true }),
      places: { t: 'places', label: 'Где лежит остаток', kinds: ['statement'], owner: true, hint: 'Объект { funding, earn, trade }: сколько на каждом счёте биржи' },
      lines: { t: 'lines', label: 'Строки выписки', kinds: ['statement'], private: true, owner: true, hint: '{ date, amount, text, ok }. Пока сверка открыта — все, после закрытия — не расписанные и последний день' },
      keep: bool('Загрузка не меняла остаток', { kinds: ['statement'], owner: true, hint: 'Начальный остаток счёта сдвинут на сумму операций из выписки' }),
    },
    check: placed,
  },
  file: {
    label: 'Исходник документа', system: true,
    fields: {
      docId: ref('doc', 'Документ', { req: true }), name: text('Имя файла', { req: true }), mime: text('Тип файла', { req: true }),
      size: num('Размер, байт', { req: true, int: true }), hash: text('Отпечаток SHA-256', { req: true }),
    },
  },
  format: {
    label: 'Формат выписки', system: true,
    fields: {
      name: NAME, roles: { t: 'roles', label: 'Столбцы', req: true, hint: 'Что лежит в столбце и как он называется: { date, text, amount, … }' },
      order: pick('Порядок в дате', { dmy: 'День, месяц, год', mdy: 'Месяц, день, год' }), flip: bool('Плюс означает списание'),
      accountIds: list('ref', 'Счета', { to: 'account', hint: 'По одному на валюту: следующая выписка попадёт на них сама' }),
    },
  },
  term: {
    label: 'Условие', order: [Object.keys(PERIOD), ['min', 'max']],
    fields: {
      kind: pick('Вид', { transfer: 'Комиссия за перевод', conversion: 'Конвертация', upkeep: 'Обслуживание', withdrawal: 'Снятие', limit: 'Лимит', deadline: 'Срок', interest: 'Процент на остаток', restriction: 'Ограничение', other: 'Другое' }, { req: true }),
      serviceId: ref('service', 'Сервис'), accountId: ref('account', 'Счёт'), ruleId: ref('rule', 'Запись плана', { hint: 'Например, подписка' }), txId: ref('tx', 'Операция', { hint: 'Например, чек к разовой покупке' }),
      value: num('Значение', { req: (i) => i.kind !== 'restriction' && i.kind !== 'other', hint: 'Можно 0' }),
      unit: pick('Единица', { pct: '%', sum: 'Сумма', days: 'Дни' }, { req: (i) => !empty(i.value) }),
      min: num('Не меньше'), max: num('Не больше'),
      currency: currency('Валюта', { req: (i) => i.unit === 'sum' || !empty(i.min) || !empty(i.max), hint: 'Для суммы, минимума и максимума' }),
      text: text('Когда действует', { req: (i) => empty(i.value), hint: 'Своими словами, например «только для SWIFT»' }),
      warn: text('Важно', { hint: 'Одним предложением: чем это условие может удивить владельца — автопродление, плата после пробного срока, рост цены, штраф, срок отказа, невозврат. У обычного условия пусто' }),
      ...PERIOD,
      docId: ref('doc', 'Документ', { agent: true }), page: num('Страница', { agent: (i) => !i.url, min: 1 }), url: url('Страница в интернете', { hint: 'Если условие взято с сайта, а не из документа' }), quote: text('Цитата', { agent: true }),
      confirmed: bool('Проверено владельцем', { owner: true, hint: 'Непроверенное условие в расчёты не входит' }),
    },
    check: placed,
  },
  order: {
    label: 'Порядок списка', system: true,
    fields: { ids: list('text', 'Записи по порядку', { req: true, hint: 'id записей. Какой это список, видно по id самой записи: order-expense, order-income, order-transfer, order-subs, order-accounts' }) },
  },
  log: {
    label: 'Журнал правок агента', system: true,
    fields: {
      title: text('Что сделано', { req: true }), by: text('Кто предложил'), from: text('Какое предложение принято', { hint: 'id предложения внешнего агента' }), date: date('Когда принято', { req: true }),
      changes: { t: 'changes', label: 'Правки', req: true, hint: 'Записи { id, before, after, stamp }: вид до и после, метка для отмены' },
      undone: bool('Отменено'),
    },
  },
  settings: {
    label: 'Общие настройки',
    fields: {
      base: currency('Валюта итогов', { def: 'USD' }),
      currencies: list('currency', 'Валюты'), categories: list('text', 'Категории'), routes: list('text', 'Названия способов перевода'),
      quoteDays: num('Свой курс устарел через, дней', { def: 7 }), docsDays: num('Предупредить о документах за, дней', { def: 60 }),
      sharePct: num('Много денег в одном сервисе, %', { def: 50, max: 100 }), reviewDays: num('Перепроверять правила через, дней', { def: 365 }),
    },
  },
  rates: {
    label: 'Рыночные курсы',
    fields: {
      values: { t: 'rates', label: 'Курсы', req: true, hint: '{ ВАЛЮТА: { v, manual } }, единиц валюты за 1 USD' },
      arsSource: text('Источник курса песо'), date: date('Обновлены'),
    },
  },
};

const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const isDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v); // 31 февраля — не дата
};
export const isCurrency = (v) => typeof v === 'string' && /^[A-Z][A-Z0-9]{1,9}$/.test(v);

/**
 * Адрес сайта для ссылки или '' — если это не http(s). Без схемы подставляется https.
 * Ссылку строить только через эту функцию: запись могла прийти из копии или от агента.
 */
export const webUrl = (s) => {
  const raw = String(s ?? '').trim();
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (/\s/.test(full)) return '';
  try {
    const u = new URL(full);
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !u.username && !u.password ? full : '';
  } catch { return ''; }
};

const OK = {
  url: (v) => typeof v === 'string' && !!v && webUrl(v) === v,
  text: (v) => typeof v === 'string',
  num: (v, f) => isNum(v) && v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity) && !(v <= f.above) && (!f.int || Number.isInteger(v)),
  date: isDate,
  bool: (v) => typeof v === 'boolean',
  country: (v) => typeof v === 'string' && /^[A-Z]{2}$/.test(v),
  currency: isCurrency,
  ref: (v) => typeof v === 'string',
  enum: (v, f) => typeof v === 'string' && Object.hasOwn(f.options, v),
  list: (v, f) => Array.isArray(v) && v.every((x) => OK[f.of](x, {})),
  people: (v) => Array.isArray(v) && v.length > 0 && v.every((p) => isObj(p) && typeof p.id === 'string' && !!p.id && (p.amount === undefined || (isNum(p.amount) && p.amount > 0)))
    && new Set(v.map((p) => p.id)).size === v.length && new Set(v.map((p) => p.amount === undefined)).size === 1,
  lines: (v) => Array.isArray(v) && v.every((l) => isObj(l) && isDate(l.date) && isNum(l.amount) && typeof l.text === 'string'),
  roles: (v) => isObj(v) && Object.values(v).every((x) => typeof x === 'string' && !!x) && !!v.date && !!(v.amount || v.debit || v.credit),
  due: (v) => isObj(v) && Number.isInteger(v.year) && isDate(v.date),
  places: (v) => isObj(v) && Object.values(v).every(isNum),
  fx: (v) => isObj(v) && Object.entries(v).every(([c, x]) => isCurrency(c) && isNum(x) && x > 0),
  draft: (v) => isObj(v) && Object.entries(v).every(([k, x]) => { const f = Object.hasOwn(TYPES.tx.fields, k) && TYPES.tx.fields[k]; return !!f && OK[f.t](x, f); }),
  index: (v) => isObj(v) && isNum(v.pct) && v.pct > -100 && v.pct <= 1000 && Number.isInteger(v.every) && v.every >= 1 && v.every <= 120 && isDate(v.next),
  changes: (v) => Array.isArray(v) && v.every((c) => isObj(c) && typeof c.id === 'string'),
  rates: (v) => isObj(v) && Object.entries(v).every(([c, x]) => isCurrency(c) && isNum(x?.v) && x.v > 0),
};
const applies = (f, kind) => !f.kinds || f.kinds.includes(kind);

/** Что не так с записью: [{ field, text }]. Пустой список — запись верна. by: 'agent' требует источник и дату проверки. */
export const problems = (item, { by } = {}) => {
  const type = Object.hasOwn(TYPES, item?.type ?? '') ? TYPES[item.type] : null;
  if (!type) return [{ field: 'type', text: 'Неизвестный вид записи' }];
  if (item.deleted) return [];
  const out = [];
  for (const [field, f] of Object.entries(type.fields)) {
    const v = item[field];
    if (!applies(f, item.kind)) { if (!empty(v)) out.push({ field, text: `${f.label}: не для этого вида записи` }); continue; }
    if (empty(v)) {
      if ((typeof f.req === 'function' ? f.req(item) : f.req) || (by === 'agent' && (typeof f.agent === 'function' ? f.agent(item) : f.agent))) out.push({ field, text: `${f.label}: не заполнено` });
    } else if (!OK[f.t](v, f)) out.push({ field, text: `${f.label}: неверное значение` });
  }
  for (const [a, b] of type.order ?? []) if (!empty(item[a]) && !empty(item[b]) && item[a] > item[b]) out.push({ field: b, text: `${type.fields[b].label}: раньше или меньше, чем «${type.fields[a].label}»` });
  const extra = type.check?.(item);
  if (extra) out.push({ field: 'kind', text: extra });
  return out;
};

/**
 * Поля прежней записи, которых нет в форме. Без этого правка через форму стёрла бы то, что внёс агент
 * или новая версия приложения. Поля, не подходящие новому виду записи, отбрасываются.
 */
export const carry = (prev, managed, kind = prev?.kind) => {
  const fields = TYPES[prev?.type]?.fields ?? {};
  return Object.fromEntries(Object.entries(prev ?? {}).filter(([k]) => !managed.includes(k) && !(Object.hasOwn(fields, k) && !applies(fields[k], kind))));
};

/** Запись, собранная формой: первая же ошибка проверки останавливает сохранение. */
export const fresh = (item) => { const [p] = problems(item); if (p) throw new Error(p.text); return item; };
/** Только заполненные поля: пустая строка и null в запись не попадают. */
export const filled = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null));
