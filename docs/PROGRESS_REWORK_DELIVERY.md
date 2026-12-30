# Iron Memo · 「看见进步」验收返工报告

对应验收单：[PROGRESS_ACCEPTANCE.md](./PROGRESS_ACCEPTANCE.md)（验收结论为「暂不通过，建议修复后再发布」的 9 项问题与 4 个复盘反例）。

本次已逐项修复发布风险、训练过程问题与复盘反例，并补充了对应的单元/UI/服务端回归测试与真实 Chrome 端到端验证。

## 1. 发布风险

### 01 · 切换计重方式后保存目标，刷新会锁住全部训练记录

| 项 | 内容 |
| --- | --- |
| 修复 | `GoalSheets.tsx`：切换计重方式或单位时同步校验；原单位不适用于新计重方式时（如 `片` → 杠铃）立即把控件单位改为 `kg`、清空重量数值并提示「已清空重量，请重新填写数值并确认单位」；单位本身切换也清空重量，不把旧单位的数值直接当新单位。规则预览、控件与最终保存内容始终来自同一份状态。 |
| 校验 | `goals.ts` `validateGoalDraft` 校验计重方式与单位必须匹配（`barbell` / `dumbbell` 仅 `kg` / `lb`，辅助仅固定器械 + `kg` / `lb`），不匹配无法保存，原目标与日志不变；`saveGoal` 同时拒绝与动作当前训练类型不一致的目标。 |
| 旧异常数据恢复 | `storage.ts` `normalizeGoals` 对旧客户端/旧版本已写入的异常组合（如 `barbell + 片`）不再让整份数据进入写入保护：保留原始 `calcType/unit/weight` 原值（不做任何换算），本地读取与备份导入都能打开；动作详情显示 `goal-invalid-warning` 说明无法推进且不会自动换算，用户可在目标编辑器重新确认数值/单位或结束目标。 |
| 回归测试 | `progressDesign.test.ts`「01 目标」；`progressDesign.ui.test.tsx`「01 目标保存」「01b 旧数据中已写入的 barbell + 片 异常目标不锁死记录」 |

### 02 · 仅开启组间计时等 v3 数据会让云端拒绝整份备份

| 项 | 内容 |
| --- | --- |
| 服务端校验 | `scf/lib/validation.js` 接受 `version: 1 / 2 / 3`；v3 校验训练类型枚举（动作/日志/组）、`goals` 基本结构（ID、训练类型、状态、组数、最低/进阶要求、起止日期）与 `settings.restTimerEnabled`，并拒绝 v1/v2 夹带 v3 字段、拒绝没有任何 v3 字段的裸 `version: 3`。 |
| 回执 | `scf/lib/store.js` 回执 `formatVersion` 支持 3；`cloudBackup.ts` 的 `CloudVersionSummary.formatVersion` 扩展为 `1 \| 2 \| 3`。 |
| 前端/设置页 | 前端 `buildExportBackup` 对含训练类型/目标/组间计时的数据写 `version: 3`（可同时含身体记录），本地导入校验与 v1/v2 旧备份恢复保持兼容；`BackupPanel.tsx` 导出说明覆盖 v1/v2/v3 与云端 v3 快照。 |
| 部署包 | `scf/README.md` 更新三版本说明与发布顺序；根目录 `scf-bundle.zip` 已按 POSIX 路径重新打包（含 `index.js`、`package.json`、`lib/*.js`）。 |
| 回归测试 | `scf/test/body-version.test.js`：v3（仅计时、仅目标、自重/辅助/计时、v3+身体记录）校验通过；v1/v2 夹带 v3 字段、裸 v3、非法枚举/目标结构拒绝；真实上传 → 回执 `formatVersion: 3` → 恢复保留 `restTimerEnabled`、`goals`；旧 v1 仍可读。`npm --prefix scf test` 19 项全过。 |

## 2. 训练过程中的问题

