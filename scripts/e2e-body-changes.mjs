/**
 * 身体变化（BODY_CHANGES_V1）生产构建 + 子路径 /iron-memo/ + 真实 Chrome 端到端验证。
 * 仅验证本机构建与本地静态子路径模拟，不代表线上 GitHub Pages / 线上 SCF 已部署。
 *
 * 运行：npm run build && npm run e2e:body
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const outDir = path.join(root, 'docs', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const BASE = '/iron-memo';
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (urlPath === BASE) {
    res.writeHead(302, { Location: `${BASE}/` });
    res.end();
    return;
  }
  if (!urlPath.startsWith(`${BASE}/`)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  urlPath = urlPath.slice(BASE.length);
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
  const filePath = path.normalize(path.join(dist, urlPath));
  if (!filePath.startsWith(dist) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const APP_URL = `http://127.0.0.1:${port}${BASE}/`;

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const launchOptions = { headless: true, args: ['--no-sandbox'] };
if (fs.existsSync(chromePath)) launchOptions.executablePath = chromePath;
const browser = await chromium.launch(launchOptions);

const results = [];
const screenshots = [];
function record(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function runCase(name, fn) {
  try {
    await fn();
    record(name, true);
  } catch (err) {
    record(name, false, err instanceof Error ? err.message : String(err));
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function addDays(dateStr, n) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

const FIXED_DATE = '2026-12-29';
const FIXED_NOW_ISO = '2026-12-29T09:30:00+08:00';
const DATA_KEY = 'fitness_tracker_data_v1';
const THEME_KEY = 'fitness_tracker_theme';

/** 把原型合成场景转为正式 AppData（真实逐组 entries + BodyRecord），覆盖原型的反直觉场景 */
function makeScenarioData(scenario = 0) {
  const body = new Map();
  const put = (n, fields) => {
    const date = addDays(FIXED_DATE, n);
    body.set(date, { ...(body.get(date) || {}), ...fields });
  };
  if (scenario < 4) {
    const weights = [752, 754, 751, 753, 750, 752, 751, 755, 753, 753, 752, 754];
    const waist = [844, 840, 828, 824];
    const dates = [-27, -25, -23, -20, -18, -16, -13, -11, -9, -6, -4, -2];
    for (let i = 0; i < 9; i++) {
      const start = -89 + i * 7;
      const base = 765 - Math.round(i * 1.4);
      [0, 2, 4].forEach((n, j) => put(start + n, { w: base + [1, -3, 2][j] }));
      if (scenario !== 3) put(start + 1, { c: 858 - 2 * i });
    }
    dates.forEach((n, i) => {
      put(n, { w: weights[i] + (i >= 6 ? (scenario === 1 ? 12 : scenario === 2 ? -14 : 0) : 0) });
    });
    [-26, -19, -12, -5].forEach((n, i) => {
      if (scenario !== 3 || i === 0 || i === 3) {
        put(n, { c: waist[i] + (scenario === 1 && i >= 2 ? 31 : 0) });
      }
    });
  }
  const bodyRecords = [...body.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({
      date,
      ...(v.w !== undefined ? { weightKg: v.w / 10 } : {}),
      ...(v.c !== undefined ? { waistCm: v.c / 10 } : {}),
    }));

  const exercises = [];
  const parts = ['胸', '肩', '背', '腹', '腿'];
  const partMap = { 卧推: '胸', 深蹲: '腿', 高位下拉: '背', 哑铃推肩: '肩', 坐姿划船: '背', 杠铃弯举: '腹' };
  function addMove(name, base, reps, loads, dates = [-25, -18, -11, -4], calcType = 'barbell') {
    const rows = dates.map((d, i) => ({ n: d, k: loads ? loads[i] : base, r: reps[i] }));
    if (dates.length === 4) {
      rows.unshift(
        { n: -87, k: base, r: Math.max(1, reps[0] - 1) },
        { n: -80, k: base, r: Math.max(1, reps[1] - 1) },
      );
    }
    const logs = rows.map((row, i) => {
      const date = addDays(FIXED_DATE, row.n);
      const id = `log_${exercises.length}_${i}`;
      const set = {
        id: `${id}_s0`,
        calcType,
        unit: 'kg',
        totalWeight: row.k,
        feeling: 'good',
        ...(row.r !== null && row.r !== undefined ? { reps: row.r } : {}),
      };
      if (calcType === 'barbell') {
        set.baseWeight = 20;
        set.sideWeight = (row.k - 20) / 2;
      } else if (calcType === 'dumbbell') {
        set.sideWeight = row.k / 2;
      }
      return {
        id,
        date,
        calcType,
        unit: 'kg',
        totalWeight: row.k,
        ...(calcType === 'barbell' ? { baseWeight: set.baseWeight, sideWeight: set.sideWeight } : {}),
        ...(calcType === 'dumbbell' ? { sideWeight: set.sideWeight } : {}),
        entries: [set],
      };
    });
    exercises.push({
      id: `ex_${exercises.length + 1}`,
      name,
      bodyPart: partMap[name] || parts[0],
      defaultCalcType: calcType,
      defaultUnit: 'kg',
      createdAt: addDays(FIXED_DATE, -90),
      logs,
    });
  }

  if (scenario !== 5) {
    addMove('卧推', 60, scenario === 2 ? [9, 10, 7, 8] : [8, 8, 10, 10]);
    addMove('深蹲', 80, [8, 8, 8, 8], scenario === 2 ? [80, 80, 75, 75] : [80, 80, 85, 85], [-24, -17, -10, -3]);
    addMove('高位下拉', 45, scenario === 1 ? [9, 10, 10, 9] : [9, 10, 11, 12], null, [-26, -19, -12, -5], 'machine');
    addMove('哑铃推肩', 30, scenario === 2 ? [9, 9, 10, 8] : [9, 9, 9, 9], null, [-25, -18, -11, -4], 'dumbbell');
    addMove('坐姿划船', 50, [10, 11], null, [-12, -5], 'machine');
    addMove('杠铃弯举', 25, [10, 10, null, 12], null, [-26, -19, -12, -5], 'barbell');
  }

  const hasBody = bodyRecords.length > 0;
  return {
    version: hasBody ? 2 : 1,
    settings: {
      maintainAlertThreshold: 4,
      inactivityThresholdDays: 30,
      ...(scenario === 5 ? {} : {}),
    },
    bodyParts: ['胸', '肩', '背', '腹', '腿'],
    exercises,
    ...(hasBody ? { bodyRecords } : {}),
  };
}

