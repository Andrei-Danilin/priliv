// Чтение тарифов и выписок из PDF и фото через Claude или Gemini. Файл уходит туда только по нажатию «Прочитать».
import * as D from './domain.js';
import { askAi, canSearch, searchAi, serviceOf, SERVICES, withKey, withoutKey } from './ai.js';
import { TERMS, STATEMENT, fromPages, planTask, statementTable, webTask } from './tasks.js';
import { TYPES, webUrl } from './schema.js';
import { toReview, trail } from './assist.js';
import { esc, num } from './format.js';
import { sheet, input, fileInput, seg, select, showIf } from './forms.js';
import { reviewSheet } from './review.js';
import { reviewStatement } from './import.js';
import { readSource } from './files.js';

const LIMIT = 15e6;
const TEXT_LIMIT = 300000; // знаков, это больше ста страниц
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

const HINTS = {
  claude: 'Нужен твой ключ из <a href="https://platform.claude.com/keys/api-keys" target="_blank" rel="noopener noreferrer">Claude Console</a>. Создай для него отдельный workspace с месячным лимитом расходов. На присланном Anthropic не обучает модели и обычно удаляет его за 30 дней.',
  gemini: 'Нужен твой ключ из <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a>. Подключи к нему оплату: на бесплатном тарифе Google использует присланное для обучения.',
};
/** Ключи Claude и Gemini. Отвечает тот сервис, который выбран при сохранении. */
export const aiForm = (app, done) => {
  const use = app.ai?.use ?? 'claude';
  const names = Object.entries(SERVICES).map(([id, s]) => [id, s.name]);
  const s = sheet({
    title: 'Ключ агента', save: 'Сохранить', sure: () => { const left = withoutKey(app.ai, s.form.elements.use.value); return left && left.use !== app.ai.use ? `Точно удалить? Отвечать будет ${SERVICES[left.use].name}` : 'Точно удалить ключ?'; },
    body: `<p class="note">Кто отвечает в чате и читает документы. Сам на другой сервис агент не переключается.</p>${seg('use', names, use)}
      ${names.map(([id, name]) => { const own = app.ai?.[id]; return `<div data-for="${id}"><p class="note">${HINTS[id]}</p>
        ${input(`Ключ ${name}`, `key_${id}`, '', 'type="password" autocomplete="off"', own ? 'Ключ сохранён. Оставь пустым, чтобы не менять.' : 'Хранится только на этом устройстве, зашифрован твоим паролем.')}
        ${input('Модель', `model_${id}`, own?.model ?? SERVICES[id].model, 'autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"')}</div>`; }).join('')}`,
    onInput: (v, f) => {
      for (const [id] of names) showIf(f, `[data-for=${id}]`, v.use === id);
      showIf(f, '[data-del]', !!app.ai?.[v.use]);
      const del = f.querySelector('[data-del]');
      if (del?.dataset.sure) { delete del.dataset.sure; del.textContent = 'Удалить'; } // подтверждали удаление другого ключа
    },
    onSave: async (v) => {
      const key = v[`key_${v.use}`].trim() || app.ai?.[v.use]?.key;
      if (!key) throw new Error('Вставь ключ');
      await app.saveAi(withKey(app.ai, v.use, { key, model: v[`model_${v.use}`].trim() || SERVICES[v.use].model }));
      app.toast(`Отвечает ${SERVICES[v.use].name}`);
      if (!done) return true;
      done();
      return false;
    },
    onDelete: app.ai && (() => {
      const gone = s.form.elements.use.value;
      const left = withoutKey(app.ai, gone);
      app.saveAi(left);
      app.toast(`Ключ ${SERVICES[gone].name} удалён${left ? `. Отвечает ${SERVICES[left.use].name}` : ''}`, 4000);
    }),
  });
  return s;
};

