// Файл для анализа: остатки, план, прогноз и операции с разметкой Markdown для проекта Claude или Gemini Notebook.
import { list } from '../../js/domain.js';
import { plural } from '../../js/format.js';
import { stateOf } from '../../js/snapshot.js';
import { analysis } from './report.js';

const ahead = [2, 3, 4, 5, 6]; const back = [3, 6, 12, 24];
const months = (n) => [String(n), `${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`];
const chosen = (all, v, def) => (all.includes(+v) ? +v : def);

export default {
  id: 'analysis',
  title: 'Файл для анализа',
  about: 'Остатки, план, прогноз, итоги по месяцам и операции одним файлом. Его можно загрузить в проект Claude или в Gemini Notebook.',
  reads: ['account', 'service', 'route', 'rule', 'group', 'person', 'goal', 'reserve', 'tx'],
  private: false,
  options: () => [
    { name: 'ahead', label: 'Прогноз вперёд', options: ahead.map(months), value: '6' },
    { name: 'back', label: 'Операции за последние', options: back.map(months), value: '12' },
  ],
  run: (data, o = {}) => {
    const state = stateOf(data);
    if (!list(state, 'account').length) throw new Error('Сначала добавь хотя бы один счёт');
    const { text, missing } = analysis(state, data.today, { ahead: chosen(ahead, o.ahead, 6), back: chosen(back, o.back, 12) });
    return {
      notes: [
        'Файл не зашифрован. В нём названия счетов и сервисов, суммы и заметки, их увидит сервис, куда ты его загрузишь.',
        'Гражданства, резидентства, декларации и подтверждения доходов в файл не входят.',
        'Сам он не обновляется: когда данные изменятся, скачай новый и замени прежний.',
        ...(missing.length ? [`Нет курса ${missing.join(', ')}: эти суммы не вошли в итоги. Укажи курс в настройках.`] : []),
      ],
      // .txt, хотя внутри Markdown: в списке форматов Claude нет .md, а .txt принимают оба сервиса
      files: [{ name: `priliv-analysis-${data.today}.txt`, label: 'Скачать файл', type: 'text/plain', content: text }],
    };
  },
};