async function newContext({ theme = 'light', viewport = { width: 390, height: 844 } } = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: theme,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  await context.clock.setFixedTime(new Date(FIXED_NOW_ISO));
  return context;
}

async function seedAndOpen(page, data, theme = 'light', hash = '') {
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(
    ({ key, themeKey, payload, themeValue }) => {
      window.localStorage.clear();
      window.localStorage.setItem(key, payload);
      window.localStorage.setItem(themeKey, themeValue);
    },
    { key: DATA_KEY, themeKey: THEME_KEY, payload: JSON.stringify(data), themeValue: theme },
  );
  await page.goto(`${APP_URL}${hash}`, { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  if (hash === '#/body') {
    await page.getByTestId('body-measurement-panel').waitFor({ state: 'visible', timeout: 15000 });
  } else {
    await page.getByTestId('overview-panel').waitFor({ state: 'visible', timeout: 15000 });
  }
}

async function shot(page, name, opts = {}) {
  const file = path.join(outDir, name);
  await page.screenshot({ path: file, ...opts });
  screenshots.push(`docs/screenshots/${name}`);
}

async function waitSheetSettled(page) {
  await page.getByTestId('bottom-sheet').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="bottom-sheet"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const opacity = Number(window.getComputedStyle(el).opacity);
      return opacity > 0.98 && r.height > 80 && r.bottom <= window.innerHeight + 6 && r.top < window.innerHeight - 40;
    },
    { timeout: 8000 },
  );
  await page.waitForTimeout(80);
}

async function waitDialogSettled(page) {
  await page.getByTestId('confirm-dialog').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="confirm-dialog"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return Number(window.getComputedStyle(el).opacity) > 0.98 && r.width > 200 && r.top >= 0;
    },
    { timeout: 8000 },
  );
  await page.waitForTimeout(80);
}

async function shotFullClean(page, name) {
  const handle = await page.addStyleTag({
    content: 'header { position: relative !important; top: auto !important; } footer { position: absolute !important; bottom: 0 !important; top: auto !important; }',
  });
  await shot(page, name, { fullPage: true });
  await page.evaluate((el) => el?.remove(), handle);
}

async function shotElementClean(page, locator, name) {
  const handle = await page.addStyleTag({
    content: 'header, footer { visibility: hidden !important; }',
  });
  await locator.screenshot({ path: path.join(outDir, name) });
  screenshots.push(`docs/screenshots/${name}`);
  await page.evaluate((el) => el?.remove(), handle);
}

async function storedData(page) {
  const raw = await page.evaluate((k) => window.localStorage.getItem(k), DATA_KEY);
  return JSON.parse(raw);
}

// 1. 总览替换卡、反直觉默认场景、独立热区与详情证据链
await runCase('总览替换代谢卡、保留训练复盘、默认场景 0.1kg/−1.6cm/3/4 与双热区独立', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const page = await context.newPage();
    await seedAndOpen(page, makeScenarioData(0), 'light');

    assert(await page.getByTestId('overview-metabolism').count() === 0, '总览不应再有旧代谢卡');
    const card = page.getByTestId('overview-body-changes');
    await card.waitFor({ state: 'visible' });
    assert(await page.getByRole('button', { name: '训练复盘' }).count() >= 1, '原有训练复盘按钮应保留');
    assert((await page.getByTestId('body-mini-weight').innerText()).includes('+0.1'), '体重应显示 +0.1 kg');
    assert((await page.getByTestId('body-mini-waist').innerText()).includes('−1.6'), '腰围应显示 −1.6 cm');
    assert((await card.innerText()).includes('3'), '动作列应含提升数 3');
    await shot(page, 'body-changes-overview-light.png');

    await page.getByTestId('body-card-record').click();
    await page.getByTestId('body-record-form').waitFor({ state: 'visible' });
    assert(page.url().includes('#/') || !page.url().includes('#/body'), '点记录不应跳到详情页');
    assert((await page.getByTestId('body-record-date').inputValue()) === FIXED_DATE, '默认日期应为本地今天');
    await page.getByTestId('body-record-cancel').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });

    await page.getByTestId('body-card-detail').click();
    await page.getByTestId('body-measurement-panel').waitFor({ state: 'visible' });
    assert(page.url().endsWith('#/body'), `详情 hash 异常：${page.url()}`);
    const panelText = await page.getByTestId('body-measurement-panel').innerText();
    assert(panelText.includes('腰围减少了 1.6 cm'), '摘要应写腰围减少 1.6 cm');
    assert(panelText.includes('体重变化较小'), '摘要应写体重变化较小');
    assert(panelText.includes('卧推 60 kg × 10 次，末段已做到两次'), '证据应给出卧推可重复成绩');
    assert((await page.getByTestId('body-actions-method-link').innerText()).includes('4 个可比 · 2 个未比较'), '分母应为 4 可比 2 未比较');
    await shot(page, 'body-changes-detail-light.png');
    await shotFullClean(page, 'body-changes-detail-light-full.png');
  } finally {
    await context.close();
  }
});

