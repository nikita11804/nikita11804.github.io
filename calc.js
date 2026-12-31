/**
 * Расчёт смен, начислений, налогов и календаря.
 * Чистые функции без DOM: используются и в приложении, и в тестах.
 * Все границы смен строятся в локальном времени устройства.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** НДФЛ и доплата за ночные часы (выведена из расчётных листов: 40% часовой ставки). */
export const NDFL_RATE = 0.13;
export const NIGHT_RATE = 0.4;
export const NIGHT_START_HOUR = 22;
export const NIGHT_END_HOUR = 6;

/** Часы, которые засчитываются за смену при оплате праздников и переработок (12 ч минус 45 мин обеда). */
export const CREDITED_SHIFT_HOURS = 11.25;

/** Нерабочие праздничные дни по ст. 112 ТК РФ (месяц → числа месяца). */
const HOLIDAY_DAYS_BY_MONTH = {
  1: [1, 2, 3, 4, 5, 6, 7, 8],
  2: [23],
  3: [8],
  5: [1, 9],
  6: [12],
  11: [4],
};

/** Районный коэффициент: допустимый диапазон (1 — без коэффициента). */
export const COEFF_MIN = 1;
export const COEFF_MAX = 5;

/**
 * Норма часов в месяц по производственному календарю РФ (40-часовая рабочая неделя).
 * Значения взяты из производственных календарей КонсультантПлюс: учтены праздники,
 * переносы выходных и предпраздничные сокращения на 1 час.
 * Для остальных лет используется приближение: будни месяца × 8.
 */
const WORK_HOURS_BY_YEAR = {
  2025: [136, 160, 167, 175, 144, 151, 184, 168, 176, 184, 151, 176],
  2026: [120, 152, 168, 175, 151, 167, 184, 168, 176, 176, 159, 176],
  2027: [120, 151, 176, 175, 152, 167, 176, 176, 176, 168, 159, 176],
};

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function isValidDateParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function dateStrFromParts(year, month, day) {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function partsFromDateStr(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr ?? ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidDateParts(year, month, day)) return null;
  return { year, month, day };
}

