/**
 * Сквозные проверки «Смены» в настоящем браузере (Edge/Chrome) через playwright-core.
 * Запуск: npm install && npm run test:e2e
 * Часы в браузере подменяются фиксированным временем, поэтому проверки детерминированы.
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4300 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}/`;

function findBrowser() {
  const env = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const pf = process.env.ProgramFiles || 'C:/Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    env,
    path.join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(pf, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(pf, 'Google/Chrome/Application/chrome.exe'),
    path.join(pf86, 'Google/Chrome/Application/chrome.exe'),
    local && path.join(local, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) || null;
}

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.mjs', '--port', String(PORT)], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const onData = (chunk) => {
      output += String(chunk);
      if (output.includes('Смена запущена')) resolve(child);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (chunk) => {
      output += String(chunk);
    });
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`Сервер завершился раньше времени (код ${code}): ${output}`)));
    setTimeout(() => reject(new Error(`Сервер не запустился за 8 секунд: ${output}`)), 8000).unref();
  });
}

const norm = (value) => String(value ?? '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
const moneyNumber = (text) => Number(norm(text).replace(/[^\d,]/g, '').replace(',', '.'));

const BASE_SETTINGS = {
  rateMode: 'shift',
  rate: 5000,
  workDays: 2,
  restDays: 2,
  shiftDurationMin: 720,
  shiftStart: '09:00',
  anchorDate: '2026-12-29',
};

function clockAndStorageInit({ parts, stored }) {
  const RealDate = Date;
  const [y, m, d, hh, mm, ss] = parts;
  const startReal = RealDate.now();
  let base = new RealDate(y, m - 1, d, hh, mm, ss || 0, 0).getTime();
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(base + (RealDate.now() - startReal));
      else super(...args);
    }
    static now() {
      return base + (RealDate.now() - startReal);
    }
  }
  window.Date = MockDate;
  window.__setTime = (yy, mo, dd, h, mi, s = 0) => {
    base = new RealDate(yy, mo - 1, dd, h, mi, s, 0).getTime() - (RealDate.now() - startReal);
  };
  if (stored !== null) {
    try {
      localStorage.setItem('smena.settings.v1', stored);
    } catch {
      // localStorage может быть недоступен до создания документа
    }
  }
}

let browser;
let server;
const logs = [];

async function openPage({
  parts = [2026, 12, 31, 15, 0, 0],
  settings = null,
  rawSettings = null,
  extraInit = null,
  width = 390,
  height = 844,
  blockSw = true,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    serviceWorkers: blockSw ? 'block' : 'allow',
  });
  const stored = rawSettings !== null ? rawSettings : settings ? JSON.stringify(settings) : null;
  await context.addInitScript(clockAndStorageInit, { parts, stored });
  if (extraInit) await context.addInitScript(extraInit);
  const page = await context.newPage();
  const pageLogs = [];
  page.on('console', (message) => {
    if (message.type() === 'error') pageLogs.push(message.text());
  });
  page.on('pageerror', (error) => pageLogs.push(error.message));
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  logs.push(pageLogs);
  return { context, page, pageLogs };
}

const text = (page, selector) => page.locator(selector).first().innerText().then(norm);
const wait = (page, ms = 220) => page.waitForTimeout(ms);

async function homeInfo(page) {
  return page.evaluate(() => {
    const t = (selector) => document.querySelector(selector)?.innerText?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
    const num = (selector) => document.querySelector(selector)?.innerText ?? '';
    return {
      state: t('.status-pill'),
      tag: t('.hero-tag'),
      kicker: t('.hero-kicker'),
      hero: num('#hero-amount'),
      heroClass: document.querySelector('.hero')?.className ?? '',
      meta: t('.hero-meta'),
      left: t('#hero-progress-left'),
      right: t('#hero-progress-right'),
      progress: document.querySelector('#hero-progress')?.style.width ?? '',
      today: t('#stat-today'),
      month: t('#stat-month'),
      next: t('.next-card'),
      nextCountdown: t('#next-countdown'),
      header: t('#header-date'),
      weekCount: document.querySelectorAll('.week-day').length,
      weekToday: t('.week-day.is-today'),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      heroOverflow: (() => {
        const el = document.querySelector('#hero-amount');
        return el ? el.scrollWidth - el.clientWidth : 0;
      })(),
    };
  });
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* -------------------------------------------------------------------------- */

test('онбординг: пресеты, перевод ставки, валидация и сохранение', async () => {
  const { context, page } = await openPage({ parts: [2026, 12, 31, 8, 0, 0] });
  try {
    assert.equal(await page.locator('#main').isHidden(), true);
    assert.equal(await page.locator('#setup').isVisible(), true);
    assert.equal(await page.locator('#setup-close').isHidden(), true);
    assert.equal(await page.locator('#rate-input').inputValue(), '5000');
    assert.equal(await page.locator('[data-preset].is-active').getAttribute('data-preset'), '2/2');
    assert.equal(await page.locator('#anchor-date').inputValue(), '2026-12-31');
    assert.equal(await page.locator('#anchor-time').inputValue(), '09:00');

    await page.click('[data-preset="5/2"]');
    assert.equal(await page.locator('#work-value').innerText(), '5');
    assert.equal(await page.locator('#rest-value').innerText(), '2');
    assert.equal(await page.locator('#dur-hours').inputValue(), '8');
    assert.equal(await page.locator('#dur-minutes').inputValue(), '0');
    assert.equal(await page.locator('[data-duration].is-active').getAttribute('data-duration'), '480');

    await page.click('[data-rate-mode="hour"]');
    assert.equal(await page.locator('#rate-input').inputValue(), '625');
    assert.equal(norm(await page.locator('#rate-hint').innerText()), 'За смену 8 ч выйдет 5 000 ₽.');

    await page.fill('#rate-input', '0');
    await page.click('#setup-save');
    await wait(page, 150);
    assert.equal(norm(await page.locator('#toast').innerText()), 'Укажите ставку больше нуля');
    assert.equal(await page.locator('#toast').evaluate((el) => el.classList.contains('is-visible')), true);
    assert.equal(await page.locator('#rate-input').evaluate((el) => el.classList.contains('is-invalid')), true);
    assert.equal(await page.locator('#setup').isVisible(), true);

    await page.fill('#rate-input', '750,559');
    assert.equal(await page.locator('#rate-input').inputValue(), '750,55');
    await page.locator('#rate-input').blur();
    await page.fill('#anchor-time', '08:30');
    await page.click('#setup-save');
    await wait(page, 350);

    assert.equal(await page.locator('#setup').isHidden(), true);
    assert.equal(await page.locator('#main').isVisible(), true);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')));
    assert.deepEqual(stored, {
      rateMode: 'hour',
      rate: 750.55,
      salary: 0,
      regionalCoefficient: 1,
      taxEnabled: false,
      workDays: 5,
      restDays: 2,
      nightDays: 0,
      nightRestDays: 2,
      shiftDurationMin: 480,
      shiftStart: '08:30',
      nightStart: '20:00',
      anchorDate: '2026-12-31',
      overtimeDates: [],
      scheduleOverrides: {},
    });
    const home = await homeInfo(page);
    assert.equal(home.state, 'ДО СМЕНЫ');
    assert.equal(norm(home.hero).replace(/\s/g, ''), '0,00₽');
    assert.equal(home.tag, '750,55 ₽/час');
    assert.match(home.meta, /^Следующая смена — 31 декабря, 08:30$/);
    assert.equal(home.left, 'До следующей смены');
    assert.match(home.right, /^29 мин (59|58|57) сек$/);
    assert.equal(home.nextCountdown, 'через 29 мин');
    assert.equal(home.weekCount, 7);
    assert.equal(await page.locator('#toast').evaluate((el) => el.classList.contains('is-visible')), false);
    assert.equal(home.overflowX, 0);
  } finally {
    await context.close();
  }
});

