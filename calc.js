/**
 * Расчёт смен, начислений и календаря.
 * Чистые функции без DOM: используются и в приложении, и в тестах.
 * Все границы смен строятся в локальном времени устройства.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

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

export function normalizeSettings(settings) {
  const rate = Number(settings.rate);
  const workDays = Math.round(Number(settings.workDays));
  const restDays = Math.round(Number(settings.restDays));
  const shiftDurationMin = Math.round(Number(settings.shiftDurationMin));
  const normalized = {
    rateMode: settings.rateMode === 'hour' ? 'hour' : 'shift',
    rate: Number.isFinite(rate) ? Math.max(0, rate) : 0,
    workDays: Number.isFinite(workDays) ? clamp(workDays, 1, 31) : 2,
    restDays: Number.isFinite(restDays) ? clamp(restDays, 0, 31) : 2,
    shiftDurationMin: Number.isFinite(shiftDurationMin) ? clamp(shiftDurationMin, 1, 1440) : 720,
    shiftStart: parseTimeStr(settings.shiftStart) ? settings.shiftStart : '09:00',
    anchorDate: partsFromDateStr(settings.anchorDate) ? settings.anchorDate : localDateStr(new Date()),
  };
  return normalized;
}

export function validateSettings(settings) {
  if (!settings) return 'Настройки не заполнены';
  if (!(Number(settings.rate) > 0)) return 'Укажите ставку больше нуля';
  if (!(Number(settings.rate) <= 100_000_000)) return 'Слишком большая ставка';
  if (!Number.isInteger(Number(settings.workDays)) || settings.workDays < 1 || settings.workDays > 31) {
    return 'Число рабочих дней — от 1 до 31';
  }
  if (!Number.isInteger(Number(settings.restDays)) || settings.restDays < 0 || settings.restDays > 30) {
    return 'Число выходных — от 0 до 30';
  }
  if (!Number.isInteger(Number(settings.shiftDurationMin)) || settings.shiftDurationMin < 1 || settings.shiftDurationMin > 1440) {
    return 'Длительность смены — от 1 минуты до 24 часов';
  }
  if (!parseTimeStr(settings.shiftStart)) return 'Укажите время начала смены';
  if (!partsFromDateStr(settings.anchorDate)) return 'Укажите дату начала графика';
  return null;
}

/** Сколько платят за одну полную смену. */
export function getShiftPay(settings) {
  const s = normalizeSettings(settings);
  return s.rateMode === 'hour' ? s.rate * (s.shiftDurationMin / 60) : s.rate;
}

/** Смена, начинающаяся в указанный календарный день, или null (выходной / до старта). */
export function getShiftOnDay(settings, dayNumber) {
  const s = normalizeSettings(settings);
  const anchorDay = dayNumberFromDateStr(s.anchorDate);
  const offset = dayNumber - anchorDay;
  if (offset < 0) return null;

  const cycleLength = s.workDays + s.restDays;
  if (offset % cycleLength >= s.workDays) return null;

  const dateStr = dateStrFromDayNumber(dayNumber);
  const start = localDateTime(dateStr, s.shiftStart);
  const end = new Date(start.getTime() + s.shiftDurationMin * MINUTE_MS);
  return {
    dayNumber,
    dateStr,
    start,
    end,
    pay: getShiftPay(s),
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
  const cycleLength = s.workDays + s.restDays;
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
  const cycleLength = s.workDays + s.restDays;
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

/** Сколько уже начислено за конкретную смену к моменту now. */
export function getEarnedForShift(shift, now) {
  const total = shift.end.getTime() - shift.start.getTime();
  if (total <= 0) return 0;
  return shift.pay * (getShiftElapsedMs(shift, now) / total);
}

/**
 * Начислено за интервал [from, to), но не позже now.
 * Нужно для сумм «сегодня» и «за месяц»: смена на стыке дней/месяцев делится по времени.
 */
export function getEarnedInRange(settings, from, to, now) {
  const endLimit = Math.min(to.getTime(), now.getTime());
  const startLimit = from.getTime();
  if (endLimit <= startLimit) return 0;

  const firstDay = localDayNumber(from) - 1;
  const lastDay = localDayNumber(new Date(to.getTime() - 1));
  let total = 0;

  for (let day = firstDay; day <= lastDay; day += 1) {
    const shift = getShiftOnDay(settings, day);
    if (!shift) continue;
    const shiftStart = shift.start.getTime();
    const shiftEnd = shift.end.getTime();
    const duration = shiftEnd - shiftStart;
    if (duration <= 0) continue;

    const overlapStart = Math.max(shiftStart, startLimit);
    const overlapEnd = Math.min(shiftEnd, endLimit);
    if (overlapEnd > overlapStart) {
      total += shift.pay * ((overlapEnd - overlapStart) / duration);
    }
  }

  return total;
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
 * earned — уже начислено за календарный месяц (с учётом текущего момента).
 * planned — сколько всего выплатят за смены, начинающиеся в этом месяце.
 * shiftCount — число смен, начинающихся в этом месяце.
 */
export function getMonthStats(settings, year, monthIndex, now) {
  const s = normalizeSettings(settings);
  const { start, end } = getMonthRange(year, monthIndex);
  const firstDay = dayNumberFromParts(year, monthIndex + 1, 1);
  const totalDays = daysInMonth(year, monthIndex);
  let planned = 0;
  let shiftCount = 0;

  for (let day = 0; day < totalDays; day += 1) {
    const shift = getShiftOnDay(s, firstDay + day);
    if (shift) {
      planned += shift.pay;
      shiftCount += 1;
    }
  }

  return {
    earned: getEarnedInRange(s, start, end, now),
    planned,
    shiftCount,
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
