import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getShiftOnDay,
  getActiveShift,
  getNextShift,
  getNextShiftAfterDay,
  getEarnedForShift,
  getEarnedGrossForShift,
  getEarnedPartsForShift,
  getEarnedInRange,
  getEarnedToday,
  getMonthStats,
  getNowState,
  getShiftPay,
  getShiftProgress,
  getShiftStatus,
  getScheduleDays,
  getShiftTypeOnDay,
  countShiftsInMonth,
  getMonthNormHours,
  getMonthHourlyRate,
  getNightHourlyRate,
  getNightPremiumGross,
  getNightHoursInInterval,
  getDoublePayExtraGross,
  countBasePayShiftsInMonth,
  isHolidayDateStr,
  isHolidayDayNumber,
  normalizeOvertimeDates,
  normalizeScheduleOverrides,
  getMonthlyBaseGross,
  applyTax,
  dayNumberFromDateStr,
  dateStrFromDayNumber,
  localDateStr,
  validateSettings,
  normalizeSettings,
  parseTimeStr,
  localDateTime,
  NDFL_RATE,
  NIGHT_RATE,
  CREDITED_SHIFT_HOURS,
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

const baseSalary = {
  rateMode: 'salary',
  salary: 150_900,
  regionalCoefficient: 1,
  taxEnabled: true,
  workDays: 2,
  restDays: 2,
  shiftDurationMin: 720,
  shiftStart: '08:00',
  nightDays: 0,
  nightStart: '20:00',
  nightRestDays: 2,
  anchorDate: '2026-10-01',
};

const nightSalary = {
  ...baseSalary,
  nightDays: 2,
  nightRestDays: 2,
  anchorDate: '2026-10-01',
};

const local = (y, m, d, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s, 0);

test('оплата смены: за смену и за час', () => {
  assert.equal(getShiftPay(baseShift), 6000);
  assert.equal(getShiftPay({ ...baseShift, rateMode: 'hour', rate: 500, shiftDurationMin: 720 }), 6000);
  assert.equal(getShiftPay({ ...baseShift, rateMode: 'hour', rate: 500, shiftDurationMin: 750 }), 6250);
  closeTo(getShiftPay({ ...baseShift, rateMode: 'hour', rate: 333.33, shiftDurationMin: 485 }), 333.33 * 485 / 60);
});