/** Номер календарного дня (не зависит от часового пояса и перехода на летнее время). */
export function dayNumberFromParts(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

export function dayNumberFromDateStr(dateStr) {
  const parts = partsFromDateStr(dateStr);
  if (!parts) return null;
  return dayNumberFromParts(parts.year, parts.month, parts.day);
}

export function partsFromDayNumber(dayNumber) {
  const date = new Date(dayNumber * DAY_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export function dateStrFromDayNumber(dayNumber) {
  const { year, month, day } = partsFromDayNumber(dayNumber);
  return dateStrFromParts(year, month, day);
}

export function localDayNumber(date) {
  return dayNumberFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function localDateStr(date) {
  return dateStrFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** Понедельник = 0, воскресенье = 6. */
export function weekdayIndexMondayFirst(year, month, day) {
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (jsDay + 6) % 7;
}

export function parseTimeStr(timeStr) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(timeStr ?? ''));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes, totalMinutes: hours * 60 + minutes };
}

export function localDateTime(dateStr, timeStr) {
  const date = partsFromDateStr(dateStr);
  const time = parseTimeStr(timeStr);
  if (!date || !time) return null;
  return new Date(date.year, date.month - 1, date.day, time.hours, time.minutes, 0, 0);
}

export function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

export function addLocalDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Нерабочий праздничный день по ст. 112 ТК РФ (фиксированные числа, без переносов). */
export function isHolidayDateStr(dateStr) {
  const p = partsFromDateStr(dateStr);
  if (!p) return false;
  const days = HOLIDAY_DAYS_BY_MONTH[p.month];
  return Boolean(days && days.includes(p.day));
}

export function isHolidayDayNumber(dayNumber) {
  return isHolidayDateStr(dateStrFromDayNumber(dayNumber));
}

const MAX_OVERTIME_DATES = 500;
const SHIFT_OVERRIDE_VALUES = ['off', 'day', 'night'];

/** Приводит список дат переработок к отсортированному списку уникальных дат YYYY-MM-DD. */
export function normalizeOvertimeDates(list) {
  if (!Array.isArray(list)) return [];
  const unique = new Set();
  for (const item of list) {
    const p = partsFromDateStr(item);
    if (p) unique.add(dateStrFromParts(p.year, p.month, p.day));
  }
  return [...unique].sort().slice(0, MAX_OVERTIME_DATES);
}

/**
 * Ручные правки графика: дата → 'off' (удалить смену), 'day' или 'night' (добавить смену).
 * Некорректные даты и значения отбрасываются.
 */
export function normalizeScheduleOverrides(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const unique = new Map();
  for (const [key, val] of Object.entries(value)) {
    if (!SHIFT_OVERRIDE_VALUES.includes(val)) continue;
    const p = partsFromDateStr(key);
    if (p) unique.set(dateStrFromParts(p.year, p.month, p.day), val);
  }
  const result = {};
  for (const key of [...unique.keys()].sort().slice(0, MAX_OVERTIME_DATES)) {
    result[key] = unique.get(key);
  }
  return result;
}

export function normalizeSettings(settings) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const rateMode = ['salary', 'shift', 'hour'].includes(source.rateMode) ? source.rateMode : 'shift';
  const rate = Number(source.rate);
  const salary = Number(source.salary);
  const coeffRaw = Number(source.regionalCoefficient);
  const workDays = Math.round(Number(source.workDays));
  const restDays = Math.round(Number(source.restDays));
  const nightDaysRaw = source.nightDays === undefined ? 0 : Number(source.nightDays);
  const nightDays = Math.round(nightDaysRaw);
  const nightRestSource = source.nightRestDays === undefined ? restDays : source.nightRestDays;
  const nightRestDays = Math.round(Number(nightRestSource));
  const shiftDurationMin = Math.round(Number(source.shiftDurationMin));
  const fallbackTax = rateMode === 'salary';
  return {
    rateMode,
    salary: Number.isFinite(salary) ? Math.max(0, salary) : 0,
    regionalCoefficient: Number.isFinite(coeffRaw) ? clamp(coeffRaw, COEFF_MIN, COEFF_MAX) : 1,
    rate: Number.isFinite(rate) ? Math.max(0, rate) : 0,
    // Старые настройки «за смену / за час» не знали НДФЛ — сохраняем их суммы как есть.
    // В окладном режиме НДФЛ 13% вычитается по умолчанию, пока пользователь не отключит.
    taxEnabled: source.taxEnabled === undefined ? fallbackTax : Boolean(source.taxEnabled),
    workDays: Number.isFinite(workDays) ? clamp(workDays, 1, 31) : 2,
    restDays: Number.isFinite(restDays) ? clamp(restDays, 0, 30) : 2,
    nightDays: Number.isFinite(nightDays) ? clamp(nightDays, 0, 31) : 0,
    nightRestDays: Number.isFinite(nightRestDays) ? clamp(nightRestDays, 0, 30) : 2,
    shiftDurationMin: Number.isFinite(shiftDurationMin) ? clamp(shiftDurationMin, 1, 1440) : 720,
    shiftStart: parseTimeStr(source.shiftStart) ? source.shiftStart : '09:00',
    nightStart: parseTimeStr(source.nightStart) ? source.nightStart : '20:00',
    anchorDate: partsFromDateStr(source.anchorDate) ? source.anchorDate : localDateStr(new Date()),
    // Даты, вручную отмеченные как переработка (праздник/выходной): оплачиваются ×2 сверх оклада.
    overtimeDates: normalizeOvertimeDates(source.overtimeDates),
    // Ручные правки графика: удалённые и добавленные смены по конкретным датам.
    scheduleOverrides: normalizeScheduleOverrides(source.scheduleOverrides),
  };
}

export function validateSettings(settings) {
  if (!settings) return 'Настройки не заполнены';
  const mode = settings.rateMode === undefined ? 'shift' : settings.rateMode;
  if (!['salary', 'shift', 'hour'].includes(mode)) return 'Выберите тип оплаты';

  if (mode === 'salary') {
    if (!(Number(settings.salary) > 0)) return 'Укажите оклад больше нуля';
    if (!(Number(settings.salary) <= 100_000_000)) return 'Слишком большой оклад';
    const coeff = Number(settings.regionalCoefficient ?? 1);
    if (!Number.isFinite(coeff) || coeff < COEFF_MIN || coeff > COEFF_MAX) {
      return 'Районный коэффициент — от 1 до 5 (например, 1,3)';
    }
  } else {
    if (!(Number(settings.rate) > 0)) return 'Укажите ставку больше нуля';
    if (!(Number(settings.rate) <= 100_000_000)) return 'Слишком большая ставка';
  }

  if (!Number.isInteger(Number(settings.workDays)) || settings.workDays < 1 || settings.workDays > 31) {
    return 'Число дневных смен — от 1 до 31';
  }
  if (!Number.isInteger(Number(settings.restDays)) || settings.restDays < 0 || settings.restDays > 30) {
    return 'Число выходных — от 0 до 30';
  }

  const nightDays = settings.nightDays === undefined ? 0 : Number(settings.nightDays);
  if (!Number.isInteger(nightDays) || nightDays < 0 || nightDays > 31) {
    return 'Число ночных смен — от 0 до 31';
  }
  const nightRestSource = settings.nightRestDays === undefined ? Number(settings.restDays) : Number(settings.nightRestDays);
  if (!Number.isInteger(nightRestSource) || nightRestSource < 0 || nightRestSource > 30) {
    return 'Число выходных после ночных — от 0 до 30';
  }
  if (nightDays > 0 && !parseTimeStr(settings.nightStart ?? '20:00')) {
    return 'Укажите время начала ночной смены';
  }

  if (!Number.isInteger(Number(settings.shiftDurationMin)) || settings.shiftDurationMin < 1 || settings.shiftDurationMin > 1440) {
    return 'Длительность смены — от 1 минуты до 24 часов';
  }
  if (!parseTimeStr(settings.shiftStart)) return 'Укажите время начала смены';
  if (!partsFromDateStr(settings.anchorDate)) return 'Укажите дату начала графика';
  if (settings.overtimeDates !== undefined) {
    if (!Array.isArray(settings.overtimeDates)) return 'Некорректный список переработок';
    if (settings.overtimeDates.length > MAX_OVERTIME_DATES) return 'Слишком много отмеченных переработок';
    for (const item of settings.overtimeDates) {
      if (!partsFromDateStr(item)) return 'Некорректная дата переработки';
    }
  }
  if (settings.scheduleOverrides !== undefined) {
    const overrides = settings.scheduleOverrides;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      return 'Некорректный список правок графика';
    }
    const entries = Object.entries(overrides);
    if (entries.length > MAX_OVERTIME_DATES) return 'Слишком много правок графика';
    for (const [date, value] of entries) {
      if (!partsFromDateStr(date) || !SHIFT_OVERRIDE_VALUES.includes(value)) {
        return 'Некорректная правка графика';
      }
    }
  }
  return null;
}