const FILE = fileInput('Файл', 'file', 'accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"');
const TEXT = '<label class="f" data-text><span>Или вставь текст</span><textarea name="text" rows="5" placeholder="Условия, письмо поддержки, выжимка из беседы"></textarea></label>';
const WAIT = '<p class="note" data-wait role="status"></p>';
const leaves = ({ name, owner }) => `Файл или текст целиком уйдёт в ${owner}, модели ${name}. Остальные данные приложения туда не отправятся. Исходник сохранится вместе с документом, зашифрованным.`;
/** Файл или вставленный текст из полей листа → { source, pasted, ask }: исходник для хранения и то, что уйдёт модели. */
const pickSource = async (v, fileOnly) => {
  const pasted = !fileOnly && !v.file?.size ? v.text.trim() : '';
  if (pasted.length > TEXT_LIMIT) throw new Error('Текст слишком длинный. Раздели его на части');
  if (!pasted && !v.file?.size) throw new Error(fileOnly ? 'Выбери файл' : 'Выбери файл или вставь текст');
  if (v.file.size > LIMIT) throw new Error('Файл больше 15 МБ. Раздели его на части');
  if (pasted) return { pasted, source: { name: 'Вставленный текст.txt', mime: 'text/plain', bytes: new TextEncoder().encode(pasted) }, ask: { text: pasted } };
  const mime = Object.values(MIME).includes(v.file.type) ? v.file.type : MIME[v.file.name.split('.').pop().toLowerCase()];
  if (!mime) throw new Error('Нужен PDF, JPG или PNG');
  const source = { ...await readSource(v.file), mime };
  return { pasted, source, ask: { bytes: source.bytes, mime } };
};
/** Ждать ответа модели, показывая это на листе. null — лист за это время закрыли. */
const waiting = async (form, say, run) => {
  const wait = form.querySelector('[data-wait]');
  wait.textContent = `${say}. Это может занять несколько минут, не закрывай приложение.`;
  try { const got = await run(); return form.isConnected && form.closest('dialog').open ? got : null; } finally { wait.textContent = ''; }
};

/** Документ о подписке, расходе или доходе прямо из формы плана. take получает прочитанное, форма решает, что с ним делать. */
export const planSheet = (app, o) => {
  if (!app.ai) return aiForm(app, () => planSheet(app, o));
  const ai = serviceOf(app.ai);
  const { form } = sheet({
    title: 'Из документа', save: 'Прочитать',
    body: `${FILE}${TEXT}<p class="note">Договор, счёт, письмо или страница с тарифом. ${leaves(ai)}</p>${WAIT}`,
    onSave: async (v) => {
      const { ask, ...rest } = await pickSource(v);
      const got = await waiting(form, `${ai.name} читает`, () => askAi(app.ai, planTask(o.kind), ask));
      if (!got) return false;
      o.take({ got, by: ai.name, ...rest });
      return true;
    },
  });
  return form;
};

const host = (s) => { const u = webUrl(s); return u ? new URL(u).hostname.replace(/^www\./, '') : ''; };
/** Проверка условий известного сервиса в интернете. Уходит только то, что написано на этом листе. */
export const webSheet = (app, o) => {
  if (!app.ai) return aiForm(app, () => webSheet(app, o));
  const ai = serviceOf(app.ai);
  if (!canSearch(app.ai)) {
    const s = sheet({ title: 'Проверка условий', body: `<p class="note">Искать условия умеет только Claude. Сейчас выбран ${ai.name}: правила ${ai.owner} не разрешают приложению сохранять то, что нашёл его поиск.</p><button type="button" class="btn" data-key>Выбрать Claude</button>` });
    s.form.querySelector('[data-key]').onclick = () => aiForm(app, () => webSheet(app, o));
    return s.form;
  }
  const { form } = sheet({
    title: 'Проверка условий', save: 'Проверить', focus: o.name ? null : '[name=name]',
    body: `${input('Сервис', 'name', o.name, 'maxlength="60" autocomplete="off" placeholder="Название, как на сайте"')}
      ${input('Тариф, страна или вид счёта', 'detail', '', 'maxlength="120" autocomplete="off" placeholder="Необязательно"', 'Цены часто зависят от страны и тарифа.')}
      ${input('Сайт', 'site', host(o.site), 'inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" maxlength="200" placeholder="example.com"', 'Если указан, агент смотрит только его. Иначе ищет сам.')}
      <p class="note">${ai.name} поищет условия и откроет страницы сервиса. В ${ai.owner} и его поиск уйдёт только то, что написано выше: ни сумм, ни счетов, ни заметок. Проверка платная, по оценке обычно меньше доллара с твоего счёта ${ai.name}.</p>${WAIT}`,
    onSave: async (v) => {
      const [name, detail, site] = [v.name.trim(), v.detail.trim(), host(v.site)];
      if (!name) throw new Error('Напиши, какой сервис проверить');
      if (v.site.trim() && !site) throw new Error('Сайт: нужен адрес, например example.com');
      const res = await waiting(form, `${ai.name} ищет и читает страницы`, () => searchAi(app.ai, webTask({ name, detail, site }, o.kind), site));
      if (!res) return false;
      const { queries, pages, refused } = res;
      const { lost, ...got } = fromPages(res.got, pages, refused);
      return o.take({ got, by: ai.name, web: { name, queries, pages, lost } }) ?? true;
    },
  });
  return form;
};
/** Проверка условий сервиса или счёта: найденное сразу идёт на лист правок, где видны повторы и расхождения с прежним. */
export const webReview = (app, place, name, done) => webSheet(app, { name, site: '', take: (x) => {
  const { file, more } = toReview(x, place, app.today);
  reviewSheet(app, file, done, undefined, { ...more, trail: trail(x.web) });
  return false;
} });
/** Прочитанное из формы плана: листы правок один за другим. Отказ от одного не отменяет следующие. */
export const reviewAll = (app, [first, ...rest], done) => {
  if (!first) { done(); return; }
  const next = () => reviewAll(app, rest, done);
  reviewSheet(app, first.file, next, undefined, { ...first.more, skip: next });
};

