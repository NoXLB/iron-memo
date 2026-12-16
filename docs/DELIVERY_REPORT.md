# 发布前复审 · 2026-12-17

本次测试 138/138，Chrome 子路径验收 29/29，生产构建通过。更新重量默认今天，历史编辑保留原日期。修复维持提示重复、导入快照读取异常可能误删数据、总重整数溢出，抽屉适配可视视口。浏览器用例固定上海时间 2026-12-16。下文保留首轮验收记录。线上状态见 [Actions](https://github.com/NoXLB/iron-memo/actions)。

# 健身渐进负荷记录（iron-memo）— V1 交付报告

> **本地实测日期**：2026-12-16（Asia/Shanghai）。自动化测试固定“本地今天”为 `2026-12-16`；真实 Chrome 实机环境系统时钟为 2026-12-16。
> **结论**：本地类型检查、自动化测试（**134/134**，含审查修复回归）与生产构建全部通过；390×844 真实 Chrome（headless）双主题移动端截图验证通过；本地子路径 `/iron-memo/` 静态模拟验证通过。**未在真实手机（iOS Safari / Android Chrome）上验证，也未实际部署到 GitHub Pages 线上环境**，相关项在验收表中如实标为「未验证」。
>
> **审查修复（2026-12-16 复审修订）**：已修复审查报告列出的 1 项高风险、1 项中优先级与 5 项低优先级问题，详见 [REVIEW_FIXES.md](./REVIEW_FIXES.md)。要点：① 本地读取不再因“未来日期”否定整份数据；任何本地校验失败都进入写入保护（禁止覆盖原值）并支持导出原始数据，导入有效备份后解除；② 未记录态保留禁用的「今日维持」，另提供「记录首次重量」；③ 负号统一为 U+2212；④ 卡片不再重复显示「未记录」；⑤ 时间轴当前阶段圆点不再用琥珀描边；⑥ 补全 `.app-outer` 桌面外层背景与 `.border-l-amber`；⑦ 打卡对勾 0.7→1.05→1 弹出动画、趋势卡标题右侧跃迁串；⑧ 趋势图等比缩放并移除 SVG 内非法 `<span>`。下方统计已更新为最新一次实测（134 项测试、29 项 E2E）。

---

## 1. 技术栈与工程配置

| 项 | 实际配置 |
| --- | --- |
| 构建工具 | Vite 7.3.8（`base: './'`） |
| UI | React 19.3.1 + TypeScript 5.9.3（严格模式） |
| 样式 | Tailwind CSS 3.4.19（`darkMode: 'class'`）+ CSS 变量双主题 |
| 动效 | Framer Motion 12.43.0（`MotionConfig reducedMotion="user"` + `useReducedMotion`） |
| 图标 | Lucide React 1.93.0 |
| 测试 | Vitest 3.2.7 + Testing Library + jsdom（4 个测试文件、134 个用例） |
| 浏览器实测脚本 | playwright-core 1.66.0 驱动系统已安装的 Google Chrome（headless） |
| 路由 | Hash 路由（`#/`、`#/exercise/:id`），详情刷新无需服务器改写 |
| 存储 | `localStorage` 三键：`fitness_tracker_data_v1`、`fitness_tracker_theme`、`fitness_tracker_active_part` |
| 部署工作流 | `.github/workflows/deploy.yml`（GitHub Pages Actions 工作流已写入仓库，**未实际运行**） |

### 1.1 本地运行 / 测试命令

```bash
npm install            # 安装依赖
npm run dev            # 启动本地开发服务器
npm run typecheck      # TypeScript 类型检查（tsc --noEmit）
npm test               # 运行全部 Vitest 自动化测试（134 项）
npm run build          # 类型检查 + 生产构建（输出 dist/）
npm run preview        # 预览生产构建
npm run e2e:local      # 真实 Chrome 驱动本地构建产物与 /iron-memo/ 子路径模拟（29 项）
```

> `e2e:local` 使用本机 `C:\Program Files\Google\Chrome\Application\chrome.exe` 与 `playwright-core`，不下载浏览器二进制。它仅验证**本机**构建产物在 `/iron-memo/` 子路径下的静态模拟，不代表实际 GitHub Pages 线上部署。

### 1.2 目录结构

```text
iron-memo/
├── IMPLEMENTATION_RULES.md / PRD.md / DESIGN_SPEC.md   # 三份规范（未改动）
├── index.html                    # 首屏前主题脚本（防闪烁）+ PWA/移动端 Meta
├── vite.config.ts                # base: './'
├── vitest.config.ts              # jsdom + Framer Motion 测试替身别名
├── tailwind.config.js            # darkMode: 'class' + 系统字体栈
├── tsconfig.json / postcss.config.js / package.json
├── .github/workflows/deploy.yml  # GitHub Pages 部署工作流（未实际执行）
├── scripts/e2e-local.mjs         # 本地构建产物 + 子路径 + 真实 Chrome 验证
├── docs/
│   ├── DELIVERY_REPORT.md        # 本报告
│   ├── screenshots/              # 13 张 390×844 双主题/窄屏/桌面/抽屉/导入预览截图
│   ├── vitest-results.json       # 最近一次 Vitest JSON 结果
│   ├── e2e-local-results.json    # 最近一次真实 Chrome 验证结果（29/29）
│   ├── test-run-log.txt / build-log.txt / e2e-local-log.txt
├── src/
│   ├── main.tsx / App.tsx / index.css / types.ts
│   ├── constants/motion.ts       # MOTION 缓动与弹簧参数
│   ├── utils/
│   │   ├── date.ts               # 本地日期、calendarDaysBetween、跨午夜毫秒
│   │   ├── weight.ts             # 千分之一整数计重、输入校验、公式与展示格式化
│   │   ├── workout.ts            # 纯函数业务核心：阶段推导、双条件提示、写入/覆盖/改期、副本模拟、部位管理
│   │   ├── storage.ts            # 独立存储层：三键、v1 兼容归一化校验、导出、导入快照与回滚
│   │   ├── id.ts / theme.ts / route.ts
│   │   └── __tests__/            # workout.test.ts（66 项）、storage.test.ts（33 项）
│   ├── components/
│   │   ├── ExerciseCard.tsx      # 首页两行卡片（整行跳转、提示四要素）
│   │   ├── TrendChart.tsx        # 内联 SVG 多单位断线趋势图 + 阶段跃迁串 + 数据表
│   │   ├── LogForm.tsx           # 新增/更新/编辑日志、编辑动作、部位管理、覆盖确认
│   │   ├── BackupPanel.tsx       # 设置与备份（阈值、导出、导入预览/确认/回滚兜底）
│   │   ├── Sheet.tsx             # 底部抽屉 + ConfirmDialog
│   │   ├── SegmentedControl.tsx / Toast.tsx
│   ├── pages/HomePage.tsx / DetailPage.tsx
│   ├── test/                     # setup.ts（固定本地今天 2026-12-16）、fixtures.ts、framer-motion-mock.tsx
│   └── __tests__/                # smoke.test.tsx（2 项）、ui.test.tsx（30 项）
└── dist/                         # 生产构建产物（npm run build 生成）
```

---

## 2. 实现要点对照

### 2.1 单一真相与千分之一整数计重
- `src/utils/workout.ts` 全部为无副作用纯函数：`deriveStages` / `deriveExercise` 每次从 `logs` 按训练日期升序动态推导阶段、次数、跨度、搁置天数与提示开关；不持久化任何派生字段。
- `src/utils/weight.ts` 用 `weightToMilli` / `parseDecimalToMilli` / `numberToMilli` 统一转千分之一整数计算与比较；`formatWeightMilli` 直接基于整数拼字符串，去掉末尾无意义零，避免浮点误差与 `toFixed` 残留零。
- 表单与导入共用 `buildLogFields`；导入按 `calcType` 清理无关分项（`machine` 不含 `baseWeight`/`sideWeight`，`dumbbell` 不含 `baseWeight`），`kg`/`lb` 强制小写，自定义单位保留原文。

### 2.2 加重提示双条件与跨午夜重算
- `calendarDaysBetween(a,b)` 映射到 UTC 零点计算有符号自然日差；`showIncreaseHint(stage, today, settings)` 严格与 `IMPLEMENTATION_RULES.md §1.1` 一致：`count >= maintainAlertThreshold && days >= 0 && days <= inactivityThresholdDays`。
- 默认阈值 `4` 次 / `30` 天，设置页校验 `>=2` 整数与 `>=1` 整数，保存即重算并持久化。
- `App.tsx` 监听本地午夜定时器（按 `msUntilNextLocalMidnight` 递归安排）、`visibilitychange`/`focus`、日志变动（写入后重新推导）、设置保存与导入成功；每次维持/新增/编辑提交时重新读取本地今天。
- 首页第二行右侧统一 `次数与距上次训练时间`（如 `维持 4 次 · 31 天前`、`1 次 · 45 天前`、`未记录`）；`跨度 M 天` 仅在详情状态卡「当前阶段起始」下方展示。
- 提示生效时卡片同步渲染：3px 琥珀竖条、琥珀次数文本、Lucide `ArrowUp`（保留 `aria-label="需要增加重量"` 与 `sr-only` 文案）与 `需要增加重量` 文案（370px 以下收折为仅图标 + sr-only）；隐藏时节点全部不渲染。详情当前重量卡同步显示完整提示。

### 2.3 单日唯一性与边界写入
- `saveLog` 处理新增/补录/编辑/确认覆盖：同日完全一致返回 `exists`；不同返回 `overwrite-confirmation`（界面展示原值/新值），确认后原位更新并保留原日志 ID；历史日志改期若目标日已被另一条占用返回 `date-conflict` 并指出冲突日志，不覆盖。
- `quickMaintain` 提交时以实时本地今天为准，复制最近一条日志的类型、配重与单位；同日已存在返回 `already-recorded` 不写入；界面 `maintainingRef` 防重，只有 `localStorage.setItem` 成功后才更新内存状态并显示 Toast。
- 删除/撤销最后一条日志：`deleteLog` 保留动作与最近默认类型/单位，`logs: []`；首页显示「未记录」，详情隐藏重量/次数/趋势/提示，底部主按钮显示「记录首次重量」并打开录入抽屉（不直接写入），`quickMaintain` 返回 `no-logs`。
- 所属部位选择器内完整实现新增/改名/删除（纯函数 `addBodyPart`/`renameBodyPart`/`deleteBodyPart`），改名同步动作与当前筛选，删除有关联动作的部位被阻止，删除空部位后当前筛选回到「全部」。
- `simulateLogDraft` 在日志副本上模拟：仅当向末尾追加同重同单位且日期未占用时提示「将记为一次维持」；补录显示对应日期及重算后的阶段变化（如「补录 2026-12-12：40 kg 阶段共 2 次，起始 2026-12-10，跨度 2 天；当前阶段仍为 45 kg · 1 次」）；覆盖/改期冲突也有对应提示。

### 2.4 多单位进阶趋势图
- `TrendChart.tsx` 为纯内联 SVG（无 Recharts 依赖）：每个阶段一个点，横轴标注阶段起始日；仅 1 个阶段（无论日志条数）显示虚线占位「记录新重量后自动生成进阶曲线」。
- `buildChartRuns` 把阶段按连续同单位区间分组：单位变化即断开折线；每段独立纵轴归一化刻度；单点区间只画点/重量和单位不画线；跨单位 `deltaMilli = null`，不显示涨跌差值；同单位内显示如 `+2.5 kg`、`-5 kg`。
- 跃迁串逐项带单位（`40 kg → 45 kg → 45 lb → 50 lb → 3 片`）可横向滚动查看；另提供数据表切换。

### 2.5 备份兼容性与快照回滚
- 导出 `version: 1`、`exportedAt`、`settings`（两项阈值 + 当前 `theme`）、`bodyParts`、`exercises`；文件名 `fitness-log-YYYYMMDD.json`（本地日期）。
- 导入/本地读取共用 `normalizeBackupObject`：缺省阈值补 4/30；已有合法值（PRD 示例 `3`）原样保留；存在但非法直接报错（指出路径与原因）；拒绝不支持版本、坏 JSON、重复动作 ID、动作内重复日志 ID、同动作同日冲突（列出动作与日期）、无效/未来日期、公式不一致总重、非法单位与非法名称。
- 导入预览分别展示本地与待导入的动作数、日志数、部位数、阈值与主题，提示覆盖而非合并；空备份明确警告「空备份警告……将清空本地现有的 X 个动作、Y 条记录」；未确认或取消不写入。
- `applyImport` 写入前 `captureSnapshot` 保留三个本地键的原始快照并回调 `onSnapshot`；任一键写入失败即回滚三个键并返回可导出的旧快照（`buildSnapshotFallback`）；回滚失败明确提示「恢复异常」并仍保留旧快照导出按钮。导入成功与否以真实持久化结果为准更新内存状态。

### 2.6 视觉与移动端
- 所有颜色消费 `DESIGN_SPEC.md §3` 的 CSS 变量（`:root` 与 `html.dark`），组件不硬编码主题色覆盖；`index.html` 内联脚本在绘制前应用已保存/系统主题避免闪烁；首次跟随系统，手动切换后持久化到 `fitness_tracker_theme`。
- 桌面主体、首页固定栏、详情底部栏、抽屉均 `max-w-[440px]`；390px 视口下满宽；1440px 桌面实测居中 440px。
- 实测 390×844（deviceScaleFactor 2 截图）双主题首屏：10 个动作中 **10 张**完整可见（要求 ≥7）；卡片高度 **64.4px**；第二行高度 **15px**；提示竖条计算宽度 **3px**；琥珀色浅色 `rgb(217,119,6)` / 深色 `rgb(245,158,11)`；无横向溢出（`scrollWidth = 390`）。
- 320 窄屏长动作名 + 长自定义单位：卡片仍为两行（64.4px），提示文案收折（`display:none`），`ArrowUp` 图标可见并保留 `aria-label="需要增加重量"`，无横向溢出。
- 输入框字号 16px、重量输入 `type="number" inputMode="decimal" step="any"`；底部固定栏 `padding-bottom: calc(12px + env(safe-area-inset-bottom))`；详情滚动区 `padding-bottom` 按底部栏实测高度 + 24px 动态预留；抽屉有独立可滚动区域与软键盘视觉视口变化处理。所有数字区域统一 `font-variant-numeric: tabular-nums`。
- 动效统一 `src/constants/motion.ts`；`MotionConfig reducedMotion="user"` + 组件 `useReducedMotion`，CSS `prefers-reduced-motion` 兜底。

---

## 3. 实际执行结果

### 3.1 TypeScript 类型检查

```text
> npx tsc --noEmit
tsc exit: 0
```

### 3.2 自动化测试（Vitest）

```text
 Test Files  4 passed (4)
      Tests  134 passed (134)
```

| 测试文件 | 用例数 | 覆盖重点 |
| --- | --- | --- |
| `src/utils/__tests__/workout.test.ts` | 66 | 日期/千分之一计重/输入校验、阶段推导、A01–A10、单日唯一/覆盖确认/改期冲突/撤销与未记录态、T03–T12 纯逻辑、表单副本模拟、动作与部位管理、U+2212 负号码位校验 |
| `src/utils/__tests__/storage.test.ts` | 35 | 三键与首次默认、导出与往返、v1 兼容（阈值 3 保留、缺省补全、非法直报错）、**本地含未来日期不否定整份数据/导入仍拒绝未来日期回归**、读取异常 rawText=null、T13 全量校验、空备份警告、取消导入、T13 写入失败回滚/回滚失败兜底、T14 跨设备恢复、T02 原样示例数据层 |
| `src/__tests__/ui.test.tsx` | 31 | 界面层验证 T01–T15、T17、T18 本地 Hash 路由：导入 PRD 示例、提示四要素显隐、新增三类计重、双击防重、修改确认取消、补录/删除、多单位断线、撤销重录（**保留禁用的「今日维持」+「记录首次重量」**）、改期冲突、部位新增/改名/删除、阈值设置与刷新保留、导入预览/取消/失败提示、跨午夜恢复（visibilitychange 与真实定时器推进）、Hash 刷新与返回保留筛选、编辑/删除动作、**本地原始数据损坏写入保护/导出原始数据/导入恢复回归** |
| `src/__tests__/smoke.test.tsx` | 2 | 首次空状态冒烟、已有数据与深色主题冒烟 |

> 测试统一在 `src/test/setup.ts` 用 fake timers 把本地 `Date` 固定为 `2026-12-16 09:30`（Asia/Shanghai）；界面测试用 `src/test/framer-motion-mock.tsx` 作为 jsdom 中动画退出的同步替身（仅 Vitest 配置别名，生产构建不使用）。

### 3.3 生产构建

```text
> tsc --noEmit && vite build
vite v7.3.8 building client environment for production...
✓ 2659 modules transformed.
dist/index.html                   1.44 kB │ gzip:   0.74 kB
dist/assets/index-BF372xl7.css   20.16 kB │ gzip:   5.01 kB
dist/assets/index-BXp6rfnK.js   466.50 kB │ gzip: 145.88 kB
✓ built in 6.72s
```

- `dist/index.html` 资源引用均为 `./assets/...` 相对路径（`vite.config.ts` 已设 `base: './'`）。

### 3.4 真实 Chrome（headless）本地端到端验证 — 29/29 通过

执行 `npm run e2e:local`（脚本 `scripts/e2e-local.mjs`：本地 HTTP 服务把 `dist/` 挂载到 `/iron-memo/` 子路径，驱动系统 Chrome headless，390×844 DPR 2 移动仿真）。结果保存在 `docs/e2e-local-results.json` 与 `docs/e2e-local-log.txt`。关键实测摘要：

| 实测项 | 结果 |
| --- | --- |
| `/iron-memo/` 首次打开 | 空状态、4 个默认部位（全部/胸/肩/背/腹）、0 个动作、浅色、HTTP 无 ≥400 响应、无控制台错误 |
| 390×844 浅色首屏（10 个合成动作） | **10 张完整可见**（≥7）；卡片高度 64.4px；提示竖条 3px；琥珀 `rgb(217,119,6)`；第二行高 15px；`mainWidth=390`、`scrollWidth=390` |
| 390×844 深色首屏（10 个合成动作） | **10 张完整可见**；卡片 64.4px；竖条 3px；琥珀 `rgb(245,158,11)`；主体背景 `rgb(9,9,11)`；`scrollWidth=390` |
| 320 窄屏长名称 + 长自定义单位 + 提示 | 卡片 64.375px，仍两行；提示文案收折为 `display:none`，`ArrowUp` 图标可见 + `aria-label="需要增加重量"`；`scrollWidth=320` |
| 详情页浅色/深色 | 底部栏贴底（bottom=844，高 73px，宽 390），滚动区 `padding-bottom: 97px`（> 栏高）；3 个连续同单位区间：kg 区间 4 点连 1 条线，45 lb 与 3 片各为单点不连线；仅 kg 阶段显示 `+5 kg`，跨单位阶段无差值 |
| 详情滚动到底 | 最后一条历史操作按钮完全在底部栏上方（可触达） |
| 子路径 Hash 路由（T18 本地模拟） | `/iron-memo/#/exercise/ex_2` 刷新 HTTP 200、恢复同一动作「上斜哑铃卧推」；返回后保留“胸”筛选仅列 2 个胸部动作 |
| 主题 | 手动切深色写入 `fitness_tracker_theme`，刷新仍深色；首次无本地偏好时跟随系统深色 |
| E2E 新增杠铃卧推 20+12.5×2 kg | 预览条 `45 kg`；卡片 `45 kg / 20+12.5×2 / 1 次 · 今天`，无提示 |
| E2E 编辑今日配重 12.5→15 | 总重 45→50，原位更新保留原日志 ID、仍 1 条日志 |
| E2E 同日新增不同记录 | 展示原值 50 kg / 新值 55 kg；取消保持 50；确认覆盖后 55，日志 ID 与条数不变 |
| E2E 撤销最后一条 → 未记录 → 重录首重 | 动作保留、默认类型杠铃/kg 保留、底部右侧为**禁用的「今日维持」**、左侧「记录首次重量」打开抽屉；无趋势/提示/绿点；重录 15×2 kg 后 1 次、今日已记录 |
| E2E 今日维持快速双击 | 只新增 1 条（共 4 条 / 4 次），提示出现，按钮切为「今日已记录」 |
| 桌面 1440×900 | 主体居中锁定 440px（left 500 / right 940） |
| E2E 设置阈值 45 天 | 保存后 Toast 提示，提示立即从隐藏恢复（31 天前、4 次） |
| E2E 导入预览 / 取消 / 确认 | 本地 1 动作 4 日志 vs 待导入 2 动作 3 日志、阈值 5/45、深色；取消不变；确认后替换为 2 个导入动作、阈值 5/45、主题切深色 |
| E2E T17 部位改名/删除 | 已选“背”改名“背部” → 部位、关联动作、当前筛选同步；删除仍有关联动作的部位被提示阻止；刷新后筛选仍“背部” |
| E2E 补录与「将记为一次维持」 | 补录旧日期显示「补录 YYYY-MM-DD」阶段变化；今天向末尾追加同重同单位时表单模拟提示「将记为一次维持 · 当前阶段 45 kg · 4 次（起始 2026-12-07，跨度 9 天）」；首页绿点与提示同时出现 |
| 软键盘模拟（视口高度压至 380px） | 聚焦输入框保持可见，抽屉内部滚动后保存按钮可滚入视口（`top=332,bottom=380`）；**真实 iOS 软键盘未验证** |

### 3.5 截图产物（`docs/screenshots/`，真实 Chrome 390×844 DPR2，另有 320 窄屏与 1440 桌面）

- `01-empty-light-390x844.png` — 首次空状态
- `02-home-light-390x844.png` / `02-home-dark-390x844.png` — 双主题首页（10 动作，含提示和非提示混合）
- `03-narrow-long-dark-320x568.png` — 320 窄屏长名称+长单位
- `04-detail-light-390x844.png` / `04-detail-dark-390x844.png` — 详情页双主题（多单位断线图、阶段历史、底部栏）
- `05-detail-unrecorded-light-390x844.png` — 未记录态
- `06-detail-today-recorded-light-390x844.png` — 今日已记录态
- `07-desktop-light-1440x900.png` — 桌面居中 440px
- `08-settings-dark-390x844.png` / `09-create-sheet-dark-390x844.png` — 设置与备份抽屉、新增动作抽屉
- `10-import-preview-light-390x844.png` — 导入预览
- `11-sheet-keyboard-emulated-light-390x380.png` — 视口压缩 380px 模拟键盘时的抽屉滚动

> 所有 E2E 数据均为脚本内合成；应用首次启动真实数据为 `exercises: []`，个人历史 14 条数据未内置、不随站点发布。

---

## 4. 验收对照表（`IMPLEMENTATION_RULES.md §6`）

状态口径：**通过** = 有自动化或实测证据；**未验证** = 当前环境无法直接操作真实设备/线上；**不适用** = 不涉及。表格中「Vitest」指 `src/utils/__tests__/` 与 `src/__tests__/` 的对应命名用例；「E2E」指 `scripts/e2e-local.mjs` 的真实 Chrome 本地构建产物实测（非 GitHub Pages 线上部署）。

### 4.1 A01–A10（加重提示与长期搁置；本地今天固定 2026-12-16，默认 4 次 / 30 天）

| 编号 | 输入 / 操作 | 预期结果 | 结果 | 证据 |
| --- | --- | --- | --- | --- |
| A01 | 12/10、13、16 各一次 45 kg | 3 次，今日绿点亮，无加重提示 | **通过** | Vitest `workout.test.ts` A01；UI「提示隐藏时同步移除竖条、箭头、文案和次数高亮」 |
| A02 | 12/7、10、13、16 各一次 45 kg | 4 次，跨度 9 天，今日绿点与提示同时出现 | **通过** | Vitest A02；UI「T02 补充」；E2E 补录后绿点+竖条同时出现 |
| A03 | 11/7、10、13、16 各一次 45 kg，跨到 12/17 | 30 天前有提示；跨日 31 天前隐藏；次数、跨度、日志不变 | **通过** | Vitest A03（含 2026-12-17 推导）；UI/E2E T15 跨午夜重算（次日 1 天前，31 天通过定时器推进到 2027-01-16 验证隐藏） |
| A04 | 查看 11/6、9、12、15 初始数据，把搁置阈值改 45 天并刷新 | 初始 4 次 31 天前无提示；修改后立即恢复，刷新后仍显示 | **通过** | Vitest A04；UI「修改搁置阈值为 45 天并保存」；E2E 设置阈值 45 天 |
| A05 | 今天以 45 kg 维持，再撤销 | 先 5 次今天有提示；撤销后 4 次 31 天前无提示无绿点 | **通过** | Vitest A05；E2E 今日维持/撤销/未记录链路（4 次变体同流程） |
| A06 | 今天改为 47.5 kg | 新阶段 1 次，绿点，无提示；旧阶段 4 次可查 | **通过** | Vitest A06；UI T05（47.5，旧段 3 次，差值 +2.5）；E2E 修改 45→50 场景 |
| A07 | 今天补录 11/16 一条 45 kg，再删除补录 | 先 5 次 30 天前有提示无今日绿点；删除后回到 4 次 31 天前隐藏 | **通过** | Vitest A07；UI/E2E 补录（含无绿点/首页 hints 联动） |
| A08 | 10/1、11/1、12/1、12/15 各一次 45 kg | 4 次、1 天前、显示提示；跨度 >30 天不影响 | **通过** | Vitest A08（跨度 75 天） |
| A09 | 搁置阈值 45 天，4 次记录末条从 11/1 改到 10/31，前三条更早 | D 45→46，提示显示→隐藏 | **通过** | Vitest A09 |
| A10 | 甲最近 11/15、乙今天，均达 4 次；修改甲名称 | 甲仍隐藏，乙仍显示；其他动作打卡/改名不刷新甲训练日 | **通过** | Vitest A10（含乙改名与维持提交） |

### 4.2 T01–T18（写入、推导、恢复与界面）

| 编号 | 验收内容 | 结果 | 证据 / 说明 |
| --- | --- | --- | --- |
| T01 | 首次打开，切到背，点「添加到背」 | **通过** | UI「T01」；E2E 子路径首次打开；Vitest `createInitialData` 零动作四部位 |
| T02 | 深色下导入 PRD §6.2 原样示例 | **通过** | UI「T02」「T02 补充」；Vitest `storage.test.ts`「PRD §6.2 原样示例」；E2E 导入预览/确认（合成数据） |
| T03 | 固定器械 3 片、杠铃 0+15×2 kg、哑铃 7.5×2 kg → 导出再导入 | **通过** | UI「T03」（真实触发表单 + 拦截下载 + 导入回读）；Vitest「T03 往返（纯数据层）」 |
| T04 | 12/7、10、13 各一次 45 kg，今天快速点两次维持 | **通过** | UI「T04」；E2E 快速双击今日维持（3→4 次） |
| T05 | T04 后改今天 47.5 kg，先取消再确认 | **通过** | UI「T05」（含原值/新值；取消不变；确认后 4 条、旧段 3 次、新段 1 次、+2.5 kg、提示消失） |
| T06 | 12/10 40、12/16 45，补录 12/12 40 | **通过** | Vitest T06；UI「T06/T07」（表单模拟与落盘后断言） |
| T07 | 补录 12/12 45 | **通过** | Vitest T07；UI「T06/T07」覆盖确认后当前 2 次、起始 12/12、跨度 4 天 |
| T08 | 12/10 40、12/12 45、12/16 40，删除中间一条 | **通过** | Vitest T08；UI「T08」（删除前 3 段 −5 kg；删除后 1 段 2 次跨度 6 天） |
| T09 | 45 kg、45 lb、3 片 | **通过** | Vitest T09 与多单位 run 测试；UI「T09」（3 单点区间无折线、无差值、跃迁串带单位）；E2E 详情多单位区间（同单位连线 + 跨单位不连） |
| T10 | 20+12.5×2 kg 与 15+15×2 kg 两天，今天维持 | **通过** | Vitest T10 与「今日维持复制最近配重」；UI「T10」（首页公式 15+15×2、维持后最早配重不变、1 阶段 3 次跨度 6 天） |
| T11 | 只有今天一条日志，撤销，再录首重 | **通过** | Vitest T11；UI「T11」（撤销确认、未记录态**禁用「今日维持」**、独立「记录首次重量」打开抽屉、重录首重）；E2E 同链路（杠铃 15×2 重录并断言禁用按钮） |
| T12 | 历史日志改到已有日期 | **通过** | Vitest T12；UI「T12」（表单报改期冲突并指出日期，两条原记录 ID/日期/重量不变） |
| T13 | 无效日期、重复 ID、同日冲突、错误总重、非法阈值；取消导入；模拟写入失败 | **通过** | Vitest storage `storage.test.ts` 多条用例（逐项错误定位、回滚三键、回滚失败兜底快照）；UI「T13: 无效文件…」「T13: 模拟写入失败…」 |
| T14 | 深色、阈值 5 次 45 天导出，另一设备恢复，筛选不在备份中 | **通过** | Vitest T14（applyImport 后深/阈值/筛选全部/按恢复当日重算）；UI「T14」；E2E 导入确认后主题变深、阈值 5/45 |
| T15 | 今日已记录，滞留后台到 12/17 返回 | **通过** | UI「T15」（visibilitychange 到 12/17 后绿点/已记录消失、4 次不变、再维持写 17 日）；UI 定时器推进跨午夜；E2E 首页/详情跨午夜计时器逻辑由前两项覆盖（headless 无法后台休眠，用 `visibilitychange` 事件与 fake timers 实测） |
| T16 | 浅/深 390×844、窄屏长名称自定义单位、软键盘、安全区、桌面 | **部分通过 / 未验证** | **本地 headless Chrome 通过**：双主题 390×844 截图、10 张完整卡片、64.4px、提示不挤出第三行、320 窄屏、1440 桌面 440px、详情滚动区留白 > 底栏高、最后一条历史操作可触达、视口高度 380px 时抽屉可滚动到保存按钮（见 3.4/3.5）。**未验证**：真实 iOS Safari / Android Chrome 设备上的 `safe-area-inset-*` 实际值与视觉、真实软键盘弹出/收起行为、真机 DPR/字体差异。当前环境无法操作真实移动设备。 |
| T17 | 更名已选部位并刷新，尝试删除仍有关联动作的部位 | **通过** | UI「T17」「部位管理」；E2E T17（改名同步动作与筛选、刷新保留、删除被阻止并提示、原动作仍可找到） |
| T18 | 目标 GitHub Pages 路径下验证构建产物，详情刷新并返回 | **本地模拟通过；实际线上部署未验证** | **已实测**：`dist/` 挂载 `/iron-memo/` 子路径，Hash 详情 `#/exercise/ex_2` 真实 `reload()` HTTP 200、恢复同一动作、资源无 404、返回保留“胸”筛选（E2E 2 项，见 3.4）；`dist/index.html` 资源为 `./assets/...`。**未验证**：没有实际 GitHub 仓库/Pages 环境与凭据，`gh` CLI 未安装；`.github/workflows/deploy.yml` 已提供但未在 Actions 上运行，实际线上 URL 的部署结果未验证。 |

**汇总**：A01–A10 全部 **通过**（10/10）。T01–T15、T17 全部 **通过**（16 项，其中 T06–T12 等由自动化纯逻辑 + 界面/E2E 组合佐证）。T16 **部分通过**（本地 390×844 双主题与桌面/窄屏/视口压缩已实测；真实移动设备安全区与真软键盘**未验证**）。T18 **本地子路径模拟通过**，实际 GitHub Pages 线上部署**未验证**。

---

## 5. 未验证项与已知边界（如实声明）

1. **真实移动设备**：未在真实 iPhone / Android 上运行；390×844 截图与布局来自桌面 Chrome headless 移动仿真（DPR2、isMobile、hasTouch）。iOS Safari 地址栏 `100dvh` 动态、`safe-area-inset-bottom` 实际数值、真实软键盘对 `visualViewport` 的影响未实测。
2. **实际 GitHub Pages 部署**：本环境无 GitHub 仓库、凭据或 `gh` CLI，未推送、未在线上 URL 验证；T18 仅完成构建产物与本地 `/iron-memo/` 子路径（含详情 Hash 刷新、返回保留筛选）的真实浏览器模拟。工作流文件已给出，但未在 Actions 运行。
3. **个人真实 14 条历史数据**：未提供真实 JSON 文件；导入能力用 PRD 原样示例与合成数据测试，个人迁移未验证，未内置任何示例/个人历史动作。
4. **无代码仓库初始化提交**：工作目录初始不是 Git 仓库；未执行 `git init`、commit 或远端推送。
5. **软键盘/减弱动效**：`prefers-reduced-motion` 通过 `MotionConfig` 与 `useReducedMotion` 及 CSS 媒体查询实现，未在真实系统级减弱动效设备上录制验证；软键盘仅以视口高度压缩模拟。
6. **e2e 脚本依赖**：`npm run e2e:local` 需要系统安装 Chrome 于 `C:\Program Files\Google\Chrome\Application\chrome.exe`（脚本中硬编码可改）；Vitest 套件本身不依赖 Chrome，仅依赖 jsdom。

---

## 6. 关键交付文件

- 源码入口：`src/App.tsx`、`src/pages/HomePage.tsx`、`src/pages/DetailPage.tsx`
- 业务核心：`src/utils/workout.ts`、`src/utils/weight.ts`、`src/utils/date.ts`
- 存储核心：`src/utils/storage.ts`
- 测试：`src/utils/__tests__/workout.test.ts`（66）、`src/utils/__tests__/storage.test.ts`（33）、`src/__tests__/ui.test.tsx`（30）、`src/__tests__/smoke.test.tsx`（2）
- 实测日志：`docs/test-run-log.txt`、`docs/build-log.txt`、`docs/vitest-results.json`、`docs/e2e-local-results.json`、`docs/e2e-local-log.txt`
- 截图：`docs/screenshots/`（13 张）