function netFromGross(s, gross) {
  return s.taxEnabled ? gross * (1 - NDFL_RATE) : gross;
}

/** Сумма на руки из суммы до НДФЛ с учётом настроек. */
export function applyTax(settings, gross) {
  const s = normalizeSettings(settings);
  return netFromGross(s, gross);
}

/** Месячный оклад с районным коэффициентом (до НДФЛ и ночных). */
export function getMonthlyBaseGross(settings) {
  const s = normalizeSettings(settings);
  if (s.rateMode !== 'salary') return 0;
  return s.salary * s.regionalCoefficient;
}

/** Норма часов в месяце (monthIndex — с нуля). */
export function getMonthNormHours(year, monthIndex) {
  const row = WORK_HOURS_BY_YEAR[year];
  if (row) return row[monthIndex];
  const total = daysInMonth(year, monthIndex);
  let workdays = 0;
  for (let day = 1; day <= total; day += 1) {
    if (weekdayIndexMondayFirst(year, monthIndex + 1, day) < 5) workdays += 1;
  }
  return workdays * 8;
}

/** Часовая ставка оклада в конкретном месяце: оклад × коэффициент / норма часов. */
export function getMonthHourlyRate(settings, year, monthIndex) {
  const s = normalizeSettings(settings);
  if (s.rateMode !== 'salary') return 0;
  const norm = getMonthNormHours(year, monthIndex);
  return norm > 0 ? getMonthlyBaseGross(s) / norm : 0;
}