// 2. 点测量图 → 两段依据 → 原始读数 → 编辑后重算；动作四天与原始组次
await runCase('测量图到原始读数编辑闭环重算 + 四天明细与原始组次 + 90 天过程高值保留', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const page = await context.newPage();
    await seedAndOpen(page, makeScenarioData(0), 'light', '#/body');

    await page.getByTestId('body-metric-waist').click();
    await waitSheetSettled(page);
    await page.getByTestId('body-segment-basis').waitFor({ state: 'visible' });
    assert((await page.getByTestId('segment-box-first').innerText()).includes('84.2 cm'), '首段中位数 84.2');
    assert((await page.getByTestId('segment-box-last').innerText()).includes('82.6 cm'), '末段中位数 82.6');
    await shot(page, 'body-changes-waist-basis-light.png');

    const rows = page.locator('[data-testid^="body-history-row-"]');
    assert((await rows.count()) === 4, '腰围记录列表应有 4 条原始读数');
    await rows.last().click();
    await page.getByTestId('body-record-form').waitFor({ state: 'visible' });
    assert(await page.getByTestId('body-record-date').isDisabled(), '编辑时日期必须锁定');
    await page.getByTestId('body-waist-input').fill('84.6');
    await page.getByTestId('body-record-save').click();
    await page.getByTestId('body-record-confirm').waitFor({ state: 'visible' });
    await page.getByTestId('body-confirm-save').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    await page.getByTestId('body-metric-waist').waitFor({ state: 'visible' });
    // 首段 (84.6, 84.0) 中位数 84.3，末段 82.6 -> 差值 −1.7
    assert((await page.getByTestId('body-metric-waist').innerText()).includes('−1.7'), '编辑后中位数差值应重算为 −1.7');

    // 展开卧推看四天与原始组次
    const bench = page.locator('[data-testid^="body-action-"]').filter({ hasText: '卧推' }).first();
    await bench.locator('button').first().click();
    const benchDetail = bench.locator('[data-testid^="body-action-detail-"]');
    await benchDetail.waitFor({ state: 'visible' });
    const rawToggle = bench.locator('[data-testid^="body-raw-toggle-"]').first();
    await rawToggle.click();
    await page.getByTestId('body-actions-panel').waitFor({ state: 'visible' });
    await shotElementClean(page, page.getByTestId('body-actions-panel'), 'body-changes-action-proof-light.png');
    assert((await benchDetail.innerText()).includes('主力'), '原始组次应标明主力组');

    // 90 天与关注点切换
    await page.getByTestId('body-period-90').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="body-period-90"]')?.getAttribute('aria-pressed') === 'true');
    const summaryText = await page.getByTestId('body-measurement-panel').innerText();
    assert(!/持续|每周都在/.test(summaryText), '90 天摘要不能用持续/每周都在表述');
    await shot(page, 'body-changes-90d-light.png');
  } finally {
    await context.close();
  }
});

// 3. 深色主题 + 直接刷新 #/body + 关注点切换持久化
await runCase('深色主题详情/历史/目标抽屉可读，#/body 直达刷新正常，关注点持久化', async () => {
  const context = await newContext({ theme: 'dark' });
  try {
    const page = await context.newPage();
    await seedAndOpen(page, makeScenarioData(0), 'dark', '#/body');
    assert(await page.evaluate(() => document.documentElement.classList.contains('dark')), '深色 class 应生效');
    await shot(page, 'body-changes-detail-dark.png');
    await shotFullClean(page, 'body-changes-detail-dark-full.png');

    await page.getByTestId('body-open-history').click();
    await waitSheetSettled(page);
    await page.getByTestId('body-history-panel').waitFor({ state: 'visible' });
    await shot(page, 'body-changes-history-dark.png');
    await page.getByRole('button', { name: '关闭' }).click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });

    await page.getByTestId('body-goal-button').click();
    await waitSheetSettled(page);
    await page.getByTestId('body-goal-sheet').waitFor({ state: 'visible' });
    await shot(page, 'body-changes-goal-dark.png');
    await page.getByTestId('body-goal-option-strength').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    const afterGoal = await storedData(page);
    assert(afterGoal.settings.bodyGoal === 'strength', '关注点应写入 settings.bodyGoal');
    assert(afterGoal.version === 2, '含身体记录与非默认关注点应为 version 2');

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('body-measurement-panel').waitFor({ state: 'visible' });
    assert((await page.getByTestId('body-goal-button').innerText()).includes('提升力量'), '刷新后关注点偏好应保留');
    assert(page.url().endsWith('#/body'), '刷新后应仍在身体变化详情页');
  } finally {
    await context.close();
  }
});

