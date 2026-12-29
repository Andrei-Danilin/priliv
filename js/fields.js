// Поля ввода: общие для экранов и листов.
import { esc } from './format.js';

export const input = (label, name, value = '', attrs = '', hint = '') => `<label class="f"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
export const select = (label, name, opts, value) => `<label class="f"><span>${label}</span><select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
