# Iron Memo · 身体变化（BODY_CHANGES_V1）开发交付报告

对应设计稿：[BODY_CHANGES_V1.md](./BODY_CHANGES_V1.md)（交互原型 `./body-changes.html` 保持原样，仅作独立离线演示）。

本次已将身体变化完整接入正式应用（本地持久化、真实逐组训练日志、总览、详情、历史、录入/编辑/删除、导入导出、快照回滚、云同步摘要与 SCF 双版本校验），不是原型内存模拟。

## 1. 实现范围与代码位置

| 模块 | 文件 | 实现内容 |
| --- | --- | --- |
| 数据模型 | `src/types.ts` | `BodyRecord`（`date` 唯一、`weightKg?`、`waistCm?`）、`BodyGoal` 六种关注点、`AppData.bodyRecords?` 与 `version: 1 \| 2`、`Settings.bodyGoal?`（默认「综合观察」省略存储） |
| 记录校验与纯 CRUD | `src/utils/bodyRecords.ts` | 30–250、最多一位小数、真实日期、拒绝未来日期、至少一项；`canonicalizeAppData` 规范化排序与版本；create 撞同日拒绝覆盖、edit 锁日期整体替换；删除不影响 `settings.profile` 与训练日志 |
| 比较纯函数 | `src/utils/bodyChanges.ts` | 显式传入 `today`；28/90 天窗口与首尾各 14 天（均含起止日）、90 天中间 62 天不进入首尾判断；十分之一整数中位数四舍五入后相减；严格 `<` 文案边界（0.5%、1.0 cm）；首尾各最后 2 个不同训练日、四对二元组互斥分类（提升/较低/持平/交错/未比较）；摘要优先级、证据链、关注点排序与文案 |
| 共享真实组逻辑 | `src/utils/workout.ts`、`src/utils/review.ts` | 提取 `realSetEntries`（过滤 `legacyOrigin`）与 `deriveRealDayPerformance`（排除占位组调 `deriveDayRepresentative`，只在主力总重/同计重方式/同单位下检查次数填齐，其他重量缺次数不影响）；训练复盘仍以最近训练日为锚点，既有提醒与主力算法未改 |
| 本地存储与备份 | `src/utils/storage.ts` | v1/v2 读取与严格校验；重复日期、非法值精确报错（含路径与冲突序号）；`bodyRecords` 缺省解析为空数组；导入计数/条数/日期范围预览与「将移除本地 N 天」警告；`DATA_KEY` 统一快照与三键回滚；导出/写入自动 `canonicalizeAppData` |
| 总览与设置 | `src/components/BodyChangesCard.tsx`、`OverviewPanel.tsx`、`HomePage.tsx`、`BackupPanel.tsx` | 身体变化卡替换原代谢卡位置，保留训练复盘按钮；「查看详情」与「记录身体数据/编辑今天」独立热区；资料体重提示「资料里有 X kg，确认测量日期后可记入」；代谢估算公式、误差区间、TDEE 与说明下沉至设置「身体资料与代谢估算」 |
| 身体变化详情 | `src/pages/BodyChangesPage.tsx`、`BodyMetricChart.tsx`、`BodyActionList.tsx`、`BodyMethodPanel.tsx` | Hash 路由 `#/body`（支持直达刷新）；28/90 天切换、6 种关注点抽屉；共享横向日历与独立纵轴双图（≤8 天连线、中位数粗线、实测圆点、区间与单位标注、深色高对比文字、跨年带年份）；摘要 + 可点证据；动作四天与当日原始组次展开、跳转动作详情；底部固定「历史 / 记录身体数据（编辑今天）」 |
| 历史与录入表单 | `src/components/BodyHistoryPanel.tsx`、`BodyRecordForm.tsx`、`App.tsx` | 全部历史与单指标历史、首末段日期/天数/跨度/中位数/缺口/原值核对、含期间外切换、补记默认选最近未记录日；表单新增/编辑差异确认、清空最后一项与删除按钮走删除确认、取消保留原值；仅在 `persistData` 成功后关闭；区间外补记提示「已补记，可在历史中查看」；跨午夜定时器与回前台/聚焦重算 |
| 云端与 SCF | `src/utils/cloudBackup.ts`、`src/hooks/useCloudBackup.ts`、`scf/lib/validation.js`、`app.js`、`store.js` | `buildExportBackup` 自动产出 v1/v2，云内容哈希与待传判定覆盖身体记录与关注点；遇到未升级 SCF 拒绝 v2 时给出明确暂停提示并保留本地数据；SCF `inspectBackupJson` 接受并校验 v1/v2（别名 `inspectV1BackupJson` 保留兼容），回执带 `bodyRecordCount`、`formatVersion`，可正常恢复历史 v1 快照 |