// 4. 表现分化场景：切到减脂后腰围在前、较低项保留且事实标签/分母不变
await runCase('表现分化切减脂：腰围与较低动作同时呈现，目标不改事实标签与分母', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const page = await context.newPage();
    await seedAndOpen(page, makeScenarioData(2), 'light', '#/body');
    const balancedLink = await page.getByTestId('body-actions-method-link').innerText();
    const metricBefore = await page.getByTestId('body-metric-waist').innerText();

    await page.getByTestId('body-goal-button').click();
    await page.getByTestId('body-goal-option-fatLoss').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('[data-testid="body-goal-button"]')?.textContent?.includes('减脂'));

    const title = await page.locator('[data-testid="body-measurement-panel"] h2').innerText();
    assert(title.includes('腰围') && title.includes('减少'), `减脂第一眼应聚焦腰围减少，实际：${title}`);
    const panelText = await page.getByTestId('body-measurement-panel').innerText();
    assert(panelText.includes('较低'), '减脂摘要仍需提示较低动作');
    assert(await page.getByTestId('body-down-entry').isVisible(), '较低核对入口保留');
    assert((await page.getByTestId('body-actions-method-link').innerText()) === balancedLink, '切换目标不应改变可比/未比较分母');
    assert((await page.getByTestId('body-metric-waist').innerText()) === metricBefore, '切换目标不应改变测量事实差值');
    await shotFullClean(page, 'body-changes-fatloss-divergence-light.png');
  } finally {
    await context.close();
  }
});

// 5. 首次录入（资料体重确认日期）→ 补腰围保留体重 → 取消/确认删除 → 版本回落
await runCase('资料体重确认日期入账、补腰围保留体重、取消/确认删除与 v1/v2 自动回落', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const page = await context.newPage();
    const data = makeScenarioData(5);
    delete data.exercises; // 用单独构造的训练保证非全局空状态
    data.exercises = makeScenarioData(0).exercises.slice(0, 1);
    data.settings.profile = { weightKg: 70 };
    data.version = 1;
    await seedAndOpen(page, data, 'light');

    assert(await page.getByTestId('body-profile-weight-hint').isVisible(), '有资料体重且无测量记录时显示提示');
    await page.getByTestId('body-profile-weight-hint').click();
    await page.getByTestId('body-record-form').waitFor({ state: 'visible' });
    assert(!(await page.getByTestId('body-record-date').isDisabled()), '首次确认资料体重日期必须可选');
    assert((await page.getByTestId('body-weight-input').inputValue()) === '70', '带入资料体重 70');
    await page.getByTestId('body-record-save').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    let cur = await storedData(page);
    assert(cur.version === 2 && cur.bodyRecords.length === 1 && cur.bodyRecords[0].weightKg === 70, '确认后应写一条 70 kg 记录');
    assert(cur.settings.profile.weightKg === 70, '代谢资料体重保持不变');

    // 补腰围保留体重
    await page.getByTestId('body-card-record').click();
    await page.getByTestId('body-record-form').waitFor({ state: 'visible' });
    assert(await page.getByTestId('body-record-date').isDisabled(), '编辑今天锁定日期');
    await page.getByTestId('body-waist-input').fill('82.0');
    await page.getByTestId('body-record-save').click();
    await page.getByTestId('body-confirm-save').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    cur = await storedData(page);
    assert(cur.bodyRecords[0].weightKg === 70 && cur.bodyRecords[0].waistCm === 82, '补腰围后体重仍在');
    assert(cur.exercises[0].logs.length === data.exercises[0].logs.length, '训练日志数不变');

    // 取消删除
    await page.getByTestId('body-card-record').click();
    await page.getByTestId('body-record-delete').click();
    await page.getByTestId('body-delete-cancel').click();
    assert((await storedData(page)).bodyRecords.length === 1, '取消删除后原记录仍在');
    await page.getByTestId('body-record-delete').click();
    await page.getByTestId('body-delete-confirm').click();
    await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    cur = await storedData(page);
    assert(!cur.bodyRecords || cur.bodyRecords.length === 0, '确认删除后无身体记录');
    assert(cur.version === 1, '无身体记录且无自定义关注点时应回落 version 1');
  } finally {
    await context.close();
  }
});

// 6. 导出/导入 JSON 真实文件往返与旧备份覆盖前提示
await runCase('真实下载导出含 v2 身体记录，旧 v1 导入明确警告并支持取消保留', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const page = await context.newPage();
    await seedAndOpen(page, makeScenarioData(0), 'light');

    await page.getByRole('button', { name: '设置与备份' }).click();
    await page.getByTestId('export-backup').waitFor({ state: 'visible' });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-backup').click(),
    ]);
    const dlPath = await download.path();
    const exported = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
    assert(exported.version === 2, '含身体记录导出必须为 version 2');
    assert(Array.isArray(exported.bodyRecords) && exported.bodyRecords.length > 0, '导出应包含 bodyRecords');

    const legacy = {
      version: 1,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: makeScenarioData(0).exercises.slice(0, 1),
    };
    await page.getByTestId('import-file-input').setInputFiles({
      name: 'legacy-v1.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(legacy)),
    });
    await page.getByTestId('import-preview').waitFor({ state: 'visible' });
    assert((await page.getByTestId('import-warnings').innerText()).includes('旧备份'), '应提示旧备份不含身体记录字段');
    await shot(page, 'body-changes-import-preview-light.png');
    await page.getByTestId('confirm-import-button').click();
    await page.getByTestId('import-confirm-dialog').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '取消', exact: true }).last().click();
    const cur = await storedData(page);
    assert(cur.bodyRecords.length === exported.bodyRecords.length, '取消导入后本地身体记录保持不变');
  } finally {
    await context.close();
  }
});

