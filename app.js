import {
  getShiftOnDay,
  getShiftPay,
  getEarnedForShift,
  getEarnedToday,
  getMonthStats,
  getNowState,
  getShiftStatus,
  getShiftProgress,
  getNextShiftAfterDay,
  getScheduleDays,
  localDayNumber,
  dayNumberFromParts,
  dayNumberFromDateStr,
  partsFromDateStr,
  dateStrFromParts,
  daysInMonth,
  weekdayIndexMondayFirst,
  parseTimeStr,
  localDateStr,
  validateSettings,
  normalizeSettings,
  clamp,
} from './calc.js';

/* ==========================================================================
   Константы и состояние
   ========================================================================== */

const STORAGE_KEY = 'smena.settings.v1';
const APP_VERSION = '1.0.0';
const TICK_MS = 100;

const WORK_MIN = 1;
const WORK_MAX = 31;
const REST_MIN = 0;
const REST_MAX = 30;
const MAX_DURATION = 1440;

const PRESETS = {
  '2/2': { workDays: 2, restDays: 2, duration: 720 },
  '5/2': { workDays: 5, restDays: 2, duration: 480 },
  '3/3': { workDays: 3, restDays: 3, duration: 720 },
  '1/3': { workDays: 1, restDays: 3, duration: 1440 },
};
const DURATION_CHIPS = [
  { minutes: 480, label: '8 ч' },
  { minutes: 600, label: '10 ч' },
  { minutes: 720, label: '12 ч' },
  { minutes: 1440, label: '24 ч' },
];

const MONTHS_NOM = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_NOM_CAP = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAYS_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
const WEEKDAYS_ACC = ['в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу', 'в воскресенье'];

const STATE_LABELS = {
  active: 'Смена идёт',
  rest: 'Выходной',
  upcoming: 'До смены',
  done: 'Смена завершена',
  before: 'Старт впереди',
};

let settings = null;
let activeTab = 'now';
let setupMode = null;
let draft = null;
let setupEls = {};
let cal = null;
let lastNowSig = '';
let lastScheduleSig = '';
let toastTimer = null;
let resizeRaf = 0;
let dom = {};

/* ==========================================================================
   Мелкие помощники
   ========================================================================== */

const pad2 = (value) => String(value).padStart(2, '0');