## 2. 版本兼容与发布顺序（对应设计稿 §6）

本地键仍是 `fitness_tracker_data_v1`、`fitness_tracker_theme`、`fitness_tracker_active_part` 三个；训练和身体记录同存于 `DATA_KEY` 内，快照与回滚天然一起覆盖、一起恢复。

| 数据内容 | 导出 / 本地 JSON `version` | 字段形状 | 旧 v1-only 客户端行为 |
| --- | --- | --- | --- |
| 无身体记录，且关注点为默认「综合观察」 | `1` | 与旧版完全一致（省略空 `bodyRecords` 与默认 `bodyGoal`） | 正常读写，往返无丢失 |
| 有非空 `bodyRecords`，或关注点非默认（`fatLoss` 等） | `2` | `bodyRecords: [...]`、`settings.bodyGoal`（非默认时） | 明确拒绝：本地读到 v2 进入写入保护不覆盖；导入/云端恢复在 `parseBackupText` 阶段报错，不静默丢字段 |

额外防线：

1. **禁止版本夹带**：`version: 1` 若含非空 `bodyRecords` 或非默认 `bodyGoal`，新客户端 `normalizeBackupObject` 与新 SCF 都会直接报错拒绝（路径 `version`），杜绝误标 v1 被旧客户端重存抹掉。
2. **写时规范化**：`App.persistData`、`toStoredData`、`buildExportBackup` 均经 `canonicalizeAppData`，纯训练数据始终落为干净的 v1；当最后一项身体记录被删除且关注点回到默认时，下一次写入自动回到 v1。
3. **云端并发保护**：新客户端写 v2 到云端后，旧客户端的自动上传若带旧 `baseVersion` 会收到 `VERSION_CONFLICT`（409），不会自动盲覆盖；旧客户端手动恢复 v2 快照也会在前端解析阶段拒绝。只有用户主动点「确认用本机覆盖」才会覆盖云端，属于显式二次确认行为。
4. **发布顺序（重要）**：
   - 先升级腾讯云 SCF 服务端并验证 v1/v2 上传与恢复；
   - 根目录的 `scf-bundle.zip` 已在本地用 POSIX `/` 路径重新打包（含 `index.js`、`package.json`、`lib/*.js`），但因 `.gitignore` 忽略该二进制文件，**发布时需要手动把本地新生成的 `scf-bundle.zip` 上传到 SCF 控制台**（或按 `scf/README.md` 命令重新打包）；
   - 再发布新前端。新前端在没有身体记录、关注点为默认时不会主动产生 v2 文件，平滑过渡。

## 3. 关键验收案例逐项结果