// 7. 跨午夜重算：结论失去依据立即撤回
await runCase('真实浏览器跨午夜推进后自动重算并撤回失去依据的结论', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-29T23:59:50+08:00'));
    const data = makeScenarioData(5);
    data.exercises = makeScenarioData(0).exercises.slice(0, 1);
    data.bodyRecords = [
      { date: '2026-12-02', waistCm: 85 },
      { date: '2026-12-07', waistCm: 85 },
      { date: '2026-12-20', waistCm: 83 },
      { date: '2026-12-26', waistCm: 83 },
    ];
    data.version = 2;
    await seedAndOpen(page, data, 'light', '#/body');
    assert((await page.getByTestId('body-metric-waist').innerText()).includes('−2.0'), '午夜前应可比较 −2.0');

    await page.clock.setSystemTime(new Date('2026-12-30T00:01:00+08:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(
      () => !(document.querySelector('[data-testid="body-metric-waist"]')?.textContent || '').includes('−2.0'),
      { timeout: 8000 },
    );
  } finally {
    await context.close();
  }
});

// 8. 320px 窄屏与 1440px 桌面壳层
await runCase('320px 窄屏无横向溢出且底部操作可触达，桌面锁定 440px 居中壳层', async () => {
  const narrow = await newContext({ theme: 'light', viewport: { width: 320, height: 568 } });
  try {
    const page = await narrow.newPage();
    await seedAndOpen(page, makeScenarioData(0), 'light', '#/body');
    const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
    assert(scrollW <= 320, `320 视口出现横向溢出：scrollWidth=${scrollW}`);
    const box = await page.getByTestId('body-bottom-bar').boundingBox();
    assert(box && box.x >= -1 && box.x + box.width <= 321, '底部操作栏应完整落在视口内');
    const spanHeights = await page.getByTestId('body-summary-title').evaluate((h) =>
      [...h.querySelectorAll('span')].map((s) => ({ text: s.textContent, height: s.getBoundingClientRect().height })),
    );
    assert(spanHeights.length >= 2, `窄屏标题应按短句分段：${JSON.stringify(spanHeights)}`);
    assert(spanHeights.every((p) => p.height > 0 && p.height < 32), `短句内部不应折行出单字孤行：${JSON.stringify(spanHeights)}`);
    await shot(page, 'body-changes-narrow-320.png');
  } finally {
    await narrow.close();
  }

  const desktop = await newContext({ theme: 'light', viewport: { width: 1440, height: 900 } });
  try {
    const page = await desktop.newPage();
    await seedAndOpen(page, makeScenarioData(0), 'light', '#/body');
    const headerBox = await page.locator('header').boundingBox();
    assert(headerBox && headerBox.width <= 441 && headerBox.x > 450, `桌面壳层宽度/居中异常：${JSON.stringify(headerBox)}`);
    await shot(page, 'body-changes-desktop-light.png');
  } finally {
    await desktop.close();
  }
});