/** Сколько стоит один ночной час до НДФЛ: 40% часовой ставки месяца. */
export function getNightHourlyRate(settings, year, monthIndex) {
  return getMonthHourlyRate(settings, year, monthIndex) * NIGHT_RATE;
}

/**
 * Доплата за одну смену в праздник или переработку (до НДФЛ): ×2 за 11,25 ч
 * по часовой ставке месяца. Начисляется сверх оклада.
 */
export function getDoublePayExtraGross(settings, year, monthIndex) {
  const s = normalizeSettings(settings);
  if (s.rateMode !== 'salary') return 0;
  return getMonthHourlyRate(s, year, monthIndex) * CREDITED_SHIFT_HOURS * 2;
}

function buildCycle(s) {
  const cycle = [];
  for (let i = 0; i < s.workDays; i += 1) cycle.push('day');
  for (let i = 0; i < s.restDays; i += 1) cycle.push('rest');
  if (s.nightDays > 0) {
    for (let i = 0; i < s.nightDays; i += 1) cycle.push('night');
    for (let i = 0; i < s.nightRestDays; i += 1) cycle.push('rest');
  }
  return cycle;
}

function patternTypeAt(s, anchorDay, dayNumber) {
  const cycle = buildCycle(s);
  const offset = dayNumber - anchorDay;
  const index = ((offset % cycle.length) + cycle.length) % cycle.length;
  return cycle[index] === 'rest' ? null : cycle[index];
}

/**
 * Сколько смен по графику приходится на календарный месяц.
 * Считаются все дни месяца по фазе цикла от anchorDate, включая дни до даты старта:
 * иначе в первом неполном месяце (например, старт 31 декабря) месячный оклад
 * делился бы на одну смену и она стоила бы как весь оклад за месяц.
 */
export function countShiftsInMonth(settings, year, monthIndex) {
  const s = normalizeSettings(settings);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const total = daysInMonth(year, monthIndex);
  let count = 0;
  for (let day = 1; day <= total; day += 1) {
    const dayNumber = dayNumberFromParts(year, monthIndex + 1, day);
    if (monthShiftType(s, anchorDay, dayNumber)) count += 1;
  }
  return count;
}

/**
 * Сколько в месяце смен, между которыми делится оклад: все плановые и добавленные смены,
 * кроме праздничных и отмеченных переработкой — они оплачиваются только ×2 и не получают
 * окладную долю сверху. Дни до старта графика считаются обычными сменами фазы.
 * Может вернуть 0, если все смены месяца двойные.
 */
export function countBasePayShiftsInMonth(settings, year, monthIndex) {
  const s = normalizeSettings(settings);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const total = daysInMonth(year, monthIndex);
  let count = 0;
  for (let day = 1; day <= total; day += 1) {
    const dayNumber = dayNumberFromParts(year, monthIndex + 1, day);
    if (!monthShiftType(s, anchorDay, dayNumber)) continue;
    const beforeStart = dayNumber < anchorDay;
    const dateStr = dateStrFromParts(year, monthIndex + 1, day);
    const isDouble = !beforeStart && s.rateMode === 'salary' && (isHolidayDateStr(dateStr) || s.overtimeDates.includes(dateStr));
    if (!isDouble) count += 1;
  }
  return count;
}

/** Тип смены с учётом ручной правки (для дней после старта графика). */
function effectiveShiftType(s, anchorDay, dayNumber) {
  if (dayNumber < anchorDay) return null;
  const override = s.scheduleOverrides[dateStrFromDayNumber(dayNumber)];
  if (override === 'off') return null;
  if (override === 'day' || override === 'night') return override;
  return patternTypeAt(s, anchorDay, dayNumber);
}

