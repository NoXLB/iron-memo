# Iron Memo · 看见进步（PROGRESS_DESIGN）开发交付报告

对应设计稿：[PROGRESS_DESIGN.md](./PROGRESS_DESIGN.md)（交互原型 `./progress-preview.html` 保持原样，仅作独立离线演示）。

本次已把「看见进步」完整接入正式应用：逐组对照与「用上次」、五种进步识别与依据、每个动作的个人目标、四种训练类型、提醒整合、可选组间计时、身体变化与训练复盘联动，以及本地存储/备份 v3。全部数据仍是纯前端 localStorage，无账号、无网络请求。

## 1. 实现范围与代码位置

| 模块 | 文件 | 实现内容 |
| --- | --- | --- |
| 数据模型 | `src/types.ts` | `TrainingType = 'weighted' \| 'bodyweight' \| 'assisted' \| 'timed'`；`Exercise.trainingType?`、`Exercise.goals?: TrainingGoal[]`；`WorkoutLog`/`SetEntry` 的 `calcType/unit/totalWeight` 改为可选并新增 `trainingType?`、`durationSec?`；`Settings.restTimerEnabled?`；`DataVersion = 1 \| 2 \| 3`；`DerivedExercise` 扩展 `trainingType/typeState/activeGoal/pausedGoal/goalProgress/todaySetsCount/reminderKind/reminderText` |
| 训练类型纯函数 | `src/utils/trainingTypes.ts` | 类型标签/描述；`getTrainingType/getLogTrainingType/getEntryTrainingType`（缺省按普通负重，不凭动作名称猜）；`usesWeight`；`formatDuration`（65 → 「1 分 5 秒」，60 → 「1 分钟」）、`formatDurationClock`（「1:05」）、`parseDurationInput`（秒或分:秒）、`formatAchievement` |
| 目标纯函数 | `src/utils/goals.ts` | 条件键与 `evaluateGoalOnDay`（任意 N 个同条件真实组达线；未填不算 0；返回 `matchedSetNumbers/upperSetNumbers/missingCount/otherSetCount/conditionMismatch/lastSetHard`）；`saveGoal`（修改时旧目标 `endDate=昨天` 保留历史；当天新建且未覆盖历史日的旧目标直接替换）；`pauseGoal/resumeGoal/endGoal`；`goalHistory/goalAchievementDates`；`validateGoalDraft`；自然语言复述 `describeGoalRule` 等 |
| 进步识别纯函数 | `src/utils/progress.ts` | 五种进步：`first3-high`（首日 `first3-first` 只建基准）、`later-sets`、`attempt-main`、`easier-feeling`（注明主观、非体能测量）、`back-to-form`；优先级 `attempt-main > first3-high > back-to-form > later-sets > easier-feeling > first3-first`；`findProgress/progressOnDate/recentProgress/periodProgress`（按达成日期入周期） |
| 逐组对照纯函数 | `src/utils/setComparison.ts` | `buildSetComparison`：上次 = 目标日前最近同训练类型训练日；按今天的重量/辅助档位筛选对齐并保留原始顺序；上次无同重时 `sameCondition=false` 保留真实值并给 `lastSameConditionDate`；缺次数不前移、不按 0 处理；旧版 `prevLegacy`；总次数只在组数相同且逐组填齐时比较；辅助同次数显示「辅助少 5 kg」；`draftFromComparisonSet` 只带配重与已填次数（缺次数留空、体感不复制）；`originalOrder/compactValue/nextReference` |
| 核心派生 | `src/utils/workout.ts` | `deriveExercise` 按当前训练类型筛选日志；新增目标进度与统一 `reminderKind/reminderText`（回归/吃力背景优先、进行中目标替代通用提示、暂停不催加重、无目标 neutral 提示「同重已练 N 天，查看表现」、连续轻松仍「可尝试加重」、自定义单位不提示加重、非负重按类型提示）；`deriveStages/deriveDayRepresentative` 过滤非配重项；`createExercise/appendSetsToDay/updateSetEntry/saveLog/buildIncomingLog/renameExercise` 支持训练类型、`durationSec`、辅助仅固定器械 |
| 存储与备份 | `src/utils/storage.ts`、`src/utils/bodyRecords.ts` | 解析/校验/导出 v1/v2/v3；`trainingType/goals/restTimerEnabled`；`normalizeNonWeightLog`（自重/计时不写 `calcType/unit/totalWeight/weight`）、`normalizeGoals`（仅 weight/assisted 可有计重字段，辅助仅 machine；active/paused 唯一且无 endDate）；v1/v2 夹带 v3 字段拒绝并提示用 `version: 3`；`canonicalizeAppData` 按需写 version 3 并保留 `restTimerEnabled` |
| 快捷记录 | `src/components/QuickLogBar.tsx` | 按类型记录：自重无需重量、计时用「分:秒」、辅助带「辅助」前缀；`reuse`（用上次草稿，单组配重+已填次数，体感不复制）；WeightSheet 组数改本地状态修复闭包；BodyweightSheet/TimedSheet；仅成功记录今天组才通知详情页启动组间计时 |
| 动作详情 | `src/pages/DetailPage.tsx`、`src/components/GoalSheets.tsx` | 状态卡按类型/目标块（规则复述、进度、计入组号、下一阶段邀请、条件不同提示）；「逐组对照 / 今日明细」切换（有上次默认对照；练前用独立对照区）；「用上次」、下一行高亮、原始顺序展开、`progress-proof` 可展开依据、返回/吃力时收起进阶邀请；非负重次数/时长趋势与训练历史；`RestTimer`（成功记今日组才启动、暂停/继续/关闭、不响铃）；`GoalEditor`（设目标/暂停/恢复/结束确认、修改前提示）与 `GoalDetail`（达成日期、最近进度、计入组号） |
| 页面联动 | `src/App.tsx`、`src/components/ExerciseCard.tsx`、`src/components/OverviewPanel.tsx`、`src/utils/status.ts` | 新增 `goal-edit/goal-detail` 抽屉与目标回调；快捷记录透传 `trainingType/durationSec`；卡片按类型显示主数值（自重=最佳次数、计时=mm:ss）、目标进度摘要，回归/吃力背景优先于目标摘要；总览警报使用 `reminderKind`（新增 `goal`）；`todayTrained` 同时参考今日真实组数 |
| 训练复盘 | `src/components/Review.tsx`、`src/utils/review.ts` | 四类训练类型（时长/次数分数）；`recentProgress`「最近的进步」；`trainingReview(exercises, settings)` 在动作突破下新增 `otherProgress`「其他进步」并按动作合并达成日期 |
| 录入与编辑 | `src/components/LogForm.tsx`、`src/components/WeightFields.tsx`、`src/components/BackupPanel.tsx` | 新建动作选择训练类型（默认普通负重），按类型渲染重量/次数/时长字段；辅助模式隐藏计重方式仅保留 kg/lb；编辑动作可改类型，若会结束不兼容目标则先确认「切换训练类型并结束原目标？」；设置区新增组间计时开关并写入 `Settings.restTimerEnabled` |
| 身体变化联动 | `src/utils/bodyChanges.ts`、`src/components/BodyActionList.tsx`、`src/pages/BodyChangesPage.tsx`、`src/components/BodyMethodPanel.tsx` | 新类型动作在四日比较中列为「暂未比较…不挤入分母」，不计入分母；整组/目标成绩通过 `extraNotes` 独立列在动作证据下、不重复投票；可见文案统一为「主力单组表现」；`deriveBodyChanges` 接受可选 `settings` |