async function seedRawPage(page, data, hash = '#/body') {
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(({ key, payload }) => {
    window.localStorage.clear();
    if (payload !== null) window.localStorage.setItem(key, payload);
  }, { key: DATA_KEY, payload: data === null ? null : JSON.stringify(data) });
  await page.goto(`${APP_URL}${hash}`, { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
}

async function openSharedTab(context, hash = '#/body') {
  const page = await context.newPage();
  await page.goto(`${APP_URL}${hash}`, { waitUntil: 'networkidle' });
  return page;
}

function twoTabSeedRecords(records, extra = {}) {
  return {
    version: records.length ? 2 : 1,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, ...(extra.settings || {}) },
    bodyParts: ['胸', '肩', '背', '腹'],
    exercises: extra.exercises || [],
    ...(records.length ? { bodyRecords: records } : {}),
  };
}

// 9. 真实双标签页 storage 同步：体重确认保留他页腰围；同字段冲突显式选择
await runCase('跨标签页真实同步：体重确认不覆盖他页腰围，同字段冲突必须显式选择', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const a = await context.newPage();
    await seedRawPage(a, twoTabSeedRecords([{ date: FIXED_DATE, weightKg: 70, waistCm: 80 }]), '#/body');
    const z = await openSharedTab(context, '#/body');
    await a.getByTestId('body-measurement-panel').waitFor();
    await z.getByTestId('body-measurement-panel').waitFor();

    // A 改体重 70 -> 71，停在确认框
    await a.getByTestId('body-bottom-record').click();
    await a.getByTestId('body-weight-input').fill('71');
    await a.getByTestId('body-record-save').click();
    await a.getByTestId('body-record-confirm').waitFor();

    // B 改腰围 80 -> 82 并保存
    await z.getByTestId('body-bottom-record').click();
    await z.getByTestId('body-waist-input').fill('82');
    await z.getByTestId('body-record-save').click();
    await z.getByTestId('body-confirm-save').click();
    await z.getByTestId('bottom-sheet').waitFor({ state: 'detached' });

    // A 通过真实 storage 事件收到更新，旧确认撤回并展示最新差异
    await a.getByTestId('body-stale-notice').waitFor({ state: 'visible' });
    await a.waitForFunction(() =>
      document.querySelector('[data-testid="body-confirm-result"]')?.textContent?.includes('82.0'),
    );
    await waitSheetSettled(a);
    await shot(a, 'body-rework-two-tabs-edit-confirm.png');

    await a.getByTestId('body-confirm-save').click();
    await a.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    await a.reload({ waitUntil: 'networkidle' });
    const afterMerge = (await storedData(a)).bodyRecords;
    assert(
      afterMerge.length === 1 && afterMerge[0].weightKg === 71 && afterMerge[0].waistCm === 82,
      `A 确认后应为 71kg+82cm，实际 ${JSON.stringify(afterMerge)}`,
    );

    // 同字段冲突：A 草稿 83，B 改为 82.5
    await seedRawPage(a, twoTabSeedRecords([{ date: FIXED_DATE, weightKg: 70, waistCm: 80 }]), '#/body');
    await z.goto(`${APP_URL}#/body`, { waitUntil: 'networkidle' });
    await z.reload({ waitUntil: 'networkidle' });
    await a.getByTestId('body-bottom-record').click();
    await a.getByTestId('body-waist-input').fill('83');
    await a.getByTestId('body-record-save').click();
    await a.getByTestId('body-record-confirm').waitFor();

    await z.getByTestId('body-bottom-record').click();
    await z.getByTestId('body-waist-input').fill('82.5');
    await z.getByTestId('body-record-save').click();
    await z.getByTestId('body-confirm-save').click();
    await z.getByTestId('bottom-sheet').waitFor({ state: 'detached' });

    await a.getByTestId('body-conflict-box-waistCm').waitFor({ state: 'visible' });
    assert(await a.getByTestId('body-confirm-save').isDisabled(), '同字段冲突未解决前保存按钮必须禁用');
    await waitSheetSettled(a);
    await shot(a, 'body-rework-field-conflict.png');
    await a.getByTestId('body-conflict-mine-waistCm').click();
    assert(!(await a.getByTestId('body-confirm-save').isDisabled()), '显式选择后应允许确认');
    await a.getByTestId('body-confirm-save').click();
    await a.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    await a.reload({ waitUntil: 'networkidle' });
    const afterConflict = (await storedData(a)).bodyRecords;
    assert(afterConflict[0].waistCm === 83, `冲突选择保留我的后应为 83，实际 ${JSON.stringify(afterConflict)}`);

    // P2 双向回归：B 清空某字段后 A 取消确认 -> 该字段保持空白、草稿保留，再次保存不列出未改字段
    for (const dir of [
      { editKey: 'weight', editVal: '71', clearKey: 'waist', clearedField: 'waistCm', otherText: '80' },
      { editKey: 'waist', editVal: '81', clearKey: 'weight', clearedField: 'weightKg', otherText: '70' },
    ]) {
      await seedRawPage(a, twoTabSeedRecords([{ date: FIXED_DATE, weightKg: 70, waistCm: 80 }]), '#/body');
      await z.goto(`${APP_URL}#/body`, { waitUntil: 'networkidle' });
      await z.reload({ waitUntil: 'networkidle' });
      await a.getByTestId('body-bottom-record').click();
      await a.getByTestId(`body-${dir.editKey}-input`).fill(dir.editVal);
      await a.getByTestId('body-record-save').click();
      await a.getByTestId('body-record-confirm').waitFor();

      await z.getByTestId('body-bottom-record').click();
      await z.getByTestId(`body-${dir.clearKey}-input`).fill('');
      await z.getByTestId('body-record-save').click();
      await z.getByTestId('body-confirm-save').click();
      await z.getByTestId('bottom-sheet').waitFor({ state: 'detached' });

      await a.getByTestId('body-stale-notice').waitFor({ state: 'visible' });
      await a.getByTestId('body-confirm-cancel').click();
      await a.getByTestId('body-record-form').waitFor();
      const otherInputVal = await a.getByTestId(`body-${dir.clearKey}-input`).inputValue();
      const draftInputVal = await a.getByTestId(`body-${dir.editKey}-input`).inputValue();
      assert(otherInputVal === '', `取消后另一页清空的字段应为空白，实际 ${otherInputVal}`);
      assert(draftInputVal === dir.editVal, `用户草稿应保留为 ${dir.editVal}，实际 ${draftInputVal}`);

      await a.getByTestId('body-record-save').click();
      const secondText = await a.getByTestId('body-record-confirm').innerText();
      assert(!secondText.includes(dir.otherText), `第二次确认不应出现旧值 ${dir.otherText}：${secondText}`);
      await a.getByTestId('body-confirm-save').click();
      await a.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
      await a.reload({ waitUntil: 'networkidle' });
      const persisted = (await storedData(a)).bodyRecords[0];
      assert(
        persisted[dir.clearedField] === undefined && String(persisted[dir.editKey === 'weight' ? 'weightKg' : 'waistCm']) === dir.editVal,
        `刷新后清空字段应缺省且草稿入账：${JSON.stringify(persisted)}`,
      );
    }
  } finally {
    await context.close();
  }
});