/** Тип смены для расчёта оклада по месяцу: правки применяются только к дням после старта. */
function monthShiftType(s, anchorDay, dayNumber) {
  const override = dayNumber >= anchorDay ? s.scheduleOverrides[dateStrFromDayNumber(dayNumber)] : undefined;
  if (override === 'off') return null;
  if (override === 'day' || override === 'night') return override;
  return patternTypeAt(s, anchorDay, dayNumber);
}

/** Тип смены, начинающейся в указанный день, по циклу: 'day', 'night' или null. */
export function getShiftTypeOnDay(settings, dayNumber) {
  const s = normalizeSettings(settings);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  if (dayNumber < anchorDay) return null;
  return patternTypeAt(s, anchorDay, dayNumber);
}

function localAtDay(dayNumber, hours, minutes = 0) {
  const p = partsFromDayNumber(dayNumber);
  return new Date(p.year, p.month - 1, p.day, hours, minutes, 0, 0);
}

function splitNightSegmentByMonth(s, startMs, endMs) {
  const segments = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const date = new Date(cursor);
    const monthEnd = new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0).getTime();
    const pieceEnd = Math.min(endMs, monthEnd);
    const monthlyBase = getMonthlyBaseGross(s);
    const norm = getMonthNormHours(date.getFullYear(), date.getMonth());
    const ratePerMs = norm > 0 ? (monthlyBase / norm) * NIGHT_RATE / HOUR_MS : 0;
    segments.push({ startMs: cursor, endMs: pieceEnd, ratePerMs });
    cursor = pieceEnd;
  }
  return segments;
}

function nightOverlapWindows(fromMs, toMs) {
  const windows = [];
  if (toMs <= fromMs) return windows;
  const firstDay = localDayNumber(new Date(fromMs)) - 1;
  const lastDay = localDayNumber(new Date(toMs - 1));
  for (let day = firstDay; day <= lastDay; day += 1) {
    const windowStart = localAtDay(day, NIGHT_START_HOUR, 0).getTime();
    const windowEnd = localAtDay(day + 1, NIGHT_END_HOUR, 0).getTime();
    const a = Math.max(fromMs, windowStart);
    const b = Math.min(toMs, windowEnd);
    if (b > a) windows.push({ a, b });
  }
  return windows;
}

/** Сколько ночных часов (22:00–06:00 по местному времени) попадает в интервал [from, to). */
export function getNightHoursInInterval(from, to) {
  const windows = nightOverlapWindows(from.getTime(), to.getTime());
  return windows.reduce((sum, window) => sum + (window.b - window.a) / HOUR_MS, 0);
}

/**
 * Разбивка ночных часов интервала [from, to) на отрезки с ценой часа.
 * Ночное окно — с 22:00 до 06:00 по местному времени; на стыке месяцев
 * часовая ставка берётся по тому месяцу, в который попадает ночной час.
 */
export function getNightSegmentsForInterval(settings, from, to) {
  const s = normalizeSettings(settings);
  if (s.rateMode !== 'salary' || !(getMonthlyBaseGross(s) > 0)) return [];
  const windows = nightOverlapWindows(from.getTime(), to.getTime());
  const segments = [];
  for (const window of windows) {
    segments.push(...splitNightSegmentByMonth(s, window.a, window.b));
  }
  return segments;
}

/** Доплата за ночные часы за интервал [from, to), до НДФЛ. */
export function getNightPremiumGross(settings, from, to) {
  return getNightSegmentsForInterval(settings, from, to).reduce(
    (sum, segment) => sum + (segment.endMs - segment.startMs) * segment.ratePerMs,
    0
  );
}

function getShiftNightParts(s, start, end) {
  const nightHours = getNightHoursInInterval(start, end);
  if (s.rateMode !== 'salary') return { nightSegments: [], nightPayGross: 0, nightHours };
  const nightSegments = getNightSegmentsForInterval(s, start, end);
  const nightPayGross = nightSegments.reduce(
    (sum, segment) => sum + (segment.endMs - segment.startMs) * segment.ratePerMs,
    0
  );
  return { nightSegments, nightPayGross, nightHours };
}

