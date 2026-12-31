import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getShiftOnDay,
  getActiveShift,
  getNextShift,
  getNextShiftAfterDay,
  getEarnedForShift,
  getEarnedInRange,
  getEarnedToday,
  getMonthStats,
  getNowState,
  getShiftPay,
  getShiftProgress,
  getShiftStatus,
  getScheduleDays,
  dayNumberFromDateStr,
  dateStrFromDayNumber,
  localDateStr,
  validateSettings,
  normalizeSettings,
  parseTimeStr,
  localDateTime,
} from '../calc.js';

const closeTo = (actual, expected, epsilon = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `ожидалось ${expected}, получено ${actual}`);
};

const baseShift = {
  rateMode: 'shift',
  rate: 6000,
  workDays: 2,
  restDays: 2,
  shiftDurationMin: 720,
  shiftStart: '20:00',
  anchorDate: '2026-12-31',
};

const local = (y, m, d, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s, 0);

test('оплата смены: за смену и за час', () => {
  assert.equal(getShiftPay(baseShift), 6000);
  assert.equal(getShiftPay({ ...baseShift, rateMode: 'hour', rate: 500, shiftDurationMin: 720 }), 6000);
  assert.equal(getShiftPay({ ...baseShift, rateMode: 'hour', rate: 500, shiftDurationMin: 750 }), 6250);
  closeTo(getShiftPay({ ...baseShift, rateMode: 'hour', rate: 333.33, shiftDurationMin: 485 }), 333.33 * 485 / 60);
});

test('цикл 2/2: два рабочих дня, два выходных', () => {
  const anchor = dayNumberFromDateStr('2026-12-31');
  assert.ok(getShiftOnDay(baseShift, anchor - 1) === null);
  assert.ok(getShiftOnDay(baseShift, anchor));
  assert.ok(getShiftOnDay(baseShift, anchor + 1));
  assert.equal(getShiftOnDay(baseShift, anchor + 2), null);
  assert.equal(getShiftOnDay(baseShift, anchor + 3), null);
  assert.ok(getShiftOnDay(baseShift, anchor + 4));
  assert.ok(getShiftOnDay(baseShift, anchor + 5));
  assert.equal(getShiftOnDay(baseShift, anchor + 6), null);
  assert.equal(dateStrFromDayNumber(anchor), '2026-12-31');
});

test('цикл 5/2: будни с понедельника по пятницу', () => {
  const settings = { ...baseShift, workDays: 5, restDays: 2, shiftStart: '09:00', shiftDurationMin: 480, anchorDate: '2027-01-04' };
  const anchor = dayNumberFromDateStr('2027-01-04');
  const schedule = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((offset) => Boolean(getShiftOnDay(settings, anchor + offset)));
  assert.deepEqual(schedule, [true, true, true, true, true, false, false, true, true]);
});

test('без выходных: смены каждый день', () => {
  const settings = { ...baseShift, workDays: 1, restDays: 0, shiftStart: '09:00', shiftDurationMin: 480 };
  const anchor = dayNumberFromDateStr(settings.anchorDate);
  for (let offset = 0; offset < 10; offset += 1) {
    assert.ok(getShiftOnDay(settings, anchor + offset), `смена №${offset}`);
  }
});

test('ночная смена: в 02:00 ещё идёт смена, начавшаяся вчера', () => {
  const now = local(2027, 1, 1, 2, 0);
  const active = getActiveShift(baseShift, now);
  assert.ok(active);
  assert.equal(localDateStr(active.start), '2026-12-31');
  assert.equal(active.start.getHours(), 20);
  assert.equal(active.end.getHours(), 8);
  assert.equal(localDateStr(active.end), '2027-01-01');
  closeTo(getEarnedForShift(active, now), 3000);
  closeTo(getShiftProgress(active, now), 0.5);
  assert.equal(getShiftStatus(active, now), 'active');
});

test('ночная смена: ровно в момент окончания уже не активна', () => {
  const end = local(2027, 1, 1, 8, 0);
  assert.equal(getActiveShift(baseShift, end), null);
  const justBefore = new Date(end.getTime() - 1);
  const active = getActiveShift(baseShift, justBefore);
  assert.ok(active);
  closeTo(getEarnedForShift(active, justBefore), 6000 - 6000 * (1 / 43_200_000));
});