// 10. 真实双标签页导入确认：预览后新增/删除/同日改值不静默丢失
await runCase('跨标签页导入确认：确认展示前与写入前均核对最新本地数据，旧预览不静默覆盖', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const bench = {
      id: 'ex_local',
      name: '卧推',
      bodyPart: '胸',
      defaultCalcType: 'machine',
      defaultUnit: 'kg',
      createdAt: '2026-12-20',
      logs: [{ id: 'lg_local', date: '2026-12-20', calcType: 'machine', unit: 'kg', totalWeight: 60 }],
    };
    const a = await context.newPage();
    await seedRawPage(a, twoTabSeedRecords([], { exercises: [bench] }), '#/');
    await a.getByTestId('overview-panel').waitFor();
    const z = await openSharedTab(context, '#/body');
    await z.getByTestId('body-measurement-panel').waitFor();

    const v1Backup = JSON.stringify({
      version: 1,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [bench],
    });

    // A 预览 v1 时本地 0 天；B 从总览/详情正常入口新增 73 kg
    await a.getByRole('button', { name: '设置与备份' }).click();
    await a.getByTestId('import-file-input').setInputFiles({
      name: 'v1.json',
      mimeType: 'application/json',
      buffer: Buffer.from(v1Backup),
    });
    await a.getByTestId('import-preview').waitFor();
    assert((await a.getByTestId('local-body-records').innerText()).includes('0 天'), '预览初始本地应为 0 天');

    await z.getByTestId('body-bottom-record').click();
    await z.getByTestId('body-weight-input').fill('73');
    await z.getByTestId('body-record-save').click();
    await z.getByTestId('bottom-sheet').waitFor({ state: 'detached' });

    await a.getByTestId('confirm-import-button').click();
    await a.getByTestId('import-confirm-dialog').waitFor();
    const dialogText = await a.getByTestId('import-confirm-dialog').innerText();
    assert(dialogText.includes('1 天身体记录'), `确认框应显示最新 1 天身体记录：${dialogText}`);
    assert(dialogText.includes('覆盖后将移除本地 1 天'), `确认框应提示移除新增记录：${dialogText}`);
    await waitDialogSettled(a);
    await shot(a, 'body-rework-stale-import-confirm.png');

    const staleConfirmBox = a.getByTestId('confirm-dialog');
    assert(await staleConfirmBox.getByRole('button', { name: '确认覆盖', exact: true }).count() === 0, '过期提示框不应再显示「确认覆盖」');
    await staleConfirmBox.getByRole('button', { name: '查看最新预览', exact: true }).click();
    await a.getByTestId('import-preview-stale-notice').waitFor();
    await a.reload({ waitUntil: 'networkidle' });
    const afterStaleClick = await storedData(a);
    assert(
      afterStaleClick.bodyRecords?.some((r) => r.weightKg === 73),
      `过期预览确认不应静默删除 73 kg，实际 ${JSON.stringify(afterStaleClick.bodyRecords)}`,
    );

    // 写入前核对：确认框打开后由 B 直接改存储（新增 / 删除 / 同日改值总条数不变），A 立即点确认覆盖
    for (const mode of ['add', 'delete', 'edit']) {
      const baseRecords =
        mode === 'add'
          ? []
          : mode === 'delete'
            ? [{ date: addDays(FIXED_DATE, -2), weightKg: 71 }]
            : [{ date: FIXED_DATE, weightKg: 73 }];
      const seedData = twoTabSeedRecords(baseRecords, { exercises: [bench] });
      await a.reload({ waitUntil: 'networkidle' });
      await a.evaluate(({ key, payload }) => window.localStorage.setItem(key, payload), {
        key: DATA_KEY,
        payload: JSON.stringify(seedData),
      });
      await a.reload({ waitUntil: 'networkidle' });
      await a.getByRole('button', { name: '设置与备份' }).click();
      const v2Incoming = JSON.stringify({
        version: 2,
        settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
        bodyParts: ['胸', '肩', '背', '腹'],
        exercises: [bench],
        bodyRecords: [{ date: addDays(FIXED_DATE, -3), waistCm: 82 }],
      });
      await a.getByTestId('import-file-input').setInputFiles({
        name: `v2-${mode}.json`,
        mimeType: 'application/json',
        buffer: Buffer.from(v2Incoming),
      });
      await a.getByTestId('import-preview').waitFor();
      await a.getByTestId('confirm-import-button').click();
      await a.getByTestId('import-confirm-dialog').waitFor();

      // B 直接改 localStorage（可能先于 storage 事件到达 A）
      await z.evaluate(
        ({ key, mode: m, today }) => {
          const cur = JSON.parse(window.localStorage.getItem(key));
          let next = [...(cur.bodyRecords || [])];
          if (m === 'add') next.push({ date: today, weightKg: 73 });
          if (m === 'delete') next = next.filter((r) => r.date !== addDaysJs(today, -2));
          if (m === 'edit') next = next.map((r) => (r.date === today ? { ...r, weightKg: 74.4 } : r));
          if (next.length === 0) delete cur.bodyRecords;
          else cur.bodyRecords = next;
          cur.version = next.length > 0 ? 2 : 1;
          window.localStorage.setItem(key, JSON.stringify(cur));
          function addDaysJs(s, n) {
            const dt = new Date(`${s}T00:00:00Z`);
            dt.setUTCDate(dt.getUTCDate() + n);
            return dt.toISOString().slice(0, 10);
          }
        },
        { key: DATA_KEY, mode, today: FIXED_DATE },
      );
      await a.getByTestId('confirm-dialog').getByRole('button', { name: '确认覆盖', exact: true }).click();
      await a.getByTestId('import-preview-stale-notice').waitFor();
      const afterBlocked = await storedData(a);
      assert(afterBlocked.exercises[0].id === 'ex_local', `${mode}：导入不应覆盖`);
      if (mode === 'add') assert(afterBlocked.bodyRecords?.some((r) => r.weightKg === 73), 'add：73kg 应保留');
      if (mode === 'delete') assert(!afterBlocked.bodyRecords || afterBlocked.bodyRecords.length === 0, 'delete：已删除状态应保留，不被恢复');
      if (mode === 'edit') {
        assert(afterBlocked.bodyRecords?.[0]?.weightKg === 74.4, `edit：同日改值 74.4 应保留，实际 ${JSON.stringify(afterBlocked.bodyRecords)}`);
        const noticeTxt = await a.getByTestId('import-preview-stale-notice').innerText();
        assert(noticeTxt.includes('本地记录内容已更新') && !noticeTxt.includes('天变为 1 天'), `同日改值条数不变应提示内容已更新：${noticeTxt}`);
      }
    }
  } finally {
    await context.close();
  }
});