function icon(name, extraClass = '') {
  return `<svg class="icon${extraClass ? ` ${extraClass}` : ''}" aria-hidden="true"><use href="#${name}"></use></svg>`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function plural(count, forms) {
  const n10 = count % 10;
  const n100 = count % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
  return forms[2];
}

function shiftWord(count) {
  return plural(count, ['смена', 'смены', 'смен']);
}

function groupThousands(intPart) {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
}

function moneyParts(value) {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  const [intPart, frac] = safe.toFixed(2).split('.');
  return { int: groupThousands(intPart), frac };
}

function formatMoney(value, decimals = 2) {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  const [intPart, frac] = safe.toFixed(decimals).split('.');
  return `${groupThousands(intPart)}${frac ? `,${frac}` : ''}\u00A0₽`;
}

function formatMoneyCompact(value) {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = Math.round(safe * 100) / 100;
  const decimals = Math.abs(rounded - Math.round(rounded)) < 0.005 ? 0 : 2;
  return formatMoney(safe, decimals);
}

function formatRateInput(value) {
  if (!Number.isFinite(value) || value <= 0) return '';
  return String(Math.round(value * 100) / 100).replace('.', ',');
}

function formatTime(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatShiftRange(shift) {
  const nextDay = localDateStr(shift.end) !== shift.dateStr;
  return { text: `${formatTime(shift.start)} — ${formatTime(shift.end)}`, nextDay };
}

function formatDuration(minutes) {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins} мин`;
  if (mins === 0) return `${hours} ч`;
  return `${hours} ч ${mins} мин`;
}

function formatDurationWords(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const totalMin = Math.floor(totalSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const secs = totalSec % 60;
  if (totalMin >= 60) return `${hours} ч ${pad2(mins)} мин`;
  if (totalMin >= 1) return `${mins} мин`;
  return `${secs} сек`;
}

function formatCountdown(ms, compact = false) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (compact) {
    if (days > 0) return hours > 0 ? `${days} д ${hours} ч` : `${days} д`;
    if (hours > 0) return `${hours} ч ${mins} мин`;
    if (mins > 0) return `${mins} мин`;
    return `${Math.max(1, secs)} сек`;
  }
  if (days > 0) return `${days} д ${hours} ч ${mins} мин`;
  if (hours > 0) return `${hours} ч ${mins} мин ${secs} сек`;
  if (mins > 0) return `${mins} мин ${secs} сек`;
  return `${Math.max(1, secs)} сек`;
}

function getDayLabel(dateStr, withYear = false) {
  const p = partsFromDateStr(dateStr);
  if (!p) return '';
  return `${p.day} ${MONTHS_GEN[p.month - 1]}${withYear ? ` ${p.year}` : ''}`;
}

function getDayLabelFor(dateStr, now) {
  const p = partsFromDateStr(dateStr);
  return getDayLabel(dateStr, Boolean(p) && p.year !== now.getFullYear());
}

function capitalize(text) {
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
}

function getDayLabelFull(dateStr) {
  const p = partsFromDateStr(dateStr);
  return p ? `${p.day} ${MONTHS_GEN[p.month - 1]} ${p.year}` : '';
}

function getWeekdayIndex(dateStr) {
  const p = partsFromDateStr(dateStr);
  return p ? weekdayIndexMondayFirst(p.year, p.month, p.day) : 0;
}

function cycleTitle(source) {
  if (source.restDays <= 0) return 'каждый день';
  return `${source.workDays} через ${source.restDays}`;
}

function cycleSummary(source) {
  const work = source.workDays;
  const rest = source.restDays;
  if (rest <= 0) {
    if (work === 1) return 'Смена каждый день, без выходных';
    return `${work} ${plural(work, ['смена', 'смены', 'смен'])} подряд, без выходных`;
  }
  const workText = `${work} ${plural(work, ['смена', 'смены', 'смен'])} подряд`;
  return `${workText}, затем ${rest} ${plural(rest, ['выходной', 'выходных', 'выходных'])}`;
}

function rateShort(source) {
  if (source.rateMode === 'hour') return `${formatMoneyCompact(source.rate)}/час`;
  return `${formatMoneyCompact(source.rate)}/смена`;
}

function rateFull(source) {
  if (source.rateMode === 'hour') {
    return `${formatMoneyCompact(source.rate)} за час · ${formatMoneyCompact(getShiftPay(source))} за смену`;
  }
  return `${formatMoneyCompact(source.rate)} за смену`;
}

function anchorLabel(source) {
  const p = partsFromDateStr(source.anchorDate);
  if (!p) return '—';
  return `${p.day} ${MONTHS_GEN[p.month - 1]} ${p.year}, ${source.shiftStart}`;
}

/* ==========================================================================
   Подгонка крупных сумм под ширину
   ========================================================================== */

function fitBlock(el, minPx = 12) {
  if (!el) return;
  el.style.fontSize = '';
  const available = el.clientWidth;
  if (!available) return;
  const needed = el.scrollWidth;
  if (needed > available + 0.5) {
    const base = parseFloat(getComputedStyle(el).fontSize) || 16;
    const next = Math.max(minPx, Math.floor((base * available / needed) * 100) / 100);
    el.style.fontSize = `${next}px`;
  }
}

function fitAll(root) {
  if (!root) return;
  root.querySelectorAll('[data-fit]').forEach((el) => {
    if (el.clientWidth > 0) fitBlock(el);
  });
}

function refitView(tab) {
  const view = tab === 'now' ? dom.viewNow : tab === 'schedule' ? dom.viewSchedule : dom.viewSettings;
  if (view && !view.hidden) fitAll(view);
}

function setFitText(el, text) {
  if (!el) return;
  if (el.textContent === text) return;
  const oldLength = el.textContent.length;
  el.textContent = text;
  if (oldLength !== text.length) fitBlock(el);
}

function heroAmountHtml(value) {
  const { int, frac } = moneyParts(value);
  return `<span class="amount-int">${int}</span><span class="amount-frac">,${frac}</span><span class="amount-currency">₽</span>`;
}

function setHeroAmount(el, value) {
  if (!el) return;
  const { int, frac } = moneyParts(value);
  const html = `<span class="amount-int">${int}</span><span class="amount-frac">,${frac}</span><span class="amount-currency">₽</span>`;
  if (el.dataset.html === html) return;
  const oldLen = Number(el.dataset.intLen || 0);
  el.innerHTML = html;
  el.dataset.html = html;
  el.dataset.intLen = String(int.length);
  if (oldLen !== int.length) fitBlock(el);
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el && el.textContent !== text) el.textContent = text;
}

/* ==========================================================================
   Хранилище
   ========================================================================== */

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || validateSettings(parsed)) return null;
    return normalizeSettings(parsed);
  } catch {
    return null;
  }
}

function persistSettings(next) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    showToast('Не удалось сохранить данные на устройстве');
    return false;
  }
}

/* ==========================================================================
   Тост
   ========================================================================== */

function showToast(message, duration = 2800) {
  if (!dom.toast) return;
  dom.toast.textContent = message;
  dom.toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => dom.toast.classList.remove('is-visible'), duration);
}

function hideToast() {
  if (!dom.toast) return;
  window.clearTimeout(toastTimer);
  dom.toast.classList.remove('is-visible');
}

/* ==========================================================================
   Главный экран «Сейчас»
   ========================================================================== */

function buildNowSignature(now) {
  const state = getNowState(settings, now);
  return [
    localDateStr(now),
    state.state,
    state.active ? state.active.start.getTime() : 'x',
    state.next ? state.next.start.getTime() : 'x',
  ].join('|');
}

function renderNow(now = new Date()) {
  if (!settings) return;
  const state = getNowState(settings, now);
  const { active, next } = state;
  const isActive = Boolean(active);
  const activeRange = active ? formatShiftRange(active) : null;
  const nextRange = next ? formatShiftRange(next) : null;
  const initialAmount = active ? getEarnedForShift(active, now) : 0;
  const monthEarned = getMonthStats(settings, now.getFullYear(), now.getMonth(), now).earned;
  const todayEarned = getEarnedToday(settings, now);

  const heroTag = active
    ? `${activeRange.text}${activeRange.nextDay ? ' +1' : ''}`
    : rateShort(settings);
  const heroMeta = active
    ? `из <strong>${formatMoney(active.pay)}</strong> за смену`
    : next
      ? `Следующая смена — <strong>${getDayLabelFor(next.dateStr, now)}</strong>, ${formatTime(next.start)}`
      : 'Смены не запланированы';
  const kicker = isActive ? 'Начислено за смену' : 'Начислено сейчас';
  let leftLabel = 'До следующей смены';
  let rightLabel = next ? formatCountdown(next.start.getTime() - now.getTime()) : '';
  if (active) {
    leftLabel = `Прошло ${formatDurationWords(now.getTime() - active.start.getTime())}`;
    rightLabel = `Осталось ${formatDurationWords(active.end.getTime() - now.getTime())}`;
  }

  const nextCard = next
    ? `
      <button class="next-card card" type="button" data-action="jump-schedule" data-date="${next.dateStr}"
        aria-label="Открыть график: следующая смена ${getDayLabelFor(next.dateStr, now)} в ${formatTime(next.start)}">
        <div class="next-main">
          <div class="date-tile" aria-hidden="true">
            <span class="date-tile-month">${MONTHS_SHORT[partsFromDateStr(next.dateStr).month - 1]}</span>
            <span class="date-tile-day">${partsFromDateStr(next.dateStr).day}</span>
          </div>
          <div class="next-info">
            <span class="eyebrow">Следующая смена</span>
            <strong class="next-title">${WEEKDAYS_FULL[getWeekdayIndex(next.dateStr)]}, ${getDayLabelFor(next.dateStr, now)}</strong>
            <span class="next-meta">${nextRange.text}${nextRange.nextDay ? ' +1' : ''} · ${formatMoneyCompact(next.pay)}</span>
          </div>
        </div>
        <div class="next-foot">
          <span>До начала</span>
          <span class="countdown-pill" id="next-countdown">через ${formatCountdown(next.start.getTime() - now.getTime(), true)}</span>
        </div>
      </button>`
    : '';

  const weekDays = getScheduleDays(settings, localDayNumber(now), 7);
  const weekHtml = weekDays
    .map((day) => {
      const p = partsFromDateStr(day.dateStr);
      const weekday = getWeekdayIndex(day.dateStr);
      const isToday = day.dayNumber === localDayNumber(now);
      const time = day.shift ? formatTime(day.shift.start) : '—';
      const aria = `${WEEKDAYS_FULL[weekday]}, ${day.day} ${MONTHS_GEN[p.month - 1]}${day.shift ? `, смена в ${time}` : ', выходной'}`;
      return `
        <button class="week-day${day.shift ? ' is-work' : ''}${isToday ? ' is-today' : ''}" type="button"
          data-action="jump-schedule" data-date="${day.dateStr}" aria-label="${aria}">
          <span class="week-wd">${WEEKDAYS_SHORT[weekday]}</span>
          <span class="week-num">${p.day}</span>
          <span class="week-time">${time}</span>
        </button>`;
    })
    .join('');

  dom.viewNow.innerHTML = `
    <section class="hero ${isActive ? 'is-active' : 'is-idle'}" aria-label="Текущая смена">
      <div class="hero-orbit" aria-hidden="true"></div>
      <div class="hero-top">
        <span class="status-pill"><span class="status-dot" aria-hidden="true"></span>${STATE_LABELS[state.state]}</span>
        <span class="hero-tag">${heroTag}</span>
      </div>
      <div class="hero-kicker">${kicker}</div>
      <div class="hero-amount" id="hero-amount" data-fit role="text" aria-label="Начислено ${formatMoney(initialAmount)}">${heroAmountHtml(initialAmount)}</div>
      <div class="hero-meta">${heroMeta}</div>
      <div class="hero-progress">
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" id="hero-progress" style="width:${active ? (getShiftProgress(active, now) * 100).toFixed(3) : 0}%"></div>
        </div>
        <div class="progress-labels">
          <span id="hero-progress-left">${leftLabel}</span>
          <span id="hero-progress-right">${rightLabel}</span>
        </div>
      </div>
    </section>

    <div class="stat-grid">
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Сегодня</span>
          <span class="stat-mark" aria-hidden="true">${icon('i-clock')}</span>
        </div>
        <strong class="stat-value fit" id="stat-today" data-fit>${formatMoney(todayEarned)}</strong>
        <span class="stat-sub">${now.getDate()} ${MONTHS_GEN[now.getMonth()]}</span>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">За месяц</span>
          <span class="stat-mark" aria-hidden="true">${icon('i-calendar')}</span>
        </div>
        <strong class="stat-value fit" id="stat-month" data-fit>${formatMoney(monthEarned)}</strong>
        <span class="stat-sub">${MONTHS_NOM[now.getMonth()]}</span>
      </div>
    </div>

    <section class="section">
      <div class="section-head">
        <h2>Следующая смена</h2>
        <button class="link-btn" type="button" data-action="open-schedule">Весь график ${icon('i-arrow-right')}</button>
      </div>
      ${nextCard}
    </section>

    <section class="section">
      <div class="section-head">
        <h2>Ближайшие 7 дней</h2>
      </div>
      <div class="week-strip card">${weekHtml}</div>
    </section>

    <div class="offline-note">
      ${icon('i-shield')}
      <p>Расчёт идёт по часам телефона. Закройте приложение — при следующем открытии сумма догонит отработанное время.</p>
    </div>`;

  const heroAmountEl = document.getElementById('hero-amount');
  if (heroAmountEl) {
    heroAmountEl.dataset.html = heroAmountHtml(initialAmount);
    heroAmountEl.dataset.intLen = String(moneyParts(initialAmount).int.length);
  }
  fitAll(dom.viewNow);
}

function updateNowLive(now = new Date()) {
  if (!settings) return;
  const state = getNowState(settings, now);
  const { active, next } = state;
  const heroAmountEl = document.getElementById('hero-amount');

  if (active) {
    setHeroAmount(heroAmountEl, getEarnedForShift(active, now));
    const fill = document.getElementById('hero-progress');
    if (fill) fill.style.width = `${(getShiftProgress(active, now) * 100).toFixed(3)}%`;
    setText('hero-progress-left', `Прошло ${formatDurationWords(now.getTime() - active.start.getTime())}`);
    setText('hero-progress-right', `Осталось ${formatDurationWords(active.end.getTime() - now.getTime())}`);
  } else if (heroAmountEl) {
    setHeroAmount(heroAmountEl, 0);
    if (next) {
      setText('hero-progress-left', 'До следующей смены');
      setText('hero-progress-right', formatCountdown(next.start.getTime() - now.getTime()));
    }
  }

  setFitText(document.getElementById('stat-today'), formatMoney(getEarnedToday(settings, now)));
  setFitText(
    document.getElementById('stat-month'),
    formatMoney(getMonthStats(settings, now.getFullYear(), now.getMonth(), now).earned)
  );

  if (next) {
    setText('next-countdown', `через ${formatCountdown(next.start.getTime() - now.getTime(), true)}`);
  }
}

/* ==========================================================================
   Раздел «График»
   ========================================================================== */

function chooseDefaultSelectedDay(year, month, now) {
  if (year === now.getFullYear() && month === now.getMonth()) return now.getDate();
  const firstDayNumber = dayNumberFromParts(year, month + 1, 1);
  const total = daysInMonth(year, month);
  for (let index = 0; index < total; index += 1) {
    if (getShiftOnDay(settings, firstDayNumber + index)) return index + 1;
  }
  return 1;
}

function ensureCalendar(now = new Date()) {
  if (cal) return;
  const year = now.getFullYear();
  const month = now.getMonth();
  cal = { year, month, selectedDay: chooseDefaultSelectedDay(year, month, now) };
}

function buildDayDetailHtml(dayNumber, dateStr, now) {
  const p = partsFromDateStr(dateStr);
  const weekday = WEEKDAYS_FULL[getWeekdayIndex(dateStr)];
  const dateTitle = `${weekday[0].toUpperCase()}${weekday.slice(1)}, ${p.day} ${MONTHS_GEN[p.month - 1]}`;
  const shift = getShiftOnDay(settings, dayNumber);
  const anchorDay = dayNumberFromDateStr(settings.anchorDate);

  if (!shift) {
    if (dayNumber < anchorDay) {
      return `
        <section class="day-detail card" id="day-detail" data-shift-status="none">
          <div class="detail-top">
            <div>
              <p class="detail-date-label">По графику</p>
              <h3>${dateTitle}</h3>
            </div>
            <span class="detail-pill is-rest">До старта</span>
          </div>
          <div class="detail-rest">
            <div class="detail-rest-icon">${icon('i-calendar')}</div>
            <p><strong>График ещё не начался</strong>Первая смена — ${anchorLabel(settings)}.</p>
          </div>
        </section>`;
    }

    const nextAfter = getNextShiftAfterDay(settings, dayNumber);
    const nextYear = nextAfter && partsFromDateStr(nextAfter.dateStr).year !== p.year;
    const nextNote = nextAfter
      ? `В ${formatTime(nextAfter.start)} · ${formatShiftRange(nextAfter).text}${formatShiftRange(nextAfter).nextDay ? ' следующего дня' : ''} · ${formatMoneyCompact(nextAfter.pay)}`
      : 'Смены не запланированы';
    return `
      <section class="day-detail card" id="day-detail" data-shift-status="none">
        <div class="detail-top">
          <div>
            <p class="detail-date-label">По графику</p>
            <h3>${dateTitle}</h3>
          </div>
          <span class="detail-pill is-rest">Выходной</span>
        </div>
        <div class="detail-rest">
          <div class="detail-rest-icon">${icon('i-moon')}</div>
          <p><strong>${nextAfter ? `Следующая смена — ${getDayLabel(nextAfter.dateStr, nextYear)}` : 'Следующая смена не найдена'}</strong>${nextNote}</p>
        </div>
      </section>`;
  }

  const status = getShiftStatus(shift, now);
  const range = formatShiftRange(shift);
  const pillText = { past: 'Завершена', active: 'Идёт сейчас', future: 'Предстоит' }[status];
  const payLabel = { past: 'Заработано', active: 'Начислено', future: 'За смену' }[status];
  const value = status === 'past' ? shift.pay : status === 'active' ? getEarnedForShift(shift, now) : shift.pay;
  const eyebrow = status === 'active' ? 'Сейчас' : 'Смена';

  let extra = '';
  if (status === 'active') {
    extra = `
      <div class="detail-progress-wrap">
        <div class="detail-progress" aria-hidden="true">
          <div class="detail-progress-fill" id="detail-progress" style="width:${(getShiftProgress(shift, now) * 100).toFixed(3)}%"></div>
        </div>
        <p class="detail-note"><span>Осталось</span><strong id="detail-remaining">${formatDurationWords(shift.end.getTime() - now.getTime())}</strong></p>
      </div>`;
  } else if (status === 'future') {
    extra = `<p class="detail-note"><span>До начала</span><strong id="detail-countdown">${formatCountdown(shift.start.getTime() - now.getTime())}</strong></p>`;
  }

  return `
    <section class="day-detail card${status === 'active' ? ' is-active' : ''}" id="day-detail" data-shift-status="${status}">
      <div class="detail-top">
        <div>
          <p class="detail-date-label">${eyebrow}</p>
          <h3>${dateTitle}</h3>
        </div>
        <span class="detail-pill is-${status}">${pillText}</span>
      </div>
      <div class="detail-shift">
        <div>
          <span class="detail-label">Время смены</span>
          <div class="detail-time">${range.text}${range.nextDay ? ' <span class="time-plus">+1 день</span>' : ''}</div>
        </div>
        <div class="detail-pay">
          <span class="detail-label">${payLabel}</span>
          <strong class="detail-amount fit" id="detail-amount" data-fit>${formatMoney(value)}</strong>
        </div>
      </div>
      ${extra}
    </section>`;
}

function renderSchedule(now = new Date()) {
  if (!settings) return;
  ensureCalendar(now);
  const { year, month, selectedDay } = cal;
  const stats = getMonthStats(settings, year, month, now);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth();
  const isFutureMonth = stats.monthStart.getTime() > now.getTime();

  let summaryLabel;
  let summaryValue;
  if (isFutureMonth) {
    summaryLabel = 'План на месяц';
    summaryValue = stats.planned;
  } else if (isCurrentMonth) {
    summaryLabel = 'Заработано с начала месяца';
    summaryValue = stats.earned;
  } else {
    summaryLabel = 'Заработано за месяц';
    summaryValue = stats.earned;
  }

  const summarySep = '<span class="sep" aria-hidden="true"></span><span class="sr-only">, </span>';
  const summaryMeta = isFutureMonth
    ? `<span>${stats.shiftCount} ${shiftWord(stats.shiftCount)}</span>${summarySep}<span>по ${formatMoneyCompact(getShiftPay(settings))} за смену</span>`
    : `<span>${stats.shiftCount} ${shiftWord(stats.shiftCount)}</span>${summarySep}<span>план ${formatMoney(stats.planned)}</span>`;

  const weekdaysHtml = WEEKDAYS_SHORT.map((label, index) => `<span${index >= 5 ? ' class="is-weekend"' : ''}>${label}</span>`).join('');
  const leading = weekdayIndexMondayFirst(year, month + 1, 1);
  const totalDays = daysInMonth(year, month);
  const cells = [];
  for (let index = 0; index < leading; index += 1) {
    cells.push('<span class="cal-empty" aria-hidden="true"></span>');
  }
  for (let day = 1; day <= totalDays; day += 1) {
    const dayNumber = dayNumberFromParts(year, month + 1, day);
    const dateStr = dateStrFromParts(year, month + 1, day);
    const shift = getShiftOnDay(settings, dayNumber);
    const status = shift ? getShiftStatus(shift, now) : null;
    const isToday = isCurrentMonth && day === now.getDate();
    const isSelected = day === selectedDay;
    const classes = ['cal-day'];
    if (shift) classes.push('is-work');
    if (isToday) classes.push('is-today');
    if (isSelected) classes.push('is-selected');
    if (status === 'active') classes.push('is-live');
    const range = shift ? formatShiftRange(shift) : null;
    const aria = `${WEEKDAYS_FULL[getWeekdayIndex(dateStr)]}, ${day} ${MONTHS_GEN[month]}${shift ? `, смена ${range.text}${range.nextDay ? ' следующего дня' : ''}` : ', выходной'}${status === 'active' ? ', идёт сейчас' : ''}`;
    cells.push(`
      <button class="${classes.join(' ')}" type="button" data-day="${day}" aria-label="${aria}" aria-pressed="${isSelected}">
        <span class="cal-num">${day}</span>
        <span class="cal-time">${shift ? formatTime(shift.start) : '—'}</span>
      </button>`);
  }

  const selectedDateStr = dateStrFromParts(year, month + 1, selectedDay);
  const selectedDayNumber = dayNumberFromDateStr(selectedDateStr);

  dom.viewSchedule.innerHTML = `
    <div class="view-head">
      <div>
        <p class="view-eyebrow">График смен</p>
        <h1>${MONTHS_NOM_CAP[month]} <span class="year">${year}</span></h1>
      </div>
      <div class="month-nav">
        <button class="nav-btn" type="button" data-month-delta="-1" aria-label="Предыдущий месяц">${icon('i-chevron-left')}</button>
        <button class="nav-btn" type="button" data-month-delta="1" aria-label="Следующий месяц">${icon('i-chevron-right')}</button>
      </div>
    </div>

    <section class="month-summary" aria-label="Итоги месяца">
      <span class="summary-label">${summaryLabel}</span>
      <strong class="summary-amount" id="summary-amount" data-fit>${formatMoney(summaryValue)}</strong>
      <div class="summary-meta">${summaryMeta}</div>
    </section>

    <section class="calendar-card card" aria-label="Календарь смен на ${MONTHS_NOM_CAP[month]} ${year}">
      <div class="cal-weekdays" aria-hidden="true">${weekdaysHtml}</div>
      <div class="cal-grid">${cells.join('')}</div>
    </section>

    ${buildDayDetailHtml(selectedDayNumber, selectedDateStr, now)}`;

  fitAll(dom.viewSchedule);
}

function buildScheduleSignature(now) {
  const state = getNowState(settings, now);
  return [
    cal ? `${cal.year}-${cal.month}-${cal.selectedDay}` : 'none',
    localDateStr(now),
    state.state,
    state.active ? state.active.start.getTime() : 'x',
    state.next ? state.next.start.getTime() : 'x',
  ].join('|');
}

function updateScheduleLive(now = new Date()) {
  if (!settings || !cal) return;

  if (cal.year === now.getFullYear() && cal.month === now.getMonth()) {
    const stats = getMonthStats(settings, cal.year, cal.month, now);
    setFitText(document.getElementById('summary-amount'), formatMoney(stats.earned));
  }

  const detail = document.getElementById('day-detail');
  if (!detail) return;
  const status = detail.dataset.shiftStatus;
  if (status !== 'active' && status !== 'future') return;

  const dateStr = dateStrFromParts(cal.year, cal.month + 1, cal.selectedDay);
  const shift = getShiftOnDay(settings, dayNumberFromDateStr(dateStr));
  if (!shift) return;

  if (status === 'future') {
    setText('detail-countdown', formatCountdown(shift.start.getTime() - now.getTime()));
    return;
  }

  setFitText(document.getElementById('detail-amount'), formatMoney(getEarnedForShift(shift, now)));
  const fill = document.getElementById('detail-progress');
  if (fill) fill.style.width = `${(getShiftProgress(shift, now) * 100).toFixed(3)}%`;
  setText('detail-remaining', formatDurationWords(shift.end.getTime() - now.getTime()));
}

function shiftCalendarMonth(delta) {
  if (!cal) return;
  const target = new Date(cal.year, cal.month + delta, 1);
  const now = new Date();
  cal.year = target.getFullYear();
  cal.month = target.getMonth();
  cal.selectedDay = chooseDefaultSelectedDay(cal.year, cal.month, now);
  refreshSchedule(now);
}

function selectCalendarDay(day, restoreFocus = false) {
  if (!cal) return;
  cal.selectedDay = day;
  const now = new Date();
  refreshSchedule(now);
  if (restoreFocus) {
    const selected = dom.viewSchedule.querySelector('.cal-day.is-selected');
    if (selected) selected.focus({ preventScroll: true });
  }
}

function refreshSchedule(now = new Date()) {
  renderSchedule(now);
  lastScheduleSig = buildScheduleSignature(now);
  updateScheduleLive(now);
  refitView('schedule');
}

function openScheduleAt(dateStr) {
  const p = partsFromDateStr(dateStr);
  if (!p) return;
  cal = { year: p.year, month: p.month - 1, selectedDay: p.day };
  switchTab('schedule');
}

/* ==========================================================================
   Раздел «Настройки»
   ========================================================================== */

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function renderSettings() {
  if (!settings) return;
  const standalone = isStandalone();
  const rows = [
    { iconName: 'i-repeat', label: 'График', value: capitalize(cycleTitle(settings)) },
    { iconName: 'i-clock', label: 'Длительность смены', value: formatDuration(settings.shiftDurationMin) },
    { iconName: 'i-coins', label: 'Ставка', value: rateFull(settings) },
    { iconName: 'i-calendar', label: 'Начало графика', value: anchorLabel(settings) },
  ];

  const installBlock = standalone
    ? `<div class="installed-badge">${icon('i-check')}Приложение установлено</div>`
    : `
      <ol class="install-steps">
        <li><span class="step-bullet">1</span><span>Откройте «Смену» в <strong>Safari</strong> на iPhone.</span></li>
        <li><span class="step-bullet">2</span><span>Нажмите «Поделиться» ${icon('i-share')} в нижней панели.</span></li>
        <li><span class="step-bullet">3</span><span>Выберите <strong>«На экран „Домой“»</strong> и нажмите «Добавить».</span></li>
      </ol>`;

  dom.viewSettings.innerHTML = `
    <div class="view-head">
      <div>
        <p class="view-eyebrow">Приложение</p>
        <h1>Настройки</h1>
      </div>
    </div>

    <div class="settings-stack">
      <section class="settings-card card" aria-label="Параметры графика">
        <div class="settings-list">
          ${rows
            .map(
              (row) => `
              <div class="settings-row">
                <span class="settings-ico" aria-hidden="true">${icon(row.iconName)}</span>
                <div class="settings-row-text">
                  <span class="settings-row-label">${row.label}</span>
                  <span class="settings-row-value">${escapeHtml(row.value)}</span>
                </div>
              </div>`
            )
            .join('')}
        </div>
        <button class="secondary-btn" type="button" data-action="edit-settings">
          ${icon('i-pencil')}<span>Изменить настройки</span>
        </button>
      </section>

      <section class="info-card card">
        <div class="info-icon" aria-hidden="true">${icon('i-shield')}</div>
        <div>
          <h3>Работает офлайн</h3>
          <p>Расчёт идёт по дате и времени телефона. Приложение можно закрыть — при следующем открытии сумма догонит отработанное время.</p>
        </div>
      </section>

      <section class="install-card card">
        <div class="install-head">
          <div class="info-icon" aria-hidden="true">${icon('i-share')}</div>
          <div>
            <h3>${standalone ? 'Установлено на iPhone' : 'На экран «Домой»'}</h3>
            <p>${standalone ? '«Смена» открывается как обычное приложение.' : 'Чтобы открывать в одно касание, как обычное приложение:'}</p>
          </div>
        </div>
        ${installBlock}
      </section>

      <button class="danger-link" type="button" data-action="reset-settings">${icon('i-trash')}<span>Сбросить настройки</span></button>
      <p class="version">Смена · версия ${APP_VERSION} · данные хранятся только на этом устройстве</p>
    </div>`;

  fitAll(dom.viewSettings);
}

/* ==========================================================================
   Экран настройки / редактирования
   ========================================================================== */

function defaultDraft() {
  return {
    rateMode: 'shift',
    rate: 5000,
    workDays: 2,
    restDays: 2,
    shiftDurationMin: 720,
    shiftStart: '09:00',
    anchorDate: localDateStr(new Date()),
  };
}

function draftFromSettings(source) {
  return {
    rateMode: source.rateMode,
    rate: source.rate,
    workDays: source.workDays,
    restDays: source.restDays,
    shiftDurationMin: source.shiftDurationMin,
    shiftStart: source.shiftStart,
    anchorDate: source.anchorDate,
  };
}

function detectPreset(workDays, restDays) {
  return Object.keys(PRESETS).find((key) => PRESETS[key].workDays === workDays && PRESETS[key].restDays === restDays) || null;
}

function openSetup(mode) {
  hideToast();
  setupMode = mode;
  draft = mode === 'edit' && settings ? draftFromSettings(settings) : defaultDraft();
  const onboarding = mode === 'onboarding';

  dom.setupIntro.classList.toggle('is-edit', !onboarding);
  dom.setupTitle.innerHTML = onboarding
    ? 'Деньги идут,<span class="accent">пока вы работаете.</span>'
    : 'Настройки графика';
  dom.setupLead.textContent = onboarding
    ? 'Настройте график один раз — «Смена» посчитает заработок в реальном времени. Офлайн и даже когда приложение закрыто.'
    : 'Поправьте ставку, цикл или начало отсчёта. После сохранения все суммы пересчитаются.';
  dom.setupTime.hidden = !onboarding;
  dom.setupClose.hidden = onboarding;
  dom.setupSaveLabel.textContent = onboarding ? 'Начать считать' : 'Сохранить';
  dom.setupFootNote.textContent = onboarding
    ? 'Данные останутся только на этом устройстве'
    : 'Изменения вступят в силу сразу после сохранения';

  renderSetupForm();
  dom.setup.inert = false;
  dom.setup.hidden = false;
  document.documentElement.classList.add('is-locked');
  if (!onboarding) dom.main.inert = true;
  dom.sheetScroll.scrollTop = 0;
}

function closeSetup() {
  if (!dom.setup || dom.setup.hidden) return;
  dom.setup.hidden = true;
  dom.main.inert = false;
  if (dom.confirm.hidden) document.documentElement.classList.remove('is-locked');
  setupMode = null;
  draft = null;
}

function renderSetupForm() {
  const presetButtons = Object.keys(PRESETS)
    .map((key) => `<button class="chip" type="button" data-preset="${key}">${key}</button>`)
    .join('');
  const durationButtons = DURATION_CHIPS.map(
    (item) => `<button class="chip" type="button" data-duration="${item.minutes}">${item.label}</button>`
  ).join('');

  dom.setupForm.innerHTML = `
    <section class="form-card">
      <div class="form-card-head">
        <span class="step-no">01</span>
        <div>
          <h3>Оплата</h3>
          <p>Сколько вы зарабатываете</p>
        </div>
      </div>
      <div class="segmented" role="group" aria-label="Тип ставки">
        <button type="button" data-rate-mode="shift">За смену</button>
        <button type="button" data-rate-mode="hour">За час</button>
      </div>
      <div class="money-field">
        <input id="rate-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" aria-label="Ставка в рублях">
        <span class="money-cur" aria-hidden="true">₽</span>
      </div>
      <p class="field-hint" id="rate-hint"></p>
    </section>

    <section class="form-card">
      <div class="form-card-head">
        <span class="step-no">02</span>
        <div>
          <h3>График работы</h3>
          <p>Цикл смен и отдыха</p>
        </div>
      </div>
      <div class="chips" role="group" aria-label="Шаблон графика">${presetButtons}</div>
      <div class="stepper-grid">
        <div class="stepper-field">
          <span class="stepper-label">Смен подряд</span>
          <div class="stepper">
            <button class="stepper-btn" type="button" data-step="workDays" data-delta="-1" aria-label="Уменьшить число смен подряд">−</button>
            <output class="stepper-value" id="work-value" aria-live="polite">2</output>
            <button class="stepper-btn" type="button" data-step="workDays" data-delta="1" aria-label="Увеличить число смен подряд">+</button>
          </div>
        </div>
        <div class="stepper-field">
          <span class="stepper-label">Выходных</span>
          <div class="stepper">
            <button class="stepper-btn" type="button" data-step="restDays" data-delta="-1" aria-label="Уменьшить число выходных">−</button>
            <output class="stepper-value" id="rest-value" aria-live="polite">2</output>
            <button class="stepper-btn" type="button" data-step="restDays" data-delta="1" aria-label="Увеличить число выходных">+</button>
          </div>
        </div>
      </div>
      <p class="field-hint" id="cycle-hint"></p>

      <div class="form-divider"></div>
      <span class="sub-label" id="duration-label">Длительность смены</span>
      <div class="chips" role="group" aria-labelledby="duration-label">${durationButtons}</div>
      <div class="duration-row">
        <label class="mini-field">
          <input id="dur-hours" type="text" inputmode="numeric" autocomplete="off" aria-label="Часов в смене">
          <span class="unit">часов</span>
        </label>
        <label class="mini-field">
          <input id="dur-minutes" type="text" inputmode="numeric" autocomplete="off" aria-label="Минут в смене">
          <span class="unit">минут</span>
        </label>
      </div>
    </section>

    <section class="form-card">
      <div class="form-card-head">
        <span class="step-no">03</span>
        <div>
          <h3>Старт графика</h3>
          <p>С какой смены начать отсчёт</p>
        </div>
      </div>
      <div class="datetime-row">
        <label class="datetime-field">
          <span>Дата</span>
          <input id="anchor-date" type="date" autocomplete="off">
        </label>
        <label class="datetime-field">
          <span>Время</span>
          <input id="anchor-time" type="time" autocomplete="off">
        </label>
      </div>
      <p class="field-hint" id="anchor-hint"></p>
    </section>`;

  cacheSetupEls();
  syncSetupForm(true);
}

function cacheSetupEls() {
  const byId = (id) => document.getElementById(id);
  setupEls = {
    rateInput: byId('rate-input'),
    rateHint: byId('rate-hint'),
    cycleHint: byId('cycle-hint'),
    anchorHint: byId('anchor-hint'),
    durHours: byId('dur-hours'),
    durMinutes: byId('dur-minutes'),
    anchorDate: byId('anchor-date'),
    anchorTime: byId('anchor-time'),
    workValue: byId('work-value'),
    restValue: byId('rest-value'),
  };
}

function clampDuration(value) {
  const numeric = Number.isFinite(value) ? Math.round(value) : 0;
  return clamp(numeric, 1, MAX_DURATION);
}

function syncSetupForm(force = false) {
  if (!draft) return;
  const { rateInput, durHours, durMinutes, anchorDate, anchorTime } = setupEls;
  const active = document.activeElement;

  if (force || active !== rateInput) {
    rateInput.value = draft.rate > 0 ? formatRateInput(draft.rate) : '';
  }
  if (!force) rateInput.classList.remove('is-invalid');

  dom.setupForm.querySelectorAll('[data-rate-mode]').forEach((button) => {
    const selected = button.dataset.rateMode === draft.rateMode;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  const preset = detectPreset(draft.workDays, draft.restDays);
  dom.setupForm.querySelectorAll('[data-preset]').forEach((button) => {
    const selected = button.dataset.preset === preset;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  setupEls.workValue.textContent = String(draft.workDays);
  setupEls.restValue.textContent = String(draft.restDays);

  dom.setupForm.querySelectorAll('[data-step]').forEach((button) => {
    const field = button.dataset.step;
    const delta = Number(button.dataset.delta);
    const current = field === 'workDays' ? draft.workDays : draft.restDays;
    const min = field === 'workDays' ? WORK_MIN : REST_MIN;
    const max = field === 'workDays' ? WORK_MAX : REST_MAX;
    button.disabled = delta < 0 ? current <= min : current >= max;
  });

  const duration = clampDuration(draft.shiftDurationMin);
  if (force || active !== durHours) durHours.value = String(Math.floor(duration / 60));
  if (force || active !== durMinutes) durMinutes.value = String(duration % 60);

  dom.setupForm.querySelectorAll('[data-duration]').forEach((button) => {
    const selected = Number(button.dataset.duration) === draft.shiftDurationMin;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  anchorDate.value = draft.anchorDate || '';
  anchorTime.value = draft.shiftStart || '';

  updateSetupHints();
}

function updateSetupHints() {
  if (!draft) return;
  const rate = Number.isFinite(draft.rate) ? draft.rate : 0;
  const duration = draft.shiftDurationMin;

  if (draft.rateMode === 'hour') {
    if (rate > 0 && duration > 0) {
      setupEls.rateHint.innerHTML = `За смену ${escapeHtml(formatDuration(duration))} выйдет <strong>${escapeHtml(formatMoneyCompact((rate * duration) / 60))}</strong>.`;
    } else {
      setupEls.rateHint.textContent = 'Укажите ставку за один час работы.';
    }
  } else {
    setupEls.rateHint.textContent = 'Столько вы получаете за одну полную смену.';
  }

  const cycleLength = draft.workDays + draft.restDays;
  setupEls.cycleHint.innerHTML = `${escapeHtml(cycleSummary(draft))}. Цикл — ${cycleLength} ${plural(cycleLength, ['день', 'дня', 'дней'])}.`;

  if (draft.anchorDate && partsFromDateStr(draft.anchorDate) && parseTimeStr(draft.shiftStart)) {
    setupEls.anchorHint.innerHTML = `<strong>${escapeHtml(getDayLabelFull(draft.anchorDate))}, ${escapeHtml(draft.shiftStart)}</strong> — первая смена. Дальше — ${escapeHtml(cycleTitle(draft))}.`;
  } else {
    setupEls.anchorHint.textContent = 'Укажите дату и время начала первой смены.';
  }
}

/* ==========================================================================
   Взаимодействие с формой настройки
   ========================================================================== */

function sanitizeRateTyping(raw) {
  const value = String(raw)
    .replace(/\s/g, '')
    .replace(/[^\d.,]/g, '')
    .replace(/\./g, ',');
  const parts = value.split(',');
  const intPart = parts[0].replace(/^0+(?=\d)/, '').slice(0, 9);
  if (parts.length > 1) {
    const frac = parts.slice(1).join('').slice(0, 2);
    return `${intPart || '0'},${frac}`;
  }
  return intPart;
}

function commitDurationInputs() {
  if (!draft) return;
  const hours = parseInt(setupEls.durHours.value, 10);
  const minutes = parseInt(setupEls.durMinutes.value, 10);
  const total = clamp((Number.isFinite(hours) ? hours : 0) * 60 + (Number.isFinite(minutes) ? minutes : 0), 1, MAX_DURATION);
  draft.shiftDurationMin = total;
  syncSetupForm(true);
}

function setRateMode(mode) {
  if (!draft || mode === draft.rateMode) return;
  const duration = draft.shiftDurationMin;
  if (draft.rate > 0 && duration > 0) {
    const hours = duration / 60;
    draft.rate = Math.round((mode === 'hour' ? draft.rate / hours : draft.rate * hours) * 100) / 100;
  }
  draft.rateMode = mode;
  syncSetupForm(true);
}

function handleSetupClick(event) {
  if (!draft) return;
  const target = event.target;

  const rateButton = target.closest('[data-rate-mode]');
  if (rateButton) {
    setRateMode(rateButton.dataset.rateMode);
    return;
  }

  const presetButton = target.closest('[data-preset]');
  if (presetButton) {
    const preset = PRESETS[presetButton.dataset.preset];
    if (!preset) return;
    if (detectPreset(draft.workDays, draft.restDays) !== presetButton.dataset.preset) {
      draft.workDays = preset.workDays;
      draft.restDays = preset.restDays;
      draft.shiftDurationMin = preset.duration;
    }
    syncSetupForm(true);
    return;
  }

  const stepButton = target.closest('[data-step]');
  if (stepButton) {
    if (stepButton.disabled) return;
    const field = stepButton.dataset.step;
    const delta = Number(stepButton.dataset.delta);
    if (field === 'workDays') draft.workDays = clamp(draft.workDays + delta, WORK_MIN, WORK_MAX);
    if (field === 'restDays') draft.restDays = clamp(draft.restDays + delta, REST_MIN, REST_MAX);
    syncSetupForm(true);
    return;
  }

  const durationButton = target.closest('[data-duration]');
  if (durationButton) {
    draft.shiftDurationMin = Number(durationButton.dataset.duration);
    syncSetupForm(true);
  }
}

function handleSetupInput(event) {
  if (!draft) return;
  const target = event.target;

  if (target === setupEls.rateInput) {
    target.value = sanitizeRateTyping(target.value);
    draft.rate = parseFloat(target.value.replace(',', '.')) || 0;
    target.classList.remove('is-invalid');
    syncSetupForm(false);
    return;
  }

  if (target === setupEls.durHours || target === setupEls.durMinutes) {
    target.value = target.value.replace(/\D/g, '').slice(0, 2);
    const hours = clamp(parseInt(setupEls.durHours.value, 10) || 0, 0, 24);
    const minutes = clamp(parseInt(setupEls.durMinutes.value, 10) || 0, 0, 59);
    draft.shiftDurationMin = hours >= 24 ? MAX_DURATION : hours * 60 + minutes;
    syncSetupForm(false);
    return;
  }

  if (target === setupEls.anchorDate) {
    draft.anchorDate = target.value;
    syncSetupForm(false);
    return;
  }

  if (target === setupEls.anchorTime) {
    draft.shiftStart = target.value;
    syncSetupForm(false);
  }
}

function handleSetupChange(event) {
  const target = event.target;
  if (target === setupEls.durHours || target === setupEls.durMinutes) {
    commitDurationInputs();
  } else if (target === setupEls.anchorDate || target === setupEls.anchorTime) {
    handleSetupInput(event);
  }
}

function handleSetupFocusOut(event) {
  if (!draft) return;
  const target = event.target;

  if (target === setupEls.rateInput) {
    if (draft.rate > 0) {
      draft.rate = Math.round(draft.rate * 100) / 100;
      target.classList.remove('is-invalid');
    }
    syncSetupForm(true);
    return;
  }

  if (target === setupEls.durHours || target === setupEls.durMinutes) {
    commitDurationInputs();
  }
}

function scrollToField(field) {
  if (!field) return;
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function showSetupError(message, candidate) {
  showToast(message, 3400);
  if (!(candidate.rate > 0) || candidate.rate > 100_000_000) {
    setupEls.rateInput.classList.add('is-invalid');
    scrollToField(setupEls.rateInput);
    return;
  }
  if (!(candidate.shiftDurationMin >= 1 && candidate.shiftDurationMin <= MAX_DURATION)) {
    scrollToField(setupEls.durHours);
    return;
  }
  if (!parseTimeStr(candidate.shiftStart)) {
    scrollToField(setupEls.anchorTime);
    return;
  }
  if (!partsFromDateStr(candidate.anchorDate)) {
    scrollToField(setupEls.anchorDate);
  }
}

function commitSetup() {
  if (!draft || setupMode === null) return;
  const rateValue = parseFloat(String(setupEls.rateInput.value).replace(/\s/g, '').replace(',', '.')) || 0;
  const candidate = {
    rateMode: draft.rateMode,
    rate: Math.round(rateValue * 100) / 100,
    workDays: draft.workDays,
    restDays: draft.restDays,
    shiftDurationMin: draft.shiftDurationMin,
    shiftStart: draft.shiftStart,
    anchorDate: draft.anchorDate,
  };

  const error = validateSettings(candidate);
  if (error) {
    showSetupError(error, candidate);
    return;
  }

  const wasOnboarding = setupMode === 'onboarding';
  hideToast();
  settings = normalizeSettings(candidate);
  const persisted = persistSettings(settings);
  cal = null;
  lastNowSig = '';
  lastScheduleSig = '';

  closeSetup();

  if (wasOnboarding) {
    showMain();
    switchTab('now');
  } else {
    refreshActiveTab(new Date());
    if (persisted) showToast('Настройки сохранены');
  }
}

/* ==========================================================================
   Подтверждение сброса
   ========================================================================== */

function openConfirm() {
  hideToast();
  dom.confirm.hidden = false;
  dom.main.inert = true;
  document.documentElement.classList.add('is-locked');
  dom.confirmCancel.focus({ preventScroll: true });
}

function closeConfirm() {
  if (dom.confirm.hidden) return;
  dom.confirm.hidden = true;
  dom.main.inert = false;
  document.documentElement.classList.remove('is-locked');
}

function resetEverything() {
  settings = null;
  cal = null;
  lastNowSig = '';
  lastScheduleSig = '';
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // хранилище недоступно — просто продолжаем
  }
  closeConfirm();
  dom.main.hidden = true;
  activeTab = 'now';
  openSetup('onboarding');
}

/* ==========================================================================
   Вкладки, тикер и запуск
   ========================================================================== */

function updateHeaderDate(now = new Date()) {
  if (!dom.headerDate) return;
  const text = getDayLabel(localDateStr(now));
  if (dom.headerDate.textContent !== text) dom.headerDate.textContent = text;
}

function showMain() {
  dom.main.hidden = false;
  dom.main.inert = false;
}

function refreshActiveTab(now = new Date()) {
  if (!settings) return;
  if (activeTab === 'now') {
    renderNow(now);
    lastNowSig = buildNowSignature(now);
    updateNowLive(now);
  } else if (activeTab === 'schedule') {
    ensureCalendar(now);
    refreshSchedule(now);
  } else {
    renderSettings();
  }
  refitView(activeTab);
}

function switchTab(tab) {
  if (!settings) return;
  if (!['now', 'schedule', 'settings'].includes(tab)) return;
  activeTab = tab;
  dom.viewNow.hidden = tab !== 'now';
  dom.viewSchedule.hidden = tab !== 'schedule';
  dom.viewSettings.hidden = tab !== 'settings';
  dom.tabs.forEach((button) => {
    const selected = button.dataset.tab === tab;
    button.classList.toggle('is-active', selected);
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  refreshActiveTab(new Date());
  window.scrollTo(0, 0);
}

function tick(force = false) {
  if (!settings || dom.main.hidden || document.hidden) return;
  const now = new Date();
  updateHeaderDate(now);

  if (activeTab === 'now') {
    const signature = buildNowSignature(now);
    if (force || signature !== lastNowSig) {
      renderNow(now);
      lastNowSig = signature;
    }
    updateNowLive(now);
    return;
  }

  if (activeTab === 'schedule' && cal) {
    const signature = buildScheduleSignature(now);
    if (force || signature !== lastScheduleSig) {
      renderSchedule(now);
      lastScheduleSig = signature;
    }
    updateScheduleLive(now);
  }
}

function cacheDom() {
  const byId = (id) => document.getElementById(id);
  dom = {
    main: byId('main'),
    viewNow: byId('view-now'),
    viewSchedule: byId('view-schedule'),
    viewSettings: byId('view-settings'),
    tabs: Array.from(document.querySelectorAll('.tab')),
    headerDate: byId('header-date'),
    headerSettings: byId('header-settings'),
    setup: byId('setup'),
    setupIntro: document.querySelector('.setup-intro'),
    setupTitle: byId('setup-title'),
    setupLead: byId('setup-lead'),
    setupTime: byId('setup-time'),
    setupClose: byId('setup-close'),
    setupForm: byId('setup-form'),
    setupSave: byId('setup-save'),
    setupSaveLabel: byId('setup-save-label'),
    setupFootNote: byId('setup-foot-note'),
    sheetScroll: byId('sheet-scroll'),
    toast: byId('toast'),
    confirm: byId('confirm'),
    confirmCancel: byId('confirm-cancel'),
    confirmOk: byId('confirm-ok'),
  };
}

function bindEvents() {
  document.querySelector('.tabbar').addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (button) switchTab(button.dataset.tab);
  });

  dom.headerSettings.addEventListener('click', () => switchTab('settings'));

  dom.viewNow.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'jump-schedule') {
      openScheduleAt(button.dataset.date);
    } else if (button.dataset.action === 'open-schedule') {
      openScheduleAt(localDateStr(new Date()));
    }
  });

  dom.viewSchedule.addEventListener('click', (event) => {
    const navButton = event.target.closest('[data-month-delta]');
    if (navButton) {
      shiftCalendarMonth(Number(navButton.dataset.monthDelta));
      return;
    }
    const dayButton = event.target.closest('.cal-day');
    if (dayButton) selectCalendarDay(Number(dayButton.dataset.day), event.detail === 0);
  });

  dom.viewSettings.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'edit-settings') openSetup('edit');
    if (button.dataset.action === 'reset-settings') openConfirm();
  });

  dom.setupForm.addEventListener('click', handleSetupClick);
  dom.setupForm.addEventListener('input', handleSetupInput);
  dom.setupForm.addEventListener('change', handleSetupChange);
  dom.setupForm.addEventListener('focusout', handleSetupFocusOut);
  dom.setupForm.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      commitSetup();
    }
  });

  dom.setupSave.addEventListener('click', commitSetup);
  dom.setupClose.addEventListener('click', () => {
    if (setupMode === 'edit') closeSetup();
  });

  dom.confirmCancel.addEventListener('click', closeConfirm);
  dom.confirmOk.addEventListener('click', resetEverything);
  dom.confirm.querySelector('[data-confirm="cancel"]').addEventListener('click', closeConfirm);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!dom.confirm.hidden) {
      closeConfirm();
      return;
    }
    if (!dom.setup.hidden && setupMode === 'edit') closeSetup();
  });

  window.addEventListener('resize', () => {
    window.cancelAnimationFrame(resizeRaf);
    resizeRaf = window.requestAnimationFrame(() => {
      if (settings && !dom.main.hidden) refitView(activeTab);
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick(true);
  });
  window.addEventListener('pageshow', () => tick(true));
  window.addEventListener('focus', () => tick(true));
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => {
      console.warn('Service worker не зарегистрирован:', error);
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}

function init() {
  cacheDom();
  bindEvents();
  registerServiceWorker();

  updateHeaderDate(new Date());
  settings = loadSettings();

  if (settings) {
    showMain();
    switchTab('now');
  } else {
    openSetup('onboarding');
  }

  window.setInterval(() => tick(), TICK_MS);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (settings && !dom.main.hidden) refitView(activeTab);
    });
  }
}

init();