| 设计稿 §7 操作 / 输入 | 预期结果 | 验证方式与结果 |
| --- | --- | --- |
| 从旧版导入，资料里有体重但无日期 | 保留资料，身体记录为零 | `storageBody.test.ts`：`parseBackupText` 后 `bodyRecords` 为 `[]`、`profile.weightKg` 保留；`bodyChanges.ui.test.tsx` 验证资料体重只在用户确认日期后入账 | **通过** |
| 今天先记体重再补腰围，取消删除，然后确认删除 | 同一天；取消时两项都在；删除后趋势回退、训练日志不变 | `bodyChanges.ui.test.tsx` 完整 UI 流程 + `e2e-body-changes.mjs` 真实浏览器流程（版本回落到 1、profile 体重不变） | **通过** |
| 每段体重 3 天，跨度 7 天与 6 天 | 末段不足仅显示原始值，跨度 7 天才出差值 | `bodyChanges.test.ts`（断言 `spanDays=6` 时 `diffTenths=null`、`missingReason` 含跨度 6 天；改 7 天后出值） | **通过** |
| 80.0 → 80.4 kg，87.0 → 86.0 cm | 恰好达边界，显示增加 0.4 kg、减少 1.0 cm | `bodyChanges.test.ts` 验证 `isSmall === false` 及 `describeMetric` 精确文案 | **通过** |
| 只填两次腰围，分属两个比较段 | 两个读数可见，不显示阶段差值 | `bodyChanges.test.ts`；UI 历史段框显示「记录不足」、列出两条原值 | **通过** |
| 卧推从 8、8 到 8、11 次 | 周期内交错，单次纪录仍被现有复盘识别 | `bodyChanges.test.ts`：`status === 'mixed'` 且 `trainingReview` 检出 `11` 次新高 | **通过** |
| 换单位、缺次数、新增动作、旧日志占位组 | 具体未比较原因，均不记为较低 | `bodyChanges.test.ts` 覆盖 kg→lb、machine/barbell 不一致、片单位、主力次数未填齐（其他重量缺次数不影响）、legacyOrigin 占位与仅占位组、只在末段练过 | **通过** |
| 目标从减脂切到增肌 | 只有展示顺序和摘要关注点改变 | `bodyChanges.test.ts`（`items`/`weight`/`waist`/`timeline`/`n` 深比较相等）+ UI/E2E 持久化与事实差值不变断言 | **通过** |
| 90 天中间孤立高值 | 图上保留高值，首尾差值与动作分类不受影响 | `bodyChanges.test.ts`（`segment === 'middle'` 圆点数据存在、首尾差值不变）+ 真实浏览器 SVG 圆点数验证 | **通过** |
| 跨月、跨年、零点恢复、删除末段记录 | 按本地日历重算，失去依据的结论立即撤回 | 跨年日期格式单测；跨午夜（Date 推进 + focus）单测与 UI 集成测试；真实 Chrome `clock.setSystemTime` 跨午夜 E2E | **通过** |
| 备份还原失败或旧备份不含身体数据 | 失败时完整回滚；旧备份覆盖前明确提示会移除本地记录 | `storageBody.test.ts`（数据键失败、主题键在数据键写后失败均回滚 `DATA_KEY` 原始字符串）；UI 测试模拟 `Storage.prototype.setItem` 抛错验证内存与本地一起回滚；旧备份预览显示条数、日期范围与移除天数警告 | **通过** |
| 附加边界 | 训练复盘仍以最近训练日为锚点；legacyOrigin 补记撤销不回归；原有 T01–T18 不受影响 | 全量 Vitest 231/231 + 原有真实 Chrome E2E 31/31 | **通过** |

## 4. 自动化测试与构建结果

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `npm test`（Vitest） | **14 个文件 / 255 项全部通过，0 失败** | 14 个测试文件全量通过：含 `bodyChanges.test.ts`（25）、`storageBody.test.ts`（9）、`bodyChanges.ui.test.tsx`（10）、返工 `bodyRework.test.ts`（4）与 `bodyRework.ui.test.tsx`（19，含首轮 15 项与二次复验新增 4 项）等；日志见 `docs/test-run-log.txt` |
| `npm --prefix scf test`（Node test） | **17 项全部通过，0 失败** | 原有 15 项 + 新增 `scf/test/body-version.test.js` 2 项（v1/v2 结构校验与拒绝误标、上传/恢复/列表与旧 v1 快照读取） |
| `npm run build` | **通过** | `tsc --noEmit && vite build`；产物 `dist/assets/index-*.js` 约 315.7 kB（gzip 约 95.0 kB），日志见 `docs/build-log.txt` |
| `npm run e2e:body`（真实 Chrome E2E） | **11 / 11 通过，0 失败** | 生产构建 `dist/` + 本地静态服务器 `/iron-memo/` 子路径模拟；首轮 8 例（录入/确认删除/资料体重、图表→依据→原值编辑→重算、原始组次、90 天与关注点、深色主题与 `#/body` 直达刷新、表现分化切减脂、真实导出下载与旧备份导入取消、真实时钟跨午夜、320px 窄屏与 1440px 桌面）+ 返工 3 例（双标签页真实 storage 同步与同字段冲突选择、双标签导入确认前与写入前拦截新增/删除/同日改值、零动作入口/纯身体备份/61 天补记/70.25 带入与单笔首屏）；结果 `docs/body-e2e-results.json` |
| `npm run e2e:local`（原有真实 Chrome E2E） | **31 / 31 通过，0 失败** | 原有 T01–T18、首屏 7–9 卡、双主题、软键盘模拟、导入导出、部位管理等全部无回归；同步刷新了原有基线截图与 `docs/e2e-local-results.json` / `e2e-local-log.txt` |

