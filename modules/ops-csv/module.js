// Все операции одной таблицей CSV.
import { toCsv } from '../../js/domain.js';
import { stateOf } from '../../js/snapshot.js';

export default {
  id: 'ops-csv',
  title: 'Операции в CSV',
  about: 'Все операции одной таблицей: дата, счёт, сумма, валюта, категория, группа, для кого, заметка. Файл не зашифрован.',
  reads: ['tx', 'account', 'rule', 'group', 'person'],
  private: true, // имена людей
  options: () => [],
  // \ufeff — чтобы таблицы открыли файл в UTF-8
  run: (data) => ({ files: [{ name: `priliv-${data.today}.csv`, type: 'text/csv', content: `\ufeff${toCsv(stateOf(data))}` }] }),
};