test('НДФЛ 13%: включается флагом, старые настройки не меняются', () => {
  const shiftTax = { ...baseShift, taxEnabled: true };
  closeTo(getShiftPay(shiftTax), 6000 * (1 - NDFL_RATE));
  closeTo(getShiftPay(shiftTax), 5220);
  const hourTax = { ...shiftTax, rateMode: 'hour', rate: 500 };
  closeTo(getShiftPay(hourTax), 5220);
  // Без флага старые настройки «за смену/за час» считаются как раньше — без вычета.
  assert.equal(normalizeSettings(baseShift).taxEnabled, false);
  assert.equal(getShiftPay(baseShift), 6000);
  // Окладный режим по умолчанию вычитает НДФЛ.
  assert.equal(normalizeSettings(baseSalary).taxEnabled, true);
  assert.equal(normalizeSettings({ ...baseSalary, taxEnabled: false }).taxEnabled, false);
  closeTo(applyTax(shiftTax, 6000), 5220);
  closeTo(applyTax({ ...shiftTax, taxEnabled: false }, 6000), 6000);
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

test('цикл 2/2/2/2: 2 дневные, 2 выходных, 2 ночные, 2 выходных', () => {
  const anchor = dayNumberFromDateStr('2026-12-31');
  const pattern = { ...nightSalary, anchorDate: '2026-12-31' };
  const types = Array.from({ length: 8 }, (_, offset) => getShiftTypeOnDay(pattern, anchor + offset));
  assert.deepEqual(types, ['day', 'day', null, null, 'night', 'night', null, null]);

  const dayShift = getShiftOnDay(pattern, anchor);
  assert.equal(dayShift.isNight, false);
  assert.equal(dayShift.start.getHours(), 8);
  assert.equal(dayShift.nightHours, 0);
  assert.equal(dayShift.nightPayGross, 0);

  // Ночная смена 12 января 2027 (не праздник): 20:00–08:00, 8 ночных часов.
  const nightShift = getShiftOnDay(pattern, anchor + 12);
  assert.equal(nightShift.isNight, true);
  assert.equal(localDateStr(nightShift.start), '2027-01-12');
  assert.equal(nightShift.start.getHours(), 20);
  assert.equal(nightShift.end.getHours(), 8);
  assert.equal(localDateStr(nightShift.end), '2027-01-13');
  closeTo(nightShift.nightHours, 8);
  assert.equal(nightShift.isHoliday, false);
  assert.equal(nightShift.doublePay, false);
  assert.equal(nightShift.extraPayGross, 0);

  // Ночная доплата: 40% часовой ставки января 2027 (15 рабочих дней = 120 ч).
  const hourlyJan = 150_900 / 120;
  closeTo(nightShift.nightPayGross, 8 * hourlyJan * NIGHT_RATE);
  closeTo(nightShift.nightPayGross, 8 * getNightHourlyRate(pattern, 2027, 0));
  // В январе 2027 по графику 15 смен, из них 4 праздничных (1, 4, 5, 8 января).
  // Оклад делится только между 11 обычными сменами; праздничные получают лишь ×2.
  assert.equal(countShiftsInMonth(pattern, 2027, 0), 15);
  assert.equal(countBasePayShiftsInMonth(pattern, 2027, 0), 11);
  closeTo(nightShift.basePayGross, 150_900 / 11);
  closeTo(nightShift.grossPay, 150_900 / 11 + 8 * hourlyJan * NIGHT_RATE);
  closeTo(nightShift.pay, nightShift.grossPay * (1 - NDFL_RATE));
  assert.equal(nightShift.monthShiftCount, 11);

  // Праздничная ночная смена 4 января: только ×2 и ночная доплата, без окладной доли сверху.
  const holidayNight = getShiftOnDay(pattern, dayNumberFromDateStr('2027-01-04'));
  assert.equal(holidayNight.isNight, true);
  assert.equal(holidayNight.isHoliday, true);
  assert.equal(holidayNight.doublePay, true);
  assert.equal(holidayNight.basePayGross, 0);
  closeTo(holidayNight.nightPayGross, 8 * hourlyJan * NIGHT_RATE);
  closeTo(holidayNight.extraPayGross, 2 * CREDITED_SHIFT_HOURS * hourlyJan);
  closeTo(holidayNight.grossPay, 8 * hourlyJan * NIGHT_RATE + 2 * CREDITED_SHIFT_HOURS * hourlyJan);
  closeTo(holidayNight.pay, holidayNight.grossPay * (1 - NDFL_RATE));

  // 2/2 без ночных смен остаётся прежним циклом.
  const plainPattern = { ...baseSalary, anchorDate: '2026-12-31' };
  assert.deepEqual(
    Array.from({ length: 6 }, (_, offset) => getShiftTypeOnDay(plainPattern, anchor + offset)),
    ['day', 'day', null, null, 'day', 'day']
  );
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

test('следующая смена в цикле с ночными: дневные и ночные в правильном порядке', () => {
  const beforeStart = local(2026, 9, 30, 12, 0);
  assert.equal(localDateStr(getNextShift(nightSalary, beforeStart).start), '2026-10-01');
  assert.equal(getNextShift(nightSalary, beforeStart).type, 'day');

  // 2 октября 2026, 21:00: дневные смены 1–2 октября уже прошли, следующая — ночная 5 октября в 20:00.
  const evening = local(2026, 10, 2, 21, 0);
  const next = getNextShift(nightSalary, evening);
  assert.equal(localDateStr(next.start), '2026-10-05');
  assert.equal(next.start.getHours(), 20);
  assert.equal(next.type, 'night');

  // 5 октября 2026, 02:00: идёт дневная смена 4 октября? Нет: 4 октября — выходной, активной смены нет.
  assert.equal(getActiveShift(nightSalary, local(2026, 10, 5, 2, 0)), null);
  // 5 октября 2026, 23:00: идёт ночная смена.
  const active = getActiveShift(nightSalary, local(2026, 10, 5, 23, 0));
  assert.ok(active);
  assert.equal(active.type, 'night');
  assert.equal(active.isNight, true);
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

/* ---------------------------- Оклад, коэффициент, ночные ---------------------------- */

test('норма часов по производственному календарю', () => {
  assert.equal(getMonthNormHours(2026, 9), 176); // октябрь 2026: 22 рабочих дня
  assert.equal(getMonthNormHours(2026, 6), 184); // июль 2026: 23 рабочих дня
  assert.equal(getMonthNormHours(2026, 0), 120); // январь 2026: 15 рабочих дней
  assert.equal(getMonthNormHours(2026, 1), 152); // февраль 2026: 19 рабочих дней
  assert.equal(getMonthNormHours(2026, 3), 175); // апрель 2026: 22 рабочих дня, 1 сокращённый
  assert.equal(getMonthNormHours(2026, 5), 167); // июнь 2026: 21 рабочий день, 1 сокращённый
  assert.equal(getMonthNormHours(2026, 10), 159); // ноябрь 2026: 20 рабочих дней, 1 сокращённый
  assert.equal(getMonthNormHours(2027, 0), 120); // январь 2027: 15 рабочих дней
  assert.equal(getMonthNormHours(2027, 1), 151); // февраль 2027: 19 рабочих дней, 1 сокращённый
  assert.equal(getMonthNormHours(2027, 4), 152); // май 2027: 19 рабочих дней
  assert.equal(getMonthNormHours(2027, 11), 176); // декабрь 2027: 22 рабочих дня
  assert.equal(getMonthNormHours(2025, 2), 167); // март 2025: 21 рабочий день, 1 сокращённый
  assert.equal(getMonthNormHours(2030, 0), 184); // вне таблицы: будни января 2030 (23) × 8
});

test('расчётные листы: ночная доплата 40% часовой ставки', () => {
  // Октябрь 2026: 60 ночных часов → 20 577 ₽; норма 176 ч.
  closeTo(getMonthHourlyRate(baseSalary, 2026, 9), 150_900 / 176);
  closeTo(getNightHourlyRate(baseSalary, 2026, 9), (150_900 / 176) * 0.4);
  closeTo(getNightHourlyRate(baseSalary, 2026, 9) * 60, 20_577.272_727, 0.001);
  assert.equal(Math.round(getNightHourlyRate(baseSalary, 2026, 9) * 60), 20_577);

  // Июль 2026: 66 ночных часов → 21 651 ₽; норма 184 ч.
  closeTo(getMonthHourlyRate(baseSalary, 2026, 6), 150_900 / 184);
  closeTo(getNightHourlyRate(baseSalary, 2026, 6) * 66, 21_650.869_565, 0.001);
  assert.equal(Math.round(getNightHourlyRate(baseSalary, 2026, 6) * 66), 21_651);

  // НДФЛ 13% от начисленного — как в расчётных листах (165 968 ₽ и 166 341 ₽).
  closeTo(applyTax(baseSalary, 190_768), 190_768 * 0.87);
  assert.equal(Math.round(applyTax(baseSalary, 190_768)), 165_968);
  closeTo(applyTax(baseSalary, 191_197), 191_197 * 0.87);
  assert.equal(Math.round(applyTax(baseSalary, 191_197)), 166_341);
});

test('праздничные дни по ст. 112 ТК РФ: только фиксированные даты, без переносов', () => {
  const holidays = [
    '2026-01-01', '2026-01-07', '2026-01-08', '2026-02-23', '2026-03-08', '2026-05-01',
    '2026-05-09', '2026-06-12', '2026-11-04', '2027-01-01', '2027-01-08', '2027-02-23',
    '2027-03-08', '2027-05-01', '2027-05-09', '2027-06-12', '2027-11-04',
  ];
  for (const date of holidays) assert.equal(isHolidayDateStr(date), true, date);
  // Перенесённые выходные и предпраздничные дни праздниками по ст. 112 не являются.
  const notHolidays = [
    '2026-01-09', '2026-02-22', '2026-03-09', '2026-05-10', '2026-06-11', '2026-11-03',
    '2027-01-09', '2027-02-22', '2027-05-03', '2027-05-10', '2027-06-14', '2027-11-05', '2027-12-31',
  ];
  for (const date of notHolidays) assert.equal(isHolidayDateStr(date), false, date);
  assert.equal(isHolidayDayNumber(dayNumberFromDateStr('2027-01-01')), true);
  assert.equal(isHolidayDayNumber(dayNumberFromDateStr('2027-01-09')), false);
  assert.equal(isHolidayDateStr('2027-02-30'), false);
  assert.equal(isHolidayDateStr('bad'), false);
});

test('праздник по ТК: смена оплачивается ×2 за 11,25 ч без оклада сверху', () => {
  const settings = { ...baseSalary, anchorDate: '2026-06-12', shiftStart: '08:00', workDays: 2, restDays: 2 };
  // Июнь 2026: норма 167 ч, по фазе цикла 2/2 в месяце 15 смен, из них 1 праздничная (12 июня).
  // Оклад делится только между 14 обычными сменами; праздничная получает лишь ×2.
  assert.equal(countShiftsInMonth(settings, 2026, 5), 15);
  assert.equal(countBasePayShiftsInMonth(settings, 2026, 5), 14);
  const base = 150_900 / 14;
  const extra = 2 * CREDITED_SHIFT_HOURS * (150_900 / 167);
  const holiday = getShiftOnDay(settings, dayNumberFromDateStr('2026-06-12'));
  assert.equal(holiday.isHoliday, true);
  assert.equal(holiday.doublePay, true);
  assert.equal(holiday.isOvertime, false);
  assert.equal(holiday.isManual, false);
  assert.equal(holiday.basePayGross, 0);
  closeTo(holiday.extraPayGross, extra);
  closeTo(holiday.extraPayGross, 20_330.838_323, 0.001);
  closeTo(holiday.grossPay, extra);
  closeTo(holiday.pay, extra * 0.87);
  closeTo(getDoublePayExtraGross(settings, 2026, 5), holiday.extraPayGross);

  // Соседняя обычная смена 13 июня получает долю оклада, но без праздничной доплаты.
  const usual = getShiftOnDay(settings, dayNumberFromDateStr('2026-06-13'));
  assert.equal(usual.isHoliday, false);
  assert.equal(usual.extraPayGross, 0);
  closeTo(usual.basePayGross, base);
  closeTo(usual.pay, base * 0.87);

  // Праздник в выходной по графику сам по себе смену не создаёт.
  const restOnHoliday = getShiftOnDay({ ...settings, anchorDate: '2026-06-10' }, dayNumberFromDateStr('2026-06-12'));
  assert.equal(restOnHoliday, null);

  // В режимах «За смену» и «За час» праздничная доплата не применяется.
  const shiftMode = getShiftOnDay(
    { ...baseShift, anchorDate: '2026-06-12', shiftStart: '08:00', workDays: 2, restDays: 2 },
    dayNumberFromDateStr('2026-06-12')
  );
  assert.equal(shiftMode.isHoliday, false);
  assert.equal(shiftMode.extraPayGross, 0);
  assert.equal(shiftMode.pay, 6000);
  const hourMode = getShiftOnDay(
    { ...baseShift, rateMode: 'hour', rate: 500, anchorDate: '2026-06-12', shiftStart: '08:00', workDays: 2, restDays: 2 },
    dayNumberFromDateStr('2026-06-12')
  );
  assert.equal(hourMode.extraPayGross, 0);
  assert.equal(hourMode.pay, 6000);

  // Праздничная доплата входит в «сегодня» и «за месяц» и растёт пропорционально времени смены.
  const mid = local(2026, 6, 12, 14, 0);
  const parts = getEarnedPartsForShift(holiday, mid);
  assert.equal(parts.baseGross, 0);
  closeTo(parts.extraGross, extra / 2);
  closeTo(parts.gross, extra / 2);
  closeTo(parts.net, (extra / 2) * 0.87);
  closeTo(getEarnedForShift(holiday, mid), (extra / 2) * 0.87);
  closeTo(getEarnedToday(settings, mid), (extra / 2) * 0.87);
  // В июне после старта 12-го числа 10 смен: 9 обычных (по 1/14 оклада) и праздничная 12 июня.
  const stats = getMonthStats(settings, 2026, 5, mid);
  closeTo(stats.earned, (extra / 2) * 0.87);
  closeTo(stats.grossPlanned, base * 9 + extra);
  closeTo(stats.grossEarned, extra / 2);
  assert.equal(stats.shiftCount, 10);
});

test('переработка ×2 и ручные правки графика: удаление, добавление, возврат', () => {
  const base = { ...baseSalary, anchorDate: '2026-12-31', shiftStart: '07:00', workDays: 2, restDays: 2 };
  const mark = (dates, extra = {}) => ({ ...base, overtimeDates: dates, ...extra });
  const janExtra = 2 * 11.25 * (150_900 / 120); // норма января 2027 — 120 ч
  closeTo(janExtra, 28_293.75);
  const decExtra = 2 * 11.25 * (150_900 / 176); // норма декабря 2026 — 176 ч
  closeTo(decExtra, 19_291.193_182, 0.001);
  assert.equal(Math.round(decExtra), 19_291); // как в расчётном листе за октябрь

  // 31 декабря 2026 — плановая дневная смена; отмечаем её переработкой.
  // Праздничная/переработочная смена получает только ×2, без окладной доли сверху.
  const dec31 = getShiftOnDay(mark(['2026-12-31']), dayNumberFromDateStr('2026-12-31'));
  assert.equal(dec31.isOvertime, true);
  assert.equal(dec31.doublePay, true);
  assert.equal(dec31.isHoliday, false);
  const decBase = 150_900 / 15; // доля обычной смены в декабре, когда она не отмечена
  closeTo(decBase, 10_060);
  assert.equal(dec31.basePayGross, 0);
  closeTo(dec31.extraPayGross, decExtra);
  closeTo(dec31.grossPay, decExtra);
  closeTo(dec31.pay, decExtra * 0.87);

  // Без отметки та же смена считается обычной и получает 1/15 оклада.
  const plain = getShiftOnDay(base, dayNumberFromDateStr('2026-12-31'));
  assert.equal(plain.isOvertime, false);
  assert.equal(plain.extraPayGross, 0);
  closeTo(plain.basePayGross, decBase);
  closeTo(plain.pay, decBase * 0.87);

  // Добавляем смену в выходной 10 января 2027 (воскресенье, не праздник): в январе становится 16 смен.
  const restDay = dayNumberFromDateStr('2027-01-10');
  const addedSettings = { ...base, scheduleOverrides: { '2027-01-10': 'day' } };
  const added = getShiftOnDay(addedSettings, restDay);
  assert.ok(added);
  assert.equal(added.type, 'day');
  assert.equal(added.isNight, false);
  assert.equal(added.isHoliday, false);
  assert.equal(added.isManual, true);
  assert.equal(added.start.getHours(), 7);
  assert.equal(added.end.getHours(), 19);
  assert.equal(countShiftsInMonth(addedSettings, 2027, 0), 16);
  // Из 16 смен января 4 праздничные, значит оклад делится на 12 обычных смен.
  assert.equal(countBasePayShiftsInMonth(addedSettings, 2027, 0), 12);
  const janBase = 150_900 / 12;
  closeTo(added.basePayGross, janBase);
  closeTo(added.pay, janBase * 0.87);
  // В обычном январе 15 смен, из них 4 праздничных; оклад делится на 11 обычных.
  assert.equal(countShiftsInMonth(base, 2027, 0), 15);
  assert.equal(countBasePayShiftsInMonth(base, 2027, 0), 11);
  assert.equal(getShiftOnDay(base, restDay), null);

  // Добавленную смену можно отметить переработкой: тогда она получает только ×2,
  // а оклад делится на 11 оставшихся обычных смен.
  const addedOvertimeSettings = { ...addedSettings, overtimeDates: ['2027-01-10'] };
  assert.equal(countBasePayShiftsInMonth(addedOvertimeSettings, 2027, 0), 11);
  const addedOvertime = getShiftOnDay(addedOvertimeSettings, restDay);
  assert.equal(addedOvertime.isOvertime, true);
  assert.equal(addedOvertime.basePayGross, 0);
  assert.equal(addedOvertime.extraPayGross, janExtra);
  closeTo(addedOvertime.grossPay, janExtra);
  closeTo(addedOvertime.pay, janExtra * 0.87);
  const halfNow = local(2027, 1, 10, 13, 0);
  const half = getEarnedPartsForShift(addedOvertime, halfNow);
  assert.equal(half.baseGross, 0);
  closeTo(half.extraGross, janExtra / 2);
  closeTo(half.gross, janExtra / 2);
  closeTo(half.net, (janExtra / 2) * 0.87);
  closeTo(getEarnedToday(addedOvertimeSettings, halfNow), (janExtra / 2) * 0.87);

  // Ночная смена, добавленная в выходной (обычная, не переработка), получает окладную долю и ночную доплату.
  const addedNight = getShiftOnDay({ ...base, scheduleOverrides: { '2027-01-10': 'night' } }, restDay);
  assert.equal(addedNight.type, 'night');
  assert.equal(addedNight.isNight, true);
  assert.equal(addedNight.start.getHours(), 20);
  closeTo(addedNight.nightHours, 8);
  closeTo(addedNight.nightPayGross, 8 * (150_900 / 120) * 0.4);
  closeTo(addedNight.basePayGross, janBase);
  closeTo(addedNight.pay, (janBase + 8 * (150_900 / 120) * 0.4) * 0.87);

  // Удаление плановой смены: 30 декабря в декабрьском графике 2/2 (старт 1 декабря) — выходной.
  const decFull = { ...base, anchorDate: '2026-12-01' };
  assert.equal(countShiftsInMonth(decFull, 2026, 11), 16);
  const decWithout30 = { ...decFull, scheduleOverrides: { '2026-12-30': 'off' } };
  assert.equal(getShiftOnDay(decWithout30, dayNumberFromDateStr('2026-12-30')), null);
  assert.equal(countShiftsInMonth(decWithout30, 2026, 11), 15);
  const decStats = getMonthStats(decWithout30, 2026, 11, local(2027, 1, 1, 0, 0));
  assert.equal(decStats.shiftCount, 15);
  closeTo(decStats.grossPlanned, 150_900); // оклад распределён по 15 оставшимся сменам
  const dec29 = getShiftOnDay(decWithout30, dayNumberFromDateStr('2026-12-29'));
  closeTo(dec29.basePayGross, 150_900 / 15);
  // Возврат по графику: убираем правку — смена 30 декабря снова на месте.
  assert.ok(getShiftOnDay({ ...decWithout30, scheduleOverrides: {} }, dayNumberFromDateStr('2026-12-30')));
  // Отметка переработки на удалённой смене ничего не создаёт.
  assert.equal(getShiftOnDay({ ...decWithout30, overtimeDates: ['2026-12-30'] }, dayNumberFromDateStr('2026-12-30')), null);

  // Праздник + добавленная смена: 2 января 2027 — праздник по ТК; смена оплачивается только ×2.
  const jan2 = getShiftOnDay({ ...base, scheduleOverrides: { '2027-01-02': 'day' } }, dayNumberFromDateStr('2027-01-02'));
  assert.equal(jan2.isHoliday, true);
  assert.equal(jan2.doublePay, true);
  assert.equal(jan2.isManual, true);
  assert.equal(jan2.extraPayGross, janExtra);
  assert.equal(jan2.basePayGross, 0);
  closeTo(jan2.grossPay, janExtra);
  closeTo(jan2.pay, janExtra * 0.87);

  // 1 января 2027 — праздник; отметка переработки не удваивает доплату второй раз и не добавляет оклад.
  const jan1 = getShiftOnDay(mark(['2027-01-01']), dayNumberFromDateStr('2027-01-01'));
  assert.equal(jan1.isHoliday, true);
  assert.equal(jan1.isOvertime, true);
  assert.equal(jan1.basePayGross, 0);
  assert.equal(jan1.extraPayGross, janExtra);

  // Январь 2027: 15 плановых смен + 1 добавленная; праздничные смены 1, 4, 5 и 8 января.
  // Добавленная 10 января смена отмечена переработкой: 4 праздника + 1 переработка.
  const janSettings = { ...base, scheduleOverrides: { '2027-01-10': 'day' }, overtimeDates: ['2027-01-10'] };
  const janStats = getMonthStats(janSettings, 2027, 0, local(2027, 2, 1, 0, 0));
  assert.equal(janStats.shiftCount, 16);
  closeTo(janStats.grossPlanned, 150_900 + 5 * janExtra);
  closeTo(janStats.planned, (150_900 + 5 * janExtra) * 0.87);
  closeTo(janStats.grossEarned, 150_900 + 5 * janExtra);

  // Следующая смена учитывает добавленную смену в выходной.
  const beforeExtra = local(2027, 1, 9, 20, 0);
  const nextPlain = getNextShift(base, beforeExtra);
  assert.equal(localDateStr(nextPlain.start), '2027-01-12');
  const nextWithAdded = getNextShift(addedSettings, beforeExtra);
  assert.equal(localDateStr(nextWithAdded.start), '2027-01-10');
  assert.equal(nextWithAdded.start.getHours(), 7);

  // Правки до старта графика игнорируются.
  assert.equal(
    getShiftOnDay({ ...base, scheduleOverrides: { '2026-12-30': 'day' }, overtimeDates: ['2026-12-30'] }, dayNumberFromDateStr('2026-12-30')),
    null
  );

  // Отмеченная ночная смена получает ночную доплату и ×2, но без окладной доли сверху.
  const nightBase = { ...baseSalary, anchorDate: '2026-12-31', shiftStart: '07:00', workDays: 2, restDays: 2, nightDays: 2, nightRestDays: 2 };
  const markedNight = getShiftOnDay({ ...nightBase, overtimeDates: ['2027-01-12'] }, dayNumberFromDateStr('2027-01-12'));
  assert.equal(markedNight.isNight, true);
  assert.equal(markedNight.isOvertime, true);
  assert.equal(markedNight.basePayGross, 0);
  closeTo(markedNight.nightHours, 8);
  closeTo(markedNight.nightPayGross, 8 * (150_900 / 120) * 0.4);
  closeTo(markedNight.extraPayGross, janExtra);
  closeTo(markedNight.grossPay, 8 * (150_900 / 120) * 0.4 + janExtra);
  closeTo(markedNight.pay, (8 * (150_900 / 120) * 0.4 + janExtra) * 0.87);
});

test('районный коэффициент умножает оклад и ночную доплату', () => {
  const settings = { ...baseSalary, regionalCoefficient: 1.3, nightDays: 2 };
  closeTo(getMonthlyBaseGross(settings), 150_900 * 1.3);
  closeTo(getMonthHourlyRate(settings, 2026, 9), (150_900 * 1.3) / 176);
  closeTo(getNightHourlyRate(settings, 2026, 9), ((150_900 * 1.3) / 176) * 0.4);
  const night = getShiftOnDay(settings, dayNumberFromDateStr('2026-10-05'));
  assert.equal(night.isNight, true);
  closeTo(night.nightHours, 8);
  closeTo(night.nightPayGross, 8 * ((150_900 * 1.3) / 176) * 0.4);
  // В режимах «за смену/за час» оклад и ночные не участвуют.
  assert.equal(getMonthlyBaseGross(baseShift), 0);
  assert.equal(getNightHourlyRate(baseShift, 2026, 9), 0);
  assert.equal(getNightPremiumGross(baseShift, local(2026, 10, 5, 20, 0), local(2026, 10, 6, 8, 0)), 0);
  closeTo(getNightPremiumGross({ ...baseSalary, nightDays: 2 }, local(2026, 10, 5, 20, 0), local(2026, 10, 6, 8, 0)), 8 * (150_900 / 176) * 0.4);
});

test('оклад делится между сменами месяца, ночные — по фактическим ночным часам', () => {
  const oct = getMonthStats(nightSalary, 2026, 9, local(2026, 11, 1, 0, 0));
  // Октябрь 2026: 8-дневный цикл с 1 октября даёт 14 смен: 8 дневных и 6 ночных? Проверяем по факту.
  assert.equal(countShiftsInMonth(nightSalary, 2026, 9), 16);
  assert.equal(oct.shiftCount, 16);
  let nightShifts = 0;
  let nightHours = 0;
  for (let day = 1; day <= 31; day += 1) {
    const shift = getShiftOnDay(nightSalary, dayNumberFromDateStr(`2026-10-${String(day).padStart(2, '0')}`));
    if (shift?.isNight) {
      nightShifts += 1;
      nightHours += shift.nightHours;
    }
  }
  // Смены 5,6,13,14,21,22,29,30 октября — 8 ночных смен по 8 часов.
  assert.equal(nightShifts, 8);
  assert.equal(nightHours, 64);
  assert.equal(oct.nightShiftCount, nightShifts);
  closeTo(oct.nightHours, nightHours);

  const basePerShift = 150_900 / 16;
  const nightPerHour = (150_900 / 176) * 0.4;
  closeTo(oct.grossPlanned, 150_900 + nightHours * nightPerHour);
  closeTo(oct.planned, (150_900 + nightHours * nightPerHour) * 0.87);
  // К 1 ноября все смены октября завершены: earned = planned (в октябре ночные часы все).
  closeTo(oct.grossEarned, oct.grossPlanned);
  closeTo(oct.earned, oct.planned);
  closeTo(oct.taxEarned, oct.grossEarned - oct.earned);

  const dayShift = getShiftOnDay(nightSalary, dayNumberFromDateStr('2026-10-01'));
  closeTo(dayShift.basePayGross, basePerShift);
  closeTo(dayShift.grossPay, basePerShift);
  const nightShift = getShiftOnDay(nightSalary, dayNumberFromDateStr('2026-10-05'));
  closeTo(nightShift.basePayGross, basePerShift);
  closeTo(nightShift.nightPayGross, 8 * nightPerHour);
  closeTo(nightShift.pay, (basePerShift + 8 * nightPerHour) * 0.87);

  // Сумма окладных частей всех смен месяца равна окладу.
  let baseSum = 0;
  for (let day = 1; day <= 31; day += 1) {
    const shift = getShiftOnDay(nightSalary, dayNumberFromDateStr(`2026-10-${String(day).padStart(2, '0')}`));
    if (shift) baseSum += shift.basePayGross;
  }
  closeTo(baseSum, 150_900);
});

test('первый неполный месяц: одна смена не получает оклад целиком (регрессия 31 декабря)', () => {
  const settings = {
    rateMode: 'salary',
    salary: 150_900,
    regionalCoefficient: 1,
    taxEnabled: true,
    workDays: 2,
    restDays: 2,
    nightDays: 0,
    nightRestDays: 2,
    shiftDurationMin: 720,
    shiftStart: '07:00',
    nightStart: '20:00',
    anchorDate: '2026-12-31',
  };
  // Декабрь 2026: цикл 2/2 от 31 декабря даёт 15 смен в месяце (включая дни до старта графика).
  assert.equal(countShiftsInMonth(settings, 2026, 11), 15);
  assert.equal(countShiftsInMonth(settings, 2027, 0), 15);
  const dec31 = getShiftOnDay(settings, dayNumberFromDateStr('2026-12-31'));
  closeTo(dec31.basePayGross, 150_900 / 15);
  closeTo(dec31.pay, (150_900 / 15) * 0.87);
  closeTo(dec31.pay, 8_752.2);

  // В месяце старта по графику только одна смена, поэтому и план декабря — одна смена, а не весь оклад.
  const now = local(2026, 12, 31, 16, 41);
  const dec = getMonthStats(settings, 2026, 11, now);
  assert.equal(dec.shiftCount, 1);
  closeTo(dec.grossPlanned, 150_900 / 15);
  closeTo(dec.planned, 8_752.2);
  const elapsedMs = now.getTime() - dec31.start.getTime();
  const expectedNet = (150_900 / 15) * (elapsedMs / (12 * 3600 * 1000)) * 0.87;
  closeTo(dec.earned, expectedNet);
  closeTo(getEarnedForShift(dec31, now), expectedNet);

  // 1 января 2027 — праздник по ст. 112 ТК. Смена оплачивается только ×2 за 11,25 ч
  // по ставке января (норма 120 ч), без окладной доли сверху. Оклад делится на 11 обычных смен января.
  assert.equal(countBasePayShiftsInMonth(settings, 2027, 0), 11);
  const jan1 = getNextShift(settings, now);
  assert.equal(localDateStr(jan1.start), '2027-01-01');
  assert.equal(jan1.isHoliday, true);
  assert.equal(jan1.doublePay, true);
  assert.equal(jan1.basePayGross, 0);
  closeTo(jan1.extraPayGross, 2 * 11.25 * (150_900 / 120));
  closeTo(jan1.extraPayGross, 28_293.75);
  closeTo(jan1.grossPay, 28_293.75);
  closeTo(jan1.pay, 28_293.75 * 0.87);
  closeTo(jan1.pay, 24_615.5625);
  // Обычная смена января получает 1/11 оклада.
  const janRegular = getShiftOnDay(settings, dayNumberFromDateStr('2027-01-12'));
  closeTo(janRegular.basePayGross, 150_900 / 11);
  closeTo(janRegular.pay, (150_900 / 11) * 0.87);
  // План января целиком: оклад + 4 праздничных смены ×2.
  const janPlan = getMonthStats(settings, 2027, 0, now);
  closeTo(janPlan.grossPlanned, 150_900 + 4 * 28_293.75);
  closeTo(janPlan.planned, (150_900 + 4 * 28_293.75) * 0.87);

  // В полном месяце сумма окладных частей всех смен всё равно равна окладу.
  const full = { ...settings, anchorDate: '2026-12-01' };
  assert.equal(countShiftsInMonth(full, 2026, 11), 16);
  let sum = 0;
  for (let day = 1; day <= 31; day += 1) {
    const shift = getShiftOnDay(full, dayNumberFromDateStr(`2026-12-${String(day).padStart(2, '0')}`));
    if (shift) sum += shift.basePayGross;
  }
  closeTo(sum, 150_900);
});

test('оклад: начисление внутри смены и за календарный месяц пропорционально времени', () => {
  const shift = getShiftOnDay(nightSalary, dayNumberFromDateStr('2026-10-05')); // ночная 20:00–08:00
  const basePerShift = 150_900 / 16;
  const nightPerHour = (150_900 / 176) * 0.4;

  // 21:00 — прошёл 1 час: только окладная часть (ночное окно ещё не началось).
  const at21 = local(2026, 10, 5, 21, 0);
  closeTo(getEarnedGrossForShift(shift, at21), basePerShift * (1 / 12));
  closeTo(getEarnedForShift(shift, at21), basePerShift * (1 / 12) * 0.87);

  // 23:00 — прошло 3 часа: оклад 3/12 + 1 ночной час.
  const at23 = local(2026, 10, 5, 23, 0);
  closeTo(getEarnedGrossForShift(shift, at23), basePerShift * (3 / 12) + nightPerHour);

  // 06:00 — прошло 10 часов, все 8 ночных часов отработаны.
  const at06 = local(2026, 10, 6, 6, 0);
  closeTo(getEarnedGrossForShift(shift, at06), basePerShift * (10 / 12) + 8 * nightPerHour);

  // За календарные сутки 6 октября (00:00–06:00): 6 часов оклада + 6 ночных часов.
  closeTo(getEarnedToday(nightSalary, at06), (basePerShift * (6 / 12) + 6 * nightPerHour) * 0.87);
});

test('разбивка начисления по частям смены: оклад и ночные', () => {
  const shift = getShiftOnDay(nightSalary, dayNumberFromDateStr('2026-10-05'));
  const basePerShift = 150_900 / 16;
  const nightPerHour = (150_900 / 176) * 0.4;

  const zero = getEarnedPartsForShift(shift, local(2026, 10, 5, 19, 0));
  assert.equal(zero.gross, 0);
  assert.equal(zero.net, 0);

  const at23 = local(2026, 10, 5, 23, 0);
  const parts = getEarnedPartsForShift(shift, at23);
  closeTo(parts.baseGross, basePerShift * (3 / 12));
  closeTo(parts.nightGross, nightPerHour);
  closeTo(parts.gross, basePerShift * (3 / 12) + nightPerHour);
  closeTo(parts.tax, parts.gross * NDFL_RATE);
  closeTo(parts.net, parts.gross * 0.87);
  closeTo(getEarnedGrossForShift(shift, at23), parts.gross);
  closeTo(getEarnedForShift(shift, at23), parts.net);

  // Без НДФЛ налог равен нулю, на руки — вся сумма.
  const noTaxShift = getShiftOnDay({ ...nightSalary, taxEnabled: false }, dayNumberFromDateStr('2026-10-05'));
  const noTaxParts = getEarnedPartsForShift(noTaxShift, at23);
  assert.equal(noTaxParts.tax, 0);
  closeTo(noTaxParts.net, noTaxParts.gross);

  // Ночные часы считаются и в режимах без оклада.
  assert.equal(getNightHoursInInterval(local(2026, 10, 5, 20, 0), local(2026, 10, 6, 8, 0)), 8);
  assert.equal(getNightHoursInInterval(local(2026, 10, 1, 8, 0), local(2026, 10, 1, 20, 0)), 0);
  assert.equal(getNightHoursInInterval(local(2026, 10, 5, 21, 0), local(2026, 10, 5, 23, 30)), 1.5);
  const shiftModeNight = getShiftOnDay({ ...baseShift, anchorDate: '2026-10-05', shiftStart: '20:00' }, dayNumberFromDateStr('2026-10-05'));
  assert.equal(shiftModeNight.isNight, false);
  assert.equal(shiftModeNight.nightHours, 8);
  assert.equal(shiftModeNight.nightPayGross, 0);
});

test('ночная смена на стыке месяцев: ставка берется по месяцу каждого ночного часа', () => {
  // Цикл: 1 дневная, 1 ночная, без выходных; старт 30 октября 2026.
  const settings = {
    ...baseSalary,
    workDays: 1,
    restDays: 0,
    nightDays: 1,
    nightRestDays: 0,
    anchorDate: '2026-10-30',
  };
  assert.equal(getShiftTypeOnDay(settings, dayNumberFromDateStr('2026-10-30')), 'day');
  assert.equal(getShiftTypeOnDay(settings, dayNumberFromDateStr('2026-10-31')), 'night');
  assert.equal(getShiftTypeOnDay(settings, dayNumberFromDateStr('2026-11-01')), 'day');

  const octShift = getShiftOnDay(settings, dayNumberFromDateStr('2026-10-31'));
  assert.ok(octShift);
  assert.equal(octShift.isNight, true);
  closeTo(octShift.nightHours, 8); // 22:00–24:00 31 октября + 00:00–06:00 1 ноября
  const rOct = (150_900 / 176) * 0.4;
  const rNov = (150_900 / 159) * 0.4; // ноябрь 2026: 20 рабочих дней, 1 сокращённый = 159 ч
  closeTo(octShift.nightPayGross, 2 * rOct + 6 * rNov);

  // Октябрь: оклад делится на 31 смену по циклу (включая дни до старта графика),
  // а по графику после 30 октября в месяце остаются смены 30 (дневная) и 31 (ночная).
  assert.equal(countShiftsInMonth(settings, 2026, 9), 31);
  const nov1_01 = local(2026, 11, 1, 1, 0); // идёт ночная смена 31 октября
  const octStats = getMonthStats(settings, 2026, 9, nov1_01);
  const novStats = getMonthStats(settings, 2026, 10, nov1_01);
  const basePerShift = 150_900 / 31;
  // В октябре: дневная смена 30 октября целиком + 4 часа (20:00–24:00) оклада ночной смены 31 октября + 2 ночных часа.
  closeTo(octStats.grossEarned, basePerShift + basePerShift * (4 / 12) + 2 * rOct);
  // В ноябре к 01:00: 1 час оклада ночной смены 31 октября + 1 ночной час.
  closeTo(novStats.grossEarned, basePerShift * (1 / 12) + 1 * rNov);
  // Планы месяцев: в октябре по графику только 2 смены (30 и 31 октября), в ноябре — 30 смен.
  // Окладные части этих двух смен — по 1/31 оклада; ночные часы смены 31 октября — 2 ч октября + 6 ч ноября.
  assert.equal(octStats.shiftCount, 2);
  closeTo(octStats.grossPlanned, 2 * basePerShift + 2 * rOct + 6 * rNov);
  assert.equal(novStats.shiftCount, 30);
  // Ночные часы ноября: 114 ч по ставке ноября + 6 ч смены 30 ноября уже по ставке декабря.
  // Плюс праздничная смена 4 ноября (ночная, по ст. 112 ТК): доплата ×2 за 11,25 ч по ставке ноября.
  const rDec = (150_900 / 176) * 0.4;
  const novHolidayExtra = 2 * 11.25 * (150_900 / 159);
  closeTo(novStats.grossPlanned, 150_900 + 114 * rNov + 6 * rDec + novHolidayExtra);
});

test('валидация и нормализация настроек: старые и новые поля', () => {
  assert.equal(validateSettings(baseShift), null);
  assert.equal(validateSettings(nightSalary), null);
  assert.ok(validateSettings({ ...baseShift, rate: 0 }));
  assert.ok(validateSettings({ ...baseShift, rate: -10 }));
  assert.ok(validateSettings({ ...baseShift, anchorDate: '2027-02-30' }));
  assert.ok(validateSettings({ ...baseShift, shiftStart: '25:00' }));
  assert.ok(validateSettings({ ...baseShift, shiftDurationMin: 0 }));
  assert.ok(validateSettings({ ...baseShift, workDays: 0 }));
  // Окладный режим.
  assert.ok(validateSettings({ ...baseSalary, salary: 0 }));
  assert.ok(validateSettings({ ...baseSalary, salary: -1 }));
  assert.ok(validateSettings({ ...baseSalary, regionalCoefficient: 0.9 }));
  assert.ok(validateSettings({ ...baseSalary, regionalCoefficient: 5.1 }));
  assert.ok(validateSettings({ ...baseSalary, regionalCoefficient: 'abc' }));
  assert.equal(validateSettings({ ...baseSalary, regionalCoefficient: 1.3 }), null);
  assert.equal(validateSettings({ ...baseSalary, regionalCoefficient: 1.15 }), null);
  // Ночные смены.
  assert.ok(validateSettings({ ...nightSalary, nightDays: -1 }));
  assert.ok(validateSettings({ ...nightSalary, nightDays: 32 }));
  assert.ok(validateSettings({ ...nightSalary, nightRestDays: 31 }));
  assert.ok(validateSettings({ ...nightSalary, nightStart: '25:00' }));
  assert.equal(validateSettings({ ...nightSalary, nightDays: 0 }), null);

  const normalized = normalizeSettings({ ...baseShift, shiftStart: 'bad', restDays: 99, rate: 'abc' });
  assert.equal(normalized.shiftStart, '09:00');
  assert.equal(normalized.restDays, 30);
  assert.equal(normalized.rate, 0);
  // Старые настройки без новых полей получают безопасные значения по умолчанию.
  assert.equal(normalized.rateMode, 'shift');
  assert.equal(normalized.nightDays, 0);
  assert.equal(normalized.nightRestDays, 30);
  assert.equal(normalized.salary, 0);
  assert.equal(normalized.regionalCoefficient, 1);
  assert.equal(normalized.taxEnabled, false);
  // Некорректные новые поля.
  const badSalary = normalizeSettings({ ...baseSalary, regionalCoefficient: 'abc', salary: 'abc', nightDays: 99, nightRestDays: -5, nightStart: '99:99' });
  assert.equal(badSalary.regionalCoefficient, 1);
  assert.equal(badSalary.salary, 0);
  assert.equal(badSalary.nightDays, 31);
  assert.equal(badSalary.nightRestDays, 0);
  assert.equal(badSalary.nightStart, '20:00');
  // Строковые числа из формы.
  const fromForm = normalizeSettings({ ...nightSalary, salary: '150900', regionalCoefficient: '1.3', taxEnabled: true });
  assert.equal(fromForm.salary, 150_900);
  assert.equal(fromForm.regionalCoefficient, 1.3);
  assert.equal(fromForm.taxEnabled, true);

  // Переработки и ручные правки графика: старые настройки получают пустые значения.
  assert.deepEqual(normalized.overtimeDates, []);
  assert.deepEqual(normalized.scheduleOverrides, {});
  assert.equal(validateSettings({ ...baseSalary, overtimeDates: ['2026-12-31', '2027-01-10'] }), null);
  assert.ok(validateSettings({ ...baseSalary, overtimeDates: '2026-12-31' }));
  assert.ok(validateSettings({ ...baseSalary, overtimeDates: ['bad'] }));
  assert.ok(validateSettings({ ...baseSalary, overtimeDates: ['2026-02-30'] }));
  assert.equal(validateSettings({ ...baseSalary, scheduleOverrides: { '2026-12-31': 'off', '2027-01-10': 'day', '2027-01-12': 'night' } }), null);
  assert.ok(validateSettings({ ...baseSalary, scheduleOverrides: 'off' }));
  assert.ok(validateSettings({ ...baseSalary, scheduleOverrides: [] }));
  assert.ok(validateSettings({ ...baseSalary, scheduleOverrides: { bad: 'day' } }));
  assert.ok(validateSettings({ ...baseSalary, scheduleOverrides: { '2026-12-31': 'weekend' } }));
  assert.deepEqual(
    normalizeSettings({ ...baseSalary, overtimeDates: ['2026-12-31', 'bad', '2026-12-31', '2027-01-10', '2026-12-01'] }).overtimeDates,
    ['2026-12-01', '2026-12-31', '2027-01-10']
  );
  assert.deepEqual(normalizeOvertimeDates(undefined), []);
  assert.deepEqual(
    normalizeScheduleOverrides({ '2026-12-31': 'off', bad: 'day', '2026-12-30': 'weekend', '2027-01-10': 'night', '2026-12-01': 'day' }),
    { '2026-12-01': 'day', '2026-12-31': 'off', '2027-01-10': 'night' }
  );
  assert.deepEqual(normalizeScheduleOverrides(['day']), {});
  assert.deepEqual(normalizeScheduleOverrides('off'), {});
  assert.deepEqual(normalizeSettings({ ...baseSalary, scheduleOverrides: 'off' }).scheduleOverrides, {});
});

test('вспомогательные функции дат и времени', () => {
  assert.deepEqual(parseTimeStr('09:05'), { hours: 9, minutes: 5, totalMinutes: 545 });
  assert.equal(parseTimeStr('9:05'), null);
  assert.equal(parseTimeStr('24:00'), null);
  assert.equal(dateStrFromDayNumber(dayNumberFromDateStr('2028-02-29')), '2028-02-29');
  assert.equal(localDateTime('2027-01-04', '09:30').getMinutes(), 30);
  assert.equal(localDateStr(local(2027, 1, 5, 0, 30)), '2027-01-05');
});