test('второй рабочий день подряд: днём активна вчерашняя смена, вечером — сегодняшняя', () => {
  const morning = local(2027, 1, 1, 2, 0);
  const morningShift = getActiveShift(baseShift, morning);
  assert.equal(localDateStr(morningShift.start), '2026-12-31');

  const evening = local(2027, 1, 1, 21, 0);
  const eveningShift = getActiveShift(baseShift, evening);
  assert.equal(localDateStr(eveningShift.start), '2027-01-01');
  assert.equal(eveningShift.start.getHours(), 20);

  // 2 января по графику уже выходной, но смена 1 января идёт до 08:00.
  const restMorning = local(2027, 1, 2, 2, 0);
  assert.equal(localDateStr(getActiveShift(baseShift, restMorning).start), '2027-01-01');
  assert.equal(getActiveShift(baseShift, local(2027, 1, 2, 9, 0)), null);
});

test('выходной: после окончания ночной смены начислений нет, статус «выходной»', () => {
  const morning = local(2027, 1, 3, 9, 0);
  const active = getActiveShift(baseShift, morning);
  assert.equal(active, null);
  const state = getNowState(baseShift, morning);
  assert.equal(state.state, 'rest');
  assert.equal(state.next.start.getDate(), 4);
  assert.equal(state.next.start.getHours(), 20);
});

test('раннее утро первого выходного: ночная смена ещё идёт и деньги капают', () => {
  const now = local(2027, 1, 2, 2, 0);
  const state = getNowState(baseShift, now);
  assert.equal(state.state, 'active');
  assert.equal(localDateStr(state.active.start), '2027-01-01');
  closeTo(getEarnedForShift(state.active, now), 3000);
  // За календарные сутки 2 января начислено 2 часа ночной смены.
  closeTo(getEarnedToday(baseShift, now), 1000);
});

test('следующая смена: до старта, во время смены, в выходной', () => {
  const beforeAnchor = local(2026, 12, 30, 12, 0);
  assert.equal(localDateStr(getNextShift(baseShift, beforeAnchor).start), '2026-12-31');

  const duringActive = local(2026, 12, 31, 22, 0);
  assert.equal(localDateStr(getNextShift(baseShift, duringActive).start), '2027-01-01');

  const duringOvernight = local(2027, 1, 1, 2, 0);
  const next = getNextShift(baseShift, duringOvernight);
  assert.equal(localDateStr(next.start), '2027-01-01');
  assert.equal(next.start.getHours(), 20);

  const restDay = local(2027, 1, 3, 12, 0);
  assert.equal(localDateStr(getNextShift(baseShift, restDay).start), '2027-01-04');
});

test('подсказка после выходного дня', () => {
  const restDay = dayNumberFromDateStr('2027-01-03');
  const next = getNextShiftAfterDay(baseShift, restDay);
  assert.equal(localDateStr(next.start), '2027-01-04');
  const dayBeforeAnchor = dayNumberFromDateStr('2026-12-28');
  assert.equal(localDateStr(getNextShiftAfterDay(baseShift, dayBeforeAnchor).start), '2026-12-31');
});

test('сутки через трое: смена 24 часа', () => {
  const settings = { rateMode: 'hour', rate: 400, workDays: 1, restDays: 3, shiftDurationMin: 1440, shiftStart: '09:00', anchorDate: '2027-02-01' };
  const startedAt = local(2027, 2, 1, 9, 0);
  const active = getActiveShift(settings, startedAt);
  assert.ok(active);
  assert.equal(active.start.getTime(), startedAt.getTime());
  closeTo(active.pay, 9600);

  const nextMorning = local(2027, 2, 2, 8, 30);
  const stillActive = getActiveShift(settings, nextMorning);
  assert.equal(stillActive.start.getTime(), startedAt.getTime());
  closeTo(getEarnedForShift(stillActive, nextMorning), 9600 * (23.5 / 24));

  const afterEnd = local(2027, 2, 2, 9, 0);
  assert.equal(getActiveShift(settings, afterEnd), null);
  assert.equal(getNowState(settings, afterEnd).state, 'rest');
  assert.equal(localDateStr(getNextShift(settings, afterEnd).start), '2027-02-05');
});

test('подряд идущие суточные смены: на стыке начинается новая смена', () => {
  const settings = { rateMode: 'shift', rate: 9600, workDays: 2, restDays: 0, shiftDurationMin: 1440, shiftStart: '09:00', anchorDate: '2027-02-01' };
  const boundary = local(2027, 2, 2, 9, 0);
  const active = getActiveShift(settings, boundary);
  assert.equal(active.start.getTime(), boundary.getTime());
  closeTo(getEarnedForShift(active, boundary), 0);
  closeTo(getEarnedInRange(settings, local(2027, 2, 1, 0, 0), local(2027, 2, 2, 9, 0), local(2027, 2, 2, 12, 0)), 9600);
});