| 编号 | 修复内容 | 验证 |
| --- | --- | --- |
| 03 待记条件 | `setComparison.ts` 的 `buildSetComparison(exercise, targetDate, draftCondition?)` 支持目标日期与草稿配重；`QuickLogBar.tsx` 通过 `onDraftChange` 把草稿日期/配重回传 `DetailPage.tsx`，逐组对照、表头（「今天/补记 月日」）、参考组与「用上次」实时更新。补记 12 日只向 12 日之前找记录（不会用 15 日的 11 次）；草稿改 60 kg 后对齐上次第一个 60 kg；没有更早记录时 `nextReference=null`、按钮禁用并说明原因。已记录今天后再改日期补记时，单独显示补记日对照，不影响今天的进度反馈。 | `progressDesign.test.ts`「03 逐组对照…」；`progressDesign.ui.test.tsx`「03 …」「03b …」 |
| 04 目标类型 | 目标沿用动作当前训练类型：`GoalEditor` 训练类型只读展示，并说明更换类型请先在「编辑动作」切换；`validateGoalDraft` / `saveGoal` 拒绝与动作类型不一致的目标；编辑动作切换类型仍走原「切换训练类型并结束原目标？」确认，历史记录保留原含义。 | `progressDesign.test.ts`「01 目标」（计时/自重目标被拒）；`progressDesign.ui.test.tsx` 原「新建计时动作…」切换确认流程 + 目标保存 |
| 05 进阶时机 | 仅在「达到上限 + 没有长休回归/吃力背景 + 末组不吃力」时才显示 `goal-next-stage`（可达上限时可选保留或调整）；只达到下限时只显示达标与上限进度（`x/N 组达到上限值`），不出现邀请；固定目标（无上限）达标只提示达标；`proofSummary` 反馈与按钮条件统一：末组吃力/回归/吃力时反馈不再建议下一阶段。 | `progressDesign.ui.test.tsx` 更新「设目标…」流程（8、8、8 无邀请 → 补 12 次达上限出现邀请）+ 新增「05 进阶时机」四场景；`DetailPage` 邀请与反馈共用 `advanceAllowed` |
| 06 暂停 | `TrainingGoal` 新增 `pausedPeriods?: { start; end? }[]`；`pauseGoal(exercise, goalId, today)` 记录暂停开始日，`resumeGoal(..., today)` 写入不含的结束日且移除同日空区间；`endGoal` / 修改目标结束旧暂停目标时闭合区间。`goalHistory` / `goalAchievementDates` / 目标详情跳过暂停区间内日期，暂停期间日志原样保留；存储校验并保留 `pausedPeriods`，目标详情展示暂停区间说明。 | `progressDesign.test.ts`「06 暂停期间不补算目标进度…」（含备份往返）；全量已有目标测试继续通过 |
| 07 辅助量与原值 | 证据标题与内容分别使用「上次真实条件」与「今天条件」：新增 `prevConditionLabel`（如 `辅助 30 kg` / `60 kg`）并按天列出真实配重+次数；跨条件时不再显示「前三组最少次数」比较。`QuickLogBar` 的 `WeightSheet` 按辅助模式只提供固定器械 + `kg/lb`，不出现杠铃/哑铃/片与自定义单位，预览标题为「辅助量预览」；文案移除「数值越小越轻松」等推断，统一写「相同次数，辅助少 5 kg」，次数同时变化只列原值（`—`）。 | `progressDesign.test.ts`「07 依据分别显示两天真实条件…」；`progressDesign.ui.test.tsx`「07 辅助…」 |
| 08 自定义单位 | 进步识别（`progress.ts`）：`collectConditionDays` 与 `attempt-main` 跳过非 `kg/lb` 的旧单位（片、分钟、档等），不产生前三组/后几组/体感/尝试主力等进步；快捷保存反馈（`workout.ts appendSetsToDay`）在自定义单位下只给中性体感记录，不出现「加点重量/减重/减少辅助」；首页/详情状态卡此前的「同重已练 N 天，查看表现」中性提示保持，连续轻松不提示加重。 | `progressDesign.test.ts`「08 自定义单位不参与进步识别…」与原有自定义单位提示用例 |
| 09 漏填与改期 | 编辑单组（补填/清空次数等）成功后 Toast 提供「撤销」：`App.tsx` 捕获编辑前 `SetEntry`，通过新增纯函数 `replaceSetEntry` 按 `id` 原位恢复原值（含 `undefined` 空值与体感），组号不变，目标进度随之回退。新增纯函数 `rescheduleLog`：整日编辑只改日期且其余内容未变时直接改期，保留当天全部组次/体感并整体重算，不触发「替换整天」确认；目标日期已被占用时拒绝并保持两条记录不变（内容确有权改时仍走原覆盖确认）。 | `progressDesign.ui.test.tsx`「09 补填缺失次数后提示带『撤销』…」「09b 仅修正日期的整日改期…」 |