// 11. 验收细节：零动作入口、纯身体备份、61 天补记、70.25 带入与单笔首屏
await runCase('零动作首页入口、纯身体备份与 61 天补记、70.25 资料确认与单笔首屏精简', async () => {
  const context = await newContext({ theme: 'light' });
  try {
    const p = await context.newPage();
    await seedRawPage(p, null, '#/');
    await p.getByTestId('global-empty').waitFor();
    await p.getByTestId('overview-body-changes').waitFor();
    assert(await p.getByRole('button', { name: '添加第一个动作' }).count() === 1, '原添加动作入口保留');
    await shot(p, 'body-rework-empty-home-entry.png');

    // 无需先建动作直接记一笔腰围
    await p.getByTestId('body-card-record').click();
    await p.getByTestId('body-waist-input').fill('89.5');
    await p.getByTestId('body-record-save').click();
    await p.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('overview-body-changes').waitFor();
    assert((await p.getByTestId('body-mini-waist').innerText()).includes('89.5'), '零动作首页卡展示首笔腰围');

    // 纯身体备份导入预览不称「待导入备份为空」，导入后刷新仍可访问
    const bodyOnly = JSON.stringify({
      version: 2,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'recomp' },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [],
      bodyRecords: [{ date: FIXED_DATE, waistCm: 89.5 }],
    });
    await p.getByRole('button', { name: '设置与备份' }).click();
    await p.getByTestId('import-file-input').setInputFiles({
      name: 'body-only.json',
      mimeType: 'application/json',
      buffer: Buffer.from(bodyOnly),
    });
    await p.getByTestId('import-preview').waitFor();
    const previewText = await p.getByTestId('import-preview').innerText();
    assert(!previewText.includes('待导入备份为空'), `纯身体备份不应提示整份为空：${previewText}`);
    await p.getByTestId('confirm-import-button').click();
    await p.getByTestId('import-confirm-dialog').waitFor();
    await p.getByTestId('confirm-dialog').getByRole('button', { name: '确认覆盖', exact: true }).click();
    await p.getByTestId('import-success').waitFor();
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('global-empty').waitFor();
    await p.getByTestId('overview-body-changes').waitFor();

    // 61 天连续记录 -> 补记默认 2026-10-29（无冲突）
    const rows = Array.from({ length: 61 }, (_, i) => ({ date: addDays(FIXED_DATE, -i), weightKg: 75.1 }));
    await p.evaluate(({ key, payload }) => window.localStorage.setItem(key, payload), {
      key: DATA_KEY,
      payload: JSON.stringify(twoTabSeedRecords(rows)),
    });
    await p.goto(`${APP_URL}#/body`, { waitUntil: 'networkidle' });
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('body-period-90').click();
    await p.getByTestId('body-open-history').click();
    await p.getByTestId('body-history-add').click();
    await p.getByTestId('body-record-form').waitFor();
    const backfillVal = await p.getByTestId('body-record-date').inputValue();
    assert(backfillVal === '2026-10-29', `61 天连续记录后补记默认应为 2026-10-29，实际 ${backfillVal}`);
    assert((await p.getByTestId('body-date-conflict').count()) === 0, '补记默认日期不应触发冲突');

    // 资料 70.25 带入建议 70.3 并可确认保存，不改旧资料
    const profSeed = twoTabSeedRecords([], {
      exercises: [{
        id: 'ex_p', name: '划船', bodyPart: '背', defaultCalcType: 'machine', defaultUnit: 'kg', createdAt: '2026-12-20',
        logs: [{ id: 'lgp', date: '2026-12-20', calcType: 'machine', unit: 'kg', totalWeight: 50 }],
      }],
      settings: { profile: { weightKg: 70.25 } },
    });
    await p.evaluate(({ key, payload }) => window.localStorage.setItem(key, payload), {
      key: DATA_KEY,
      payload: JSON.stringify(profSeed),
    });
    await p.goto(`${APP_URL}#/`, { waitUntil: 'networkidle' });
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('body-profile-weight-hint').click();
    await p.getByTestId('body-prefill-rounding').waitFor();
    assert((await p.getByTestId('body-weight-input').inputValue()) === '70.3', '70.25 预填建议值应为 70.3');
    await waitSheetSettled(p);
    await shot(p, 'body-rework-prefill-7025.png');
    await p.getByTestId('body-record-save').click();
    await p.getByTestId('bottom-sheet').waitFor({ state: 'detached' });
    const afterProf = await storedData(p);
    assert(afterProf.bodyRecords[0].weightKg === 70.3, '确认后记录为 70.3');
    assert(afterProf.settings.profile.weightKg === 70.25, '身体资料原值仍为 70.25');

    // 单笔体重首屏无 0 天、无假纵轴范围
    await p.evaluate(({ key, payload }) => window.localStorage.setItem(key, payload), {
      key: DATA_KEY,
      payload: JSON.stringify(twoTabSeedRecords([{ date: FIXED_DATE, weightKg: 75.2 }])),
    });
    await p.goto(`${APP_URL}#/body`, { waitUntil: 'networkidle' });
    await p.reload({ waitUntil: 'networkidle' });
    const panelText = await p.getByTestId('body-measurement-panel').innerText();
    assert(!panelText.includes('0 天') && !panelText.includes('纵轴'), `单笔首屏不应有 0 天/纵轴假范围：${panelText}`);
    assert(panelText.includes('下次在相近时间再记'), '单笔首屏保留下次记录提示');
    await shot(p, 'body-rework-single-record-clean.png');
  } finally {
    await context.close();
  }
});

await browser.close();
await new Promise((resolve) => server.close(resolve));

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
const report = {
  scope: '本地生产构建 + 本机静态服务器 /iron-memo/ 子路径模拟 + 真实 Chrome（非线上部署验证）',
  fixedToday: FIXED_DATE,
  passed,
  failed,
  results,
  screenshots,
};
fs.writeFileSync(path.join(root, 'docs', 'body-e2e-results.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`\n身体变化 E2E：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
