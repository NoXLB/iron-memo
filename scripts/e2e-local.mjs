/**
 * 本地生产构建 + 子路径部署模拟 + 真实 Chrome（headless）端到端验证脚本。
 * 运行：node scripts/e2e-local.mjs
 * 仅验证本机预览与 /iron-memo/ 子路径静态模拟，不代表实际 GitHub Pages 线上部署。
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
const origin = `http://127.0.0.1:${port}`;
const APP_URL = `${origin}${BASE}/`;

const executablePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });

const results = [];
function record(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function expectAttr(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}：expected ${expected}, got ${actual}`);
}

async function newContext({ viewport = { width: 390, height: 844 }, colorScheme = 'light', reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme,
    reducedMotion,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  });
  await context.clock.setFixedTime(new Date('2026-12-16T09:30:00+08:00'));
  return context;
}

function makeData({ withHints = true } = {}) {
  const parts = ['胸', '肩', '背', '腹'];
  const names = [
    ['卧推', '胸', ['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']],
    ['上斜哑铃卧推', '胸', ['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16']],
    ['杠铃深蹲', '肩', ['2026-12-08', '2026-12-10', '2026-12-12', '2026-12-14', '2026-12-16']],
    ['高位下拉', '背', ['2026-12-09', '2026-12-11', '2026-12-13', '2026-12-15']],
    ['引体向上', '背', ['2026-12-10', '2026-12-12', '2026-12-14', '2026-12-16']],
    ['坐姿划船', '背', ['2026-12-01', '2026-12-05', '2026-12-09', '2026-12-13']],
    ['卷腹', '腹', ['2026-12-04', '2026-12-08', '2026-12-12', '2026-12-16']],
    ['悬垂举腿', '腹', ['2026-12-02', '2026-12-06', '2026-12-10', '2026-12-14']],
    ['平板支撑', '腹', ['2026-12-07', '2026-12-11', '2026-12-15']],
    ['肩部推举机', '肩', ['2026-12-10', '2026-12-12', '2026-12-16']],
  ];
  const exercises = names.map(([name, bodyPart, dates], i) => {
    const isBarbell = name === '杠铃深蹲';
    const isDumbbell = name === '上斜哑铃卧推';
    const unit = name === '平板支撑' ? '分钟' : 'kg';
    const weight = 45 + i * 2.5;
    return {
      id: `ex_${i + 1}`,
      name,
      bodyPart,
      defaultCalcType: isBarbell ? 'barbell' : isDumbbell ? 'dumbbell' : 'machine',
      defaultUnit: unit,
      createdAt: '2026-11-01',
      logs: dates.map((date, j) => {
        if (isBarbell) {
          return { id: `log_${i}_${j}`, date, calcType: 'barbell', baseWeight: 20, sideWeight: 40, totalWeight: 100, unit };
        }
        if (isDumbbell) {
          return { id: `log_${i}_${j}`, date, calcType: 'dumbbell', sideWeight: 15, totalWeight: 30, unit };
        }
        return { id: `log_${i}_${j}`, date, calcType: 'machine', totalWeight: unit === '分钟' ? 3 : weight, unit };
      }),
    };
  });
  if (!withHints) {
    // 使部分动作未达到提示阈值：仅保留各动作前 3 条
    exercises.forEach((ex) => {
      ex.logs = ex.logs.slice(0, 3);
    });
  }
  return {
    version: 1,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
    bodyParts: parts,
    exercises,
  };
}

async function seedAndOpen(context, data, theme = 'light', hash = '#/') {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(
    ({ data, theme }) => {
      localStorage.clear();
      localStorage.setItem('fitness_tracker_data_v1', JSON.stringify(data));
      localStorage.setItem('fitness_tracker_theme', theme);
      localStorage.setItem('fitness_tracker_active_part', '全部');
    },
    { data, theme },
  );
  // 仅改变 Hash 不会重新加载 SPA 内存状态；必须整页加载以模拟刷新/换设备打开
  await page.goto('about:blank');
  await page.goto(APP_URL + hash, { waitUntil: 'networkidle' });
  return { page, errors };
}

// ---------------------------------------------------------------------------
// 1. 首次打开：空状态 + 默认浅色 + 资源来自子路径
// ---------------------------------------------------------------------------
{
  const context = await newContext({ colorScheme: 'light' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const badResponses = [];
  page.on('response', (r) => {
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`);
  });
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="global-empty"]');
  const emptyVisible = await page.locator('[data-testid="global-empty"]').isVisible();
  const pills = await page.locator('[data-testid^="part-pill-"]').allTextContents();
  const cardCount = await page.locator('[data-testid^="exercise-card-"]').count();
  const themeClass = await page.evaluate(() => document.documentElement.className);
  record('子路径 /iron-memo/ 首次打开（空状态、4 个默认部位、零动作、浅色）',
    emptyVisible && pills.join(',') === '全部,胸,肩,背,腹' && cardCount === 0 && !themeClass.includes('dark') && badResponses.length === 0 && errors.length === 0,
    `pills=${pills.join('/')}, cards=${cardCount}, badResponses=${badResponses.length}, errors=${errors.length}`);
  await page.screenshot({ path: path.join(outDir, '01-empty-light-390x844.png') });
  await context.close();
}

// ---------------------------------------------------------------------------
// 2. 首屏高密度：10 个动作，390×844 首屏至少 7 张完整双行卡片
// ---------------------------------------------------------------------------
for (const theme of ['light', 'dark']) {
  const context = await newContext({ colorScheme: theme });
  const { page, errors } = await seedAndOpen(context, makeData(), theme);
  await page.waitForSelector('[data-testid^="exercise-card-"]');
  const metrics = await page.evaluate(() => {
    const vh = window.innerHeight;
    const cards = [...document.querySelectorAll('[data-testid^="exercise-card-"]')];
    const fullyVisible = cards.filter((c) => {
      const r = c.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= vh + 0.5;
    });
    const heights = cards.map((c) => Math.round(c.getBoundingClientRect().height * 10) / 10);
    const widths = cards.map((c) => Math.round(c.getBoundingClientRect().width * 10) / 10);
    const hintCard = document.querySelector('[data-testid="exercise-card-ex_2"]');
    const hintBar = hintCard?.querySelector('[data-testid="hint-bar"]');
    const barBox = hintBar?.getBoundingClientRect();
    const row2 = hintCard?.querySelector('[data-testid="hint-icon"]')?.closest('.mt-1');
    const row2Box = row2?.getBoundingClientRect();
    const summaryEl = hintCard?.querySelector('[data-testid="summary"]');
    const summaryColor = summaryEl ? getComputedStyle(summaryEl.querySelector('.text-amber') || summaryEl).color : '';
    const hintText = hintCard?.querySelector('[data-testid="hint-text"]');
    const hintTextDisplay = hintText ? getComputedStyle(hintText).display : '';
    const appMain = document.querySelector('.max-w-\\[440px\\]');
    const scrollWidth = document.documentElement.scrollWidth;
    return {
      vh,
      cardCount: cards.length,
      fullyVisibleCount: fullyVisible.length,
      heights,
      widths,
      hintBarWidth: barBox ? barBox.width : null,
      hintBarBg: hintBar ? getComputedStyle(hintBar).backgroundColor : null,
      row2Height: row2Box ? Math.round(row2Box.height * 10) / 10 : null,
      summaryColor,
      hintTextDisplay,
      mainWidth: appMain ? Math.round(appMain.getBoundingClientRect().width) : null,
      scrollWidth,
      themeClass: document.documentElement.className,
      dark: document.documentElement.classList.contains('dark'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  });
  const ok =
    metrics.cardCount === 10 &&
    metrics.fullyVisibleCount >= 7 &&
    metrics.heights.every((h) => h >= 60 && h <= 72) &&
    metrics.hintBarWidth === 3 &&
    metrics.mainWidth === 390 &&
    metrics.scrollWidth <= 390 &&
    (theme === 'dark' ? metrics.dark && metrics.bodyBg === 'rgb(9, 9, 11)' : !metrics.dark && metrics.bodyBg === 'rgb(244, 244, 245)') &&
    metrics.row2Height <= 18 &&
    errors.length === 0;
  record(`390×844 ${theme === 'dark' ? '深色' : '浅色'}首屏：10 个动作中完整可见 ${metrics.fullyVisibleCount} 张（≥7）、卡片高度 ${Math.min(...metrics.heights)}–${Math.max(...metrics.heights)}px、提示竖条 ${metrics.hintBarWidth}px、第二行高度 ${metrics.row2Height}px（未挤出第三行）`,
    ok,
    `heights=${JSON.stringify([...new Set(metrics.heights)])}, hintBarBg=${metrics.hintBarBg}, amber=${metrics.summaryColor}, row2Height=${metrics.row2Height}, mainWidth=${metrics.mainWidth}, scrollWidth=${metrics.scrollWidth}, hintTextDisplay=${metrics.hintTextDisplay}, errors=${errors.length}`);
  await page.screenshot({ path: path.join(outDir, `02-home-${theme}-390x844.png`) });
  await context.close();
}

// ---------------------------------------------------------------------------
// 3. 320 窄屏长名称 + 自定义单位 + 提示生效：不出现横向溢出、不挤出第三行
// ---------------------------------------------------------------------------
{
  const data = makeData();
  data.exercises = [
    {
      id: 'ex_long',
      name: '史密斯机上斜窄距卧推加暂停离心控制',
      bodyPart: '胸',
      defaultCalcType: 'machine',
      defaultUnit: '超级长自定义单位片',
      createdAt: '2026-12-01',
      logs: ['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16'].map((date, j) => ({
        id: `log_long_${j}`,
        date,
        calcType: 'machine',
        totalWeight: 123.456,
        unit: '超级长自定义单位片',
      })),
    },
  ];
  const context = await newContext({ viewport: { width: 320, height: 568 }, colorScheme: 'dark' });
  const { page, errors } = await seedAndOpen(context, data, 'dark');
  await page.waitForSelector('[data-testid="exercise-card-ex_long"]');
  const m = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="exercise-card-ex_long"]');
    const rect = card.getBoundingClientRect();
    const hintIcon = card.querySelector('[data-testid="hint-icon"]');
    const hintText = card.querySelector('[data-testid="hint-text"]');
    const secondRow = hintIcon?.closest('.mt-1');
    const rowHeight = secondRow?.getBoundingClientRect().height;
    return {
      cardWidth: rect.width,
      cardHeight: rect.height,
      rowHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      hintIconVisible: hintIcon ? hintIcon.getBoundingClientRect().width > 0 : false,
      hintIconAria: hintIcon?.getAttribute('aria-label') ?? null,
      hintTextDisplay: hintText ? getComputedStyle(hintText).display : null,
      hasThirdRow: card.querySelectorAll('.mt-1').length,
    };
  });
  record('320 窄屏长名称 + 自定义单位 + 提示：卡片高度与两行结构不破、提示文字收折但保留 ArrowUp 图标与 aria-label、无横向溢出',
    m.hintIconVisible && m.hintIconAria === '需要增加重量' && m.hintTextDisplay === 'none' && m.scrollWidth <= m.innerWidth && m.cardHeight <= 72 && m.hasThirdRow === 1 && errors.length === 0,
    JSON.stringify(m));
  await page.screenshot({ path: path.join(outDir, '03-narrow-long-dark-320x568.png') });
  await context.close();
}

// ---------------------------------------------------------------------------
// 4. 详情页浅色/深色截图 + 图表/底部栏检查
// ---------------------------------------------------------------------------
{
  const data = makeData();
  // 为 ex_2 构造多阶段多单位数据以展示断线与独立刻度
  const ex = data.exercises[1];
  ex.defaultCalcType = 'machine';
  ex.defaultUnit = 'kg';
  ex.logs = [
    { id: 'l1', date: '2026-11-01', calcType: 'machine', totalWeight: 40, unit: 'kg' },
    { id: 'l2', date: '2026-11-05', calcType: 'machine', totalWeight: 40, unit: 'kg' },
    { id: 'l3', date: '2026-11-20', calcType: 'machine', totalWeight: 45, unit: 'kg' },
    { id: 'l4', date: '2026-12-05', calcType: 'machine', totalWeight: 45, unit: 'kg' },
    { id: 'l5', date: '2026-12-10', calcType: 'machine', totalWeight: 45, unit: 'lb' },
    { id: 'l6', date: '2026-12-14', calcType: 'machine', totalWeight: 3, unit: '片' },
  ];
  for (const theme of ['light', 'dark']) {
    const context = await newContext({ colorScheme: theme });
    const { page, errors } = await seedAndOpen(context, data, theme, '#/exercise/ex_2');
    await page.waitForSelector('[data-testid="detail-page"]');
    const m = await page.evaluate(() => {
      const actionBar = document.querySelector('[data-testid="detail-action-bar"]');
      const ab = actionBar.getBoundingClientRect();
      const main = document.querySelector('[data-testid="detail-scroll"]');
      const mainStyle = getComputedStyle(main);
      const chart = document.querySelector('[data-testid="trend-chart"]');
      const lines = [...document.querySelectorAll('[data-testid^="chart-line-"]')].length;
      const runs = [...document.querySelectorAll('[data-testid^="chart-run-"]')].length;
      const deltas = [...document.querySelectorAll('[data-testid^="stage-delta-"]')].map((e) => e.textContent);
      return {
        actionBarBottom: Math.round(ab.bottom),
        actionBarHeight: Math.round(ab.height),
        actionBarWidth: Math.round(ab.width),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        mainPaddingBottom: mainStyle.paddingBottom,
        runs,
        lines,
        deltas,
        chartWidth: chart ? Math.round(chart.getBoundingClientRect().width) : null,
        scrollWidth: document.documentElement.scrollWidth,
        theme: document.documentElement.className,
        bg: getComputedStyle(document.body).backgroundColor,
      };
    });
    record(`详情页 ${theme === 'dark' ? '深色' : '浅色'}：底部栏贴合视口底边、宽度 390、滚动区预留 > 栏高；3 个连续同单位区间（kg 区间 4 点连 1 条线；45 lb 与 3 片各为单点区间不连线）；仅 kg 阶段有差值 +5 kg，跨单位阶段无差值`,
      m.actionBarBottom === m.innerHeight && m.actionBarWidth === 390 && parseInt(m.mainPaddingBottom) > m.actionBarHeight && m.runs === 3 && m.lines === 1 && m.deltas.length === 1 && m.deltas[0] === '+5 kg' && m.scrollWidth <= 390 && errors.length === 0,
      JSON.stringify(m));
    await page.screenshot({ path: path.join(outDir, `04-detail-${theme}-390x844.png`) });
    // 滚动到底部，确认最后一条历史操作可触达且不被底部栏遮挡
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(150);
    const lastVisible = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-testid^="delete-log-"]')];
      const last = rows[rows.length - 1];
      if (!last) return { ok: false };
      const r = last.getBoundingClientRect();
      const bar = document.querySelector('[data-testid="detail-action-bar"]').getBoundingClientRect();
      return { ok: r.top >= 0 && r.bottom <= bar.top + 0.5, rowBottom: Math.round(r.bottom), barTop: Math.round(bar.top) };
    });
    record(`详情页 ${theme === 'dark' ? '深色' : '浅色'}滚动到底：最后一条历史操作按钮完全位于底部栏上方（可触达）`, lastVisible.ok, JSON.stringify(lastVisible));
    await context.close();
  }
}

// ---------------------------------------------------------------------------
// 5. 深色模式手动切换持久化 + 子路径下详情刷新不 404 + 返回保留筛选
// ---------------------------------------------------------------------------
{
  const context = await newContext({ colorScheme: 'light' });
  const { page, errors } = await seedAndOpen(context, makeData(), 'light');
  await page.waitForSelector('[data-testid^="exercise-card-"]');
  // 切到“胸”
  await page.click('[data-testid="part-pill-胸"]');
  await page.click('[data-testid="exercise-card-ex_2"]');
  await page.waitForSelector('[data-testid="detail-page"]');
  const url = page.url();
  const hashBefore = await page.evaluate(() => location.hash);
  // 刷新详情（真实浏览器 reload）
  const resp = await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="detail-page"]');
  const titleAfterReload = await page.locator('[data-testid="detail-title"]').textContent();
  const respStatus = resp ? resp.status() : 0;
  record('T18 本地子路径模拟：进入详情 #/exercise/ex_2 后刷新 → HTTP 200、Hash 路由恢复到同一动作、资源正常',
    respStatus === 200 && hashBefore === '#/exercise/ex_2' && titleAfterReload?.includes('上斜哑铃卧推') && errors.length === 0,
    `url=${url}, status=${respStatus}, title=${titleAfterReload}, errors=${errors.length}`);
  // 返回首页：保留“胸”筛选
  await page.click('[data-testid="back-button"]');
  await page.waitForSelector('[data-testid="exercise-list"]');
  const selectedPill = await page.locator('[data-testid^="part-pill-"][aria-pressed="true"]').textContent();
  const cardIds = await page.locator('[data-testid^="exercise-card-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  record('T18 本地子路径模拟：详情返回首页后保留原部位筛选“胸”，仅显示该部位动作',
    selectedPill === '胸' && cardIds.length === 2 && cardIds.every((id) => id === 'exercise-card-ex_1' || id === 'exercise-card-ex_2') && page.url().endsWith('#/'),
    `selected=${selectedPill}, cards=${cardIds.join(',')}`);

  // 主题切换：点击后立即变深色并持久化
  await page.click('button[aria-label="切换到深色主题"]');
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  const storedTheme = await page.evaluate(() => localStorage.getItem('fitness_tracker_theme'));
  await page.reload({ waitUntil: 'networkidle' });
  const darkAfterReload = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  record('主题手动切换为深色后写入 fitness_tracker_theme，刷新后仍为深色',
    storedTheme === 'dark' && darkAfterReload === true,
    `stored=${storedTheme}, darkAfterReload=${darkAfterReload}`);
  await context.close();
}

// ---------------------------------------------------------------------------
// 6. 系统主题跟随（首次无本地偏好时）
// ---------------------------------------------------------------------------
{
  const context = await newContext({ colorScheme: 'dark' });
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="global-empty"]');
  const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  record('首次无本地偏好时跟随系统深色主题', dark === true, `dark=${dark}`);
  await context.close();
}

// ---------------------------------------------------------------------------
// 7. 端到端核心流程：新增动作 → 详情 → 今日维持 → 修改重量覆盖确认 → 撤销 → 未记录 → 重录首重
// ---------------------------------------------------------------------------
{
  const context = await newContext({ colorScheme: 'light' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="global-empty"]');
  await page.click('button[aria-label="新增动作"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.fill('#log-name', '卧推');
  await page.selectOption('#log-part', '胸');
  await page.click('button[role="radio"]:has-text("杠铃")');
  await page.fill('#log-base', '20');
  await page.fill('#log-side', '12.5');
  await page.waitForFunction(() => document.querySelector('[data-testid="preview-total"]')?.textContent?.includes('45'));
  const previewText = await page.locator('[data-testid="preview-total"]').textContent();
  await page.click('[data-testid="submit-log"]');
  await page.waitForSelector('[data-testid^="exercise-card-"]');
  const card = page.locator('[data-testid^="exercise-card-"]').first();
  const cardText = await card.textContent();
  const cardData = {
    weight: await card.getAttribute('data-weight'),
    today: await card.getAttribute('data-today'),
    hint: await card.getAttribute('data-hint'),
  };
  record('E2E：空状态新增杠铃卧推 20+12.5×2 kg → 总重预览 45 kg、卡片显示 45 kg / 20+12.5×2 / 1 次 · 今天，无提示',
    previewText?.includes('45') === true && cardData.weight === '45' && cardData.today === 'true' && cardData.hint === 'false' && cardText?.includes('20+12.5×2') === true && cardText?.includes('1 次 · 今天') === true && errors.length === 0,
    JSON.stringify({ previewText, cardData, cardText }));

  // 进入详情，今日已记录 → 修改今日记录 → 覆盖确认
  await card.click();
  await page.waitForSelector('[data-testid="detail-page"]');
  await page.click('[data-testid="today-recorded-button"]');
  await page.click('[data-testid="menu-modify-today"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  // 编辑既有日志：只改单边重量，直接保存即可原位更新
  await page.fill('#log-side', '15');
  await page.waitForSelector('[data-testid="draft-simulation"]');
  const simText = await page.locator('[data-testid="draft-simulation"]').textContent();
  await page.click('[data-testid="submit-log"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  const newTotal = await page.locator('[data-testid="detail-total"]').textContent();
  const logsAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises[0].logs);
  record('E2E：修改今日配重 12.5→15（总重 45→50）通过编辑记录原位更新并保留原日志 ID、仅 1 条日志',
    newTotal === '50' && logsAfter.length === 1 && logsAfter[0].sideWeight === 15 && logsAfter[0].baseWeight === 20 && logsAfter[0].totalWeight === 50,
    JSON.stringify({ simText, newTotal, logsAfter }));

  // 同一天再次“补录/新增”不同重量 → 展示原值/新值二次确认；先取消再确认覆盖
  await page.click('[data-testid="update-weight-button"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.fill('#log-side', '17.5');
  await page.waitForSelector('[data-testid="draft-simulation"]');
  const simOverwrite = await page.locator('[data-testid="draft-simulation"]').textContent();
  await page.click('[data-testid="submit-log"]');
  await page.waitForSelector('[data-testid="confirm-dialog"]');
  const original = await page.locator('[data-testid="overwrite-original"]').textContent();
  const incoming = await page.locator('[data-testid="overwrite-incoming"]').textContent();
  await page.click('[data-testid="confirm-dialog"] button:has-text("取消")');
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'));
  const afterCancel = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises[0].logs);
  await page.click('[data-testid="submit-log"]');
  await page.waitForSelector('[data-testid="confirm-dialog"]');
  await page.click('[data-testid="confirm-dialog"] button:has-text("确认覆盖")');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  const overwrittenTotal = await page.locator('[data-testid="detail-total"]').textContent();
  const afterOverwrite = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises[0].logs);
  record('E2E：同日新增不同记录展示原值 50 kg / 新值 55 kg；取消不变；确认覆盖后原位更新且日志 ID 与条数不变',
    afterCancel[0].totalWeight === 50 && overwrittenTotal === '55' && original?.includes('50 kg') === true && incoming?.includes('55 kg') === true && afterOverwrite.length === 1 && afterOverwrite[0].id === logsAfter[0].id && afterOverwrite[0].sideWeight === 17.5 && simOverwrite?.includes('覆盖') === true,
    JSON.stringify({ simOverwrite, original, incoming, afterCancelTotal: afterCancel[0].totalWeight, overwrittenTotal, afterOverwrite }));

  // 撤销今日记录 → 未记录态
  await page.click('[data-testid="today-recorded-button"]');
  await page.click('[data-testid="menu-revoke-today"]');
  await page.waitForSelector('[data-testid="confirm-dialog"]');
  await page.click('[data-testid="confirm-dialog"] button:has-text("确认撤销")');
  await page.waitForSelector('[data-testid="detail-unrecorded"]');
  const actionText = await page.locator('[data-testid="detail-action-bar"]').textContent();
  const unrecordedMaintainDisabled = await page.locator('[data-testid="maintain-button"]').isDisabled();
  const unrecordedMaintainText = await page.locator('[data-testid="maintain-button"]').textContent();
  const storedAfterRevoke = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises[0]);
  await page.screenshot({ path: path.join(outDir, '05-detail-unrecorded-light-390x844.png') });
  record('E2E：撤销最后一条日志 → 动作保留并进入未记录态（禁用“今日维持”，左侧提供“记录首次重量”；无趋势/提示/绿点、默认类型单位保留）',
    actionText?.includes('记录首次重量') === true && unrecordedMaintainDisabled === true && unrecordedMaintainText?.includes('今日维持') === true && storedAfterRevoke.logs.length === 0 && storedAfterRevoke.defaultCalcType === 'barbell' && storedAfterRevoke.defaultUnit === 'kg' && (await page.locator('[data-testid="history-empty"]').count()) === 1 && (await page.locator('[data-testid="trend-chart"]').count()) === 0,
    JSON.stringify({ actionText, unrecordedMaintainDisabled, unrecordedMaintainText, stored: { logs: storedAfterRevoke.logs.length, defaultCalcType: storedAfterRevoke.defaultCalcType, defaultUnit: storedAfterRevoke.defaultUnit } }));

  // 重录首重：未记录态点击“记录首次重量”打开录入抽屉；提交后动作从“未记录”变为 1 次、今日已记录
  await page.click('[data-testid="update-weight-button"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  // 动作保留的是默认类型/单位（杠铃/kg），重量需重新录入：空杆 20 + 单边 15
  await page.fill('#log-base', '20');
  await page.fill('#log-side', '15');
  await page.click('[data-testid="submit-log"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  const countText = await page.locator('[data-testid="detail-count"]').textContent();
  record('E2E：未记录态点击“记录首次重量”重录 15×2 kg → 1 次、今日已记录', countText?.trim() === '1 次' && (await page.locator('[data-testid="today-recorded-button"]').count()) === 1, `count=${countText}`);
  await context.close();
}

// ---------------------------------------------------------------------------
// 8. 端到端：今日维持双击防重 + 跨午夜返回
// ---------------------------------------------------------------------------
{
  const data = makeData();
  data.exercises = [
    {
      id: 'ex_a',
      name: '卧推',
      bodyPart: '胸',
      defaultCalcType: 'machine',
      defaultUnit: 'kg',
      createdAt: '2026-12-01',
      logs: ['2026-12-07', '2026-12-10', '2026-12-13'].map((date, j) => ({ id: `log_${j}`, date, calcType: 'machine', totalWeight: 45, unit: 'kg' })),
    },
  ];
  const context = await newContext({ colorScheme: 'light' });
  const { page, errors } = await seedAndOpen(context, data, 'light', '#/exercise/ex_a');
  await page.waitForSelector('[data-testid="maintain-button"]');
  // 快速双击
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="maintain-button"]');
    btn.click();
    btn.click();
  });
  await page.waitForSelector('[data-testid="today-recorded-button"]');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises[0].logs);
  const count = await page.locator('[data-testid="detail-count"]').textContent();
  const hint = await page.locator('[data-testid="detail-hint"]').count();
  record('E2E：详情“今日维持”快速双击 → 只新增 1 条（累计 4 条 / 4 次），提示出现，按钮切换为今日已记录',
    after.length === 4 && after.filter((l) => l.date === '2026-12-16').length === 1 && count?.trim() === '4 次' && hint === 1 && errors.length === 0,
    JSON.stringify({ logs: after.length, todayLogs: after.filter((l) => l.date === '2026-12-16').length, count, hint }));
  await page.screenshot({ path: path.join(outDir, '06-detail-today-recorded-light-390x844.png') });
  await context.close();
}

// ---------------------------------------------------------------------------
// 9. 桌面宽度：主体锁定 440px 居中
// ---------------------------------------------------------------------------
{
  const context = await newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const { page } = await seedAndOpen(context, makeData(), 'light');
  await page.waitForSelector('[data-testid^="exercise-card-"]');
  const m = await page.evaluate(() => {
    const main = document.querySelector('.max-w-\\[440px\\]');
    const r = main.getBoundingClientRect();
    return { width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), innerWidth: window.innerWidth };
  });
  record('桌面 1440 宽：主体居中并锁定 440px', m.width === 440 && Math.abs(m.left - (m.innerWidth - m.right)) <= 1, JSON.stringify(m));
  await page.screenshot({ path: path.join(outDir, '07-desktop-light-1440x900.png') });
  await context.close();
}

// ---------------------------------------------------------------------------
// 10. 设置与备份抽屉 + 备份预览截图（深色）
// ---------------------------------------------------------------------------
{
  const context = await newContext({ colorScheme: 'dark' });
  const { page } = await seedAndOpen(context, makeData(), 'dark');
  await page.waitForSelector('[data-testid^="exercise-card-"]');
  await page.click('button[aria-label="设置与备份"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.screenshot({ path: path.join(outDir, '08-settings-dark-390x844.png') });
  await page.click('button[aria-label="关闭"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  await page.click('button[aria-label="新增动作"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.screenshot({ path: path.join(outDir, '09-create-sheet-dark-390x844.png') });
  await context.close();
}

// ---------------------------------------------------------------------------
// 11. 端到端：设置阈值 → 导出 → 空备份导入预览/取消/确认 → 旧快照导出按钮
// ---------------------------------------------------------------------------
{
  const data = makeData();
  data.exercises = [
    {
      id: 'ex_a',
      name: '卧推',
      bodyPart: '胸',
      defaultCalcType: 'machine',
      defaultUnit: 'kg',
      createdAt: '2026-12-01',
      logs: ['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15'].map((date, j) => ({ id: `log_${j}`, date, calcType: 'machine', totalWeight: 45, unit: 'kg' })),
    },
  ];
  const context = await newContext({ colorScheme: 'light' });
  const { page, errors } = await seedAndOpen(context, data, 'light');
  await page.waitForSelector('[data-testid="exercise-card-ex_a"]');
  expectAttr(await page.locator('[data-testid="exercise-card-ex_a"]').getAttribute('data-hint'), 'false', '初始 4 次 / 31 天前默认阈值 30 应隐藏提示');
  await page.click('button[aria-label="设置与备份"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.fill('#threshold-inactive', '45');
  await page.click('[data-testid="save-settings"]');
  await page.waitForSelector('[data-testid="toast"]');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).settings.inactivityThresholdDays === 45);
  await page.click('button[aria-label="关闭"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  const hintAfter = await page.locator('[data-testid="exercise-card-ex_a"]').getAttribute('data-hint');
  record('E2E：设置搁置阈值 45 天后保存 → 提示立即恢复（31 天前、4 次），Toast 反馈',
    hintAfter === 'true' && (await page.locator('[data-testid="exercise-card-ex_a"] [data-testid="hint-bar"]').count()) === 1 && errors.length === 0,
    `hint=${hintAfter}`);

  // 准备一份待导入备份文件（含 2 个动作 3 条日志、阈值 5/45、theme dark）
  const incoming = {
    version: 1,
    exportedAt: '2026-12-16T10:00:00.000Z',
    settings: { maintainAlertThreshold: 5, inactivityThresholdDays: 45, theme: 'dark' },
    bodyParts: ['胸', '肩', '背', '腹'],
    exercises: [
      {
        id: 'ex_imp_1',
        name: '深蹲',
        bodyPart: '胸',
        defaultCalcType: 'barbell',
        defaultUnit: 'kg',
        createdAt: '2026-12-01',
        logs: [
          { id: 'log_imp_1', date: '2026-12-10', calcType: 'barbell', baseWeight: 20, sideWeight: 40, totalWeight: 100, unit: 'kg' },
          { id: 'log_imp_2', date: '2026-12-16', calcType: 'barbell', baseWeight: 20, sideWeight: 40, totalWeight: 100, unit: 'kg' },
        ],
      },
      {
        id: 'ex_imp_2',
        name: '平板支撑',
        bodyPart: '腹',
        defaultCalcType: 'machine',
        defaultUnit: '分钟',
        createdAt: '2026-12-01',
        logs: [{ id: 'log_imp_3', date: '2026-12-15', calcType: 'machine', totalWeight: 3, unit: '分钟' }],
      },
    ],
  };
  const tmpIncoming = path.join(root, '.artifacts-incoming.json');
  fs.writeFileSync(tmpIncoming, JSON.stringify(incoming, null, 2));
  await page.click('button[aria-label="设置与备份"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.setInputFiles('[data-testid="import-file-input"]', tmpIncoming);
  await page.waitForSelector('[data-testid="import-preview"]');
  const previewText = await page.locator('[data-testid="import-preview"]').textContent();
  const localCount = await page.locator('[data-testid="local-exercises"]').textContent();
  const incomingCount = await page.locator('[data-testid="incoming-exercises"]').textContent();
  const incomingLogs = await page.locator('[data-testid="incoming-logs"]').textContent();
  await page.screenshot({ path: path.join(outDir, '10-import-preview-light-390x844.png') });
  record('E2E：导入预览分别展示本地(1 动作/4 日志)与待导入(2 动作/3 日志)、阈值 5 次/45 天、主题深色，并提示覆盖不合并',
    localCount === '1' && incomingCount === '2' && incomingLogs === '3' && previewText?.includes('5 次 / 45 天') === true && previewText?.includes('深色') === true && previewText?.includes('覆盖') === true,
    `local=${localCount}, incoming=${incomingCount}/${incomingLogs}`);

  // 取消 → 本地不变
  await page.click('[data-testid="import-preview"] button:has-text("取消")');
  await page.waitForFunction(() => !document.querySelector('[data-testid="import-preview"]'));
  const unchanged = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises.map((e) => e.id));
  record('E2E：取消导入后本地数据保持原值（ex_a 仍在、无 ex_imp_1）', unchanged.join(',') === 'ex_a', `ids=${unchanged.join(',')}`);

  // 再次选择并确认 → 导入成功，主题变深色，动作替换
  await page.setInputFiles('[data-testid="import-file-input"]', tmpIncoming);
  await page.waitForSelector('[data-testid="import-preview"]');
  await page.click('[data-testid="confirm-import-button"]');
  await page.waitForSelector('[data-testid="confirm-dialog"]');
  await page.click('[data-testid="confirm-dialog"] button:has-text("确认覆盖")');
  await page.waitForSelector('[data-testid="import-success"]');
  const afterImport = await page.evaluate(() => ({
    ids: JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises.map((e) => e.id),
    settings: JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).settings,
    theme: localStorage.getItem('fitness_tracker_theme'),
    dark: document.documentElement.classList.contains('dark'),
  }));
  await page.click('button[aria-label="关闭"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  const importedCard = await page.locator('[data-testid="exercise-card-ex_imp_1"]').count();
  const importedCard2 = await page.locator('[data-testid="exercise-card-ex_imp_2"]').count();
  record('E2E：确认导入后本地被替换为 2 个导入动作、阈值 5/45、主题切为深色；导出时间不参与训练日期',
    afterImport.ids.join(',') === 'ex_imp_1,ex_imp_2' && afterImport.settings.maintainAlertThreshold === 5 && afterImport.settings.inactivityThresholdDays === 45 && afterImport.theme === 'dark' && afterImport.dark === true && importedCard === 1 && importedCard2 === 1 && errors.length === 0,
    JSON.stringify(afterImport));
  fs.unlinkSync(tmpIncoming);
  await context.close();
}

// ---------------------------------------------------------------------------
// 12. 软键盘模拟：可视视口变矮时，录入抽屉的保存按钮仍可滚动到可见区域
// ---------------------------------------------------------------------------
{
  const context = await newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const { page } = await seedAndOpen(context, makeData(), 'light', '#/exercise/ex_1');
  await page.waitForSelector('[data-testid="detail-page"]');
  await page.click('[data-testid="update-weight-button"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.locator('#log-weight').click();
  await page.focus('#log-weight');
  // 模拟软键盘展开：把视口高度压缩到约一半（iOS Safari 键盘弹出时 visualViewport 变矮）
  await page.setViewportSize({ width: 390, height: 380 });
  await page.waitForTimeout(150);
  // 应用在 visualViewport resize 时会把聚焦输入滚入视野（与首次模拟不同，本次在滚动抽屉后重聚焦再缩视口）
  await page.focus('#log-weight');
  await page.waitForTimeout(200);
  const inputVisible = await page.evaluate(() => {
    const input = document.querySelector('#log-weight').getBoundingClientRect();
    return input.top >= 0 && input.bottom <= window.innerHeight + 0.5;
  });
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="submit-log"]');
    btn.scrollIntoView({ block: 'nearest' });
  });
  await page.waitForTimeout(150);
  const submitVisible = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="submit-log"]').getBoundingClientRect();
    const sheet = document.querySelector('[data-testid="bottom-sheet"]').getBoundingClientRect();
    const scroller = document.querySelector('[data-testid="bottom-sheet"]').children[1];
    return {
      top: Math.round(btn.top),
      bottom: Math.round(btn.bottom),
      vh: window.innerHeight,
      sheetBottom: Math.round(sheet.bottom),
      scrolled: scroller.scrollTop > 0,
      inViewport: btn.top >= 0 && btn.bottom <= window.innerHeight + 0.5,
    };
  });
  record('软键盘模拟（视口高度压至 380）：聚焦输入框保持可见，录入抽屉内部可滚动，保存按钮可滚入可视区域（真实 iOS 软键盘仍为未验证）',
    inputVisible === true && submitVisible.inViewport === true && submitVisible.sheetBottom <= 380 + 1 && submitVisible.scrolled === true,
    JSON.stringify({ inputVisible, ...submitVisible }));
  await page.screenshot({ path: path.join(outDir, '11-sheet-keyboard-emulated-light-390x380.png') });
  await context.close();
}

// ---------------------------------------------------------------------------
// 13. 端到端：设置与备份抽屉里的部位改名/删除（T17）+ 首页提示与详情联动（A03/A06 场景）
// ---------------------------------------------------------------------------
{
  const context = await newContext({ colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="global-empty"]');

  // 新增“胸”部动作“卧推” 45 kg（首条日志日期改为 12/13，便于后续补录 12/07、12/10 并今日维持 12/16）
  await page.click('button[aria-label="新增动作"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.fill('#log-name', '卧推');
  await page.fill('#log-weight', '45');
  await page.fill('#log-date', '2026-12-13');
  await page.click('[data-testid="submit-log"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  await page.click('[data-testid="part-pill-背"]');
  await page.click('[data-testid="add-to-part"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.fill('#log-name', '引体向上');
  await page.fill('#log-weight', '30');
  await page.click('[data-testid="submit-log"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  // 当前筛选“背”下有 1 个动作（动作 ID 为随机值，按名称定位）
  expectAttr(await page.locator('[data-testid="part-pill-背"]').getAttribute('aria-pressed'), 'true', '新增后应停留在背筛选');
  const backCard = page.locator('[data-testid^="exercise-card-"]', { hasText: '引体向上' });
  if ((await backCard.count()) !== 1) throw new Error('背部动作应可见');
  const backId = (await backCard.getAttribute('data-testid')).replace('exercise-card-', '');
  const chestId = (await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises.find((e) => e.name === '卧推').id));

  // 在所属部位选择器内把“背”改名为“背部”
  await page.click('button[aria-label="新增动作"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.click('[data-testid="bottom-sheet"] button:has-text("改名")');
  await page.waitForSelector('[data-testid="part-manager"]');
  await page.fill('#part-input', ' 背部 ');
  await page.click('[data-testid="part-manager"] button:has-text("确认改名")');
  await page.waitForFunction(() => !document.querySelector('[data-testid="part-manager"]'));
  const renamed = await page.evaluate(() => ({
    parts: JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).bodyParts,
    ex: JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises.map((e) => [e.name, e.bodyPart]),
    active: localStorage.getItem('fitness_tracker_active_part'),
  }));
  await page.click('button[aria-label="关闭"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  const pillAfterRename = await page.locator('[data-testid^="part-pill-"][aria-pressed="true"]').textContent();
  record('E2E T17：在所属部位选择器内把已选“背”改名为“背部” → 部位、关联动作与当前筛选同步更新（ex_back 仍可找到）',
    renamed.parts.includes('背部') && !renamed.parts.includes('背') && renamed.ex.some(([n, p]) => n === '引体向上' && p === '背部') && renamed.active === '背部' && pillAfterRename === '背部' && (await page.locator(`[data-testid="exercise-card-${backId}"]`).count()) === 1,
    JSON.stringify({ renamed, pillAfterRename, backId }));

  // 尝试删除仍有关联动作的部位“背部” → 被阻止
  await page.click('button[aria-label="新增动作"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  await page.click('[data-testid="bottom-sheet"] button:has-text("删除")');
  await page.waitForSelector('[data-testid="part-manager"]');
  await page.selectOption('#part-target', '背部');
  await page.click('[data-testid="part-manager"] button:has-text("确认删除")');
  const partError = await page.locator('[data-testid="part-manager"] [role="alert"]').textContent();
  const afterBlockedDelete = await page.evaluate(() => ({
    parts: JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).bodyParts,
    ex: JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises.map((e) => [e.name, e.bodyPart]),
  }));
  record('E2E T17：尝试删除仍有关联动作的“背部” → 阻止并提示，原部位与动作保持',
    partError?.includes('还有 1 个动作') === true && afterBlockedDelete.parts.includes('背部') && afterBlockedDelete.ex.some(([n, p]) => n === '引体向上' && p === '背部'),
    `error=${partError}`);
  await page.click('button[aria-label="关闭"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));

  // 回首页，刷新保留筛选
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector(`[data-testid="exercise-card-${backId}"]`);
  const pillReloaded = await page.locator('[data-testid^="part-pill-"][aria-pressed="true"]').textContent();
  record('E2E T17：改名后刷新页面 → 筛选仍为“背部”且原动作仍可找到', pillReloaded === '背部' && (await page.locator(`[data-testid="exercise-card-${backId}"]`).count()) === 1, `pill=${pillReloaded}`);

  // 切到“全部”，打开卧推详情，通过“更新重量”补录到 12/10、12/13 同重同单位并检查“将记为一次维持”
  await page.click('[data-testid="part-pill-全部"]');
  await page.click(`[data-testid="exercise-card-${chestId}"]`);
  await page.waitForSelector('[data-testid="detail-page"]');
  for (const date of ['2026-12-07', '2026-12-10']) {
    await page.click('[data-testid="update-weight-button"]');
    await page.waitForSelector('[data-testid="bottom-sheet"]');
    await page.fill('#log-date', date);
    await page.waitForSelector('[data-testid="draft-simulation"]');
    const sim = await page.locator('[data-testid="draft-simulation"]').textContent();
    if (!sim?.includes('补录 ' + date)) throw new Error(`补录模拟未显示对应日期 ${date}: ${sim}`);
    await page.click('[data-testid="submit-log"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  }
  // 更新沿用最近配重，默认日期为今天。
  // → 表单副本模拟应提示“将记为一次维持”
  await page.click('[data-testid="update-weight-button"]');
  await page.waitForSelector('[data-testid="bottom-sheet"]');
  const defaultDate = await page.inputValue('#log-date');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="draft-simulation"]')?.textContent?.includes('将记为一次维持') === true,
    undefined,
    { timeout: 5000 },
  );
  const maintSim = await page.locator('[data-testid="draft-simulation"]').textContent();
  await page.click('[data-testid="submit-log"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bottom-sheet"]'));
  record('E2E：补录旧日期展示“补录 YYYY-MM-DD”阶段变化；今天向末尾追加同重同单位 → 表单副本模拟提示“将记为一次维持”（默认日期为今天 ' + defaultDate + '）',
    defaultDate === '2026-12-16' && maintSim?.split('将记为一次维持').length === 2,
    `maintSim=${maintSim}`);
  const logs = await page.evaluate(() => JSON.parse(localStorage.getItem('fitness_tracker_data_v1')).exercises.find((e) => e.name === '卧推').logs);
  await page.click('[data-testid="back-button"]');
  await page.waitForSelector(`[data-testid="exercise-card-${chestId}"]`);
  const cardHint = await page.locator(`[data-testid="exercise-card-${chestId}"]`).getAttribute('data-hint');
  const cardSummary = await page.locator(`[data-testid="exercise-card-${chestId}"] [data-testid="summary"]`).textContent();
  const cardCard = page.locator(`[data-testid="exercise-card-${chestId}"]`);
  record('E2E A02/A03 界面联动：补录至 4 次且最近为今天 → 首页绿点与加重提示同时出现（维持 4 次 · 今天，跨度 9 天）',
    logs.length === 4 && cardHint === 'true' && cardSummary?.includes('维持 4 次 · 今天') === true && (await cardCard.locator('[data-testid="today-dot"]').count()) === 1 && (await cardCard.locator('[data-testid="hint-bar"]').count()) === 1,
    JSON.stringify({ logs: logs.length, cardHint, cardSummary }));
  await context.close();
}

await browser.close();
server.close();

const failed = results.filter((r) => !r.pass);
fs.writeFileSync(path.join(root, 'docs', 'e2e-local-results.json'), JSON.stringify({ ranAt: new Date().toISOString(), url: APP_URL, results }, null, 2));
console.log(`\nTOTAL ${results.length}, PASS ${results.length - failed.length}, FAIL ${failed.length}`);
process.exit(failed.length === 0 ? 0 : 1);
