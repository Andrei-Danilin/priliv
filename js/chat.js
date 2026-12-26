// Чат с агентом о своих данных. Переписка живёт, пока открыт лист, и нигде не сохраняется.
import { answer, labelOf, rules, TOOLS } from './ask.js';
import { chatGemini } from './gemini.js';
import { esc } from './format.js';
import { sheet } from './forms.js';

const EXAMPLES = ['На что ушло больше всего за три месяца?', 'Хватит ли денег на платежи следующего месяца?', 'Что сейчас опаздывает?'];
const sentNote = (sent) => (sent.length ? `<details class="more"><summary>Ушло в Google: ${esc([...new Set(sent.map((x) => labelOf(x.name)))].join(', '))}</summary>${sent.map((x) => `<pre>${esc(JSON.stringify(x.data, null, 1))}</pre>`).join('')}</details>` : '<p class="note">Данные приложения для ответа не понадобились.</p>');

export const chatSheet = (app) => {
  if (!app.ai) return app.gemini(() => chatSheet(app));
  let history = [];
  const s = sheet({
    title: 'Спросить агента', save: 'Спросить',
    body: `<p class="note">Приложение само посчитает нужное для вопроса и отправит это в Google Gemini: суммы, названия счетов, заметки. Гражданства, резидентства, декларации и подтверждения не уходят. Записи агент не меняет.</p>
      <div data-talk aria-live="polite"></div>
      <div class="chips hints" data-examples>${EXAMPLES.map((x) => `<button type="button">${esc(x)}</button>`).join('')}</div>
      <label class="f"><span>Вопрос</span><textarea name="question" rows="3" maxlength="1000"></textarea></label>
      <p class="note" data-wait role="status"></p>`,
    onSave: async (v, form) => {
      const question = v.question.trim();
      if (!question) throw new Error('Напиши вопрос');
      const wait = form.querySelector('[data-wait]');
      const sent = [];
      wait.textContent = 'Агент думает. Это может занять минуту.';
      try {
        const got = await chatGemini(app.ai, {
          rules: rules(app.today), tools: TOOLS, alive: () => form.isConnected && form.closest('dialog').open,
          run: (name, args) => { const data = answer(app.state, app.today, name, args); sent.push({ name, data }); return data; },
        }, history, question);
        if (!got) return false; // чат закрыли, пока ждали ответ
        history = got.history;
        form.querySelector('[data-talk]').insertAdjacentHTML('beforeend', `<article class="talk"><p class="q">${esc(question)}</p><p class="a">${esc(got.text)}</p>${sentNote(sent)}</article>`);
        form.elements.question.value = '';
        form.querySelector('[data-examples]').hidden = true;
        form.querySelector('.talk:last-child').scrollIntoView({ block: 'start' });
      } catch (e) {
        if (sent.length) e.message += `. В Google могло уйти: ${[...new Set(sent.map((x) => labelOf(x.name)))].join(', ')}`;
        throw e;
      } finally { wait.textContent = ''; }
      return false;
    },
  });
  s.form.querySelector('[data-examples]').onclick = (e) => { const b = e.target.closest('button'); if (b) { s.form.elements.question.value = b.textContent; s.form.elements.question.focus(); } };
  return s;
};
