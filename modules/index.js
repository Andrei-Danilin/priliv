// Список модулей. Новый модуль — строка здесь и его файлы в MODULES в sw.js.
import analysis from './analysis/module.js';
import calendar from './calendar/module.js';
import opsCsv from './ops-csv/module.js';
import yearReport from './year-report/module.js';

export const MODULES = [analysis, calendar, opsCsv, yearReport];