/** Сколько на руки платят за одну полную смену (для оклада нужен номер дня). */
export function getShiftPay(settings, dayNumber = null) {
  const s = normalizeSettings(settings);
  if (s.rateMode === 'salary') {
    if (!Number.isInteger(dayNumber)) return 0;
    const shift = getShiftOnDay(s, dayNumber);
    return shift ? shift.pay : 0;
  }
  const gross = s.rateMode === 'hour' ? s.rate * (s.shiftDurationMin / 60) : s.rate;
  return netFromGross(s, gross);
}

/**
 * Смена, начинающаяся в указанный календарный день, или null (выходной / до старта).
 * pay — сумма на руки; grossPay — до НДФЛ; basePayGross — окладная часть;
 * nightPayGross — ночная доплата; extraPayGross — доплата ×2 за праздник или переработку.
 *
 * В окладном режиме праздник по ст. 112 ТК или отметка «переработка» дают оплату ×2
 * за 11,25 ч по часовой ставке месяца — без окладной доли сверху. Оклад делится только
 * между остальными (обычными) сменами месяца, поэтому за полный месяц его сумма
 * сохраняется. Ручные правки графика (scheduleOverrides) могут удалить плановую смену
 * или добавить дневную/ночную; добавленная обычная смена входит в число смен, между
 * которыми делится оклад.
 */
export function getShiftOnDay(settings, dayNumber) {
  const s = normalizeSettings(settings);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const type = effectiveShiftType(s, anchorDay, dayNumber);
  if (!type) return null;

  const dateStr = dateStrFromDayNumber(dayNumber);
  const override = s.scheduleOverrides[dateStr];
  const isManual = override === 'day' || override === 'night';
  const isNight = type === 'night';
  const isHoliday = s.rateMode === 'salary' && isHolidayDateStr(dateStr);
  const isOvertime = s.rateMode === 'salary' && s.overtimeDates.includes(dateStr);
  const doublePay = isHoliday || isOvertime;

  const start = localDateTime(dateStr, isNight ? s.nightStart : s.shiftStart);
  const end = new Date(start.getTime() + s.shiftDurationMin * MINUTE_MS);
  const night = getShiftNightParts(s, start, end);

  let basePayGross = 0;
  let monthShiftCount = 0;
  if (s.rateMode === 'salary') {
    const month = start.getMonth();
    const year = start.getFullYear();
    const regularCount = countBasePayShiftsInMonth(s, year, month);
    const allCount = countShiftsInMonth(s, year, month);
    // Праздничная/переработочная смена не получает окладную долю: она оплачивается только ×2.
    // Если в месяце вообще нет обычных смен, оклад распределяется между двойными, чтобы не потерять его.
    if (!doublePay) basePayGross = regularCount > 0 ? getMonthlyBaseGross(s) / regularCount : 0;
    else if (regularCount === 0) basePayGross = allCount > 0 ? getMonthlyBaseGross(s) / allCount : 0;
    monthShiftCount = regularCount > 0 ? regularCount : allCount;
  } else {
    basePayGross = s.rateMode === 'hour' ? s.rate * (s.shiftDurationMin / 60) : s.rate;
  }

  const extraPayGross = doublePay ? getDoublePayExtraGross(s, start.getFullYear(), start.getMonth()) : 0;
  const grossPay = basePayGross + night.nightPayGross + extraPayGross;
  const pay = netFromGross(s, grossPay);

  return {
    dayNumber,
    dateStr,
    type,
    isNight,
    isManual,
    isHoliday,
    isOvertime,
    doublePay,
    start,
    end,
    nightHours: night.nightHours,
    nightSegments: night.nightSegments,
    basePayGross,
    nightPayGross: night.nightPayGross,
    extraPayGross,
    grossPay,
    pay,
    netPay: pay,
    taxRate: s.taxEnabled ? NDFL_RATE : 0,
    monthShiftCount,
    anchorDay,
  };
}

/** Смена, которая идёт прямо сейчас (может начаться вчера и закончиться сегодня). */
export function getActiveShift(settings, now) {
  const todayNumber = localDayNumber(now);
  for (let offset = 0; offset >= -1; offset -= 1) {
    const shift = getShiftOnDay(settings, todayNumber + offset);
    if (shift && now >= shift.start && now < shift.end) return shift;
  }
  return null;
}