新增截图（`docs/screenshots/`）：

- `body-changes-overview-light.png`（总览新卡与原有本周训练/训练复盘同框）
- `body-changes-detail-light.png` / `body-changes-detail-light-full.png`（默认「腰围下降」详情浅色）
- `body-changes-detail-dark.png` / `body-changes-detail-dark-full.png`（深色详情）
- `body-changes-waist-basis-light.png`（点腰围图后的两段依据、中位数与原始读数）
- `body-changes-action-proof-light.png`（卧推四个训练日与展开的主力原始组次）
- `body-changes-history-dark.png`（深色全部历史）、`body-changes-goal-dark.png`（深色关注点选择）
- `body-changes-fatloss-divergence-light.png`（表现分化切减脂）、`body-changes-90d-light.png`（90 天）
- `body-changes-import-preview-light.png`（旧备份覆盖身体记录提醒）
- `body-changes-narrow-320.png`（320 窄屏）、`body-changes-desktop-light.png`（1440 桌面 440 壳层）
- 返工新增证据截图：`body-rework-empty-home-entry.png`（零动作首页仍保留身体变化入口）、`body-rework-two-tabs-edit-confirm.png`（跨页腰围更新后刷新确认差异）、`body-rework-field-conflict.png`（同字段冲突显式选择且禁用直接保存）、`body-rework-stale-import-confirm.png`（导入确认前核对到本地新增记录并提示移除 1 天）、`body-rework-prefill-7025.png`（70.25 → 建议 70.3 确认提示）、`body-rework-single-record-clean.png`（单笔首屏精简后效果）

## 5. 未验证 / 已知边界（不作超出证据的承诺）

- **线上部署未执行**：本次只验证了本地生产构建 + 本机 `/iron-memo/` 子路径静态模拟，以及 SCF 内存 COS 测试；GitHub Pages 线上和真实腾讯云 SCF/COS 环境需在按上面顺序上传 `scf-bundle.zip` 后做线上往返联调。
- **文案门槛与腰围范围属于待验证假设**：体重 3 天/跨 7 天、腰围 2 天/跨 5 天、0.5% 与 1.0 cm 边界，以及腰围 30–250 cm 防误输范围均按设计稿实现，尚未做真实测量频率回放统计（每周一次量腰、偶尔称重、只记训练三类用户的可比较窗口比例）。
- **真实用户研究未做**：设计稿 §7「看得懂吗 / 记得下去吗 / 判断可靠吗」十秒理解测试、删一条测量翻转率统计需要真实用户样本，代码未伪造相关准确率结论。
- **同名同类型器械更换**：器械实际更换但仍记在同名同类型动作下时，无法自动识别（设计稿已明确），建议用户分开建档。
- **真实移动设备细节**：320px / 390px 视口与桌面 Chrome、软键盘视口压缩模拟已通过；真实 iOS Safari 软键盘、刘海安全区与跨站 Cookie 策略仍需真机验证。

## 6. 独立验收反馈返工记录（对应 `.artifacts/body-check-1798545446471/ACCEPTANCE.md`）

原验收结论中的 3 项「发布前需要修复」与 4 项「其他问题」均已修改，并针对建议补充了低频记录的轻量对照：