## 3. 复盘反例

| 反例 | 修复 | 验证 |
| --- | --- | --- |
| 1 · 热身被标成主力 | `review.ts` `loadHistories` 默认项改用 `deriveDayRepresentative(real)` 生成主力条件 key（40 kg 热身 + 三组 60 kg → 默认 60 kg），热身分组仍保留在 `groups` 中可手动查看 | `progressDesign.test.ts`「复盘反例 1…」 |
| 2 · 前三组依据多算组号 | `progress.ts` `first3-first` / `first3-high` 的 `setNumbers` 与 `evidence` 只取实际参与计算的前三组（`slice(0, 3)`），`7、8、8、8` 不再列第 4 组 | `progressDesign.test.ts`「复盘反例 2…」 |
| 3 · 尝试记录失真 | `buildAttemptToMain` 先按「同条件该重量当天全部组」分组，只有总数恰好 1 组且该组标为吃力才算尝试；2 组（哪怕其中 1 组吃力）不再误报；缺次数文案写「未填次数」，不再伪造「× 1 次」 | `progressDesign.test.ts`「复盘反例 3…」 |
| 4 · 恢复到旧成绩漏报 | `buildForCondition` 增加「长休回归后待追平」状态：回归当天低于中断前最佳时记为待追平，之后首次追平当天报 `back-to-form`（详情写明间隔天数与中断前最佳日期）；若先超过旧成绩则只报 `first3-high` 新高；无长休间隔不报 | `progressDesign.test.ts` 新增 11/1 → 12/13 → 12/16 恢复用例，并保留「超过只报新高」「无长休不报」反例 |

## 4. 自动化测试与构建结果

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `npx tsc --noEmit` | 通过 | 无类型错误 |
| `npm test`（Vitest） | **16 个文件 / 307 项全部通过，0 失败** | 原 291 项 + `progressDesign.test.ts` 新增 8 项（26 → 34）+ `progressDesign.ui.test.tsx` 新增 8 项（10 → 18） |
| `npm --prefix scf test`（Node test） | **19 项全部通过，0 失败** | 新增 v3 结构校验、夹带/裸 v3 拒绝、上传/恢复 v3 与旧 v1 兼容用例 |
| `npm run build` | 通过 | `tsc --noEmit && vite build`；`index-*.js` 422.23 kB（gzip 125.75 kB）、`index-*.css` 24.83 kB（gzip 5.91 kB）、`react` 221.70 kB、`motion` 127.09 kB |
| `npm run e2e:local`（真实 Chrome，生产构建） | **31 / 31 通过，0 失败** | 既有端到端流程无回归；结果 `docs/e2e-local-results.json`、`docs/e2e-local-log.txt` |
| `npm run e2e:body`（真实 Chrome，生产构建） | **11 / 11 通过，0 失败** | 身体变化页流程无回归；结果 `docs/body-e2e-log.txt`、`docs/body-e2e-results.json` |

## 5. 说明与边界

- 01 的历史异常目标采用「保留原值 + 不自动换算 + 界面提示」策略：不会把 `barbell + 片` 猜成公斤数，也不会因一个异常目标锁死整份训练记录；用户需在目标编辑器中显式确认合法数值与单位后保存，或结束该目标。
- 04 采用「目标沿用动作当前类型」方案（设计稿建议优先项）：若需更换训练类型，先在「编辑动作」切换并确认结束不兼容目标；目标编辑器内不再提供可能让记录与目标脱节的无确认切换。
- 05 的固定目标（未填写进阶上限）达标后不再出现任何下一阶段邀请；用户仍可随时通过「调整目标」主动修改。
- 组间计时仍为真实 `setInterval` 正计时（与上一版一致），未在本次返工范围内改动。
- SCF 已同步更新并重打 `scf-bundle.zip`；正式发布仍需先在腾讯云 SCF 控制台上传新部署包并验证，再发布前端。