/** Ближайшая смена, которая начнётся после now. */
export function getNextShift(settings, now) {
  const s = normalizeSettings(settings);
  const todayNumber = localDayNumber(now);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const cycleLength = buildCycle(s).length;
  let day = Math.max(todayNumber, anchorDay);
  const lastDay = day + cycleLength + 1;
  while (day <= lastDay) {
    const shift = getShiftOnDay(s, day);
    if (shift && shift.start.getTime() > now.getTime()) return shift;
    day += 1;
  }
  return null;
}

/** Первая смена после указанного календарного дня (для подсказки «следующая смена»). */
export function getNextShiftAfterDay(settings, dayNumber) {
  const s = normalizeSettings(settings);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const cycleLength = buildCycle(s).length;
  let day = Math.max(dayNumber + 1, anchorDay);
  const lastDay = day + cycleLength + 1;

  while (day <= lastDay) {
    const shift = getShiftOnDay(s, day);
    if (shift) return shift;
    day += 1;
  }
  return null;
}

export function getShiftElapsedMs(shift, now) {
  return clamp(now.getTime() - shift.start.getTime(), 0, shift.end.getTime() - shift.start.getTime());
}

export function getShiftProgress(shift, now) {
  const total = shift.end.getTime() - shift.start.getTime();
  return total > 0 ? clamp(getShiftElapsedMs(shift, now) / total, 0, 1) : 0;
}

/**
 * Сколько уже начислено за конкретную смену к моменту now, до НДФЛ:
 * окладная часть и доплата ×2 — пропорционально прошедшему времени, ночные — по ночным часам.
 */
export function getEarnedPartsForShift(shift, now) {
  const startMs = shift.start.getTime();
  const endMs = shift.end.getTime();
  const total = endMs - startMs;
  const zero = { baseGross: 0, nightGross: 0, extraGross: 0, gross: 0, tax: 0, net: 0 };
  if (total <= 0) return zero;
  const nowMs = now.getTime();
  if (nowMs <= startMs) return zero;

  const limit = Math.min(nowMs, endMs);
  const elapsed = limit - startMs;
  const baseGross = shift.basePayGross * (elapsed / total);
  const extraGross = (shift.extraPayGross || 0) * (elapsed / total);
  let nightGross = 0;
  if (shift.nightSegments && shift.nightSegments.length) {
    for (const segment of shift.nightSegments) {
      const a = Math.max(startMs, segment.startMs);
      const b = Math.min(limit, segment.endMs);
      if (b > a) nightGross += (b - a) * segment.ratePerMs;
    }
  }
  const gross = baseGross + nightGross + extraGross;
  const taxRate = shift.taxRate || 0;
  const tax = gross * taxRate;
  return { baseGross, nightGross, extraGross, gross, tax, net: gross - tax };
}

/** Сколько уже начислено за конкретную смену к моменту now, до НДФЛ. */
export function getEarnedGrossForShift(shift, now) {
  return getEarnedPartsForShift(shift, now).gross;
}

/** Сколько уже начислено за конкретную смену к моменту now, на руки. */
export function getEarnedForShift(shift, now) {
  return getEarnedPartsForShift(shift, now).net;
}

/** Начислено до НДФЛ за интервал [from, to), но не позже now. */
export function getEarnedGrossInRange(settings, from, to, now) {
  const s = normalizeSettings(settings);
  const endLimit = Math.min(to.getTime(), now.getTime());
  const startLimit = from.getTime();
  if (endLimit <= startLimit) return 0;

  const firstDay = localDayNumber(from) - 1;
  const lastDay = localDayNumber(new Date(endLimit - 1));
  let total = 0;

  for (let day = firstDay; day <= lastDay; day += 1) {
    const shift = getShiftOnDay(s, day);
    if (!shift) continue;
    const shiftStart = shift.start.getTime();
    const shiftEnd = shift.end.getTime();
    const duration = shiftEnd - shiftStart;
    if (duration <= 0) continue;

    const overlapStart = Math.max(shiftStart, startLimit);
    const overlapEnd = Math.min(shiftEnd, endLimit);
    if (overlapEnd <= overlapStart) continue;

    const overlapRatio = (overlapEnd - overlapStart) / duration;
    total += shift.basePayGross * overlapRatio;
    total += (shift.extraPayGross || 0) * overlapRatio;
    if (shift.nightSegments && shift.nightSegments.length) {
      for (const segment of shift.nightSegments) {
        const a = Math.max(overlapStart, segment.startMs);
        const b = Math.min(overlapEnd, segment.endMs);
        if (b > a) total += (b - a) * segment.ratePerMs;
      }
    }
  }

  return total;
}

