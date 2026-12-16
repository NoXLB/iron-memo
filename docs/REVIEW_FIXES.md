# 审查修复记录（V1 候选 → 复审修订）

对应审查结论中的 1 项高风险、1 项中优先级、5 项低优先级问题。所有修复均已完成并在本地重新验证。

## 1. 高风险：本地校验失败 / "未来日期" 导致数据被空数据覆盖

**问题**：`loadData` 在启动时按系统“今天”拒绝未来日期，任何一条校验失败就返回空 `AppData`；随后用户在空状态上的任意写入会把原存储覆盖为空数据。

**修复**：
- `src/utils/storage.ts`：`NormalizeOptions` 新增 `allowFutureDates`。`loadData` 调用 `normalizeBackupObject` 时固定传 `allowFutureDates: true`——本地已有数据中的“未来日期”（跨时区、时钟回拨）不再否定整份数据，原样保留并展示。**备份导入仍严格拒绝未来日期**（`prepareImport`/`parseBackupText` 默认 `allowFutureDates: false`，报错「晚于今天……未来日期不允许导入」）。
- `LoadDataResult` 新增 `rawText`：本地原始字符串被保留下来（`getItem` 异常时为 `null`）。
- `src/App.tsx`：新增 `storageCorrupted` 状态与 `storageCorruptedRef`。本地读取 `corrupted: true` 时启用**写入保护**：`persistData` 直接拒绝并提示，所有写入入口（新增/更新/补录/编辑日志、今日维持、删除日志、编辑/删除动作、部位新增改名删除、保存设置）均不会调用 `localStorage.setItem`，原值保持不变；不再允许关闭写入保护提示（不渲染「知道了」）。只有导入有效备份成功（或另一标签页把存储恢复正常）才解除保护。
- 损坏时首页顶部显示红色提示「写入保护已启用」，并提供「导出原始本地数据（未修改）」按钮（`fitness-log-corrupted-YYYYMMDD-HHMMSS.json`，字段 `kind: "iron-memo-corrupted-local-data"` + `raw` 原始字符串）。
- 所有写入失败文案改为同时说明「写入保护或本地存储不可写，未覆盖原值」。

**回归测试**：
- `storage.test.ts`「高风险回归：本地数据含未来日期时启动不否定整份数据」：以 today=2026-11-10 读取含 11-12、11-15 日志的本地数据 → `corrupted:false`、4 条日志完整、阈值保留；同一文件作为备份按 2026-11-10 导入仍被拒绝。
- `ui.test.tsx`「高风险回归：本地原始数据损坏时显示写入保护……导入有效备份后恢复并可正常写入」：写入损坏 JSON → 横幅显示、无“知道了”、新增动作被拦截、导出原始数据内容与 localStorage 原字符串一致、保存设置被拦截、导入有效备份后解除保护且能正常新增。

## 2. 中：未记录态缺“禁用的今日维持”与独立「记录首次重量」（T11）

**修复**（`src/pages/DetailPage.tsx`）：
- 右侧主按钮**始终保留** `data-testid="maintain-button"`：
  - 未记录态：`disabled`、`aria-disabled="true"`、`data-disabled-unrecorded="true"`，文案「今日维持」，点击不执行任何写入；
  - 有效未练：可用的「今日维持」；
  - 今日已记录：绿色边框「今日已记录」菜单（修改/撤销）。
- 左侧次按钮改为显示「记录首次重量」（未记录态）/「更新重量」（有日志），点击打开录入抽屉，不直接写入。
- 测试更新：`ui.test.tsx` T11 断言禁用按钮存在、文案为「今日维持」、`aria-disabled`、点击无反应，左侧 `update-weight-button` 为「记录首次重量」并打开抽屉；`scripts/e2e-local.mjs` 同步。

## 3. 低：减号 U+2212

- `src/utils/workout.ts` `formatStageDelta` 与 `src/utils/weight.ts` `formatSignedWeight` 负号由 ASCII `-` 改为 U+2212 `−`（如 `−5 kg`、`−5`）。测试同步并在 `workout.test.ts` 断言首字符码位为 `0x2212`。

## 4. 低：卡片「未记录」重复

- `src/components/ExerciseCard.tsx` 第二行无记录时不再渲染第二个「未记录」，仅第一行右侧保留一处；无记录时第二行只显示公式/器械类型占位。两行结构与高度不变。

## 5. 低：当前阶段圆点琥珀描边

- `src/pages/DetailPage.tsx` 时间轴当前阶段圆点描边由 `border-amber` 改为 `border-subtle`（填充 `bg-accent`），不再占用琥珀色语义；琥珀色仅用于提示竖条、提示文字/图标与详情提示行。

## 6. 低：`app-outer` 未定义、`border-l-amber` 未定义

- `src/index.css`：新增 `--bg-app-outer`（浅色 `#ebebee` / 深色 `#050506`），定义 `.app-outer` 外层背景与 `.border-l-amber { border-left-color: var(--signal-amber); }`；`HomePage.tsx` 外层 `app-outer` 生效，1440 桌面截图中外层背景与 440px 主体有清晰区分；提示卡片/详情卡片的 `border-l-amber` 也真正生效。

## 7. 低：动效 #5 与趋势卡标题

- `DetailPage.tsx`：打卡成功时对勾图标用 Framer Motion `scale: 0.7 → 1.05 → 1` 弹出一次（`successBounceKey` 驱动，时长 0.24s），次数数字同时淡入上移；`useReducedMotion` 时跳过。
- 进阶趋势卡标题右侧改为显示**阶段跃迁串**（逐项带单位、可横向滚动、`text-[11px]` 右侧对齐，`data-testid="trend-stage-chain"`）；不再显示「N 个阶段」计数；图表下方保留完整的 `stage-chain` 跃迁串展示。

## 8. 低：趋势图 `preserveAspectRatio="none"` 与 SVG 内嵌 `<span>`

- `TrendChart.tsx`：`preserveAspectRatio="xMidYMid meet"`、`mx-auto block`，圆点/文字不再被非等比拉伸；删除无效的 SVG 内嵌 `<span className="sr-only">`，区间起止日期并入 `<title>`。

## 重新验证结果

| 检查 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 通过（exit 0） |
| `npm test` | **4 个测试文件、134/134 通过**（新增 3 个：storage 高风险回归 + loadData 读取异常 + ui 高风险写入保护回归；T11、U+2212 断言已更新） |
| `npm run build` | 通过（`dist/assets/index-BF372xl7.css` 20.16 kB、`index-BXp6rfnK.js` 466.50 kB） |
| `npm run e2e:local` | **29/29 通过**（含未记录态禁用按钮截图与 390×844 双主题首屏 10 张完整卡片） |

**仍未验证（与此前报告一致）**：真实 iOS/Android 设备的安全区与真实软键盘（T16 真机部分）、实际 GitHub Pages 线上部署（T18 线上部分）、个人 14 条真实数据迁移（未提供文件）。