test('суммы за сегодня и месяц на стыке месяцев (ночная смена)', () => {
  const settings = { ...baseShift, rate: 6000 };
  const dec31_23 = local(2026, 12, 31, 23, 0);
  closeTo(getEarnedToday(settings, dec31_23), 1500);
  closeTo(getMonthStats(settings, 2026, 11, dec31_23).earned, 1500);
  closeTo(getMonthStats(settings, 2027, 0, dec31_23).earned, 0);

  const jan1_02 = local(2027, 1, 1, 2, 0);
  closeTo(getEarnedForShift(getActiveShift(settings, jan1_02), jan1_02), 3000);
  closeTo(getEarnedToday(settings, jan1_02), 1000);
  closeTo(getMonthStats(settings, 2026, 11, jan1_02).earned, 2000);
  closeTo(getMonthStats(settings, 2027, 0, jan1_02).earned, 1000);

  // Смена 1 января (20:00–08:00) завершилась 2 января в 08:00.
  const jan2_09 = local(2027, 1, 2, 9, 0);
  closeTo(getEarnedToday(settings, jan2_09), 4000);
  // В январе: 8 часов хвоста декабрьской смены (4000) + смена 1 января полностью (6000).
  closeTo(getMonthStats(settings, 2027, 0, jan2_09).earned, 10_000);
});

test('план и количество смен в месяце не учитывают будущие начисления в earned', () => {
  const settings = { ...baseShift, rateMode: 'shift', rate: 5000, workDays: 5, restDays: 2, shiftStart: '09:00', shiftDurationMin: 480, anchorDate: '2027-01-04' };
  const jan15 = local(2027, 1, 15, 12, 0);
  const stats = getMonthStats(settings, 2027, 0, jan15);
  // Январь 2027: 4–8, 11–15, 18–22, 25–29 = 20 смен.
  assert.equal(stats.shiftCount, 20);
  closeTo(stats.planned, 100_000);
  // К 15 января 12:00 завершены смены 4–8 и 11–14 (9 смен), смена 15-го отработана на 3/8.
  closeTo(stats.earned, 9 * 5000 + 5000 * (3 / 8));
});

test('до старта графика нет ни смен, ни начислений', () => {
  const settings = { ...baseShift, anchorDate: '2027-03-10' };
  const now = local(2027, 3, 1, 12, 0);
  assert.equal(getActiveShift(settings, now), null);
  assert.equal(getNowState(settings, now).state, 'before');
  closeTo(getEarnedToday(settings, now), 0);
  const stats = getMonthStats(settings, 2027, 2, now);
  assert.ok(stats.planned > 0);
  closeTo(stats.earned, 0);
  assert.equal(getMonthStats(settings, 2027, 1, now).shiftCount, 0);
});

test('расписание на 7 дней возвращает смены и выходные подряд', () => {
  const start = dayNumberFromDateStr('2026-12-31');
  const days = getScheduleDays(baseShift, start, 7);
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((day) => Boolean(day.shift)), [true, true, false, false, true, true, false]);
  assert.equal(days[0].dateStr, '2026-12-31');
  assert.equal(days[6].dateStr, '2027-01-06');
});

test('валидация и нормализация настроек', () => {
  assert.equal(validateSettings(baseShift), null);
  assert.ok(validateSettings({ ...baseShift, rate: 0 }));
  assert.ok(validateSettings({ ...baseShift, rate: -10 }));
  assert.ok(validateSettings({ ...baseShift, anchorDate: '2027-02-30' }));
  assert.ok(validateSettings({ ...baseShift, shiftStart: '25:00' }));
  assert.ok(validateSettings({ ...baseShift, shiftDurationMin: 0 }));
  assert.ok(validateSettings({ ...baseShift, workDays: 0 }));
  const normalized = normalizeSettings({ ...baseShift, shiftStart: 'bad', restDays: 99, rate: 'abc' });
  assert.equal(normalized.shiftStart, '09:00');
  assert.equal(normalized.restDays, 31);
  assert.equal(normalized.rate, 0);
});

test('вспомогательные функции дат и времени', () => {
  assert.deepEqual(parseTimeStr('09:05'), { hours: 9, minutes: 5, totalMinutes: 545 });
  assert.equal(parseTimeStr('9:05'), null);
  assert.equal(parseTimeStr('24:00'), null);
  assert.equal(dateStrFromDayNumber(dayNumberFromDateStr('2028-02-29')), '2028-02-29');
  assert.equal(localDateTime('2027-01-04', '09:30').getMinutes(), 30);
  assert.equal(localDateStr(local(2027, 1, 5, 0, 30)), '2027-01-05');
});