## 2. 版本兼容与迁移

- **旧数据**：缺少 `trainingType` 的动作/日志/组一律按普通负重（`weighted`）处理，不凭名称猜测；旧日志的 `calcType/unit/totalWeight` 原样保留。
- **非负重记录**：仅非负重动作/日志/组才显式写 `trainingType`；自重与计时不写 `calcType/unit/totalWeight/weight`（不出现虚构的 0 kg）；计时用整数秒 `durationSec`；辅助仅允许固定器械，`totalWeight` 即辅助量。
- **备份版本**：仅当数据包含非负重训练类型、动作 `goals` 或 `restTimerEnabled: true` 时才写 `version: 3`；纯旧形状数据仍写 v1（身体记录等按既有规则写 v2）。v1/v2 若夹带 v3 字段，导入/读取直接拒绝并提示使用 `version: 3`，避免旧客户端重存时静默抹掉。
- **规范化**：`persistData`、导出与备份预览统一走 `canonicalizeAppData`；恢复 v1/v2 旧备份不会凭空产生目标、训练类型或组间计时设置。

## 3. 设计稿 §5 验收示例逐项结果

| # | 设计稿验收操作 / 输入 | 预期 | 验证方式与结果 |
| --- | --- | --- | --- |
| 1 | 上次 40 kg 热身 + 三组 60 kg，今天直接做 60 kg | 第一组对到上次同重量第一组；改草稿、关闭对照不新增日志 | `progressDesign.test.ts`「上次 40 kg 热身 + 三组 60 kg…保留原始顺序」+ `progressDesign.ui.test.tsx`「有上次记录时默认逐组对照：40 kg 热身不参与对齐」「点『用上次』只把对应组配重与已填次数带入草稿…不新增日志」 | **通过** |
| 2 | 10、8、6 → 8、8、8 | 总次数同为 24；单组最佳 10→8；前三组最少 6→8，三条事实可同时核对 | `progressDesign.test.ts` 单组最佳/总次数比较；`progressDesign.ui.test.tsx`「展开依据可核对单组最佳与三组中最少次数同时出现」 | **通过** |
| 3 | 10、8、6 → 10、8、8 | 单组最佳不变也能看见第三组多做 2 次；同日多项只显示一条主反馈 | `progressDesign.test.ts`「后几组多做了…」「优先级：成为主力 > 整组新高 > 回到旧成绩 > 后几组 > 体感」 | **通过** |
| 4 | 8、未填、8 → 补为 8 → 撤销 | 达标与依赖该组的结论出现/撤回，漏填不当 0 | `progressDesign.test.ts`「任意 N 组各自达线即完成：8、未填、8 → 2/3 且不能宣判未达标」；`progressDesign.ui.test.tsx`「补记第 3 组后达成…」；撤销复用既有 undo 流程并按数据重算 | **通过** |
| 5 | 50 kg 从一次尝试到连续三天作为主力，删除中间一天关键组 / 补记改期 | 成为主力后仅提示一次；证据不足时撤回结论，按实际日期重算 | `progressDesign.test.ts`「曾经的尝试成为主力：只做 1 组、吃力且高于当天主力，之后连续 3 个训练日…仅提示一次」（含证据不足反例与补记改期） | **通过** |
| 6 | 目标改成 65 kg；达到上限且最后一组吃力 | 昨天完成的 60 kg 目标仍可追溯；保留成绩、隐藏加重邀请 | `progressDesign.test.ts`「目标从今天生效；修改目标时旧目标在昨天结束…」「12、12、13 → 已达上限」「长休回归或已有吃力提示时保留背景说明…」；`DetailPage` 下一阶段邀请条件含 `!lastSetHard` | **通过** |
| 7 | 辅助量减少且次数相同、自重不填公斤、平板 65 秒；自定义「分钟」连续四天 | 各自按含义展示：辅助少 5 kg、自重只记次数、计时精确到秒；自定义单位不出现加重提示 | `progressDesign.test.ts`「辅助：30 kg×8 → 25 kg×8 显示『辅助少 5 kg』」「时长格式化与解析：65 秒 = 1 分 5 秒」「四类动作独立：自重不写 0 kg…」「旧数据自定义单位（片、分钟等）…不出现加重文案」；`progressDesign.ui.test.tsx` 新建自重/新建计时两个流程 | **通过** |
| 8 | 只填组数、跨日补录、旧记录追加、切换单位、从旧版备份恢复 | 不生成虚构组次、目标或进步；单次高值不改变身体变化四日比较 | `progressDesign.test.ts`「旧版占位只展示日期和配重」「备份 version 3 往返…v1/v2 不允许夹带 v3 字段」「身体变化：新训练类型列为暂未比较且不挤入分母…」；旧备份路径沿用既有 `storage.test.ts`/`storageBody.test.ts` 并在全量中通过 | **通过** |