| 验收问题 | 返工实现 | 复验证据 |
| --- | --- | --- |
| 1. A 确认修改体重时覆盖 B 刚保存的腰围（`70/80 → A改71、B改腰82 → 结果变成 71/80`） | `bodyRecords.ts` 新增 `rebaseBodyEdit`：显式跟踪字段 `dirty` 与 `originBaseline/latestRecord`，未改动字段一律取最新持久化值；`BodyRecordForm` 在表单编辑期间实时同步未改字段的外部更新；进入确认、存储事件到达、点击确认瞬间、App `handleSubmitBodyRecord` 落盘前（带 `baseRecord` 比对 + 直接 `loadData` 读取最新持久化内容）多层拦截撤回旧确认并展示最新差异，保留输入草稿；删除确认同样绑定 `targetSnapshot` 并在外部修改/外部已删除时刷新提示，绝不静默删错 | `bodyRework.ui.test.tsx` 4 例（含不发 storage 事件的点击瞬间竞态、同字段冲突重选、删除竞态）；`e2e:body` 双标签真实 Chrome 场景；按原 `two-tabs.py` 步骤 1:1 复现结果 `[{date:'2026-12-29', weightKg:71, waistCm:82}]` | **通过** |
| 同字段双方都改冲突 | 同一字段双方都从基准改成不同值时显示冲突框（基准值 / 其他页最新值 / 你的草稿），禁用「确认保存」；提供「保留我的 X」与「采用最新 Y」显式选择；选定后若外部再次修改该字段则冲突重新出现 | 同上 UI 与 Chrome 测试覆盖「选后外部再变仍须重选」；截图 `body-rework-field-conflict.png` | **通过** |
| 2. 导入确认框沿用过期预览（预览 0 天，B 新增 73 kg 后确认覆盖丢失 73 kg） | 预览绑定本地 `canonicalizeAppData` 指纹与 `DATA_KEY` 原始字符串（原文存为 `rawText`，重算时用原文件全文而非手工重组字段，避免丢 `profile/bodyGoal`）；三级核对：展示最终确认框前（`handleOpenConfirmClick`）、点击写入前（`confirmImport`）、`applyImport` 捕获快照后任何键写入前（`expectedDataRaw` 原子比对，不匹配立即返回 `staleLocal:true` 且不调用 `onSnapshot`、不写任何键）。检测到变化时撤回旧预览并重建预览、要求重新确认：过期提示框中的「确认覆盖」只关闭提示回到已重建预览，不执行写入；`onApplyImport` 同样把 `expectedLocalDataRaw` 传到 `applyImport`。云端恢复 `handleCloudPreview` 与文件导入共用同一状态与确认路径，自动受同等保护 | `bodyRework.ui.test.tsx` 5 例（确认展示前 + 写入前新增/删除/同日改值且条数不变 + 不发 storage 事件竞态 + 云端预览链路）；`e2e:body` 双标签真实导入场景；按原 `two-tabs.py` 步骤复现：确认框显示最新 `1 天身体记录` 与 `覆盖后将移除本地 1 天身体记录`，点击确认后 `73 kg` 仍保留 | **通过** |
| 3. 零训练动作时总览没有身体变化入口 | `HomePage.tsx` 全局空状态仍保留 `global-empty`、`添加第一个动作`、导入 JSON、`训练复盘` 等原入口，同时在其下方直接渲染完整 `BodyChangesCard`；删除最后一个动作后若停留在部位空状态（`part-empty`）也渲染 `BodyChangesCard`；刷新默认回总览亦可直接记录与查看 | `bodyRework.ui.test.tsx` 覆盖全新空应用直接记第一笔→进详情/历史→建动作再删除最后动作→刷新；`e2e:body` Chrome 验证；截图 `body-rework-empty-home-entry.png` | **通过** |
| 纯身体备份上方 1 天记录、下方「待导入备份为空」 | `storage.ts` 区分 `isTrainingEmpty` 与 `isWholeBackupEmpty`（新增 `isTrainingEmpty`、`isWholeBackupEmpty` 字段，保留原 `isEmpty` 兼容）。训练为空但有身体记录时提示「不含训练数据…但包含 N 天身体记录」；真正全空才说「待导入备份为空」。纯身体备份导入覆盖本地训练时仍保留「清空本地现有 X 个动作、Y 条记录」警告 | `bodyRework.test.ts`、`bodyRework.ui.test.tsx`、`e2e:body` 断言预览不含「待导入备份为空」且正常恢复 | **通过** |
| 连续记录 61 天后补记默认选中已记录的今天 | `BodyHistoryPanel.defaultBackfillDate` 与 `App.openBodyRecordCreate` 改为按鸽巢原理扫描 `0..records.length`（`records.length + 1` 个连续本地日内必有未记录日），不再有 60 天硬上限 | UI 测试（`today=2026-12-16` → 默认 `2026-10-16`）+ Chrome 测试与原脚本 1:1 核对（`today=2026-12-29` → `2026-10-29`、`body-date-conflict` 为 0） | **通过** |
| 旧资料体重 70.25 kg 带入后无法保存 | 表单对非一位小数的 `prefillWeightKg` 自动预填一位小数建议值（四舍五入到 0.1，如 `70.3`），并用提示框明确并列展示「资料原值 70.25 kg → 建议一位小数 70.3 kg」与「设置里的身体资料仍保留原值，不会被修改」；用户点击「保存记录」确认入账 | UI 测试与 Chrome 1:1 核对：落盘 `bodyRecords` 为 `70.3`，`settings.profile.weightKg` 仍为 `70.25`；截图 `body-rework-prefill-7025.png` | **通过** |
| 首次仅一笔体重即出现两段跨度、多个 0 天与「纵轴 75.2–75.2」 | 单笔时摘要 `sub` 改为「已记下读数与日期，下次在相近时间再记一笔即可；规则见『比较依据』」，证据入口写「查看这条原始读数」，无中位数时图例写「○ 圆点为实测读数」；`shortSegmentGap`/`buildMissingReason` 不再输出「0 天、相隔 0 天」；图上标注由「纵轴」更名为「读数范围」（准确说明是实测极值范围，纵轴含留白与最小跨度），单点时隐藏数值范围显示「单点实测读数」；`BodyMethodPanel` 补充读数范围、轻量对照与门槛说明 | UI 测试与 Chrome 断言 `body-measurement-panel` 不含 `0 天` 与 `纵轴`；截图 `body-rework-single-record-clean.png` | **通过** |
| 低频记录建议：保留证据门槛同时提供「两次实测值与日期」轻量对照 | 在 `BodyMetricResult` 增加 `recentPair`（本期最近两次不同日期实测读数与间隔天数），未达标且 `recentPair` 存在时在对应指标下方显示「最近两次实测：早日期 值 → 晚日期 值（相隔 N 天）」并注明「仅作两次实测对照，非阶段差值」；阶段门槛、中位数与摘要事实规则完全未放宽（具体覆盖率仍需后续真实样本验证） | 单测/UI 验证两条 9 天间隔腰围读数下显示两次实测对照、但不显示阶段差值（`diffTenths` 仍为 null） | **已实现（效果属产品验证范畴）** |