/** Без счёта разбирает документ или беседу о любом сервисе: к чему он относится, владелец выбирает на листе. id — счёт или запись плана. */
export const readerSheet = (app, id, done) => {
  if (!app.ai) return aiForm(app, () => readerSheet(app, id, done));
  const ai = serviceOf(app.ai); const reader = ai.name;
  const home = id && D.get(app.state, id);
  const acc = home?.type === 'account' ? home : null;
  const places = [...D.list(app.state, 'service').map((s) => [`serviceId:${s.id}`, s.name]), ...D.list(app.state, 'account').map((a) => [`accountId:${a.id}`, `Счёт: ${a.name}`]), ...D.list(app.state, 'rule').map((r) => [`ruleId:${r.id}`, `${TYPES.rule.fields.kind.options[r.kind]}: ${r.name}`])];
  if (!home && !places.length) { app.toast('Сначала добавь сервис или счёт'); return null; }
  const { form } = sheet({
    title: home ? 'PDF или фото' : 'Документ', save: 'Прочитать',
    body: `${acc ? seg('kind', [['terms', 'Тарифы, договор'], ['statement', 'Выписка']], 'terms') : home ? '' : select('К чему относится', 'place', places)}
      ${FILE}${TEXT}
      <p class="note">${home ? `${acc ? 'Счёт' : 'Запись плана'}: ${esc(home.name)}, ${esc(home.currency)}. ` : ''}${leaves(ai)} Длинный документ лучше разделить на части по 20–30 страниц: так меньше риск, что что-то пропущено.</p>
      ${WAIT}`,
    onInput: (v, f) => showIf(f, '[data-text]', v.kind !== 'statement'),
    onSave: async (v) => {
      const { ask, ...rest } = await pickSource(v, v.kind === 'statement');
      const got = await waiting(form, `${reader} читает`, () => askAi(app.ai, v.kind === 'statement' ? STATEMENT : TERMS, ask));
      if (!got) return false; // лист закрыли, пока ждали ответ
      if (v.kind !== 'statement') {
        const [field, to] = home ? [acc ? 'accountId' : 'ruleId', home.id] : v.place.split(/:(.*)/s);
        const { file, more } = toReview({ got, by: reader, ...rest }, { [field]: to }, app.today);
        reviewSheet(app, file, done, undefined, more);
        return false;
      }
      const { found, off } = statementTable(got);
      const note = off === null ? 'В выписке не нашлось остатков для сверки. Проверь строки по документу.'
        : off ? `Строки не сходятся с остатками выписки на ${num(Math.abs(off))}. ${reader} мог пропустить или исказить строку.` : 'Строки сошлись с остатками выписки.';
      await reviewStatement(app, id, found, rest.source, done, `Прочитал ${reader}. ${note}`);
      return false;
    },
  });
};
