// Чтение тарифов и выписок из PDF и фото через Gemini. Файл уходит в Google только по нажатию «Прочитать».
import * as D from './domain.js';
import { askGemini, MODEL, TERMS, STATEMENT, termChanges, statementTable } from './gemini.js';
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

export const geminiForm = (app, done) => sheet({
  title: 'Gemini', save: 'Сохранить',
  body: `<p class="note">Нужен твой ключ из Google AI Studio. Подключи к нему оплату: на бесплатном тарифе Google использует присланное для обучения.</p>
    ${input('Ключ', 'key', '', 'type="password" autocomplete="off"', app.ai ? 'Ключ сохранён. Оставь пустым, чтобы не менять.' : 'Хранится только на этом устройстве, зашифрован твоим паролем.')}
    ${input('Модель', 'model', app.ai?.model ?? MODEL, 'autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"')}`,
  onSave: async (v) => {
    const key = v.key.trim() || app.ai?.key;
    if (!key) throw new Error('Вставь ключ');
    await app.saveAi({ key, model: v.model.trim() || MODEL });
    app.toast('Ключ сохранён');
    if (!done) return true;
    done();
    return false;
  },
  onDelete: app.ai && (() => { app.saveAi(null); app.toast('Ключ удалён'); }),
});

/** Без счёта разбирает документ или беседу о любом сервисе: к чему он относится, владелец выбирает на листе. */
export const readerSheet = (app, accountId, done) => {
  if (!app.ai) return geminiForm(app, () => readerSheet(app, accountId, done));
  const acc = accountId && D.get(app.state, accountId);
  const places = [...D.list(app.state, 'service').map((s) => [`serviceId:${s.id}`, s.name]), ...D.list(app.state, 'account').map((a) => [`accountId:${a.id}`, `Счёт: ${a.name}`])];
  if (!acc && !places.length) { app.toast('Сначала добавь сервис или счёт'); return null; }
  const { form } = sheet({
    title: acc ? 'PDF или фото' : 'Документ', save: 'Прочитать',
    body: `${acc ? seg('kind', [['terms', 'Тарифы, договор'], ['statement', 'Выписка']], 'terms') : select('О каком сервисе или счёте', 'place', places)}
      ${input('Файл', 'file', '', 'type="file" accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png"')}
      <label class="f" data-text><span>Или вставь текст</span><textarea name="text" rows="5" placeholder="Условия, письмо поддержки, выжимка из беседы"></textarea></label>
      <p class="note">${acc ? `Счёт: ${esc(acc.name)}, ${esc(acc.currency)}. ` : ''}Файл или текст целиком уйдёт в Google Gemini. Остальные данные приложения туда не отправятся. Исходник сохранится вместе с документом, зашифрованным. Длинный документ лучше разделить на части по 20–30 страниц: так меньше риск, что что-то пропущено.</p>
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
      wait.textContent = 'Gemini читает. Это может занять минуту.';
      let got;
      try { got = await askGemini(app.ai, v.kind === 'statement' ? STATEMENT : TERMS, pasted ? { text: pasted } : { bytes, mime }); } finally { wait.textContent = ''; }
      if (!form.isConnected || !form.closest('dialog').open) return false; // лист закрыли, пока ждали ответ
      if (v.kind !== 'statement') {
        const [field, id] = acc ? ['accountId', acc.id] : v.place.split(/:(.*)/s);
        const file = named(termChanges(got, { place: { [field]: id }, today: app.today, text: pasted }));
        reviewSheet(app, file, done, undefined, { file, source, ...(pasted && verify([pasted], file)) });
        return false;
      }
      const { found, off } = statementTable(got);
      const note = off === null ? 'В выписке не нашлось остатков для сверки. Проверь строки по документу.'
        : off ? `Строки не сходятся с остатками выписки на ${num(Math.abs(off))}. Gemini мог пропустить или исказить строку.` : 'Строки сошлись с остатками выписки.';
      await reviewStatement(app, accountId, found, source, done, `Прочитал Gemini. ${note}`);
      return false;
    },
  });
};
