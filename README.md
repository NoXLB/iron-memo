# 训练记录 · 健身渐进负荷记录（iron-memo）

纯前端、无账号、数据仅存本机的健身渐进负荷与维持次数记录 Web 应用（V1）。

- 技术栈：Vite + React + TypeScript + Tailwind CSS（`darkMode: 'class'`）+ Framer Motion + Lucide React + Vitest。
- 路由：Hash 路由（`#/`、`#/exercise/:id`），`vite.config.ts` 设置 `base: './'`，适配 GitHub Pages 任意子路径。
- 初始数据：仅内置部位 `["胸", "肩", "背", "腹"]`，`exercises: []`，不内置任何示例或历史动作。

[在线使用](https://noxlb.github.io/iron-memo/) · [部署记录](https://github.com/NoXLB/iron-memo/actions)

推送到 main 后，GitHub Actions 自动测试、构建并发布 dist。训练数据仅保存在当前浏览器，切换设备或从本地预览迁移时请先导出 JSON。

## 本地运行

```bash
npm install
npm run dev          # 本地开发
npm run typecheck    # TypeScript 类型检查
npm test             # 全部 Vitest 自动化测试
npm run build        # 类型检查 + 生产构建（dist/）
npm run preview      # 预览生产构建
npm run e2e:local    # 用系统 Chrome 验证 dist/ 在 /iron-memo/ 子路径下的真实行为（29 项）
```

## 文档

- 规范：`IMPLEMENTATION_RULES.md`（最高优先级）、`PRD.md`、`DESIGN_SPEC.md`
- [多人邮箱登录与每日备份方案](docs/SCF_COS_ABUSE_PREVENTION.md)（每个账号每天最多新增一份云端备份，网页尚未接入）
- [SCF 后端源码与本地验证](scf/README.md) · [早期腾讯云和个人网盘可行性审查](docs/AUTOMATIC_BACKUP_PLAN.md)
- 交付报告与逐项验收表：`docs/DELIVERY_REPORT.md`
- 审查修复记录（高风险数据保护、T11 禁用按钮、低优先级项）：`docs/REVIEW_FIXES.md`
- 实测截图：`docs/screenshots/`（390×844 双主题、320 窄屏、1440 桌面等）

## 目录速览

```text
src/
├── App.tsx / main.tsx / index.css / types.ts
├── utils/            # 纯函数业务层与存储层（date.ts, weight.ts, workout.ts, storage.ts ...）
├── components/       # ExerciseCard, TrendChart, LogForm, BackupPanel, Sheet, Toast ...
├── pages/            # HomePage, DetailPage
└── __tests__/ 与 utils/__tests__/   # Vitest 测试
scripts/e2e-local.mjs # 本地构建产物 + 子路径 + 真实 Chrome 端到端验证
docs/                 # 交付报告、截图、实测日志与 JSON 结果
.github/workflows/deploy.yml # GitHub Pages 部署工作流
```
