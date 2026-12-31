import {
  getShiftOnDay,
  getShiftPay,
  getShiftTypeOnDay,
  getEarnedForShift,
  getEarnedPartsForShift,
  getEarnedToday,
  getMonthStats,
  getMonthlyBaseGross,
  getMonthNormHours,
  getNightHoursInInterval,
  isHolidayDateStr,
  getNowState,
  getShiftStatus,
  getShiftProgress,
  getNextShiftAfterDay,
  getScheduleDays,
  localDayNumber,
  localDateTime,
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
  NDFL_RATE,
  NIGHT_RATE,
  CREDITED_SHIFT_HOURS,
  COEFF_MIN,
  COEFF_MAX,
} from './calc.js';

/* ==========================================================================
   Константы и состояние
   ========================================================================== */

const STORAGE_KEY = 'smena.settings.v1';
const APP_VERSION = '1.2.1';
const TICK_MS = 100;

const WORK_MIN = 1;
const WORK_MAX = 31;
const REST_MIN = 0;
const REST_MAX = 30;
const NIGHT_DAYS_MIN = 0;
const NIGHT_DAYS_MAX = 31;
const NIGHT_REST_MIN = 0;
const NIGHT_REST_MAX = 30;
const MAX_DURATION = 1440;

const STEP_FIELDS = {
  workDays: { min: WORK_MIN, max: WORK_MAX },
  restDays: { min: REST_MIN, max: REST_MAX },
  nightDays: { min: NIGHT_DAYS_MIN, max: NIGHT_DAYS_MAX },
  nightRestDays: { min: NIGHT_REST_MIN, max: NIGHT_REST_MAX },
};

