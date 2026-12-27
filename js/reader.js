// Чтение тарифов и выписок из PDF и фото через Claude или Gemini. Файл уходит туда только по нажатию «Прочитать».
import * as D from './domain.js';
import { askAi, serviceOf, SERVICES, withKey, withoutKey } from './ai.js';
import { TERMS, STATEMENT, termChanges, statementTable } from './tasks.js';
import { esc, num } from './format.js';
import { sheet, input, seg, select, showIf } from './forms.js';
import { reviewSheet } from './review.js';
import { named } from './conflicts.js';
import { verify } from './prepare.js';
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

/** Без счёта разбирает документ или беседу о любом сервисе: к чему он относится, владелец выбирает на листе. */
export const readerSheet = (app, accountId, done) => {
  if (!app.ai) return aiForm(app, () => readerSheet(app, accountId, done));
  const { name: reader, owner } = serviceOf(app.ai);
  const acc = accountId && D.get(app.state, accountId);
  const places = [...D.list(app.state, 'service').map((s) => [`serviceId:${s.id}`, s.name]), ...D.list(app.state, 'account').map((a) => [`accountId:${a.id}`, `Счёт: ${a.name}`])];
  if (!acc && !places.length) { app.toast('Сначала добавь сервис или счёт'); return null; }
  const { form } = sheet({
    title: acc ? 'PDF или фото' : 'Документ', save: 'Прочитать',
    body: `${acc ? seg('kind', [['terms', 'Тарифы, договор'], ['statement', 'Выписка']], 'terms') : select('О каком сервисе или счёте', 'place', places)}
      ${input('Файл', 'file', '', 'type="file" accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png"')}
      <label class="f" data-text><span>Или вставь текст</span><textarea name="text" rows="5" placeholder="Условия, письмо поддержки, выжимка из беседы"></textarea></label>
      <p class="note">${acc ? `Счёт: ${esc(acc.name)}, ${esc(acc.currency)}. ` : ''}Файл или текст целиком уйдёт в ${owner}, модели ${reader}. Остальные данные приложения туда не отправятся. Исходник сохранится вместе с документом, зашифрованным. Длинный документ лучше разделить на части по 20–30 страниц: так меньше риск, что что-то пропущено.</p>
      <p class="note" data-wait role="status"></p>`,
    onInput: (v, f) => showIf(f, '[data-text]', v.kind !== 'statement'),
    onSave: async (v) => {
      const pasted = v.kind !== 'statement' && !v.file?.size ? v.text.trim() : '';
      if (pasted.length > TEXT_LIMIT) throw new Error('Текст слишком длинный. Раздели его на части');
      if (!pasted && !v.file?.size) throw new Error(v.kind === 'statement' ? 'Выбери файл' : 'Выбери файл или вставь текст');
      if (v.file.size > LIMIT) throw new Error('Файл больше 15 МБ. Раздели его на части');
      const mime = pasted ? '' : Object.values(MIME).includes(v.file.type) ? v.file.type : MIME[v.file.name.split('.').pop().toLowerCase()];
      if (!pasted && !mime) throw new Error('Нужен PDF, JPG или PNG');
      const source = pasted ? { name: 'Вставленный текст.txt', mime: 'text/plain', bytes: new TextEncoder().encode(pasted) } : { ...await readSource(v.file), mime };
      const { bytes } = source;
      const wait = form.querySelector('[data-wait]');
      wait.textContent = `${reader} читает. Это может занять несколько минут, не закрывай приложение.`;
      let got;
      try { got = await askAi(app.ai, v.kind === 'statement' ? STATEMENT : TERMS, pasted ? { text: pasted } : { bytes, mime }); } finally { wait.textContent = ''; }
      if (!form.isConnected || !form.closest('dialog').open) return false; // лист закрыли, пока ждали ответ
      if (v.kind !== 'statement') {
        const [field, id] = acc ? ['accountId', acc.id] : v.place.split(/:(.*)/s);
        const file = named(termChanges(got, { place: { [field]: id }, today: app.today, text: pasted, by: reader }));
        reviewSheet(app, file, done, undefined, { file, source, ...(pasted && verify([pasted], file)) });
        return false;
      }
      const { found, off } = statementTable(got);
      const note = off === null ? 'В выписке не нашлось остатков для сверки. Проверь строки по документу.'
        : off ? `Строки не сходятся с остатками выписки на ${num(Math.abs(off))}. ${reader} мог пропустить или исказить строку.` : 'Строки сошлись с остатками выписки.';
      await reviewStatement(app, accountId, found, source, done, `Прочитал ${reader}. ${note}`);
      return false;
    },
  });
};
