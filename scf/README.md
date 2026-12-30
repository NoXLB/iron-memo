# Iron Memo · 腾讯云 SCF + 私有 COS 后端部署说明

本目录是 **腾讯云 SCF（事件函数 + 函数 URL）** 的无依赖 Node.js 后端源码，与前端 `vite build` / GitHub Pages 部署完全隔离（不会被打包进 `dist/`）。

> 提醒：前端仍**只部署在 GitHub Pages**，不需要租用云服务器；这里只需要把本目录打包上传到腾讯云的无服务器云函数 SCF。

## 本地验证

```bash
cd scf
npm test   # 运行全部单元与并发竞态测试（零外部依赖）
npm run dev # 启动本地内存 COS + 控制台假发信服务器（127.0.0.1:8787）
```

## 腾讯云控制台配置清单（切勿将密钥写入仓库或发到聊天）

### 1. 私有 COS 存储桶（`ap-shanghai`）
- 访问权限：**私有读写**（不配公网读，不配 CORS）。
- **不要开启「版本控制」**（开启后 `x-cos-forbid-overwrite: true` 会失效）。
- 可选生命周期规则：仅对 `auth/` 前缀配置 95 天后自动过期删除；**不要**对 `backups/` 配置自动删除。

### 2. SCF 运行角色（最小权限 CAM 策略）
给云函数绑定专属运行角色（函数代码会自动读取 SCF 注入的临时密钥 `TENCENTCLOUD_SECRETID` / `TENCENTCLOUD_SECRETKEY` / `TENCENTCLOUD_SESSIONTOKEN`，不需要填静态云密钥）。策略示例（替换 `<APPID>` 与 `<BUCKET-APPID>`）：

```json
{
  "version": "2.0",
  "statement": [
    {
      "effect": "allow",
      "action": [
        "name/cos:GetObject",
        "name/cos:HeadObject",
        "name/cos:PutObject",
        "name/cos:GetBucket"
      ],
      "resource": [
        "qcs::cos:ap-shanghai:uid/<APPID>:<BUCKET-APPID>/backups/*",
        "qcs::cos:ap-shanghai:uid/<APPID>:<BUCKET-APPID>/auth/*",
        "qcs::cos:ap-shanghai:uid/<APPID>:<BUCKET-APPID>/*"
      ]
    }
  ]
}
```

**不要授予 `DeleteObject` / `DeleteBucket` 权限。**（实际收紧列目录条件时可按控制台向导限定 `prefix` 为 `backups/` 与 `auth/`。）

> 注意：列对象列表的 action 是 `name/cos:GetBucket`（对应 API `GET Bucket / List Objects`），**不是** `name/cos:ListBucket`（后者是 AWS S3 的写法，在腾讯云 CAM 策略分析器里会报「无效的 action」）。

### 3. 云函数 SCF（`ap-shanghai`）
- 函数类型：**事件函数**（天然单实例单请求）
- 运行环境：**Node.js 20.19**（或 Node.js 18.15+）
- 入口：`index.main_handler`
- 内存：`256 MB`；**最大独占配额：`256 MB`**；**不开预置并发**
- 超时：先设 `5 秒`（若实测 QQ SMTP 连接偏慢，再调至 `10 秒`）
- 网络：**不要**放进无公网出口的 VPC（需要出站连接 `smtp.qq.com:465`）
- 日志：调低或关闭非必要 CLS 日志，避免 3 个月试用包到期产生额外日志费
- 告警：设月预算 1 元提醒 + 1 分钟 ≥ 30 次调用告警；紧急止血时将最大独占配额改为 `0`

### 4. 函数 URL 与 CORS
- 授权类型：**开放（`NONE`）**（鉴权由服务端会话 Cookie + CSRF + 受邀邮箱名单完成）
- 开启 CORS：
  - `Origins`：`https://noxlb.github.io`
  - `Credentials`：`true`
  - `Methods`：`GET, POST, OPTIONS`
  - `Headers`：`Content-Type, X-CSRF-Token`
  - `ExposeHeaders`：`Retry-After, X-Backup-Version, X-Backup-Sha256, X-Backup-Created-At`
  - `MaxAge`：`600`

### 5. 环境变量（仅在 SCF 控制台填写，优先开启加密）