复验汇总（全部在本地最新构建与本地环境执行，非线上部署验证）：

- 前端 Vitest：全量通过（首次返工后当次 250 项；当前最新源码结果以 §4 与 §7 的 **255 项** 为准）。
- SCF Node 测试：`17 / 17` 通过（本次返工未改动 SCF 逻辑，`scf-bundle.zip` 无需重新打包）。
- 生产构建 `npm run build`（含 `tsc --noEmit`）：通过。
- 身体变化真实 Chrome E2E（`npm run e2e:body`）：`11 / 11` 通过（原 8 项 + 新增 3 项跨标签页与验收细节场景）。
- 原有真实 Chrome E2E（`npm run e2e:local`）：`31 / 31` 通过（原基线截图 `01-empty-*` 等已同步刷新为新首页空状态）。
- 按评审原 `two-tabs.py` / `supplement.py` 相同步骤与选择器编写的 1:1 复现核对脚本（置于 gitignored `.artifacts/rework-verify/`，未改动原验收目录任何文件）全部断言通过。

## 7. 二次复验反馈返工记录（对应 `.artifacts/body-recheck-1798559942638/RECHECK.md`）

二次复验结论为「有条件通过」，指出的新增 P2 与两项 P3 均已修复：

| 二次复验问题 | 根因与修复 | 复验结果 |
| --- | --- | --- |
| **P2 · 另一页清空字段后取消确认，旧值回草稿并在第二次保存被写回**（原 `leaveConfirmBackToForm` 用 `latest?.waistCm ?? originBaseline.waistCm`，把「他页明确清空」与「无最新记录」混为一谈） | 改为先直接读取最新持久化记录 `getLatestRecord`：只要最新记录存在，未 dirty 字段严格按 `toInputText(latest[field])` 回填（`undefined` 映射为 `''` 空白输入），同时 `setBaseRecord(latest)` 同步表单基准（二次提交时该字段仍不 dirty）；若最新整条记录已消失（返回 `undefined`），不回退 `originBaseline` 或旧 `latestRecord`，改为清空未改字段、置 `baseRecord` 为 undefined、显示「已在其他页面被删除」提示并拦截提交 | 按原 `extra.py` `clear_elsewhere` 原步骤 1:1 Chrome 核对：`weight-cancel` 的 `untouched` 为 `""`，二次确认文本只有 `体重：70.0 kg → 71.0 kg`（不含 `80`），确认并刷新后保存为 `[{"date":"2026-12-29","weightKg":71}]`；反向 `waist-cancel` 的 `untouched` 为 `""`，二次确认只有 `腰围：80.0 cm → 81.0 cm`，刷新后为 `[{"date":"2026-12-29","waistCm":81}]`；直接确认对照仍正确；整条删除场景也有测试覆盖 | **通过** |
| **P3a · 过期提示框主按钮仍叫「确认覆盖」，且条数不变时文案为「由 1 天变为 1 天」** | `stale-review` 模式 `confirmLabel` 改为「查看最新预览」，弹窗说明同步写清「点击『查看最新预览』关闭本提示…之后仍需再次确认才会真正覆盖写入」；真正写入时的二次确认框按钮仍为「确认覆盖」不变。新增 `bodyCountChangeText`：条数不变时提示「本地记录内容已更新」，条数变化时才写「本地身体记录由 X 天变为 Y 天」（展示确认前与写入前两处提示统一） | 单测断言过期框内不存在「确认覆盖」按钮、显示「查看最新预览」，条数不变场景提示含「本地记录内容已更新」；按原 `extra.py` `commit()` 序列跑同日改值导入：首次确认写入被拦截保留 74，重新确认后正常导入 67，全通过；截图 `body-rework-stale-import-confirm.png` 已更新 | **通过** |
| **P3b · 320 px 下「体重变化较小」的「小」单字孤行** | `BodyChangesPage` 新增 `phraseSpans`：按中文逗号把标题拆为完整短句，各短句用 `<span class="inline-block">` 包裹保持内部不可拆分，短句之间允许自然换行；短句之间不插入空格，`textContent` 与原摘要字符串逐字一致（带 `body-summary-title` testid） | `e2e:body` 320px 场景断言每段短句 span 高度 < 32px（单行高度，折行则约 50px）且 `scrollWidth <= 320`；截图 `body-changes-narrow-320.png` 已人工目检：第一行「腰围减少了 1.6 cm，」、第二行完整「体重变化较小」 | **通过** |
| **补充：复验记录中 T03 偶发逼近默认 5000 ms 超时** | T03 涉及 3 种计重器械 UI 录入 + FileReader 导出 + 两次卸载/重挂载 + 导入往返，在部分环境耗时 4.3–5.0s。仅给 `ui.test.tsx` 中该单条 `it` 设置独立超时 20000 ms（未改全局超时配置，其余测试仍受默认超时约束） | 全量 Vitest 连续运行全部通过（本轮 255/255，exit 0） | **通过** |

