// Перетаскивание строк в списках [data-order]: мышкой сразу, пальцем после удержания, чтобы не мешать прокрутке.
// О записях ничего не знает: отдаёт название списка и новый порядок его строк [data-key].
// Внутри [data-across] строку можно унести и в другое место [data-into] с названием data-name. Место подсвечивается, сама строка до отпускания стоит в своём списке.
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

/** Что прокручивать: лист или страницу. hold держит прежнюю высоту, пока группы свёрнуты. */
const paneOf = (li) => {
  const body = li.closest('.body');
  if (!body) return { hold: document.body, height: () => document.documentElement.scrollHeight, by: (y) => window.scrollBy(0, y), edges: () => ({ top: 0, bottom: innerHeight }) };
  const hold = li.closest('[data-across]') ?? body.firstElementChild;
  return { hold, height: () => hold.offsetHeight, by: (y) => body.scrollBy(0, y), edges: () => body.getBoundingClientRect() };
};
/** Самое глубокое место под пальцем: группа в группе важнее внешней. */
const placeAt = (across, y) => [...across.querySelectorAll('[data-into]')].filter((n) => { const b = n.getBoundingClientRect(); return b.height && y >= b.top && y <= b.bottom; }).at(-1) ?? null;

/** Одно на страницу или на лист. done(список, [ключи по порядку]) — после перестановки, moved(ключ, место) — строку унесли в другое [data-into]. */
export const watchDrag = (page, done, moved) => {
  let press = null; // { li, x, y, id, timer } — нажали, но ещё не тащат
  let held = null; // { li, list, pane, across, own, into, y, from, id, grab, shift, before, far } — тащат. far — ушли от места нажатия, это уже не нажатие
  let quiet = false; // нажатие, которым закончилось перетаскивание, запись не открывает

  const drop = () => { clearTimeout(press?.timer); press = null; };
  /** Пока строку тащат, группы вокруг свёрнуты. Страница от этого короче, но строка остаётся под пальцем: не хватило прокрутки — добавляем отступ. */
  const fold = (li, list, pane, on) => {
    const top = () => li.getBoundingClientRect().top;
    const was = top();
    pane.hold.style.minHeight = on ? `${pane.height()}px` : '';
    list.style.marginTop = '';
    list.classList.toggle('sorting', on); li.classList.toggle('held', on);
    pane.by(top() - was);
    if (on && top() < was) list.style.marginTop = `${was - top()}px`;
  };
  const aim = (into) => {
    if (into === held.into) return;
    held.into?.classList.remove('into');
    held.into = into;
    delete held.li.dataset.to;
    if (into && into !== held.own) { into.classList.add('into'); held.li.dataset.to = into.dataset.name; } // строка закрывает название места, поэтому оно видно над ней
  };
  const place = () => {
    const { li, list, across, own } = held;
    if (across) aim(placeAt(across, held.y));
    const { top, height } = li.getBoundingClientRect();
    const want = held.y - held.grab;
    let at = top - held.shift; // где строка стояла бы без сдвига
    let way = 0; // за один раз — только вверх или только вниз, поэтому цикл всегда кончается
    while (!across || held.into === own) { // над чужой группой свои строки стоят на месте
      const prev = near(li, 'previousElementSibling'); const next = near(li, 'nextElementSibling');
      const [p, n] = [prev, next].map((x) => x?.getBoundingClientRect());
      // Саму строку не вынимаем: на iPhone касание привязано к ней
      if (way <= 0 && p && want < p.top + p.height / 2 - PLAY) { way = -1; li.after(...between(prev, li)); }
      else if (way >= 0 && n && want + height > n.top + n.height / 2 + PLAY) { way = 1; li.before(...between(li.nextElementSibling, next), next); }
      else break;
      at = li.getBoundingClientRect().top - held.shift;
    }
    const box = list.getBoundingClientRect();
    held.shift = (across ? want : Math.min(Math.max(want, box.top), box.bottom - height)) - at;
    li.style.transform = `translateY(${held.shift}px)`;
  };
  const finish = (keep) => {
    const { li, list, pane, across, own, into, before, far } = held;
    const away = !!across && into !== own;
    into?.classList.remove('into'); delete li.dataset.to;
    held = null;
    li.style.transform = '';
    if (!keep || away) list.append(...before);
    fold(li, list, pane, false);
    quiet = far;
    setTimeout(() => { quiet = false; }, 300);
    if (keep && away) { if (into && li.isConnected) moved(li.dataset.key, into.dataset.into); return; }
    const ids = keys(list);
    if (keep && li.isConnected && ids.join() !== keys({ children: before }).join()) done(list.dataset.order, ids);
  };
  const step = () => {
    if (!held) return;
    if (!held.li.isConnected) { held.pane.hold.style.minHeight = ''; held = null; return; } // экран перерисовала синхронизация
    const { top, bottom } = (held.across ?? held.list).getBoundingClientRect();
    const { top: first, bottom: last } = held.pane.edges();
    const up = top < first + EDGE ? Math.max(0, first + EDGE - held.y) : 0; const down = bottom > last - EDGE ? Math.max(0, held.y - last + EDGE) : 0;
    if (up || down) held.pane.by(Math.max(-SPEED, Math.min(SPEED, ((down - up) / EDGE) * SPEED)));
    place();
    requestAnimationFrame(step);
  };
  const start = () => {
    const { li, y, id } = press; drop();
    const list = li.parentElement;
    if (!li.isConnected) return;
    const before = [...list.children];
    const pane = paneOf(li);
    const across = 'into' in li.dataset ? null : li.closest('[data-across]'); // саму группу только переставляют
    const own = across && li.closest('[data-into]');
    fold(li, list, pane, true);
    held = { li, list, pane, across, own, into: own, y, id, before, from: y, grab: y - li.getBoundingClientRect().top, shift: 0, far: false };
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