/** Начислено на руки за интервал [from, to), но не позже now. */
export function getEarnedInRange(settings, from, to, now) {
  const s = normalizeSettings(settings);
  return netFromGross(s, getEarnedGrossInRange(s, from, to, now));
}

export function getEarnedToday(settings, now) {
  const start = startOfLocalDay(now);
  const end = addLocalDays(start, 1);
  return getEarnedInRange(settings, start, end, now);
}

export function getMonthRange(year, monthIndex) {
  return {
    start: new Date(year, monthIndex, 1, 0, 0, 0, 0),
    end: new Date(year, monthIndex + 1, 1, 0, 0, 0, 0),
  };
}

/**
 * Итоги месяца.
 * earned — уже начислено на руки за календарный месяц (с учётом текущего момента).
 * planned — сколько всего выплатят на руки за смены, начинающиеся в этом месяце.
 * grossEarned / grossPlanned / taxEarned / taxPlanned — разбивка до и после НДФЛ.
 */
export function getMonthStats(settings, year, monthIndex, now) {
  const s = normalizeSettings(settings);
  const { start, end } = getMonthRange(year, monthIndex);
  const firstDay = dayNumberFromParts(year, monthIndex + 1, 1);
  const totalDays = daysInMonth(year, monthIndex);
  let planned = 0;
  let plannedGross = 0;
  let shiftCount = 0;
  let nightShiftCount = 0;
  let nightHours = 0;

  for (let day = 0; day < totalDays; day += 1) {
    const shift = getShiftOnDay(s, firstDay + day);
    if (shift) {
      planned += shift.pay;
      plannedGross += shift.grossPay;
      shiftCount += 1;
      if (shift.nightHours > 0) {
        nightShiftCount += 1;
        nightHours += shift.nightHours;
      }
    }
  }

  const grossEarned = getEarnedGrossInRange(s, start, end, now);
  const earned = netFromGross(s, grossEarned);

  return {
    earned,
    grossEarned,
    taxEarned: grossEarned - earned,
    planned,
    grossPlanned: plannedGross,
    taxPlanned: plannedGross - planned,
    shiftCount,
    nightShiftCount,
    nightHours,
    workDays: totalDays,
    monthStart: start,
    monthEnd: end,
  };
}

/** Состояние «сейчас»: идёт смена / выходной / перерыв / до старта / смена завершена. */
export function getNowState(settings, now) {
  const s = normalizeSettings(settings);
  const active = getActiveShift(s, now);
  const next = getNextShift(s, now);
  const todayNumber = localDayNumber(now);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const todayShift = getShiftOnDay(s, todayNumber);

  let state;
  if (active) state = 'active';
  else if (todayNumber < anchorDay) state = 'before';
  else if (todayShift && now.getTime() >= todayShift.end.getTime()) state = 'done';
  else if (todayShift) state = 'upcoming';
  else state = 'rest';

  return { active, next, todayShift, state, todayNumber, anchorDay };
}

/** Статус конкретной смены относительно now. */
export function getShiftStatus(shift, now) {
  if (now.getTime() < shift.start.getTime()) return 'future';
  if (now.getTime() >= shift.end.getTime()) return 'past';
  return 'active';
}

/** Расписание на count дней подряд, начиная с dayNumber. */
export function getScheduleDays(settings, startDayNumber, count) {
  const days = [];
  for (let index = 0; index < count; index += 1) {
    const dayNumber = startDayNumber + index;
    days.push({
      dayNumber,
      dateStr: dateStrFromDayNumber(dayNumber),
      shift: getShiftOnDay(settings, dayNumber),
    });
  }
  return days;
}
