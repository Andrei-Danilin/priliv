// Скил .claude/skills/priliv-prepare/SKILL.md из js/prepare.js. Запуск: npm run skill
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { guide } from '../js/prepare.js';

export const SKILL = path.resolve(import.meta.dirname, '../.claude/skills/priliv-prepare/SKILL.md');
export const skillDoc = () => `---
name: priliv-prepare
description: Готовит договор, условия биржи или банка, тарифы (в том числе на 20–50 страниц) либо выжимку из беседы к загрузке в приложение «Прилив»: файл правок с источником, страницей и цитатой у каждой записи. Используй, когда просят разобрать документ или сохранить опыт для «Прилива» и его «Базы знаний».
---

<!-- Файл собран из js/prepare.js командой npm run skill. Вручную не править. -->

${guide()}
## Проверка программой

Если рядом есть репозиторий «Прилива» и Node.js, сверь файл с текстом документа. Реальный документ и готовый файл держи вне репозитория: он публичный.

\`\`\`bash
pdftotext -layout документ.pdf документ.txt
npm run check-prepared -- файл.json документ.txt
\`\`\`

Программа покажет ошибки полей, цитаты, которых нет в документе или на названной странице, и строки с числами, не попавшие ни в одну запись. Исправь ошибки, а каждую такую строку либо внеси, либо назови владельцу. Нет репозитория — сделай ту же сверку сам: каждую цитату найди в тексте дословно, каждое число источника найди в файле.
`;
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) { fs.mkdirSync(path.dirname(SKILL), { recursive: true }); fs.writeFileSync(SKILL, skillDoc()); }