test('главный экран: активная смена, ночная смена и почасовая ставка', async () => {
  {
    const { context, page } = await openPage({ settings: { ...BASE_SETTINGS, anchorDate: '2026-12-31' } });
    try {
      const home = await homeInfo(page);
      assert.equal(home.state, 'СМЕНА ИДЁТ');
      assert.match(home.heroClass, /is-active/);
      const hero = moneyNumber(home.hero);
      assert.ok(hero > 2499 && hero < 2503, `hero=${hero}`);
      assert.equal(norm(home.today), norm(home.month));
      assert.match(norm(home.meta), /^из 5 000,00 ₽ за смену$/);
      assert.equal(home.left, 'Прошло 6 ч 00 мин');
      assert.match(home.right, /^Осталось 5 ч 59 мин$/);
      const progress = parseFloat(home.progress);
      assert.ok(progress > 49.9 && progress < 50.2, `progress=${progress}`);
      assert.match(home.next, /СЛЕДУЮЩАЯ СМЕНА/);
      assert.match(home.next, /пятница, 1 января 2027/);
      assert.match(norm(home.next), /09:00 — 21:00 · 5 000 ₽/);
      assert.equal(norm(home.nextCountdown), 'через 18 ч 0 мин');
      assert.equal(home.header, '31 декабря');
      assert.equal(home.weekCount, 7);
      assert.equal(home.overflowX, 0);
      assert.ok(home.heroOverflow <= 1, `heroOverflow=${home.heroOverflow}`);
    } finally {
      await context.close();
    }
  }

  {
    const { context, page } = await openPage({
      parts: [2026, 12, 31, 2, 0, 0],
      settings: { ...BASE_SETTINGS, shiftStart: '20:00', anchorDate: '2026-12-30' },
    });
    try {
      const home = await homeInfo(page);
      assert.equal(home.state, 'СМЕНА ИДЁТ');
      assert.equal(home.tag, '20:00 — 08:00 +1');
      const hero = moneyNumber(home.hero);
      assert.ok(hero > 2499 && hero < 2503, `hero=${hero}`);
      const today = moneyNumber(home.today);
      assert.ok(today > 833 && today < 835, `today=${today}`);
      const month = moneyNumber(home.month);
      assert.ok(month > 2499 && month < 2503, `month=${month}`);
      assert.equal(home.left, 'Прошло 6 ч 00 мин');
      assert.match(home.next, /четверг, 31 декабря/);
      assert.match(norm(home.next), /20:00 — 08:00 \+1 · 5 000 ₽/);
      assert.equal(home.weekToday, 'ЧТ 31 20:00');
    } finally {
      await context.close();
    }
  }

  {
    const { context, page } = await openPage({
      parts: [2026, 12, 31, 15, 0, 0],
      settings: { ...BASE_SETTINGS, rateMode: 'hour', rate: 500, anchorDate: '2026-12-31' },
    });
    try {
      const home = await homeInfo(page);
      const hero = moneyNumber(home.hero);
      assert.ok(hero > 2999 && hero < 3003, `hero=${hero}`);
      assert.match(norm(home.meta), /^из 6 000,00 ₽ за смену$/);
      assert.match(norm(home.next), /· 6 000 ₽/);
    } finally {
      await context.close();
    }
  }
});

test('расчёт догоняет время: старт, конец, полночь, новый месяц и год', async () => {
  const { context, page } = await openPage({
    parts: [2026, 12, 31, 8, 59, 50],
    settings: { ...BASE_SETTINGS, anchorDate: '2026-12-31' },
  });
  const setTime = async (y, m, d, hh, mm, ss = 0) => {
    await page.evaluate((args) => window.__setTime(...args), [y, m, d, hh, mm, ss]);
    await wait(page, 260);
  };
  try {
    let home = await homeInfo(page);
    assert.equal(home.state, 'ДО СМЕНЫ');
    assert.match(home.right, /^(10|9) сек$/);
    assert.equal(norm(home.hero).replace(/\s/g, ''), '0,00₽');
    assert.equal(home.today, '0,00 ₽');

    await setTime(2026, 12, 31, 9, 0, 10);
    home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ИДЁТ');
    assert.match(home.left, /^Прошло (10|9|11) сек$/);
    assert.match(home.right, /^Осталось 11 ч 59 мин$/);
    let hero = moneyNumber(home.hero);
    assert.ok(hero > 0.5 && hero < 2.5, `hero=${hero}`);

    await setTime(2026, 12, 31, 20, 59, 50);
    home = await homeInfo(page);
    hero = moneyNumber(home.hero);
    assert.ok(hero > 4997 && hero < 5000, `hero=${hero}`);
    assert.ok(parseFloat(home.progress) > 99.9);

    await setTime(2026, 12, 31, 21, 0, 10);
    home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ЗАВЕРШЕНА');
    assert.match(home.heroClass, /is-idle/);
    assert.equal(norm(home.hero).replace(/\s/g, ''), '0,00₽');
    assert.equal(home.today, '5 000,00 ₽');
    assert.equal(home.month, '5 000,00 ₽');
    assert.match(home.next, /пятница, 1 января 2027/);
    assert.match(home.nextCountdown, /^через 1[12] ч/);

    await setTime(2027, 1, 1, 8, 59, 50);
    home = await homeInfo(page);
    assert.equal(home.header, '1 января');
    assert.equal(home.state, 'ДО СМЕНЫ');
    assert.equal(home.today, '0,00 ₽');
    assert.equal(home.month, '0,00 ₽');
    assert.equal(home.weekToday, 'ПТ 1 09:00');
    assert.match(home.next, /пятница, 1 января/);

    await setTime(2027, 1, 1, 9, 0, 5);
    home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ИДЁТ');
    assert.equal(home.today, home.month);
    hero = moneyNumber(home.hero);
    assert.ok(hero >= 0 && hero < 2, `hero=${hero}`);

    await setTime(2027, 1, 2, 0, 0, 5);
    home = await homeInfo(page);
    assert.equal(home.header, '2 января');
    assert.equal(home.state, 'ВЫХОДНОЙ');
    assert.equal(home.today, '0,00 ₽');
    assert.equal(home.month, '5 000,00 ₽');
    assert.match(home.next, /понедельник, 4 января/);
    assert.equal(home.nextCountdown, 'через 2 д 8 ч');

    await setTime(2027, 1, 2, 9, 0, 5);
    home = await homeInfo(page);
    assert.equal(home.state, 'ВЫХОДНОЙ');
    assert.equal(home.month, '5 000,00 ₽');

    await setTime(2027, 1, 4, 9, 0, 5);
    home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ИДЁТ');
    assert.match(home.month, /^5 000,\d\d ₽$/);
  } finally {
    await context.close();
  }
});