补充 UI 流程（`progressDesign.ui.test.tsx`，10 项全过）：默认逐组对照与下一行高亮、用上次不记组、依据展开、旧版重量只展示日期配重、设目标→补记达成→下一阶段邀请→暂停保留状态、目标条件不同不折算且给调整入口、新建自重、新建计时→编辑切换类型确认结束原目标、组间计时仅成功记组后启动可暂停关闭、训练复盘「其他进步」。

## 4. 自动化测试与构建结果

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `npm test`（Vitest） | **16 个文件 / 291 项全部通过，0 失败** | 基线 255 项 + 新增 `progressDesign.test.ts` 26 项 + `progressDesign.ui.test.tsx` 10 项；旧测试仅更新 4 处文案/版本断言（首页提示改为「同重已练 N 天，查看表现」、不支持版本用例改为 `version: 99`、复盘 helper 类型断言、证据标签避免旧查询冲突）。`vitest.config.ts` 新增 `testTimeout: 15000`，避免并行高负载时长交互用例被默认 5 秒误判超时 |
| `npm run build` | **通过** | `tsc --noEmit && vite build`；产物：`index-*.css` 24.77 kB（gzip 5.90 kB）、`index-*.js` 411.65 kB（gzip 122.34 kB）、`react` 221.70 kB（gzip 68.96 kB）、`motion` 127.09 kB（gzip 41.78 kB） |
| `npm run e2e:local`（真实 Chrome，生产构建 + `/iron-memo/` 子路径） | **31 / 31 通过，0 失败** | 仅更新 320px 窄屏长名称自定义单位用例的提示 `aria-label` 期望为「同重已练 4 天，查看表现」；其余首屏、详情、导入导出、部位管理、跨午夜、撤销等全部无回归；结果见 `docs/e2e-local-results.json`、`docs/e2e-local-log.txt` |
| `npm run e2e:body`（真实 Chrome） | **11 / 11 通过，0 失败** | 身体变化页可见文案改为「主力单组表现」，四日比较规则、图表、关注点、跨标签页导入与导出流程全部无回归；结果见 `docs/body-e2e-log.txt`、`docs/body-e2e-results.json` |

## 5. 未验证 / 已知边界

- 组间计时使用真实 `setInterval` 正计时；jsdom 单测只验证启动条件、暂停/继续/关闭按钮与不自动启动，未在单测中推进真实秒数（真实浏览器 E2E 与真机手测可复核）。
- §5 验收示例 4/5 的「撤销/删除后撤回」在实现上依赖数据每次从日志纯函数重算，单测覆盖了评估函数与进步识别函数本身，未额外编写逐按钮的 E2E 撤销脚本。
- 新训练类型在身体变化四日比较中固定为「暂未比较」，未提供按次数/时长的变化方向；这是设计稿 §4 明确允许的阶段性状态。
- 首页/总览目标提醒使用短的进度标签（如「目标 2/3」），完整规则与邀请在动作详情中展示；提醒依据统一来自 `deriveExercise` 的 `reminderKind/reminderText`。
- `dist/` 已为本次构建产物；云端 SCF 备份校验逻辑仍按 v1/v2 处理，若未来需要云端备份 v3 数据，需要同步升级服务端校验（本次设计稿未涉及云端）。