二次返工后全量验证（本地生产构建与本地测试环境，非线上部署）：

- 前端 Vitest：**14 个文件 / 255 项全部通过，exit 0**（本轮在 `bodyRework.ui.test.tsx` 中新增 4 项 P2/P3 回归使该文件由 15 增至 19 项；期间工作区另有非本轮修改的 `backupSync.test.ts` 等并行改动，亦一并跑通；日志 `docs/test-run-log.txt`）。
- SCF 测试：**17 / 17 通过**（本轮未改动 SCF 代码；已只读核对 `scf-bundle.zip` 内 8 个 `lib/*.js` 与当前工作区文件忽略换行符后逐一一致）。
- 生产构建 `npm run build`（含 `tsc --noEmit`）：**通过**。
- 身体变化真实 Chrome E2E：**11 / 11 通过**（双标签用例内扩充了双向取消确认回归，320 窄屏扩充了短句单行断言）。
- 原有真实 Chrome E2E：**31 / 31 通过**。
- 原 `extra.py` 全部场景（含 `clear_elsewhere` 三组、低频对照断言、同日导入拦截→重确认应用 67）与首轮 `two-tabs` 复现步骤均在新构建上按原顺序核对通过（原验收目录文件保持未修改，核对脚本与中间结果写入 gitignored `.artifacts/rework-verify/`）。