| 变量名 | 说明 |
| --- | --- |
| `COS_BUCKET` | 带 APPID 后缀的桶名，如 `iron-memo-backup-125xxxxxxx` |
| `COS_REGION` | `ap-shanghai` |
| `ALLOWED_ORIGIN` | `https://noxlb.github.io` |
| `INVITED_USERS_JSON` | 完整邮箱到固定用户 ID 的映射，如 `{"a@qq.com":"u_alice"}` |
| `AUTH_SECRET` | 至少 32 位高熵随机字符串 |
| `SMTP_HOST` | `smtp.qq.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | 专用发件 QQ 邮箱 |
| `SMTP_PASS` | 该 QQ 邮箱生成的 16 位 SMTP 授权码 |
| `SMTP_TIMEOUT_MS` | 可选，默认 `4000` |

### 6. 打包上传
将本目录下的 `index.js`、`package.json` 和 `lib/` 打包为 zip 上传（无需 `npm install`；建议用 Python `zipfile` 生成标准 POSIX `/` 路径，避免 PowerShell 5.1 `Compress-Archive` 写入 `\` 导致 Linux 云端解压异常）：

```powershell
python -c "import zipfile, os; root='scf'; z=zipfile.ZipFile('scf-bundle.zip','w',zipfile.ZIP_DEFLATED); [z.write(os.path.join(root,f),f) for f in ('index.js','package.json')]; [z.write(os.path.join(root,'lib',f),f'lib/{f}') for f in sorted(os.listdir(os.path.join(root,'lib')))]; z.close()"
```

每个账号按北京时间每天可自动备份 5 份（含 protect）、手动备份 2 份，两类独立计数，完整恢复 5 次。快照按上传顺序编号。旧版本通过回执识别类型，缺失时计入自动额度。先部署新版 SCF，再更新前端。

### 备份格式版本（v1 / v2 / v3）与发布顺序

- 纯训练数据（无身体记录、关注点为默认「综合观察」，且不含训练类型/个人目标/组间计时）继续读写 `version: 1`，字段形状与旧版完全一致。
- 含非空 `bodyRecords` 或非默认 `settings.bodyGoal` 的数据使用 `version: 2`。`version: 1` 若夹带非空 `bodyRecords` 或非默认 `bodyGoal`，服务端与新客户端都会直接拒绝。
- 含非默认 `trainingType`、动作 `goals` 或 `settings.restTimerEnabled: true` 的数据使用 `version: 3`（可同时包含身体记录）。`version: 1` / `version: 2` 若夹带这些字段会被拒绝并提示改用 `version: 3`；裸 `version: 3`（没有任何 v3 字段）也会被拒绝。
- 服务端同时接受 `version: 1`、`version: 2` 与 `version: 3`：校验身体记录日期唯一、数值范围与小数位；v3 校验训练类型枚举、目标基本结构（ID、训练类型、状态、组数、最低/进阶要求、日期）与组记录类型；回执记录 `bodyRecordCount`、`formatVersion`（含 v3）。
- 旧客户端只接受 `version: 1`：遇到 v2/v3 本地文件会进入写入保护而不覆盖，导入或恢复 v2/v3 云端备份时会在预览阶段拒绝，不会静默丢字段。
- **发布顺序**：先升级并验证 SCF（支持读 v1、v2 与 v3），再发布新前端。新前端在未产生身体记录/非默认关注点/训练类型/目标/组间计时前不会主动产生 v2/v3 文件。仓库根目录的 `scf-bundle.zip` 已同步包含三版本校验代码，需与前端配套上传部署后再开启含 v3 数据的云端备份同步。

（`dev-server.js`、`probe.html`、`test/` 和 `README.md` 不必打进线上包。）

## 跨站 Cookie 与 SMTP 首轮探测（在接入正式 UI 前先测）

因为苹果 Safari、安卓、Windows 和微信内置浏览器对跨站（`noxlb.github.io` → `*.tencentscf.com`）第三方 Cookie 策略不同，**请先验证跨站 Cookie 能否在关闭重开后保留**。

- [probe.html](probe.html) 放在本目录内（不会自动进 GitHub Pages）。实测时需从 `https://noxlb.github.io` 同源发起（例如临时放到测试分支/路径，或在目标浏览器打开 `https://noxlb.github.io/iron-memo/` 后用控制台发 `fetch(..., { credentials: 'include' })` 调 `/v1/probe/cookie` 与 `/v1/probe`）。
- 验证顺序：`POST /v1/probe/cookie` → 彻底关闭浏览器/微信 → 重开再 `GET /v1/probe` 查看 `hasProbeCookie` 是否仍为 `true`。
- 若 iOS Safari 或微信内阻止跨站 Cookie，按方案要求**不把长期令牌写入 `localStorage`**，届时再评估同站方案（如已备案自定义域名统一反代）。