const PRESETS = {
  '2/2': { workDays: 2, restDays: 2, nightDays: 0, nightRestDays: 2, duration: 720 },
  '5/2': { workDays: 5, restDays: 2, nightDays: 0, nightRestDays: 2, duration: 480 },
  '3/3': { workDays: 3, restDays: 3, nightDays: 0, nightRestDays: 3, duration: 720 },
  '1/3': { workDays: 1, restDays: 3, nightDays: 0, nightRestDays: 3, duration: 1440 },
  '2/2/2/2': { workDays: 2, restDays: 2, nightDays: 2, nightRestDays: 2, duration: 720 },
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

function formatCoefficient(value) {
  const safe = Number.isFinite(value) ? value : 1;
  const rounded = Math.round(safe * 100) / 100;
  const text = String(rounded);
  const [intPart, frac] = text.split('.');
  return frac ? `${intPart},${frac.padEnd(2, '0').replace(/0+$/, '') || '0'}` : intPart;
}

function formatCoefficientInput(value) {
  const safe = Number.isFinite(value) ? value : 1;
  return String(Math.round(safe * 100) / 100).replace('.', ',');
}

function netFromGross(gross, taxEnabled) {
  return taxEnabled ? gross * (1 - NDFL_RATE) : gross;
}

function formatHours(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return '0 ч';
  const rounded = Math.round(hours * 100) / 100;
  return `${String(rounded).replace('.', ',')} ч`;
}

function formatTime(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatShiftRange(shift) {
  const nextDay = localDateStr(shift.end) !== shift.dateStr;
  return { text: `${formatTime(shift.start)} — ${formatTime(shift.end)}`, nextDay };
}

function doublePayTag(shift) {
  if (!shift || !shift.doublePay) return '';
  return shift.isHoliday ? 'праздник ×2' : 'переработка ×2';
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

function cycleLength(source) {
  return source.workDays + source.restDays + (source.nightDays > 0 ? source.nightDays + source.nightRestDays : 0);
}

function cycleTitle(source) {
  if (source.nightDays > 0) {
    return `${source.workDays}/${source.restDays} + ${source.nightDays}/${source.nightRestDays} ночь`;
  }
  if (source.restDays <= 0) return 'каждый день';
  return `${source.workDays} через ${source.restDays}`;
}

function cycleSummary(source) {
  const work = source.workDays;
  const rest = source.restDays;

  if (source.nightDays <= 0) {
    const workText = `${work} ${plural(work, ['смена', 'смены', 'смен'])} подряд`;
    const restText = `${rest} ${plural(rest, ['выходной', 'выходных', 'выходных'])}`;
    if (rest <= 0) {
      if (work === 1) return 'Смена каждый день, без выходных';
      return `${workText}, без выходных`;
    }
    return `${workText}, затем ${restText}`;
  }

  const workText = `${work} ${plural(work, ['дневная смена', 'дневные смены', 'дневных смен'])}`;
  const restText = `${rest} ${plural(rest, ['выходной', 'выходных', 'выходных'])}`;
  const nightText = `${source.nightDays} ${plural(source.nightDays, ['ночная смена', 'ночные смены', 'ночных смен'])}`;
  const nightRestText = `${source.nightRestDays} ${plural(source.nightRestDays, ['выходной', 'выходных', 'выходных'])}`;
  return `${workText} → ${restText} → ${nightText} → ${nightRestText}`;
}

function nightShiftHours(startTime, durationMin, dateStr) {
  const base = localDateTime(dateStr, startTime) || localDateTime(localDateStr(new Date()), startTime);
  if (!base) return 0;
  return getNightHoursInInterval(base, new Date(base.getTime() + durationMin * 60_000));
}

function nightSummary(source) {
  if (source.nightDays <= 0) return 'Не используются';
  const nights = `${source.nightDays} ${plural(source.nightDays, ['ночная смена', 'ночные смены', 'ночных смен'])}`;
  const rest = source.nightRestDays > 0
    ? `, затем ${source.nightRestDays} ${plural(source.nightRestDays, ['выходной', 'выходных', 'выходных'])}`
    : ', без выходных';
  const hours = nightShiftHours(source.nightStart, source.shiftDurationMin, source.anchorDate);
  const premium = source.rateMode === 'salary'
    ? `+${Math.round(NIGHT_RATE * 100)}% за час (22:00–06:00)`
    : `доплата +${Math.round(NIGHT_RATE * 100)}% — в режиме «Оклад»`;
  return `${nights}${rest} · старт ${source.nightStart} · ночных ${formatHours(hours)} · ${premium}`;
}

function rateShort(source) {
  if (source.rateMode === 'salary') {
    return `${formatMoneyCompact(netFromGross(getMonthlyBaseGross(source), source.taxEnabled))}/мес`;
  }
  if (source.rateMode === 'hour') {
    return `${formatMoneyCompact(netFromGross(source.rate, source.taxEnabled))}/час`;
  }
  return `${formatMoneyCompact(getShiftPay(source))}/смена`;
}

function rateFull(source) {
  if (source.rateMode === 'salary') {
    return `Оклад ${formatMoneyCompact(source.salary)} × ${formatCoefficient(source.regionalCoefficient)} = ${formatMoneyCompact(getMonthlyBaseGross(source))}/мес до НДФЛ`;
  }
  if (source.rateMode === 'hour') {
    if (source.taxEnabled) {
      return `${formatMoneyCompact(source.rate)}/час до НДФЛ · ${formatMoneyCompact(getShiftPay(source))} за смену на руки`;
    }
    return `${formatMoneyCompact(source.rate)}/час · ${formatMoneyCompact(getShiftPay(source))} за смену`;
  }
  if (source.taxEnabled) {
    return `${formatMoneyCompact(source.rate)} за смену до НДФЛ · ${formatMoneyCompact(getShiftPay(source))} на руки`;
  }
  return `${formatMoneyCompact(source.rate)} за смену`;
}

function taxRowValue(source) {
  if (!source.taxEnabled) return 'Не вычитается — суммы без НДФЛ';
  const percent = Math.round(NDFL_RATE * 100);
  if (source.rateMode === 'salary') {
    const net = Math.round(getMonthlyBaseGross(source) * (1 - NDFL_RATE));
    return `${percent}% · на руки ≈ ${formatMoneyCompact(net)}/мес (без ночных)`;
  }
  return `${percent}% · на руки ${formatMoneyCompact(getShiftPay(source))} за смену`;
}

function anchorLabel(source) {
  const p = partsFromDateStr(source.anchorDate);
  if (!p) return '—';
  return `${p.day} ${MONTHS_GEN[p.month - 1]} ${p.year}, ${source.shiftStart}${source.nightDays > 0 ? ' · дневная' : ''}`;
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
  const activeMetaTags = [];
  if (active && active.isNight) activeMetaTags.push('ночная');
  const activeDouble = doublePayTag(active);
  if (activeDouble) activeMetaTags.push(activeDouble);
  const heroMeta = active
    ? `из <strong>${formatMoney(active.pay)}</strong> за смену${activeMetaTags.length ? ` · ${activeMetaTags.join(' · ')}` : ''}`
    : next
      ? `Следующая смена — <strong>${getDayLabelFor(next.dateStr, now)}</strong>, ${formatTime(next.start)}`
      : 'Смены не запланированы';
  const taxSuffix = settings.taxEnabled ? ' на руки' : '';
  const kicker = isActive ? `Начислено за смену${taxSuffix}` : `Начислено сейчас${taxSuffix}`;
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
            <span class="eyebrow">Следующая смена${next.isNight ? ' · ночная' : ''}${doublePayTag(next) ? ` · ${doublePayTag(next)}` : ''}</span>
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
      const dayDoubleTag = doublePayTag(day.shift);
      const aria = `${WEEKDAYS_FULL[weekday]}, ${day.day} ${MONTHS_GEN[p.month - 1]}${day.shift ? `, ${day.shift.isNight ? 'ночная смена' : 'смена'} в ${time}${dayDoubleTag ? `, ${dayDoubleTag}` : ''}` : ', выходной'}`;
      const dayClasses = ['week-day'];
      if (day.shift) dayClasses.push('is-work');
      if (day.shift && day.shift.isNight) dayClasses.push('is-night');
      if (day.shift && day.shift.doublePay) dayClasses.push('is-double');
      if (day.shift && day.shift.doublePay && day.shift.isNight) dayClasses.push('is-double-night');
      if (isToday) dayClasses.push('is-today');
      return `
        <button class="${dayClasses.join(' ')}" type="button"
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
        <span class="stat-sub">${MONTHS_NOM[now.getMonth()]}${settings.taxEnabled ? ' · на руки' : ''}</span>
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

function buildDayActionsHtml(dayNumber, dateStr, shift) {
  const anchorDay = dayNumberFromDateStr(settings.anchorDate);
  if (dayNumber < anchorDay) return '';
  const cycleType = getShiftTypeOnDay(settings, dayNumber);
  const override = settings.scheduleOverrides[dateStr];
  const hasOverride = override !== undefined && override !== (cycleType || 'off');
  const buttons = [];
  if (shift) {
    if (settings.rateMode === 'salary' && !shift.isHoliday) {
      const marked = shift.isOvertime;
      buttons.push(
        `<button class="detail-action is-double${marked ? ' is-on' : ''}" type="button" data-action="toggle-overtime">${icon(marked ? 'i-close' : 'i-percent')}<span>${marked ? 'Убрать переработку' : 'Переработка ×2'}</span></button>`
      );
    }
    buttons.push(`<button class="detail-action is-remove" type="button" data-action="remove-shift">${icon('i-trash')}<span>Удалить смену</span></button>`);
  } else {
    buttons.push(`<button class="detail-action is-add" type="button" data-action="add-shift" data-shift-type="day">${icon('i-plus')}<span>Добавить смену</span></button>`);
    if (settings.nightDays > 0) {
      buttons.push(`<button class="detail-action is-add" type="button" data-action="add-shift" data-shift-type="night">${icon('i-moon')}<span>Добавить ночную</span></button>`);
    }
  }
  if (hasOverride) {
    buttons.push('<button class="detail-action is-link" type="button" data-action="reset-shift">Вернуть по графику</button>');
  }
  const actionsHint = settings.rateMode === 'salary' && isHolidayDateStr(dateStr)
    ? '<p class="detail-action-hint">Праздник по ст. 112 ТК: смена в этот день оплачивается ×2 за 11,25 ч — без оклада сверху.</p>'
    : '';
  return `<div class="detail-actions" aria-label="Редактирование графика">${buttons.join('')}</div>${actionsHint}`;
}

function detailEyebrow(status, shift) {
  const doubleTag = doublePayTag(shift);
  if (status === 'active') {
    return `Сейчас${shift.isNight ? ' · ночная смена' : ''}${doubleTag ? ` · ${doubleTag}` : ''}`;
  }
  const parts = [doubleTag ? capitalize(doubleTag) : 'Смена'];
  if (shift.isNight) parts.push('ночная');
  if (shift.isManual) parts.push('вручную');
  return parts.join(' · ');
}

function buildDayDetailHtml(dayNumber, dateStr, now) {
  const p = partsFromDateStr(dateStr);
  const weekday = WEEKDAYS_FULL[getWeekdayIndex(dateStr)];
  const dateTitle = `${weekday[0].toUpperCase()}${weekday.slice(1)}, ${p.day} ${MONTHS_GEN[p.month - 1]}`;
  const shift = getShiftOnDay(settings, dayNumber);
  const anchorDay = dayNumberFromDateStr(settings.anchorDate);
  const holiday = isHolidayDateStr(dateStr);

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
      ? `${nextAfter.isNight ? 'Ночная смена в' : 'В'} ${formatTime(nextAfter.start)} · ${formatShiftRange(nextAfter).text}${formatShiftRange(nextAfter).nextDay ? ' следующего дня' : ''} · ${formatMoneyCompact(nextAfter.pay)}`
      : 'Смены не запланированы';
    return `
      <section class="day-detail card${holiday && settings.rateMode === 'salary' ? ' is-holiday' : ''}" id="day-detail" data-shift-status="none">
        <div class="detail-top">
          <div>
            <p class="detail-date-label">${holiday && settings.rateMode === 'salary' ? 'Праздник по ТК' : 'По графику'}</p>
            <h3>${dateTitle}</h3>
          </div>
          <span class="detail-pill is-rest">Выходной</span>
        </div>
        <div class="detail-rest">
          <div class="detail-rest-icon">${icon('i-calendar')}</div>
          <p><strong>${nextAfter ? `Следующая смена — ${getDayLabel(nextAfter.dateStr, nextYear)}` : 'Следующая смена не найдена'}</strong>${nextNote}</p>
        </div>
        ${buildDayActionsHtml(dayNumber, dateStr, null)}
      </section>`;
  }

  const status = getShiftStatus(shift, now);
  const range = formatShiftRange(shift);
  const pillText = { past: 'Завершена', active: 'Идёт сейчас', future: 'Предстоит' }[status];
  const payBase = { past: 'Заработано', active: 'Начислено', future: 'За смену' }[status];
  const payLabel = `${payBase}${shift.taxRate > 0 ? ' на руки' : ''}`;
  const fullParts = {
    baseGross: shift.basePayGross,
    nightGross: shift.nightPayGross,
    extraGross: shift.extraPayGross,
    gross: shift.grossPay,
    tax: shift.grossPay - shift.pay,
    net: shift.pay,
  };
  const parts = status === 'active' ? getEarnedPartsForShift(shift, now) : fullParts;
  const value = parts.net;
  const eyebrow = detailEyebrow(status, shift);

  let breakdown = '';
  const hasBreakdown = settings.rateMode === 'salary' || shift.taxRate > 0;
  if (shift.grossPay > 0 && hasBreakdown) {
    const rows = [];
    if (settings.rateMode === 'salary') {
      if (shift.basePayGross > 0) {
        rows.push(`<div class="breakdown-row"><span>Оклад за смену</span><span id="detail-base">${formatMoney(parts.baseGross)}</span></div>`);
      }
      if (shift.nightPayGross > 0) {
        rows.push(`<div class="breakdown-row"><span>Ночные ${formatHours(shift.nightHours)}</span><span id="detail-night">${formatMoney(parts.nightGross)}</span></div>`);
      }
      if (shift.extraPayGross > 0) {
        rows.push(`<div class="breakdown-row is-extra"><span>${shift.isHoliday ? 'Праздник ×2' : 'Переработка ×2'}</span><span id="detail-extra">${formatMoney(parts.extraGross)}</span></div>`);
      }
    } else {
      rows.push(`<div class="breakdown-row"><span>Начислено до НДФЛ</span><span id="detail-gross">${formatMoney(parts.gross)}</span></div>`);
    }
    if (shift.taxRate > 0) {
      rows.push(`<div class="breakdown-row is-tax"><span>НДФЛ ${Math.round(shift.taxRate * 100)}%</span><span id="detail-tax">−${formatMoney(parts.tax)}</span></div>`);
    }
    const taxNoteText = shift.taxRate > 0 ? 'Сумма на руки — за вычетом НДФЛ.' : '';
    breakdown = `
      <div class="detail-breakdown" aria-label="Из чего складывается сумма">
        ${rows.join('')}
        ${taxNoteText ? `<p class="breakdown-note">${taxNoteText}</p>` : ''}
      </div>`;
  }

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
    <section class="day-detail card${status === 'active' ? ' is-active' : ''}${shift.isNight ? ' is-night' : ''}${shift.doublePay ? ' is-double' : ''}${shift.doublePay && shift.isNight ? ' is-double-night' : ''}" id="day-detail" data-shift-status="${status}">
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
          ${shift.nightHours > 0 ? `<span class="detail-sub">ночных часов: ${formatHours(shift.nightHours)}</span>` : ''}
        </div>
        <div class="detail-pay">
          <span class="detail-label">${payLabel}</span>
          <strong class="detail-amount fit" id="detail-amount" data-fit>${formatMoney(value)}</strong>
        </div>
      </div>
      ${breakdown}
      ${extra}
      ${buildDayActionsHtml(dayNumber, dateStr, shift)}
    </section>`;
}

function renderSchedule(now = new Date()) {
  if (!settings) return;
  ensureCalendar(now);
  const { year, month, selectedDay } = cal;
  const stats = getMonthStats(settings, year, month, now);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth();
  const isFutureMonth = stats.monthStart.getTime() > now.getTime();

  const summaryTax = settings.taxEnabled ? ' · на руки' : '';
  let summaryLabel;
  let summaryValue;
  if (isFutureMonth) {
    summaryLabel = `План на месяц${summaryTax}`;
    summaryValue = stats.planned;
  } else if (isCurrentMonth) {
    summaryLabel = `Заработано с начала месяца${summaryTax}`;
    summaryValue = stats.earned;
  } else {
    summaryLabel = `Заработано за месяц${summaryTax}`;
    summaryValue = stats.earned;
  }

  const summarySep = '<span class="sep" aria-hidden="true"></span><span class="sr-only">, </span>';
  const nightMeta = settings.rateMode === 'salary' && stats.nightShiftCount > 0
    ? `${summarySep}<span>ночных ${stats.nightShiftCount} · ${formatHours(stats.nightHours)}</span>`
    : '';
  const summaryMeta = isFutureMonth
    ? settings.rateMode === 'salary'
      ? `<span>${stats.shiftCount} ${shiftWord(stats.shiftCount)}</span>${nightMeta}${summarySep}<span>оклад ${formatMoneyCompact(getMonthlyBaseGross(settings))}${settings.taxEnabled ? ' до НДФЛ' : ''}</span>`
      : `<span>${stats.shiftCount} ${shiftWord(stats.shiftCount)}</span>${summarySep}<span>по ${formatMoneyCompact(getShiftPay(settings))} за смену</span>`
    : `<span>${stats.shiftCount} ${shiftWord(stats.shiftCount)}</span>${summarySep}<span>план ${formatMoney(stats.planned)}</span>${nightMeta}`;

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
    const holiday = isHolidayDateStr(dateStr);
    const isToday = isCurrentMonth && day === now.getDate();
    const isSelected = day === selectedDay;
    const classes = ['cal-day'];
    if (shift) classes.push('is-work');
    if (shift && shift.isNight) classes.push('is-night');
    if (shift && shift.doublePay) classes.push('is-double');
    if (shift && shift.doublePay && shift.isNight) classes.push('is-double-night');
    if (holiday) classes.push('is-holiday');
    if (isToday) classes.push('is-today');
    if (isSelected) classes.push('is-selected');
    if (status === 'active') classes.push('is-live');
    const range = shift ? formatShiftRange(shift) : null;
    const doubleTag = doublePayTag(shift);
    const aria = `${WEEKDAYS_FULL[getWeekdayIndex(dateStr)]}, ${day} ${MONTHS_GEN[month]}${shift ? `, ${shift.isNight ? 'ночная ' : ''}смена ${range.text}${range.nextDay ? ' следующего дня' : ''}${doubleTag ? `, ${doubleTag}` : ''}${shift.isManual ? ', смена добавлена вручную' : ''}` : holiday ? ', праздничный день, выходной' : ', выходной'}${status === 'active' ? ', идёт сейчас' : ''}`;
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

  const parts = getEarnedPartsForShift(shift, now);
  setFitText(document.getElementById('detail-amount'), formatMoney(parts.net));
  if (document.getElementById('detail-base')) setText('detail-base', formatMoney(parts.baseGross));
  if (document.getElementById('detail-night')) setText('detail-night', formatMoney(parts.nightGross));
  if (document.getElementById('detail-gross')) setText('detail-gross', formatMoney(parts.gross));
  if (document.getElementById('detail-extra')) setText('detail-extra', formatMoney(parts.extraGross));
  if (document.getElementById('detail-tax')) setText('detail-tax', `−${formatMoney(parts.tax)}`);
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
   Ручное редактирование графика: удаление, добавление смен и переработки
   ========================================================================== */

function selectedDayContext() {
  if (!cal) return null;
  const dateStr = dateStrFromParts(cal.year, cal.month + 1, cal.selectedDay);
  return { dateStr, dayNumber: dayNumberFromDateStr(dateStr) };
}

function applyScheduleSettings(patch, toastMessage) {
  const now = new Date();
  settings = normalizeSettings({ ...settings, ...patch });
  const persisted = persistSettings(settings);
  lastScheduleSig = '';
  cal = { ...cal };
  refreshSchedule(now);
  showToast(persisted ? toastMessage : 'Не удалось сохранить изменения на устройстве');
}

function toggleSelectedOvertime() {
  const ctx = selectedDayContext();
  if (!ctx || !settings || settings.rateMode !== 'salary') return;
  const shift = getShiftOnDay(settings, ctx.dayNumber);
  if (!shift || shift.isHoliday) return;
  const next = new Set(settings.overtimeDates);
  const added = !next.has(ctx.dateStr);
  if (added) next.add(ctx.dateStr);
  else next.delete(ctx.dateStr);
  applyScheduleSettings(
    { overtimeDates: [...next] },
    added ? 'Переработка отмечена: оплата ×2' : 'Отметка переработки убрана'
  );
}

function removeSelectedShift() {
  const ctx = selectedDayContext();
  if (!ctx || !settings) return;
  const cycleType = getShiftTypeOnDay(settings, ctx.dayNumber);
  const overrides = { ...settings.scheduleOverrides };
  if (cycleType) overrides[ctx.dateStr] = 'off';
  else delete overrides[ctx.dateStr];
  const overtimeDates = settings.overtimeDates.filter((date) => date !== ctx.dateStr);
  applyScheduleSettings({ scheduleOverrides: overrides, overtimeDates }, 'Смена удалена');
}

function addSelectedShift(shiftType) {
  const ctx = selectedDayContext();
  if (!ctx || !settings) return;
  const type = shiftType === 'night' ? 'night' : 'day';
  const cycleType = getShiftTypeOnDay(settings, ctx.dayNumber);
  const overrides = { ...settings.scheduleOverrides };
  if (cycleType === type) delete overrides[ctx.dateStr];
  else overrides[ctx.dateStr] = type;
  applyScheduleSettings(
    { scheduleOverrides: overrides },
    type === 'night' ? 'Добавлена ночная смена' : 'Смена добавлена'
  );
}

function resetSelectedShift() {
  const ctx = selectedDayContext();
  if (!ctx || !settings) return;
  const overrides = { ...settings.scheduleOverrides };
  delete overrides[ctx.dateStr];
  const cycleType = getShiftTypeOnDay(settings, ctx.dayNumber);
  const overtimeDates = cycleType
    ? settings.overtimeDates
    : settings.overtimeDates.filter((date) => date !== ctx.dateStr);
  applyScheduleSettings({ scheduleOverrides: overrides, overtimeDates }, 'График возвращён к циклу');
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
    { iconName: 'i-repeat', label: 'График', value: `${capitalize(cycleTitle(settings))} · цикл ${cycleLength(settings)} ${plural(cycleLength(settings), ['день', 'дня', 'дней'])}` },
    { iconName: 'i-clock', label: 'Длительность смены', value: formatDuration(settings.shiftDurationMin) },
    { iconName: 'i-moon', label: 'Ночные смены', value: nightSummary(settings) },
    { iconName: 'i-coins', label: settings.rateMode === 'salary' ? 'Оклад' : 'Ставка', value: rateFull(settings) },
    { iconName: 'i-percent', label: 'НДФЛ', value: taxRowValue(settings) },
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
    salary: 0,
    regionalCoefficient: 1,
    taxEnabled: false,
    taxTouched: false,
    workDays: 2,
    restDays: 2,
    nightDays: 0,
    nightRestDays: 2,
    shiftDurationMin: 720,
    shiftStart: '09:00',
    nightStart: '20:00',
    anchorDate: localDateStr(new Date()),
    overtimeDates: [],
    scheduleOverrides: {},
  };
}

function draftFromSettings(source) {
  return {
    rateMode: source.rateMode,
    rate: source.rate,
    salary: source.salary,
    regionalCoefficient: source.regionalCoefficient,
    taxEnabled: source.taxEnabled,
    taxTouched: source.taxEnabled !== (source.rateMode === 'salary'),
    workDays: source.workDays,
    restDays: source.restDays,
    nightDays: source.nightDays,
    nightRestDays: source.nightRestDays,
    shiftDurationMin: source.shiftDurationMin,
    shiftStart: source.shiftStart,
    nightStart: source.nightStart,
    anchorDate: source.anchorDate,
    overtimeDates: [...source.overtimeDates],
    scheduleOverrides: { ...source.scheduleOverrides },
  };
}

function detectPreset(source) {
  return (
    Object.keys(PRESETS).find((key) => {
      const preset = PRESETS[key];
      if (preset.workDays !== source.workDays || preset.restDays !== source.restDays || preset.nightDays !== source.nightDays) return false;
      return preset.nightDays === 0 || preset.nightRestDays === source.nightRestDays;
    }) || null
  );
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
    : 'Поправьте оплату, цикл или начало отсчёта. После сохранения все суммы пересчитаются.';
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
  const stepper = (field, label, id, value, ariaMinus, ariaPlus) => `
    <div class="stepper-field">
      <span class="stepper-label">${label}</span>
      <div class="stepper">
        <button class="stepper-btn" type="button" data-step="${field}" data-delta="-1" aria-label="${ariaMinus}">−</button>
        <output class="stepper-value" id="${id}" aria-live="polite">${value}</output>
        <button class="stepper-btn" type="button" data-step="${field}" data-delta="1" aria-label="${ariaPlus}">+</button>
      </div>
    </div>`;

  dom.setupForm.innerHTML = `
    <section class="form-card">
      <div class="form-card-head">
        <span class="step-no">01</span>
        <div>
          <h3>Оплата</h3>
          <p>Оклад, ставка и НДФЛ</p>
        </div>
      </div>
      <div class="segmented segmented-3" role="group" aria-label="Тип оплаты">
        <button type="button" data-rate-mode="salary">Оклад</button>
        <button type="button" data-rate-mode="shift">За смену</button>
        <button type="button" data-rate-mode="hour">За час</button>
      </div>
      <div id="salary-block" hidden>
        <div class="money-field">
          <input id="salary-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" aria-label="Оклад в рублях до вычета НДФЛ">
          <span class="money-cur" aria-hidden="true">₽</span>
        </div>
        <label class="coef-field" for="coeff-input">
          <span class="coef-label">Районный коэффициент</span>
          <span class="coef-box">
            <span class="coef-x" aria-hidden="true">×</span>
            <input id="coeff-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="1" aria-label="Районный коэффициент, от 1 до 5">
          </span>
        </label>
      </div>
      <div id="rate-block">
        <div class="money-field">
          <input id="rate-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" aria-label="Ставка в рублях">
          <span class="money-cur" aria-hidden="true">₽</span>
        </div>
      </div>
      <p class="field-hint" id="rate-hint"></p>
      <label class="switch-row" for="tax-toggle">
        <span class="switch-copy">
          <strong>Вычитать НДФЛ 13%</strong>
          <span>Показывать суммы на руки</span>
        </span>
        <input class="switch-input" id="tax-toggle" type="checkbox" role="switch">
        <span class="switch-track" aria-hidden="true"></span>
      </label>
    </section>

    <section class="form-card">
      <div class="form-card-head">
        <span class="step-no">02</span>
        <div>
          <h3>График работы</h3>
          <p>Цикл дневных и ночных смен</p>
        </div>
      </div>
      <div class="chips" role="group" aria-label="Шаблон графика">${presetButtons}</div>
      <div class="stepper-grid stepper-grid-4">
        ${stepper('workDays', 'Дневных смен', 'work-value', 2, 'Уменьшить число дневных смен', 'Увеличить число дневных смен')}
        ${stepper('restDays', 'Выходных', 'rest-value', 2, 'Уменьшить число выходных после дневных смен', 'Увеличить число выходных после дневных смен')}
        ${stepper('nightDays', 'Ночных смен', 'night-value', 0, 'Уменьшить число ночных смен', 'Увеличить число ночных смен')}
        ${stepper('nightRestDays', 'Выходных после ночных', 'night-rest-value', 2, 'Уменьшить число выходных после ночных смен', 'Увеличить число выходных после ночных смен')}
      </div>
      <p class="field-hint" id="cycle-hint"></p>
      <label class="time-field" id="night-start-field" for="night-start">
        <span class="time-field-label">Начало ночной смены</span>
        <input id="night-start" type="time" autocomplete="off">
      </label>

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
      <p class="field-hint" id="holiday-hint"></p>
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
    salaryInput: byId('salary-input'),
    coeffInput: byId('coeff-input'),
    taxToggle: byId('tax-toggle'),
    salaryBlock: byId('salary-block'),
    rateBlock: byId('rate-block'),
    rateHint: byId('rate-hint'),
    holidayHint: byId('holiday-hint'),
    cycleHint: byId('cycle-hint'),
    anchorHint: byId('anchor-hint'),
    durHours: byId('dur-hours'),
    durMinutes: byId('dur-minutes'),
    anchorDate: byId('anchor-date'),
    anchorTime: byId('anchor-time'),
    nightStart: byId('night-start'),
    nightStartField: byId('night-start-field'),
    workValue: byId('work-value'),
    restValue: byId('rest-value'),
    nightValue: byId('night-value'),
    nightRestValue: byId('night-rest-value'),
  };
}

function clampDuration(value) {
  const numeric = Number.isFinite(value) ? Math.round(value) : 0;
  return clamp(numeric, 1, MAX_DURATION);
}

function syncSetupForm(force = false) {
  if (!draft) return;
  const { rateInput, salaryInput, coeffInput, taxToggle, durHours, durMinutes, anchorDate, anchorTime, nightStart } = setupEls;
  const active = document.activeElement;
  const isSalary = draft.rateMode === 'salary';

  setupEls.salaryBlock.hidden = !isSalary;
  setupEls.rateBlock.hidden = isSalary;
  setupEls.nightStartField.hidden = draft.nightDays <= 0;

  if (force || active !== rateInput) {
    rateInput.value = draft.rate > 0 ? formatRateInput(draft.rate) : '';
  }
  if (force || active !== salaryInput) {
    salaryInput.value = draft.salary > 0 ? formatRateInput(draft.salary) : '';
  }
  if (force || active !== coeffInput) {
    coeffInput.value = formatCoefficientInput(draft.regionalCoefficient);
  }
  if (!force) {
    rateInput.classList.remove('is-invalid');
    salaryInput.classList.remove('is-invalid');
    coeffInput.classList.remove('is-invalid');
  }
  taxToggle.checked = Boolean(draft.taxEnabled);
  const switchRow = taxToggle.closest('.switch-row');
  if (switchRow) switchRow.classList.toggle('is-on', Boolean(draft.taxEnabled));

  dom.setupForm.querySelectorAll('[data-rate-mode]').forEach((button) => {
    const selected = button.dataset.rateMode === draft.rateMode;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  const preset = detectPreset(draft);
  dom.setupForm.querySelectorAll('[data-preset]').forEach((button) => {
    const selected = button.dataset.preset === preset;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  setupEls.workValue.textContent = String(draft.workDays);
  setupEls.restValue.textContent = String(draft.restDays);
  setupEls.nightValue.textContent = String(draft.nightDays);
  setupEls.nightRestValue.textContent = String(draft.nightRestDays);

  dom.setupForm.querySelectorAll('[data-step]').forEach((button) => {
    const field = button.dataset.step;
    const config = STEP_FIELDS[field];
    if (!config) return;
    const delta = Number(button.dataset.delta);
    const current = draft[field];
    button.disabled = delta < 0 ? current <= config.min : current >= config.max;
  });

  const duration = clampDuration(draft.shiftDurationMin);
  if (force || active !== durHours) durHours.value = String(Math.floor(duration / 60));
  if (force || active !== durMinutes) durMinutes.value = String(duration % 60);

  dom.setupForm.querySelectorAll('[data-duration]').forEach((button) => {
    const selected = Number(button.dataset.duration) === draft.shiftDurationMin;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  if (force || active !== nightStart) nightStart.value = draft.nightStart || '';
  anchorDate.value = draft.anchorDate || '';
  anchorTime.value = draft.shiftStart || '';

  updateSetupHints();
}

function formatClockAfter(startTime, durationMin) {
  const parsed = parseTimeStr(startTime);
  if (!parsed) return '';
  const total = ((parsed.totalMinutes + durationMin) % 1440 + 1440) % 1440;
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

function updateSetupHints() {
  if (!draft) return;
  const rate = Number.isFinite(draft.rate) ? draft.rate : 0;
  const salary = Number.isFinite(draft.salary) ? draft.salary : 0;
  const coeff = Number.isFinite(draft.regionalCoefficient) ? draft.regionalCoefficient : 0;
  const duration = draft.shiftDurationMin;
  const percent = Math.round(NDFL_RATE * 100);
  const netFactor = 1 - NDFL_RATE;
  const now = new Date();

  if (draft.rateMode === 'salary') {
    if (salary > 0 && coeff >= COEFF_MIN && coeff <= COEFF_MAX) {
      const gross = salary * coeff;
      const net = Math.round(gross * (draft.taxEnabled ? netFactor : 1));
      const norm = getMonthNormHours(now.getFullYear(), now.getMonth());
      const netText = draft.taxEnabled
        ? ` ${percent}% НДФЛ — на руки ≈ <strong>${escapeHtml(formatMoneyCompact(net))}</strong> в месяц.`
        : '';
      setupEls.rateHint.innerHTML = `Оклад <strong>${escapeHtml(formatMoneyCompact(salary))}</strong> × коэффициент ${escapeHtml(formatCoefficient(coeff))} = <strong>${escapeHtml(formatMoneyCompact(gross))}</strong> в месяц до НДФЛ.${netText} Норма ${escapeHtml(MONTHS_GEN[now.getMonth()])} ${now.getFullYear()} — ${norm} ч; ночной час — 40% часовой ставки.`;
    } else {
      setupEls.rateHint.textContent = 'Укажите оклад до районного коэффициента и НДФЛ. Коэффициент — от 1 до 5, например 1,3.';
    }
  } else if (draft.rateMode === 'hour') {
    if (rate > 0 && duration > 0) {
      const grossShift = (rate * duration) / 60;
      const netShift = grossShift * (draft.taxEnabled ? netFactor : 1);
      const taxText = draft.taxEnabled ? ` до НДФЛ, на руки — <strong>${escapeHtml(formatMoneyCompact(netShift))}</strong>` : '';
      setupEls.rateHint.innerHTML = `За смену ${escapeHtml(formatDuration(duration))} выйдет <strong>${escapeHtml(formatMoneyCompact(grossShift))}</strong>${taxText}.`;
    } else {
      setupEls.rateHint.textContent = 'Укажите ставку за один час работы.';
    }
  } else if (draft.taxEnabled && rate > 0) {
    setupEls.rateHint.innerHTML = `Ставка за смену до НДФЛ. На руки — <strong>${escapeHtml(formatMoneyCompact(rate * netFactor))}</strong> за смену.`;
  } else {
    setupEls.rateHint.textContent = 'Столько вы получаете за одну полную смену.';
  }

  const cycleLen = cycleLength(draft);
  let cycleText = `${cycleSummary(draft)}. Цикл — ${cycleLen} ${plural(cycleLen, ['день', 'дня', 'дней'])}.`;
  if (draft.nightDays > 0) {
    const hours = nightShiftHours(draft.nightStart, duration, draft.anchorDate);
    const endClock = formatClockAfter(draft.nightStart, duration);
    const range = `${draft.nightStart}–${endClock}`;
    if (hours > 0) {
      const payNote = draft.rateMode === 'salary'
        ? `ночных часов ${formatHours(hours)} за смену, доплата 40% часовой ставки месяца.`
        : `ночных часов ${formatHours(hours)} за смену; доплата 40% действует в режиме «Оклад».`;
      cycleText += ` Ночная смена ${range}: ${payNote} Ночное окно — 22:00–06:00.`;
    } else {
      cycleText += ` Ночная смена ${range} не попадает в ночные часы 22:00–06:00 — проверьте время начала.`;
    }
  }
  setupEls.cycleHint.textContent = cycleText;

  if (draft.rateMode === 'salary') {
    setupEls.holidayHint.textContent = `Праздник по ст. 112 ТК и отмеченная переработка оплачиваются ×2 за ${String(CREDITED_SHIFT_HOURS).replace('.', ',')} ч по часовой ставке месяца — без окладной доли сверху. Оклад делится между остальными сменами. Смены можно удалять и добавлять вручную в разделе «График».`;
  } else {
    setupEls.holidayHint.textContent = 'Праздничные доплаты ×2 и ночные действуют в режиме «Оклад». Смены можно удалять и добавлять вручную в разделе «График».';
  }

  if (draft.anchorDate && partsFromDateStr(draft.anchorDate) && parseTimeStr(draft.shiftStart)) {
    const firstWord = draft.nightDays > 0 ? 'первая дневная смена' : 'первая смена';
    const nextText = draft.nightDays > 0 ? cycleSummary(draft) : cycleTitle(draft);
    setupEls.anchorHint.innerHTML = `<strong>${escapeHtml(getDayLabelFull(draft.anchorDate))}, ${escapeHtml(draft.shiftStart)}</strong> — ${firstWord}. Дальше — ${escapeHtml(nextText)}.`;
  } else {
    setupEls.anchorHint.textContent = draft.nightDays > 0
      ? 'Укажите дату и время начала первой дневной смены.'
      : 'Укажите дату и время начала первой смены.';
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

function sanitizeCoeffTyping(raw) {
  const value = String(raw)
    .replace(/\s/g, '')
    .replace(/[^\d.,]/g, '')
    .replace(/\./g, ',');
  const parts = value.split(',');
  const intPart = parts[0].replace(/^0+(?=\d)/, '').slice(0, 1);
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
  const wasRateMode = draft.rateMode === 'shift' || draft.rateMode === 'hour';
  const isRateMode = mode === 'shift' || mode === 'hour';
  if (wasRateMode && isRateMode && draft.rate > 0 && duration > 0) {
    const hours = duration / 60;
    draft.rate = Math.round((mode === 'hour' ? draft.rate / hours : draft.rate * hours) * 100) / 100;
  } else if (isRateMode && (!wasRateMode || !(draft.rate > 0))) {
    draft.rate = mode === 'hour' ? 500 : 5000;
  }
  draft.rateMode = mode;
  if (!draft.taxTouched) draft.taxEnabled = mode === 'salary';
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
    if (detectPreset(draft) !== presetButton.dataset.preset) {
      draft.workDays = preset.workDays;
      draft.restDays = preset.restDays;
      draft.nightDays = preset.nightDays;
      draft.nightRestDays = preset.nightRestDays;
      draft.shiftDurationMin = preset.duration;
    }
    syncSetupForm(true);
    return;
  }

  const stepButton = target.closest('[data-step]');
  if (stepButton) {
    if (stepButton.disabled) return;
    const field = stepButton.dataset.step;
    const config = STEP_FIELDS[field];
    if (!config) return;
    const delta = Number(stepButton.dataset.delta);
    draft[field] = clamp(draft[field] + delta, config.min, config.max);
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

  if (target === setupEls.salaryInput) {
    target.value = sanitizeRateTyping(target.value);
    draft.salary = parseFloat(target.value.replace(',', '.')) || 0;
    target.classList.remove('is-invalid');
    syncSetupForm(false);
    return;
  }

  if (target === setupEls.coeffInput) {
    target.value = sanitizeCoeffTyping(target.value);
    draft.regionalCoefficient = parseFloat(target.value.replace(',', '.')) || 0;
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
    return;
  }

  if (target === setupEls.nightStart) {
    draft.nightStart = target.value;
    syncSetupForm(false);
  }
}

function handleSetupChange(event) {
  const target = event.target;
  if (target === setupEls.durHours || target === setupEls.durMinutes) {
    commitDurationInputs();
  } else if (target === setupEls.taxToggle) {
    draft.taxEnabled = target.checked;
    draft.taxTouched = true;
    syncSetupForm(false);
  } else if (target === setupEls.anchorDate || target === setupEls.anchorTime || target === setupEls.nightStart) {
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

  if (target === setupEls.salaryInput) {
    if (draft.salary > 0) {
      draft.salary = Math.round(draft.salary * 100) / 100;
      target.classList.remove('is-invalid');
    }
    syncSetupForm(true);
    return;
  }

  if (target === setupEls.coeffInput) {
    if (Number.isFinite(draft.regionalCoefficient)) {
      draft.regionalCoefficient = Math.round(draft.regionalCoefficient * 100) / 100;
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
  if (candidate.rateMode === 'salary') {
    if (!(candidate.salary > 0) || candidate.salary > 100_000_000) {
      setupEls.salaryInput.classList.add('is-invalid');
      scrollToField(setupEls.salaryInput);
      return;
    }
    if (!(candidate.regionalCoefficient >= COEFF_MIN && candidate.regionalCoefficient <= COEFF_MAX)) {
      setupEls.coeffInput.classList.add('is-invalid');
      scrollToField(setupEls.coeffInput);
      return;
    }
  } else if (!(candidate.rate > 0) || candidate.rate > 100_000_000) {
    setupEls.rateInput.classList.add('is-invalid');
    scrollToField(setupEls.rateInput);
    return;
  }
  if (!(candidate.shiftDurationMin >= 1 && candidate.shiftDurationMin <= MAX_DURATION)) {
    scrollToField(setupEls.durHours);
    return;
  }
  if (candidate.nightDays > 0 && !parseTimeStr(candidate.nightStart)) {
    scrollToField(setupEls.nightStart);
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
  const readNumber = (value) => parseFloat(String(value).replace(/\s/g, '').replace(',', '.')) || 0;
  const candidate = {
    rateMode: draft.rateMode,
    rate: Math.round(readNumber(setupEls.rateInput.value) * 100) / 100,
    salary: Math.round(readNumber(setupEls.salaryInput.value) * 100) / 100,
    regionalCoefficient: Math.round(readNumber(setupEls.coeffInput.value) * 100) / 100,
    taxEnabled: Boolean(draft.taxEnabled),
    workDays: draft.workDays,
    restDays: draft.restDays,
    nightDays: draft.nightDays,
    nightRestDays: draft.nightRestDays,
    shiftDurationMin: draft.shiftDurationMin,
    shiftStart: draft.shiftStart,
    nightStart: draft.nightStart,
    anchorDate: draft.anchorDate,
    overtimeDates: [...draft.overtimeDates],
    scheduleOverrides: { ...draft.scheduleOverrides },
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
    const actionButton = event.target.closest('[data-action]');
    if (actionButton) {
      const action = actionButton.dataset.action;
      if (action === 'toggle-overtime') {
        toggleSelectedOvertime();
        return;
      }
      if (action === 'remove-shift') {
        removeSelectedShift();
        return;
      }
      if (action === 'add-shift') {
        addSelectedShift(actionButton.dataset.shiftType);
        return;
      }
      if (action === 'reset-shift') {
        resetSelectedShift();
        return;
      }
    }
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