test('график: сводка месяца, календарь, детали дня, переходы по месяцам', async () => {
  const { context, page } = await openPage({ settings: BASE_SETTINGS });
  try {
    await page.click('.tab[data-tab="schedule"]');
    await wait(page, 320);
    let info = await page.evaluate(() => {
      const t = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
      return {
        heading: t('.view-head h1'),
        label: t('.summary-label'),
        summary: t('.summary-amount'),
        meta: t('.summary-meta'),
        selected: t('.cal-day.is-selected'),
        selectedDay: document.querySelector('.cal-day.is-selected')?.dataset.day,
        detail: document.querySelector('#day-detail')?.innerText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim(),
        workDays: document.querySelectorAll('.cal-day.is-work').length,
        emptyCells: document.querySelectorAll('.cal-empty').length,
        liveDays: document.querySelectorAll('.cal-day.is-live').length,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    assert.equal(info.heading, 'Декабрь 2026');
    assert.equal(info.label, 'Заработано с начала месяца');
    assert.equal(info.summary, '10 000,00 ₽');
    assert.equal(info.meta, '2 смены, план 10 000,00 ₽');
    assert.equal(info.selectedDay, '31');
    assert.match(info.detail, /Выходной/);
    assert.match(info.detail, /Следующая смена — 2 января 2027/);
    assert.match(info.detail, /В 09:00 · 09:00 — 21:00 · 5 000 ₽/);
    assert.equal(info.workDays, 2);
    assert.equal(info.liveDays, 0);
    assert.equal(info.emptyCells, 1); // 1 декабря 2026 — вторник
    assert.equal(info.overflowX, 0);

    await page.click('.cal-day[data-day="30"]');
    await wait(page, 220);
    let detail = norm(await text(page, '#day-detail'));
    assert.match(detail, /Завершена/);
    assert.match(detail, /Заработано/);
    assert.match(detail, /5 000,00 ₽/);
    assert.doesNotMatch(detail, /Осталось/);

    await page.click('[data-month-delta="1"]');
    await wait(page, 300);
    info = await page.evaluate(() => {
      const t = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
      return {
        heading: t('.view-head h1'),
        label: t('.summary-label'),
        summary: t('.summary-amount'),
        meta: t('.summary-meta'),
        selected: document.querySelector('.cal-day.is-selected')?.dataset.day,
        workDays: document.querySelectorAll('.cal-day.is-work').length,
      };
    });
    assert.equal(info.heading, 'Январь 2027');
    assert.equal(info.label, 'План на месяц');
    assert.equal(info.summary, '80 000,00 ₽');
    assert.equal(info.meta, '16 смен, по 5 000 ₽ за смену');
    assert.equal(info.workDays, 16);
    assert.equal(info.selected, '2');

    detail = norm(await text(page, '#day-detail'));
    assert.match(detail, /Предстоит/);
    assert.match(detail, /За смену/);
    assert.match(detail, /5 000,00 ₽/);
    assert.match(detail, /До начала/);
    assert.match(detail, /1 д 17 ч 59 мин/);

    await page.click('[data-month-delta="-1"]');
    await wait(page, 220);
    await page.click('[data-month-delta="-1"]');
    await wait(page, 300);
    assert.equal(norm(await text(page, '.view-head h1')), 'Ноябрь 2026');
    assert.equal(norm(await text(page, '.summary-label')), 'ЗАРАБОТАНО ЗА МЕСЯЦ');
    assert.equal(norm(await text(page, '.summary-amount')), '0,00 ₽');
    await page.click('.cal-day[data-day="15"]');
    await wait(page, 220);
    detail = norm(await text(page, '#day-detail'));
    assert.match(detail, /График ещё не начался/);
    assert.match(detail, /Первая смена — 29 декабря 2026, 09:00/);
  } finally {
    await context.close();
  }
});

test('график: 24-часовая смена на узком экране и переход по дню из недели', async () => {
  {
    const { context, page } = await openPage({
      width: 320,
      height: 568,
      parts: [2026, 12, 31, 20, 0, 0],
      settings: { ...BASE_SETTINGS, workDays: 1, restDays: 3, shiftDurationMin: 1440, shiftStart: '08:00', anchorDate: '2026-12-31' },
    });
    try {
      await page.click('.tab[data-tab="schedule"]');
      await wait(page, 350);
      const state = await page.evaluate(() => {
        const amount = document.querySelector('#detail-amount');
        return {
          detail: document.querySelector('#day-detail')?.innerText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' '),
          amountFont: amount ? parseFloat(getComputedStyle(amount).fontSize) : 0,
          summary: document.querySelector('#summary-amount')?.textContent.replace(/\u00A0/g, ' '),
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          live: document.querySelectorAll('.cal-day.is-live').length,
          progress: parseFloat(document.querySelector('#detail-progress')?.style.width || '0'),
        };
      });
      assert.match(state.detail, /Идёт сейчас/);
      assert.match(state.detail, /08:00 — 08:00 \+1 день/);
      assert.match(state.detail, /Начислено/);
      assert.equal(state.amountFont, 20, 'сумма не должна мельчать на 320px');
      assert.match(state.summary, /^2 500,\d\d ₽$/);
      assert.equal(state.overflowX, 0);
      assert.equal(state.live, 1);
      assert.ok(state.progress > 49.9 && state.progress < 50.2, `progress=${state.progress}`);
      assert.equal(await page.locator('.cal-day.is-selected').getAttribute('data-day'), '31');
    } finally {
      await context.close();
    }
  }

  {
    const { context, page } = await openPage({ settings: BASE_SETTINGS });
    try {
      const thirdDay = page.locator('.week-day').nth(2);
      await thirdDay.click();
      await wait(page, 350);
      const state = await page.evaluate(() => ({
        tab: document.querySelector('.tab.is-active')?.dataset.tab,
        heading: document.querySelector('.view-head h1')?.textContent.replace(/\s+/g, ' ').trim(),
        selectedDay: document.querySelector('.cal-day.is-selected')?.dataset.day,
        scrollY: window.scrollY,
        detail: document.querySelector('#day-detail')?.innerText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' '),
      }));
      assert.equal(state.tab, 'schedule');
      assert.equal(state.heading, 'Январь 2027');
      assert.equal(state.selectedDay, '2');
      assert.match(state.detail, /Предстоит/);
      assert.match(state.detail, /09:00 — 21:00/);
      assert.equal(state.scrollY, 0);

      await page.click('.cal-day[data-day="6"]');
      await wait(page, 250);
      const selectedDay = await page.locator('.cal-day.is-selected').getAttribute('data-day');
      assert.equal(selectedDay, '6');
      assert.match(norm(await text(page, '#day-detail')), /Среда, 6 января/);
    } finally {
      await context.close();
    }
  }
});

test('настройки: редактирование, отмена, тост, сброс и повторный онбординг', async () => {
  const { context, page } = await openPage({ settings: BASE_SETTINGS });
  try {
    await page.click('#header-settings');
    await wait(page, 300);
    assert.equal(await page.locator('.tab.is-active').getAttribute('data-tab'), 'settings');
    let settingsText = norm(await text(page, '#view-settings'));
    assert.match(settingsText, /2 через 2/);
    assert.match(settingsText, /12 ч/);
    assert.match(settingsText, /5 000 ₽ за смену/);
    assert.match(settingsText, /29 декабря 2026, 09:00/);
    assert.match(settingsText, /Работает офлайн/);
    assert.match(settingsText, /На экран «Домой»/);

    await page.click('[data-action="edit-settings"]');
    await wait(page, 300);
    assert.equal(await page.locator('#setup').isVisible(), true);
    assert.equal(await page.locator('#setup-close').isVisible(), true);
    assert.equal(await page.locator('#setup-time').isHidden(), true);
    assert.equal(await page.locator('#main').evaluate((el) => el.inert), true);
    assert.equal(norm(await text(page, '#setup-title')), 'Настройки графика');
    assert.equal(await page.locator('#rate-input').inputValue(), '5000');
    assert.equal(await page.locator('[data-duration].is-active').getAttribute('data-duration'), '720');

    await page.fill('#rate-input', '6500');
    await page.locator('#rate-input').blur();
    await page.click('[data-preset="3/3"]');
    await page.click('#setup-save');
    await wait(page, 250);
    assert.equal(await page.locator('#setup').isHidden(), true);
    assert.equal(await page.locator('#toast').evaluate((el) => el.classList.contains('is-visible')), true);
    assert.equal(norm(await text(page, '#toast')), 'Настройки сохранены');
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')));
    assert.equal(stored.rate, 6500);
    assert.equal(stored.workDays, 3);
    assert.equal(stored.restDays, 3);
    assert.equal(stored.shiftDurationMin, 720);
    settingsText = norm(await text(page, '#view-settings'));
    assert.match(settingsText, /3 через 3/);

    await wait(page, 3000);
    assert.equal(await page.locator('#toast').evaluate((el) => el.classList.contains('is-visible')), false);

    // Закрытие крестиком отменяет правки
    await page.click('[data-action="edit-settings"]');
    await wait(page, 250);
    await page.fill('#rate-input', '7777');
    await page.locator('#rate-input').blur();
    await page.click('#setup-close');
    await wait(page, 200);
    assert.equal(await page.locator('#setup').isHidden(), true);
    assert.equal(await page.locator('#main').evaluate((el) => el.inert), false);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')).rate), 6500);

    // Escape тоже закрывает
    await page.click('[data-action="edit-settings"]');
    await wait(page, 250);
    await page.keyboard.press('Escape');
    await wait(page, 200);
    assert.equal(await page.locator('#setup').isHidden(), true);

    // Сброс: отмена, затем подтверждение
    await page.click('[data-action="reset-settings"]');
    await wait(page, 250);
    assert.equal(await page.locator('#confirm').isVisible(), true);
    assert.equal(await page.locator('#main').evaluate((el) => el.inert), true);
    assert.equal(await page.locator('#toast').evaluate((el) => el.classList.contains('is-visible')), false);
    await page.click('#confirm-cancel');
    await wait(page, 200);
    assert.equal(await page.locator('#confirm').isHidden(), true);
    assert.notEqual(await page.evaluate(() => localStorage.getItem('smena.settings.v1')), null);

    await page.click('[data-action="reset-settings"]');
    await wait(page, 200);
    await page.keyboard.press('Escape');
    await wait(page, 150);
    assert.equal(await page.locator('#confirm').isHidden(), true);

    await page.click('[data-action="reset-settings"]');
    await wait(page, 200);
    await page.click('#confirm-ok');
    await wait(page, 350);
    const reset = await page.evaluate(() => ({
      stored: localStorage.getItem('smena.settings.v1'),
      mainHidden: document.querySelector('#main').hidden,
      setupHidden: document.querySelector('#setup').hidden,
      title: document.querySelector('#setup-title').innerText,
      saveLabel: document.querySelector('#setup-save-label').textContent,
      closeHidden: document.querySelector('#setup-close').hidden,
      timeHidden: document.querySelector('#setup-time').hidden,
      rate: document.querySelector('#rate-input').value,
      date: document.querySelector('#anchor-date').value,
      time: document.querySelector('#anchor-time').value,
      preset: document.querySelector('[data-preset].is-active')?.dataset.preset,
      locked: document.documentElement.classList.contains('is-locked'),
    }));
    assert.deepEqual(reset, {
      stored: null,
      mainHidden: true,
      setupHidden: false,
      title: 'Деньги идут,\nпока вы работаете.',
      saveLabel: 'Начать считать',
      closeHidden: true,
      timeHidden: false,
      rate: '5000',
      date: '2026-12-31',
      time: '09:00',
      preset: '2/2',
      locked: true,
    });

    await page.click('#setup-save');
    await wait(page, 350);
    assert.equal(await page.locator('#main').isVisible(), true);
    assert.equal(await page.locator('#setup').isHidden(), true);
    assert.equal(await page.locator('.tab.is-active').getAttribute('data-tab'), 'now');
    const home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ИДЁТ');
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')));
    assert.equal(stored.rate, 5000);
    assert.equal(stored.workDays, 2);
  } finally {
    await context.close();
  }
});

const SALARY_SETTINGS = {
  rateMode: 'salary',
  rate: 5000,
  salary: 150900,
  regionalCoefficient: 1.3,
  taxEnabled: true,
  workDays: 2,
  restDays: 2,
  nightDays: 2,
  nightRestDays: 2,
  shiftDurationMin: 720,
  shiftStart: '08:00',
  nightStart: '20:00',
  anchorDate: '2026-10-01',
  overtimeDates: [],
  scheduleOverrides: {},
};

test('оклад, районный коэффициент, НДФЛ и смены 2 день / 2 отдых / 2 ночь / 2 отдых', async () => {
  const { context, page, pageLogs } = await openPage({ parts: [2026, 10, 5, 22, 0, 0], width: 375, height: 812 });
  try {
    // Онбординг: выбираем оклад.
    await page.click('[data-rate-mode="salary"]');
    await wait(page, 200);
    assert.equal(await page.locator('#salary-block').isVisible(), true);
    assert.equal(await page.locator('#rate-block').isHidden(), true);
    assert.equal(await page.locator('#tax-toggle').isChecked(), true);
    assert.equal(await page.locator('#salary-input').inputValue(), '');
    assert.equal(await page.locator('#coeff-input').inputValue(), '1');

    await page.fill('#salary-input', '150900');
    await page.locator('#salary-input').blur();
    await page.fill('#coeff-input', '1,3');
    await page.locator('#coeff-input').blur();
    assert.equal(await page.locator('#coeff-input').inputValue(), '1,3');
    assert.equal(
      norm(await page.locator('#rate-hint').innerText()),
      'Оклад 150 900 ₽ × коэффициент 1,3 = 196 170 ₽ в месяц до НДФЛ. 13% НДФЛ — на руки ≈ 170 668 ₽ в месяц. Норма октября 2026 — 176 ч; ночной час — 40% часовой ставки.'
    );

    // Пресет 2/2/2/2: 2 дневные, 2 выходных, 2 ночные, 2 выходных.
    await page.click('[data-preset="2/2/2/2"]');
    await wait(page, 200);
    assert.equal(await page.locator('[data-preset].is-active').getAttribute('data-preset'), '2/2/2/2');
    assert.equal(await page.locator('#work-value').innerText(), '2');
    assert.equal(await page.locator('#rest-value').innerText(), '2');
    assert.equal(await page.locator('#night-value').innerText(), '2');
    assert.equal(await page.locator('#night-rest-value').innerText(), '2');
    assert.equal(await page.locator('[data-duration].is-active').getAttribute('data-duration'), '720');
    assert.equal(await page.locator('#night-start-field').isVisible(), true);
    assert.equal(await page.locator('#night-start').inputValue(), '20:00');
    assert.equal(
      norm(await page.locator('#cycle-hint').innerText()),
      '2 дневные смены → 2 выходных → 2 ночные смены → 2 выходных. Цикл — 8 дней. Ночная смена 20:00–08:00: ночных часов 8 ч за смену, доплата 40% часовой ставки месяца. Ночное окно — 22:00–06:00.'
    );

    await page.fill('#anchor-date', '2026-10-01');
    await page.fill('#anchor-time', '08:00');
    await wait(page, 200);
    assert.equal(
      norm(await page.locator('#anchor-hint').innerText()),
      '1 октября 2026, 08:00 — первая дневная смена. Дальше — 2 дневные смены → 2 выходных → 2 ночные смены → 2 выходных.'
    );

    // Валидация оклада и коэффициента.
    await page.fill('#salary-input', '0');
    await page.click('#setup-save');
    await wait(page, 160);
    assert.equal(norm(await page.locator('#toast').innerText()), 'Укажите оклад больше нуля');
    assert.equal(await page.locator('#salary-input').evaluate((el) => el.classList.contains('is-invalid')), true);
    assert.equal(await page.locator('#setup').isVisible(), true);

    await page.fill('#salary-input', '150900');
    await page.fill('#coeff-input', '0,5');
    await page.click('#setup-save');
    await wait(page, 160);
    assert.equal(norm(await page.locator('#toast').innerText()), 'Районный коэффициент — от 1 до 5 (например, 1,3)');
    assert.equal(await page.locator('#coeff-input').evaluate((el) => el.classList.contains('is-invalid')), true);
    assert.equal(await page.locator('#setup').isVisible(), true);

    await page.fill('#coeff-input', '1,3');
    await page.locator('#coeff-input').blur();
    await page.click('#setup-save');
    await wait(page, 350);
    assert.equal(await page.locator('#setup').isHidden(), true);
    assert.equal(await page.locator('#main').isVisible(), true);

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')));
    assert.deepEqual(stored, SALARY_SETTINGS);

    // Главный экран: идёт ночная смена 5 октября 20:00–08:00, оклад × 1,3, НДФЛ 13%.
    await page.evaluate(() => window.__setTime(2026, 10, 5, 23, 0, 0));
    await wait(page, 260);
    const home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ИДЁТ');
    assert.equal(home.tag, '20:00 — 08:00 +1');
    assert.equal(home.kicker, 'Начислено за смену на руки');
    assert.equal(home.meta, 'из 13 769,80 ₽ за смену · ночная');
    const hero = moneyNumber(home.hero);
    // За 3 часа: оклад 3/12 + 1 ночной час (22:00–23:00), минус НДФЛ.
    assert.ok(hero > 3048 && hero < 3062, `hero=${hero}`);
    assert.ok(moneyNumber(home.today) > 3048 && moneyNumber(home.today) < 3062, `today=${home.today}`);
    // За месяц: 2 дневные смены + 3 часа ночной 5 октября, минус НДФЛ.
    assert.ok(moneyNumber(home.month) > 24382 && moneyNumber(home.month) < 24396, `month=${home.month}`);
    assert.match(home.month, /₽$/);
    assert.match(home.right, /^Осталось 8 ч 5[89] мин$/);
    assert.match(home.left, /^Прошло 3 ч 00 мин$/);
    assert.match(home.next, /СЛЕДУЮЩАЯ СМЕНА · НОЧНАЯ/);
    assert.match(home.next, /вторник, 6 октября/);
    assert.match(norm(home.next), /20:00 — 08:00 \+1 · 13 769,80 ₽/);
    assert.equal(home.weekToday, 'ПН 5 20:00');
    assert.equal(await page.locator('.week-day.is-night').count(), 2);
    assert.equal(home.overflowX, 0);
    assert.ok(home.heroOverflow <= 1, `heroOverflow=${home.heroOverflow}`);
    assert.equal(norm(await text(page, '.stat-card:nth-child(2) .stat-sub')), 'октябрь · на руки');

    // График: октябрь 2026, 16 смен, из них 8 ночных по 8 часов.
    await page.click('.tab[data-tab="schedule"]');
    await wait(page, 320);
    const sched = await page.evaluate(() => {
      const tc = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
      return {
        heading: tc('.view-head h1'),
        label: tc('.summary-label'),
        summary: tc('.summary-amount'),
        meta: tc('.summary-meta'),
        selectedDay: document.querySelector('.cal-day.is-selected')?.dataset.day,
        workDays: document.querySelectorAll('.cal-day.is-work').length,
        nightDays: document.querySelectorAll('.cal-day.is-night').length,
        liveDays: document.querySelectorAll('.cal-day.is-live').length,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    assert.equal(sched.heading, 'Октябрь 2026');
    assert.equal(sched.label, 'Заработано с начала месяца · на руки');
    assert.ok(moneyNumber(sched.summary) > 24382 && moneyNumber(sched.summary) < 24396, `summary=${sched.summary}`);
    assert.equal(sched.meta, '16 смен, план 195 492,32 ₽, ночных 8 · 64 ч');
    assert.equal(sched.selectedDay, '5');
    assert.equal(sched.workDays, 16);
    assert.equal(sched.nightDays, 8);
    assert.equal(sched.liveDays, 1);
    assert.equal(sched.overflowX, 0);

    let detail = norm(await text(page, '#day-detail'));
    assert.match(detail, /Сейчас · ночная смена/i);
    assert.match(detail, /Понедельник, 5 октября/);
    assert.match(detail, /Идёт сейчас/);
    assert.match(detail, /20:00 — 08:00 \+1 день/);
    assert.match(detail, /ночных часов: 8 ч/);
    assert.match(detail, /Начислено на руки/);
    assert.match(detail, /Оклад за смену/);
    assert.match(detail, /Ночные 8 ч/);
    assert.match(detail, /НДФЛ 13%/);
    assert.match(detail, /Сумма на руки — за вычетом НДФЛ/);

    const nightParts = await page.evaluate(() => {
      const t = (selector) => document.querySelector(selector)?.innerText ?? null;
      return { amount: t('#detail-amount'), base: t('#detail-base'), night: t('#detail-night'), tax: t('#detail-tax') };
    });
    const baseNow = moneyNumber(nightParts.base);
    const nightNow = moneyNumber(nightParts.night);
    const taxNow = moneyNumber(nightParts.tax);
    const netNow = moneyNumber(nightParts.amount);
    assert.ok(baseNow > 3059 && baseNow < 3066, `base=${baseNow}`);
    assert.ok(nightNow > 445 && nightNow < 446.5, `night=${nightNow}`);
    assert.ok(taxNow > 455 && taxNow < 457.5, `tax=${taxNow}`);
    assert.ok(Math.abs(baseNow + nightNow - taxNow - netNow) <= 0.02, 'части смены должны сходиться с суммой на руки');

    // Дневная смена 1 октября: завершена, без ночных, с НДФЛ.
    await page.click('.cal-day[data-day="1"]');
    await wait(page, 260);
    detail = norm(await text(page, '#day-detail'));
    assert.match(detail, /СМЕНА Четверг, 1 октября/);
    assert.match(detail, /Завершена/);
    assert.match(detail, /08:00 — 20:00/);
    assert.match(detail, /Заработано на руки/);
    assert.match(detail, /10 666,74 ₽/);
    assert.match(detail, /Оклад за смену/);
    assert.match(detail, /12 260,63 ₽/);
    assert.match(detail, /1 593,88 ₽/);
    assert.doesNotMatch(detail, /Ночные/);

    // Ноябрь: план месяца и оклад в сводке.
    await page.click('[data-month-delta="1"]');
    await wait(page, 320);
    const nov = await page.evaluate(() => {
      const tc = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
      return {
        heading: tc('.view-head h1'),
        label: tc('.summary-label'),
        summary: tc('.summary-amount'),
        meta: tc('.summary-meta'),
        workDays: document.querySelectorAll('.cal-day.is-work').length,
        nightDays: document.querySelectorAll('.cal-day.is-night').length,
      };
    });
    assert.equal(nov.heading, 'Ноябрь 2026');
    assert.equal(nov.label, 'План на месяц · на руки');
    assert.equal(nov.summary, '194 462,85 ₽');
    assert.equal(nov.meta, '15 смен, ночных 7 · 56 ч, оклад 196 170 ₽ до НДФЛ');
    assert.equal(nov.workDays, 15);
    assert.equal(nov.nightDays, 7);

    // Январь 2027: праздничные ночные смены (1 и 2 января) — отдельный цвет, не как праздничные дневные.
    await page.click('[data-month-delta="1"]');
    await wait(page, 260);
    await page.click('[data-month-delta="1"]');
    await wait(page, 320);
    const janColors = await page.evaluate(() => {
      const color = (selector) => {
        const el = document.querySelector(selector);
        return el ? getComputedStyle(el).color : null;
      };
      return {
        heading: document.querySelector('.view-head h1')?.textContent.replace(/\s+/g, ' ').trim(),
        double: document.querySelectorAll('.cal-day.is-double').length,
        doubleNight: document.querySelectorAll('.cal-day.is-double-night').length,
        holiday: document.querySelectorAll('.cal-day.is-holiday').length,
        dayDoubleColor: color('.cal-day.is-double:not(.is-double-night) .cal-time'),
        nightDoubleColor: color('.cal-day.is-double-night .cal-time'),
        nightRegularColor: color('.cal-day.is-night:not(.is-double) .cal-time'),
      };
    });
    assert.equal(janColors.heading, 'Январь 2027');
    assert.equal(janColors.double, 4);
    assert.equal(janColors.doubleNight, 2);
    assert.equal(janColors.holiday, 8);
    assert.ok(janColors.dayDoubleColor && janColors.nightDoubleColor && janColors.nightRegularColor);
    assert.notEqual(janColors.nightDoubleColor, janColors.dayDoubleColor);
    assert.notEqual(janColors.nightDoubleColor, janColors.nightRegularColor);

    // Настройки: сводка по окладу, НДФЛ и ночным сменам.
    await page.click('#header-settings');
    await wait(page, 300);
    let settingsText = norm(await text(page, '#view-settings'));
    assert.match(settingsText, /2\/2 \+ 2\/2 ночь · цикл 8 дней/);
    assert.match(settingsText, /Оклад 150 900 ₽ × 1,3 = 196 170 ₽\/мес до НДФЛ/);
    assert.match(settingsText, /13% · на руки ≈ 170 668 ₽\/мес \(без ночных\)/);
    assert.match(settingsText, /2 ночные смены, затем 2 выходных · старт 20:00 · ночных 8 ч · \+40% за час \(22:00–06:00\)/);
    assert.match(settingsText, /1 октября 2026, 08:00 · дневная/);
    assert.match(settingsText, /Работает офлайн/);

    // Редактирование: форма открывается в режиме «Оклад», НДФЛ можно отключить.
    await page.click('[data-action="edit-settings"]');
    await wait(page, 300);
    assert.equal(await page.locator('[data-rate-mode].is-active').getAttribute('data-rate-mode'), 'salary');
    assert.equal(await page.locator('#salary-input').inputValue(), '150900');
    assert.equal(await page.locator('#coeff-input').inputValue(), '1,3');
    assert.equal(await page.locator('#tax-toggle').isChecked(), true);
    assert.equal(await page.locator('[data-preset].is-active').getAttribute('data-preset'), '2/2/2/2');
    assert.equal(await page.locator('#night-start').inputValue(), '20:00');
    assert.equal(await page.locator('#anchor-date').inputValue(), '2026-10-01');
    assert.equal(await page.locator('#anchor-time').inputValue(), '08:00');

    await page.click('.switch-row');
    await wait(page, 160);
    assert.equal(await page.locator('#tax-toggle').isChecked(), false);
    assert.doesNotMatch(norm(await page.locator('#rate-hint').innerText()), /на руки/);
    assert.match(norm(await page.locator('#rate-hint').innerText()), /196 170 ₽ в месяц до НДФЛ\. Норма октября 2026 — 176 ч/);

    await page.click('#setup-save');
    await wait(page, 300);
    assert.equal(await page.locator('#setup').isHidden(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')).taxEnabled), false);
    settingsText = norm(await text(page, '#view-settings'));
    assert.match(settingsText, /НДФЛ Не вычитается — суммы без НДФЛ/);

    // Без НДФЛ суммы показываются до налога.
    await page.evaluate(() => window.__setTime(2026, 10, 5, 23, 0, 0));
    await page.click('.tab[data-tab="now"]');
    await wait(page, 260);
    const grossHome = await homeInfo(page);
    assert.equal(grossHome.kicker, 'Начислено за смену');
    assert.equal(grossHome.meta, 'из 15 827,35 ₽ за смену · ночная');
    const grossHero = moneyNumber(grossHome.hero);
    assert.ok(grossHero > 3505 && grossHero < 3520, `grossHero=${grossHero}`);
    assert.ok(moneyNumber(grossHome.month) > 28026 && moneyNumber(grossHome.month) < 28040, `month=${grossHome.month}`);
    assert.equal(norm(await text(page, '.stat-card:nth-child(2) .stat-sub')), 'октябрь');
    assert.equal(grossHome.overflowX, 0);
    assert.deepEqual(pageLogs, []);
  } finally {
    await context.close();
  }
});

test('регрессия: смена 31 декабря при старте графика в этот день не стоит как весь месячный оклад', async () => {
  const settings = {
    rateMode: 'salary',
    rate: 5000,
    salary: 150900,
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
    overtimeDates: [],
    scheduleOverrides: {},
  };
  const { context, page, pageLogs } = await openPage({ parts: [2026, 12, 31, 16, 41, 0], settings });
  try {
    const home = await homeInfo(page);
    assert.equal(home.state, 'СМЕНА ИДЁТ');
    assert.equal(home.tag, '07:00 — 19:00');
    assert.equal(home.kicker, 'Начислено за смену на руки');
    assert.equal(home.meta, 'из 8 752,20 ₽ за смену');
    // Декабрь 2026: 15 смен по циклу 2/2, значит смена стоит 150 900 / 15 × 0,87 = 8 752,20 ₽ на руки.
    const hero = moneyNumber(home.hero);
    assert.ok(hero > 7055 && hero < 7072, `hero=${hero}`);
    assert.ok(moneyNumber(home.today) > 7055 && moneyNumber(home.today) < 7072, `today=${home.today}`);
    assert.ok(moneyNumber(home.month) > 7055 && moneyNumber(home.month) < 7072, `month=${home.month}`);
    assert.match(home.left, /^Прошло 9 ч 41 мин$/);
    assert.match(home.right, /^Осталось 2 ч 18 мин$/);
    assert.match(home.next, /пятница, 1 января 2027/);
    // 1 января 2027 — праздник по ст. 112 ТК: смена оплачивается только ×2 за 11,25 ч по ставке января.
    assert.match(home.next, /СЛЕДУЮЩАЯ СМЕНА · ПРАЗДНИК ×2/);
    assert.match(norm(home.next), /07:00 — 19:00 · 24 615,56 ₽/);
    assert.equal(home.overflowX, 0);
    assert.ok(home.heroOverflow <= 1, `heroOverflow=${home.heroOverflow}`);

    // Декабрь: в календаре одна смена, план месяца — одна смена, а не весь оклад.
    await page.click('.tab[data-tab="schedule"]');
    await wait(page, 320);
    const dec = await page.evaluate(() => {
      const tc = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
      return {
        heading: tc('.view-head h1'),
        label: tc('.summary-label'),
        summary: tc('.summary-amount'),
        meta: tc('.summary-meta'),
        workDays: document.querySelectorAll('.cal-day.is-work').length,
        selectedDay: document.querySelector('.cal-day.is-selected')?.dataset.day,
        detail: document.querySelector('#day-detail')?.innerText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim(),
      };
    });
    assert.equal(dec.heading, 'Декабрь 2026');
    assert.equal(dec.label, 'Заработано с начала месяца · на руки');
    assert.ok(moneyNumber(dec.summary) > 7055 && moneyNumber(dec.summary) < 7072, `summary=${dec.summary}`);
    assert.equal(dec.meta, '1 смена, план 8 752,20 ₽');
    assert.equal(dec.workDays, 1);
    assert.equal(dec.selectedDay, '31');
    assert.match(dec.detail, /Сейчас/i);
    assert.match(dec.detail, /07:00 — 19:00/);
    assert.match(dec.detail, /Начислено на руки/);
    assert.match(dec.detail, /Оклад за смену/);
    assert.match(dec.detail, /НДФЛ 13%/);
    assert.doesNotMatch(dec.detail, /Ночные/);

    // Январь 2027: 15 смен; 1, 4, 5 и 8 января — праздники по ТК и оплачиваются только ×2 (без оклада сверху).
    // План на руки: 150 900 (оклад по 11 обычным сменам) + 4 × 28 293,75 = 264 075 ₽ до НДФЛ, то есть 229 745,25 ₽.
    await page.click('[data-month-delta="1"]');
    await wait(page, 320);
    const jan = await page.evaluate(() => {
      const tc = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
      return {
        heading: tc('.view-head h1'),
        label: tc('.summary-label'),
        summary: tc('.summary-amount'),
        meta: tc('.summary-meta'),
        workDays: document.querySelectorAll('.cal-day.is-work').length,
        doubleDays: document.querySelectorAll('.cal-day.is-double').length,
        holidayDays: document.querySelectorAll('.cal-day.is-holiday').length,
        selectedDay: document.querySelector('.cal-day.is-selected')?.dataset.day,
        detail: document.querySelector('#day-detail')?.innerText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim(),
      };
    });
    assert.equal(jan.heading, 'Январь 2027');
    assert.equal(jan.label, 'План на месяц · на руки');
    assert.equal(jan.summary, '229 745,25 ₽');
    assert.equal(jan.meta, '15 смен, оклад 150 900 ₽ до НДФЛ');
    assert.equal(jan.workDays, 15);
    assert.equal(jan.doubleDays, 4);
    assert.equal(jan.holidayDays, 8);
    assert.equal(jan.selectedDay, '1');
    assert.match(jan.detail, /Праздник ×2/i);
    assert.match(jan.detail, /Предстоит/);
    assert.match(jan.detail, /За смену на руки/);
    assert.match(jan.detail, /24 615,56 ₽/);
    assert.doesNotMatch(jan.detail, /Оклад за смену/);
    assert.match(jan.detail, /28 293,75 ₽/);
    assert.match(jan.detail, /НДФЛ 13%/);
    assert.match(jan.detail, /3 678,19 ₽/);
    assert.doesNotMatch(jan.detail, /Переработка ×2/i);
    assert.deepEqual(pageLogs, []);
  } finally {
    await context.close();
  }
});

test('праздники по ТК, переработка ×2 и ручное редактирование графика: добавить, удалить, вернуть', async () => {
  const settings = {
    rateMode: 'salary',
    rate: 5000,
    salary: 150900,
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
    overtimeDates: [],
    scheduleOverrides: {},
  };
  const { context, page, pageLogs } = await openPage({ parts: [2026, 12, 31, 16, 41, 0], settings });
  try {
    const detailText = async () => norm(await text(page, '#day-detail'));
    const detailAmount = async () => moneyNumber(await text(page, '#day-detail #detail-amount'));
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('smena.settings.v1')));
    const summary = () =>
      page.evaluate(() => {
        const tc = (selector) => document.querySelector(selector)?.textContent?.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim() ?? null;
        return { label: tc('.summary-label'), amount: tc('.summary-amount'), meta: tc('.summary-meta') };
      });

    await page.click('.tab[data-tab="schedule"]');
    await wait(page, 320);

    // 31 декабря: плановая смена. Отмечаем переработкой и снимаем отметку.
    const before = await detailAmount();
    assert.match(await detailText(), /Начислено на руки/);
    assert.match(await detailText(), /Оклад за смену/);
    assert.equal(await page.locator('#day-detail [data-action="toggle-overtime"]').isVisible(), true);
    assert.equal(norm(await text(page, '#day-detail [data-action="toggle-overtime"]')), 'Переработка ×2');
    assert.equal(await page.locator('#day-detail [data-action="reset-shift"]').count(), 0);
    await page.click('#day-detail [data-action="toggle-overtime"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'Переработка отмечена: оплата ×2');
    let saved = await stored();
    assert.deepEqual(saved.overtimeDates, ['2026-12-31']);
    assert.deepEqual(saved.scheduleOverrides, {});
    let det = await detailText();
    assert.match(det, /Сейчас · переработка ×2/i);
    assert.match(det, /Переработка ×2/);
    // Отмеченная смена получает только ×2: за 9 ч 41 мин из 12 ч это ~13 543 ₽ на руки, без оклада сверху.
    assert.match(det, /13 5\d\d,\d\d ₽/);
    assert.doesNotMatch(det, /Оклад за смену/);
    const markedAmount = await detailAmount();
    assert.ok(markedAmount > before + 6000 && markedAmount < before + 6700, `before=${before}, marked=${markedAmount}`);
    assert.equal(norm(await text(page, '#day-detail [data-action="toggle-overtime"]')), 'Убрать переработку');
    await page.click('#day-detail [data-action="toggle-overtime"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'Отметка переработки убрана');
    saved = await stored();
    assert.deepEqual(saved.overtimeDates, []);
    assert.doesNotMatch(await detailText(), /Сейчас · переработка ×2/i);
    assert.equal(await page.locator('#day-detail .breakdown-row.is-extra').count(), 0);
    assert.match(await detailText(), /Оклад за смену/);
    assert.equal(norm(await text(page, '#day-detail [data-action="toggle-overtime"]')), 'Переработка ×2');
    const unmarkedAmount = await detailAmount();
    assert.ok(unmarkedAmount > before - 1 && unmarkedAmount < before + 15, `before=${before}, unmarked=${unmarkedAmount}`);

    // Январь 2027: 15 плановых смен, 4 из них — праздники по ТК (1, 4, 5, 8 января), они ×2 за 11,25 ч без оклада сверху.
    await page.click('[data-month-delta="1"]');
    await wait(page, 320);
    const janCalendar = await page.evaluate(() => ({
      heading: document.querySelector('.view-head h1')?.textContent.replace(/\s+/g, ' ').trim(),
      work: document.querySelectorAll('.cal-day.is-work').length,
      double: document.querySelectorAll('.cal-day.is-double').length,
      holiday: document.querySelectorAll('.cal-day.is-holiday').length,
      night: document.querySelectorAll('.cal-day.is-night').length,
      selected: document.querySelector('.cal-day.is-selected')?.dataset.day,
    }));
    assert.deepEqual(janCalendar, { heading: 'Январь 2027', work: 15, double: 4, holiday: 8, night: 0, selected: '1' });
    assert.deepEqual(await summary(), {
      label: 'План на месяц · на руки',
      amount: '229 745,25 ₽',
      meta: '15 смен, оклад 150 900 ₽ до НДФЛ',
    });
    det = await detailText();
    assert.match(det, /ПРАЗДНИК ×2/);
    assert.match(det, /Предстоит/);
    assert.match(det, /За смену на руки/);
    assert.match(det, /24 615,56 ₽/);
    assert.doesNotMatch(det, /Оклад за смену/);
    assert.match(det, /28 293,75 ₽/);
    assert.match(det, /НДФЛ 13%/);
    assert.match(det, /3 678,19 ₽/);
    assert.equal(await page.locator('#day-detail [data-action="toggle-overtime"]').count(), 0);
    assert.equal(await page.locator('#day-detail [data-action="remove-shift"]').isVisible(), true);
    assert.equal(await page.locator('#day-detail [data-action="reset-shift"]').count(), 0);

    // 10 января — выходной (не праздник). Добавляем смену вручную.
    await page.click('.cal-day[data-day="10"]');
    await wait(page, 260);
    assert.match(await detailText(), /Выходной/);
    assert.equal(await page.locator('#day-detail [data-action="add-shift"][data-shift-type="day"]').isVisible(), true);
    assert.equal(await page.locator('#day-detail [data-action="add-shift"][data-shift-type="night"]').count(), 0);
    assert.equal(await page.locator('#day-detail [data-action="toggle-overtime"]').count(), 0);
    await page.click('#day-detail [data-action="add-shift"][data-shift-type="day"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'Смена добавлена');
    saved = await stored();
    assert.deepEqual(saved.scheduleOverrides, { '2027-01-10': 'day' });
    det = await detailText();
    assert.match(det, /СМЕНА · ВРУЧНУЮ/);
    assert.match(det, /07:00 — 19:00/);
    assert.match(det, /За смену на руки/);
    // В январе 16 смен, 4 праздничных; оклад делится на 12 обычных смен: 150 900 / 12 = 12 575 ₽ до НДФЛ.
    assert.match(det, /10 940,25 ₽/);
    assert.match(det, /12 575,00 ₽/);
    assert.match(det, /1 634,75 ₽/);
    assert.deepEqual(await summary(), {
      label: 'План на месяц · на руки',
      amount: '229 745,25 ₽',
      meta: '16 смен, оклад 150 900 ₽ до НДФЛ',
    });
    assert.equal(await page.locator('#day-detail [data-action="reset-shift"]').isVisible(), true);
    assert.match(await page.locator('.cal-day[data-day="10"]').getAttribute('class'), /is-work/);
    assert.doesNotMatch(await page.locator('.cal-day[data-day="10"]').getAttribute('class'), /is-double/);

    // Добавленную смену отмечаем переработкой ×2.
    await page.click('#day-detail [data-action="toggle-overtime"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'Переработка отмечена: оплата ×2');
    saved = await stored();
    assert.deepEqual(saved.overtimeDates, ['2027-01-10']);
    det = await detailText();
    assert.match(det, /ПЕРЕРАБОТКА ×2 · ВРУЧНУЮ/);
    // Переработка оплачивается только ×2: 28 293,75 ₽ до НДФЛ, 24 615,56 ₽ на руки; оклада сверху нет.
    assert.match(det, /24 615,56 ₽/);
    assert.match(det, /28 293,75 ₽/);
    assert.match(det, /3 678,19 ₽/);
    assert.doesNotMatch(det, /Оклад за смену/);
    assert.deepEqual(await summary(), {
      label: 'План на месяц · на руки',
      amount: '254 360,81 ₽',
      meta: '16 смен, оклад 150 900 ₽ до НДФЛ',
    });
    assert.match(await page.locator('.cal-day[data-day="10"]').getAttribute('class'), /is-double/);

    // «Вернуть по графику»: ручная смена и её отметка переработки исчезают.
    await page.click('#day-detail [data-action="reset-shift"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'График возвращён к циклу');
    saved = await stored();
    assert.deepEqual(saved.scheduleOverrides, {});
    assert.deepEqual(saved.overtimeDates, []);
    assert.match(await detailText(), /Выходной/);
    assert.deepEqual(await summary(), {
      label: 'План на месяц · на руки',
      amount: '229 745,25 ₽',
      meta: '15 смен, оклад 150 900 ₽ до НДФЛ',
    });

    // 12 января — плановая смена. Удаляем её, затем возвращаем по графику.
    await page.click('.cal-day[data-day="12"]');
    await wait(page, 260);
    det = await detailText();
    assert.match(det, /СМЕНА Вторник, 12 января/);
    assert.match(det, /07:00 — 19:00/);
    // Обычная смена января: 150 900 / 11 = 13 718,18 ₽ до НДФЛ → 11 934,82 ₽ на руки.
    assert.match(det, /11 934,82 ₽/);
    assert.match(det, /13 718,18 ₽/);
    await page.click('#day-detail [data-action="remove-shift"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'Смена удалена');
    saved = await stored();
    assert.deepEqual(saved.scheduleOverrides, { '2027-01-12': 'off' });
    assert.match(await detailText(), /Выходной/);
    assert.deepEqual(await summary(), {
      label: 'План на месяц · на руки',
      amount: '229 745,25 ₽',
      meta: '14 смен, оклад 150 900 ₽ до НДФЛ',
    });
    assert.doesNotMatch(await page.locator('.cal-day[data-day="12"]').getAttribute('class'), /is-work/);
    assert.equal(await page.locator('#day-detail [data-action="reset-shift"]').isVisible(), true);
    await page.click('#day-detail [data-action="reset-shift"]');
    await wait(page, 320);
    assert.equal(norm(await text(page, '#toast')), 'График возвращён к циклу');
    saved = await stored();
    assert.deepEqual(saved.scheduleOverrides, {});
    det = await detailText();
    assert.match(det, /07:00 — 19:00/);
    assert.match(det, /11 934,82 ₽/);
    assert.match(await page.locator('.cal-day[data-day="12"]').getAttribute('class'), /is-work/);
    assert.deepEqual(await summary(), {
      label: 'План на месяц · на руки',
      amount: '229 745,25 ₽',
      meta: '15 смен, оклад 150 900 ₽ до НДФЛ',
    });
    assert.deepEqual(pageLogs, []);
  } finally {
    await context.close();
  }
});

test('форма на 430×932: дата и время не перекрываются, подвал заполняет экран до низа', async () => {
  const { context, page, pageLogs } = await openPage({ parts: [2026, 12, 31, 16, 42, 0], width: 430, height: 932 });
  try {
    assert.equal(await page.locator('#setup').isVisible(), true);
    const geom = await page.evaluate(() => {
      const rect = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
      };
      const cards = document.querySelectorAll('#setup-form .form-card');
      const card = cards[cards.length - 1];
      const cardRect = card.getBoundingClientRect();
      const scroll = document.querySelector('#sheet-scroll');
      return {
        innerHeight: window.innerHeight,
        sheet: rect('#setup .sheet'),
        layer: rect('#setup'),
        foot: rect('.sheet-foot'),
        date: rect('#anchor-date'),
        time: rect('#anchor-time'),
        card: { left: cardRect.left, right: cardRect.right },
        scrollOverflowX: scroll.scrollWidth - scroll.clientWidth,
      };
    });
    assert.ok(geom.layer && Math.abs(geom.layer.top) <= 0.5 && Math.abs(geom.layer.bottom - geom.innerHeight) <= 0.5, JSON.stringify(geom.layer));
    assert.ok(Math.abs(geom.sheet.bottom - geom.innerHeight) <= 0.5, `подвал листа не доходит до низа: ${JSON.stringify(geom.sheet)}`);
    assert.ok(Math.abs(geom.foot.bottom - geom.innerHeight) <= 0.5, `футер не у нижнего края: ${JSON.stringify(geom.foot)}`);
    // Поля «Дата» и «Время» идут друг под другом на всю ширину карточки и не наезжают.
    assert.ok(geom.time.top >= geom.date.bottom + 2, `поля перекрываются: ${JSON.stringify(geom.date)} / ${JSON.stringify(geom.time)}`);
    assert.ok(geom.date.width > 300 && geom.time.width > 300, `поля слишком узкие: ${geom.date.width}, ${geom.time.width}`);
    assert.ok(geom.date.left >= geom.card.left - 0.5 && geom.time.right <= geom.card.right + 0.5, 'поля выходят за карточку');
    assert.equal(geom.scrollOverflowX, 0);
    assert.equal(await page.locator('#setup-save').isVisible(), true);
    assert.deepEqual(pageLogs, []);
  } finally {
    await context.close();
  }
});

test('оклад и ночные смены на экране 320 px: форма, главный экран и график без переполнения', async () => {
  {
    const { context, page, pageLogs } = await openPage({ parts: [2026, 10, 5, 23, 0, 0], width: 320, height: 568, settings: SALARY_SETTINGS });
    try {
      const home = await homeInfo(page);
      assert.equal(home.overflowX, 0);
      assert.ok(home.heroOverflow <= 1, `heroOverflow=${home.heroOverflow}`);
      assert.equal(home.weekToday, 'ПН 5 20:00');

      await page.click('.tab[data-tab="schedule"]');
      await wait(page, 320);
      const sched = await page.evaluate(() => {
        const detail = document.querySelector('#day-detail');
        return {
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          detailOverflow: detail ? detail.scrollWidth - detail.clientWidth : 0,
          breakdownOverflow: [...document.querySelectorAll('.breakdown-row, .detail-shift, .summary-meta')].map((el) => el.scrollWidth - el.clientWidth),
          amountFont: parseFloat(getComputedStyle(document.querySelector('#detail-amount')).fontSize),
          dayShiftColor: getComputedStyle(document.querySelector('.cal-day.is-night .cal-time')).color,
          dayShiftColorDay: getComputedStyle(document.querySelector('.cal-day.is-work:not(.is-night) .cal-time')).color,
        };
      });
      assert.equal(sched.overflowX, 0);
      assert.ok(sched.detailOverflow <= 1, `detailOverflow=${sched.detailOverflow}`);
      for (const overflow of sched.breakdownOverflow) assert.ok(overflow <= 1, `overflow=${overflow}`);
      assert.equal(sched.amountFont, 20);
      assert.notEqual(sched.dayShiftColor, sched.dayShiftColorDay);

      // Выходной 7 октября: в графике есть ночные смены, поэтому можно добавить дневную или ночную.
      await page.click('.cal-day[data-day="7"]');
      await wait(page, 240);
      assert.match(norm(await text(page, '#day-detail')), /Выходной/);
      assert.equal(await page.locator('#day-detail [data-action="add-shift"][data-shift-type="day"]').isVisible(), true);
      assert.equal(await page.locator('#day-detail [data-action="add-shift"][data-shift-type="night"]').isVisible(), true);
      assert.equal(await page.locator('#day-detail [data-action="toggle-overtime"]').count(), 0);

      await page.click('.tab[data-tab="settings"]');
      await wait(page, 250);
      await page.click('[data-action="edit-settings"]');
      await wait(page, 300);
      const setupInfo = await page.evaluate(() => {
        const scroll = document.querySelector('#sheet-scroll');
        const elements = [...document.querySelectorAll('#setup-form input:not(.switch-input), #setup-form .form-card, #setup-form .switch-row, #setup-form .time-field, #setup-form .coef-field, #setup-form .stepper-field')];
        const rects = elements.map((el) => ({ label: el.id || el.className, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
        return {
          scrollOverflow: scroll.scrollWidth - scroll.clientWidth,
          bad: rects.filter((r) => r.right > 320.5 || r.left < -0.5),
          visibleField: elements.map((el) => el.id).filter(Boolean),
        };
      });
      assert.equal(setupInfo.scrollOverflow, 0);
      assert.deepEqual(setupInfo.bad, []);
      assert.ok(setupInfo.visibleField.includes('salary-input'));
      assert.ok(setupInfo.visibleField.includes('coeff-input'));
      assert.ok(setupInfo.visibleField.includes('night-start'));

      // Переключение на «За час» и обратно не ломает форму на узком экране.
      await page.click('[data-rate-mode="hour"]');
      await wait(page, 180);
      assert.equal(await page.locator('#rate-block').isVisible(), true);
      assert.equal(await page.locator('#salary-block').isHidden(), true);
      assert.equal(await page.locator('#rate-input').inputValue(), '500');
      await page.click('[data-rate-mode="salary"]');
      await wait(page, 180);
      assert.equal(await page.locator('#salary-block').isVisible(), true);
      assert.equal(await page.locator('#rate-block').isHidden(), true);
      assert.equal(await page.locator('#tax-toggle').isChecked(), true);

      // Кнопка «+» у ночных смен и поле времени не выходят за экран.
      await page.click('[data-step="nightDays"][data-delta="1"]');
      await wait(page, 180);
      assert.equal(await page.locator('#night-value').innerText(), '3');
      const afterStep = await page.evaluate(() => {
        const scroll = document.querySelector('#sheet-scroll');
        return { scrollOverflow: scroll.scrollWidth - scroll.clientWidth };
      });
      assert.equal(afterStep.scrollOverflow, 0);
      assert.deepEqual(pageLogs, []);
    } finally {
      await context.close();
    }
  }
});

test('PWA: манифест, service worker, кэш и работа без сети', async () => {
  const { context, page, pageLogs } = await openPage({
    settings: { ...BASE_SETTINGS, anchorDate: '2026-12-31' },
    blockSw: false,
  });
  try {
    const sw = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return { scope: registration.scope, state: registration.active?.state, scriptURL: registration.active?.scriptURL };
    });
    assert.equal(sw.state, 'activated');
    assert.equal(sw.scriptURL, `${BASE}sw.js`);
    assert.equal(sw.scope, BASE);

    await page.waitForTimeout(600);
    if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(500);
    }
    assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true);

    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      const cache = await caches.open(keys[0]);
      const requests = await cache.keys();
      return { keys, count: requests.length, urls: requests.map((request) => new URL(request.url).pathname) };
    });
    assert.deepEqual(cached.keys, ['smena-v1.2.1']);
    assert.equal(cached.count, 15);
    for (const asset of ['/', '/index.html', '/styles.css', '/app.js', '/calc.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/apple-touch-icon.png']) {
      assert.ok(cached.urls.includes(asset), `в кэше нет ${asset}`);
    }

    const manifest = await page.evaluate(async () => {
      const response = await fetch('./manifest.webmanifest');
      return { ok: response.ok, data: await response.json() };
    });
    assert.equal(manifest.ok, true);
    assert.equal(manifest.data.short_name, 'Смена');
    assert.equal(manifest.data.display, 'standalone');
    assert.equal(manifest.data.icons.length, 3);

    await context.setOffline(true);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(500);
    const offline = await page.evaluate(() => ({
      title: document.title,
      mainHidden: document.querySelector('#main')?.hidden,
      hero: document.querySelector('#hero-amount')?.innerText ?? '',
      state: document.querySelector('.status-pill')?.innerText?.trim(),
      logoOk: document.querySelector('.brand-logo')?.naturalWidth > 0,
      font: getComputedStyle(document.body).fontFamily,
    }));
    assert.equal(offline.title, 'Смена — зарплата в реальном времени');
    assert.equal(offline.mainHidden, false);
    assert.equal(offline.state, 'СМЕНА ИДЁТ');
    assert.ok(moneyNumber(offline.hero) > 2499 && moneyNumber(offline.hero) < 2503, offline.hero);
    assert.equal(offline.logoOk, true);
    assert.match(offline.font, /Manrope/);

    await page.click('.tab[data-tab="schedule"]');
    await wait(page, 300);
    await page.click('[data-month-delta="1"]');
    await wait(page, 300);
    assert.match(norm(await text(page, '.view-head h1')), /^Январь 2027$/);
    await page.click('.tab[data-tab="settings"]');
    await wait(page, 250);
    await page.click('[data-action="edit-settings"]');
    await wait(page, 250);
    assert.equal(await page.locator('#setup').isVisible(), true);
    await page.click('#setup-close');
    await context.setOffline(false);
    assert.deepEqual(pageLogs, []);
  } finally {
    await context.close();
  }
});

test('устойчивость: повреждённые настройки и режим установленного приложения', async () => {
  const broken = [
    '{oops',
    JSON.stringify({ ...BASE_SETTINGS, rate: 0 }),
    JSON.stringify({ ...BASE_SETTINGS, shiftStart: '25:00' }),
    JSON.stringify({ ...BASE_SETTINGS, anchorDate: '2026-02-31' }),
  ];
  for (const rawSettings of broken) {
    const { context, page, pageLogs } = await openPage({ rawSettings });
    try {
      assert.equal(await page.locator('#setup').isVisible(), true, rawSettings);
      assert.equal(await page.locator('#main').isHidden(), true, rawSettings);
      assert.equal(await page.locator('#setup-close').isHidden(), true, rawSettings);
      assert.equal(await page.locator('#rate-input').inputValue(), '5000');
      assert.equal(await page.locator('#anchor-date').inputValue(), '2026-12-31');
      assert.equal(await page.locator('#anchor-time').inputValue(), '09:00');
      assert.deepEqual(pageLogs, []);
    } finally {
      await context.close();
    }
  }

  const { context, page, pageLogs } = await openPage({
    settings: BASE_SETTINGS,
    extraInit: () => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) =>
        query === '(display-mode: standalone)'
          ? {
              matches: true,
              media: query,
              onchange: null,
              addListener() {},
              removeListener() {},
              addEventListener() {},
              removeEventListener() {},
              dispatchEvent() {
                return false;
              },
            }
          : original(query);
    },
  });
  try {
    await page.click('#header-settings');
    await wait(page, 300);
    const settingsText = norm(await text(page, '#view-settings'));
    assert.match(settingsText, /Установлено на iPhone/);
    assert.match(settingsText, /Приложение установлено/);
    assert.doesNotMatch(settingsText, /На экран «Домой»/);
    assert.doesNotMatch(settingsText, /Откройте «Смену» в Safari/);
    assert.deepEqual(pageLogs, []);
  } finally {
    await context.close();
  }
});

/* -------------------------------------------------------------------------- */

const executablePath = findBrowser();
if (!executablePath) {
  console.error('Не найден Edge/Chrome. Установите браузер или задайте PLAYWRIGHT_CHROMIUM_EXECUTABLE.');
  process.exit(2);
}

let passed = 0;
let failed = 0;
let exitCode = 0;
try {
  server = await startServer();
  browser = await chromium.launch({ executablePath, headless: true });
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
      console.log(`✔ ${name}`);
    } catch (error) {
      failed += 1;
      exitCode = 1;
      console.error(`✖ ${name}`);
      console.error(String(error?.stack || error).split('\n').slice(0, 14).join('\n'));
    }
  }
  console.log(`\nИтого: ${passed} пройдено, ${failed} не пройдено.`);
} catch (error) {
  exitCode = 1;
  console.error('Не удалось запустить сквозные проверки:', error);
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
}
process.exit(exitCode);
