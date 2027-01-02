// Перетаскивание строк в списках [data-order]: мышкой сразу, пальцем после удержания, чтобы не мешать прокрутке.
// О записях ничего не знает: отдаёт название списка и новый порядок его строк [data-key].
const HOLD = 400; // мс до начала перетаскивания пальцем
const SLIP = 8; // px: сдвинулся раньше — это прокрутка, а у мышки, наоборот, начало перетаскивания
const EDGE = 100; // px у края экрана, где страница едет сама. Снизу его часть закрывают кнопки разделов
const PLAY = 2; // px запаса при обмене: у первой строки нет линии сверху, и без запаса строки менялись бы туда и обратно
const SPEED = 12; // px за кадр у самого края

/** Соседняя видимая строка, с которой можно поменяться. Строки без data-key, например «Состав и итоги», стоят на месте. */
const near = (li, side) => { let n = li[side]; while (n?.hidden) n = n[side]; return n && 'key' in n.dataset ? n : null; };
const keys = (list) => [...list.children].filter((n) => 'key' in n.dataset).map((n) => n.dataset.key);
/** Строки от a до b без b. */
const between = (a, b) => { const out = []; for (let n = a; n && n !== b; n = n.nextElementSibling) out.push(n); return out; };

/** Одно на страницу. done(список, [ключи по порядку]) — после перестановки. */
export const watchDrag = (page, done) => {
  let press = null; // { li, x, y, id, timer } — нажали, но ещё не тащат
  let held = null; // { li, list, y, from, id, grab, shift, before, far } — тащат. far — ушли от места нажатия, это уже не нажатие
  let quiet = false; // нажатие, которым закончилось перетаскивание, запись не открывает

  const drop = () => { clearTimeout(press?.timer); press = null; };
  /** Пока строку тащат, группы вокруг свёрнуты. Страница от этого короче, но строка остаётся под пальцем: не хватило прокрутки — добавляем отступ. */
  const fold = (li, list, on) => {
    const top = () => li.getBoundingClientRect().top;
    const was = top();
    document.body.style.minHeight = on ? `${document.documentElement.scrollHeight}px` : '';
    list.style.marginTop = '';
    list.classList.toggle('sorting', on); li.classList.toggle('held', on);
    window.scrollBy(0, top() - was);
    if (on && top() < was) list.style.marginTop = `${was - top()}px`;
  };
  const place = () => {
    const { li, list } = held;
    const { top, height } = li.getBoundingClientRect();
    const want = held.y - held.grab;
    let at = top - held.shift; // где строка стояла бы без сдвига
    let way = 0; // за один раз — только вверх или только вниз, поэтому цикл всегда кончается
    for (;;) {
      const prev = near(li, 'previousElementSibling'); const next = near(li, 'nextElementSibling');
      const [p, n] = [prev, next].map((x) => x?.getBoundingClientRect());
      // Саму строку не вынимаем: на iPhone касание привязано к ней
      if (way <= 0 && p && want < p.top + p.height / 2 - PLAY) { way = -1; li.after(...between(prev, li)); }
      else if (way >= 0 && n && want + height > n.top + n.height / 2 + PLAY) { way = 1; li.before(...between(li.nextElementSibling, next), next); }
      else break;
      at = li.getBoundingClientRect().top - held.shift;
    }
    const box = list.getBoundingClientRect();
    held.shift = Math.min(Math.max(want, box.top), box.bottom - height) - at;
    li.style.transform = `translateY(${held.shift}px)`;
  };
  const finish = (keep) => {
    const { li, list, before, far } = held;
    held = null;
    li.style.transform = '';
    if (!keep) list.append(...before);
    fold(li, list, false);
    quiet = far;
    setTimeout(() => { quiet = false; }, 300);
    const ids = keys(list);
    if (keep && li.isConnected && ids.join() !== keys({ children: before }).join()) done(list.dataset.order, ids);
  };
  const step = () => {
    if (!held) return;
    if (!held.li.isConnected) { held = null; document.body.style.minHeight = ''; return; } // экран перерисовала синхронизация
    const { top, bottom } = held.list.getBoundingClientRect();
    const up = top < EDGE ? Math.max(0, EDGE - held.y) : 0; const down = bottom > innerHeight - EDGE ? Math.max(0, held.y - innerHeight + EDGE) : 0;
    if (up || down) window.scrollBy(0, Math.max(-SPEED, Math.min(SPEED, ((down - up) / EDGE) * SPEED)));
    place();
    requestAnimationFrame(step);
  };
  const start = () => {
    const { li, y, id } = press; drop();
    const list = li.parentElement;
    if (!li.isConnected) return;
    const before = [...list.children];
    fold(li, list, true);
    held = { li, list, y, id, before, from: y, grab: y - li.getBoundingClientRect().top, shift: 0, far: false };
    requestAnimationFrame(step);
  };

  page.addEventListener('pointerdown', (e) => {
    quiet = false;
    if (held) { finish(false); return; } // второй палец
    drop();
    const li = e.target.closest('li'); // запись без своего места, например в месяце, группу за собой не тащит
    if (!li || !('key' in li.dataset) || !li.parentElement.dataset.order || e.button || e.target.closest('a')) return;
    press = { li, x: e.clientX, y: e.clientY, id: e.pointerId, timer: e.pointerType === 'mouse' ? 0 : setTimeout(start, HOLD) };
  });
  document.addEventListener('pointermove', (e) => {
    if (held?.id === e.pointerId) { if (Math.abs(e.clientY - held.from) > SLIP) held.far = true; held.y = e.clientY; return; }
    if (press?.id !== e.pointerId || Math.hypot(e.clientX - press.x, e.clientY - press.y) <= SLIP) return;
    if (press.timer) { drop(); return; }
    start();
    held.far = true; held.y = e.clientY;
  });
  document.addEventListener('pointerup', (e) => { drop(); if (held?.id === e.pointerId) { place(); finish(true); } });
  document.addEventListener('pointercancel', (e) => { drop(); if (held?.id === e.pointerId) finish(false); });
  // Слушатель стоит всегда: добавленный во время касания Safari не учитывает, и страница поехала бы вместе со строкой
  page.addEventListener('touchmove', (e) => { if (held && e.cancelable) e.preventDefault(); }, { passive: false });
  page.addEventListener('contextmenu', (e) => { if (held) e.preventDefault(); });
  document.addEventListener('click', (e) => { if (quiet) { quiet = false; e.preventDefault(); e.stopPropagation(); } }, true);
};
