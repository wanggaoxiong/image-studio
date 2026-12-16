# Image Studio 架构演进蓝图（Phase 1 – Phase 3）

> 本文档沉淀经拍板确认的 Image Studio 三阶段演进路线，作为桌面端、多模型引擎与未来 Web 团队版/自建运维体系的统一设计基线。

## 0. 产品定位与核心原则

- **产品名称**：`Image Studio`（仓库：`wanggaoxiong/image-studio`，桌面 `appId`：`com.wanggaoxiong.imagestudio`）
- **物理隔离与兼容**：与旧版 `Image New Studio`（`image-new-studio`）在应用标识、`userData` 目录与构建产物命名上彻底物理隔离；同时保留项目存储 `schemaVersion: 1` 与资产引用结构兼容，确保历史项目数据结构不被破坏。
- **跨平台可复现构建**：支持从 GitHub 直接拉取源码、下载最小可编译源码包（Source Bundle）在 macOS（ARM64 / Intel x64）、Windows（x64 / ARM64）与 Ubuntu VM 环境中复现编译，并由 GitHub Actions 自动发布四平台安装包与校验文件。
- **极简克制与零隐性扣费**：前端遵循单行顶栏与按需弹窗原则；绝不静默重试付费生成请求，绝不伪造成功状态，所有外部密钥零前端明文落盘与零导出泄露。

---

## 1. Phase 1：工程底座、品牌隔离、四平台 Release CI 与版本面板（已落地）

### 1.1 品牌升级与目录隔离
- 统一升级包名与桌面应用标识：
  - `package.json`: `name: "image-studio"`, `productName: "Image Studio"`, `appId: "com.wanggaoxiong.imagestudio"`
  - `desktop/main.cjs`: `app.setName('Image Studio')`，独立 `userData` 目录 `image-studio`（生产）/ `image-studio-dev`（开发），兼容 `IMAGE_STUDIO_USER_DATA_DIR` 与 `IMAGE_NEW_USER_DATA_DIR` 隔离测试变量
  - 统一更新打包校验器、最小源码包生成器、README / START_HERE 及测试断言
- 保留旧项目数据结构与字段兼容，不改动原有历史仓库目录。

### 1.2 版本元数据与最小源码包/编译命令面板
- **构建元数据生成 (`scripts/generate-build-info.mjs`)**：
  - 在前端构建与桌面打包前生成 `build-info.json`，包含 `name`、`productName`、`version`、`gitTag`、`gitCommitSha`、`gitShortSha`、`branch`、`buildTime`、`channel`、`repository: "wanggaoxiong/image-studio"`。
  - 无 `.git` 目录（例如从最小源码包解压构建）时优雅降级，支持 `GITHUB_REF_NAME` / `GITHUB_SHA` / `BUILD_GIT_TAG` 环境变量注入。
  - 通过 `electron-builder` 的 `extraResources` 随应用一起分发。
- **只读版本接口 (`GET /api/system/version`)**：
  - 复用现有本地服务 `Host` / `Origin` / `Fetch Metadata` / `Session Token` 安全校验，绝不泄露任何 API Key 或本机配置路径。
  - 返回当前运行版本元数据、GitHub Releases / 最小源码包下载入口，以及 macOS ARM64 / macOS x64 / Windows x64 / Windows ARM64 / Ubuntu VM 自建的可复制编译与部署命令清单。
- **极简「版本与构建」弹窗**：
  - 收纳在顶部项目菜单中，不向顶部工具栏新增常驻按钮。
  - 展示当前 Version / Tag / Commit / 构建时间、GitHub Release 与最小源码包下载链接，支持「Git 克隆编译」与「源码包解压编译」命令切换。
  - 剪贴板复制显式校验 `navigator.clipboard.writeText` 结果，并在非安全上下文提供同步 `execCommand('copy')` 回退；复制失败时明确提示手动复制，绝不假绿“✓ 已复制”。

### 1.3 四平台 + 最小源码包 GitHub Actions 发布流
- **`.github/workflows/release.yml`**：
  - 触发方式：推送 `v*.*.*` Tag 或 `workflow_dispatch` 手动触发。
  - 阶段 1（校验与最小源码包）：运行 `npm run check`（语法检查 + 全部单测 + 前端构建），执行 `scripts/create-source-bundle.mjs` 生成不含 `node_modules`、`release`、`output`、`.local`、`.git`、`docs/technical-assets` 的最小源码包，并解压执行 `scripts/verify-source.mjs` 验证完整性。
  - 阶段 2（四平台并行构建）：矩阵并行构建 `mac-arm64`、`mac-x64`、`win-x64`、`win-arm64` 安装包并做架构与完整性校验。
  - 阶段 3（发布与校验和）：汇总所有平台产物与最小源码包，生成 `SHA256SUMS.txt` 并发布至 GitHub Release，正文附各平台解压与一键编译命令。
- **`.github/workflows/build-desktop.yml`**：日常 push / 手动触发四平台构建验证，同步切换至 `image-studio` 产物命名与 `build-info.json` 生成链路。

### 1.4 声明式多模型扩展边界起手式与安全修复
- 新增 `web/shared/provider-registry.mjs` 声明式 Provider / Model 注册表骨架，承载现有 GPT-Image 1.5 / 2 / 2.5 能力定义并预留 `gpt-image-2.6`、`mai-image`、`flux`、`custom` 扩展位；`web/shared/model-capabilities.mjs` 向后兼容委托。
- 排查并修复根目录与 `web/` 的依赖安全告警，补充针对性单元测试并跑通 `npm run check` 与最小源码包构建验证。

---

## 2. Phase 2：双模态极简工作台、专业蒙版/空间锚点精修画布、图文分层引擎、多模型竞技场与 FinOps（已落地）

### 2.0 双模态自适应创作台与混合图文分层引擎（UX & Engine Overhaul）
- **2 模式自适应收敛**：任务中心收敛为「文生图 | 图生图」双模态胶囊（上传图片自动切入图生图，文生图态隐藏左侧空白原图槽享受 100% 创作视口）+ 场景意图快捷片 + 主图/`@参考N` 角色胶囊；提示词右下内嵌防停顿误提交的「本地实时 Web Speech + 云端 `gpt-4o-transcribe`」混合语音草稿胶囊。
- **混合图文分层工作台（Hybrid Layered Studio）**：针对图像大模型排字易乱码痛点，支持自动剥离提示词文案并生成纯净留白底图（`cleanBackgroundPrompt`）+ 叠加可双击改字、拖拽排版与无损导出 PNG/SVG 的独立矢量图层（`LayeredPosterOverlay`），以及精修态一键「擦除选区旧字换矢量层（Clean-Plate Inpaint）」。
- **端到端幂等与内容寻址存储**：全链路透传 `idempotencyKey`（含 `/api/jobs` 异步轮询与内存去重），IndexedDB v3 引入 SHA-256 内容寻址 `'assets'` 表避免大体积 Base64 阻塞主线程，配合「探索工作态 / ★ 星标定稿 / 冷归档瘦身 / 最近删除」四态 DAG 版本树。

### 2.1 统一专业蒙版精修画布（Dark Studio Mask Canvas）
- 合并分散的选区与涂抹体验为专业精修工作台：
  - 工具集：画笔、橡皮擦、套索多边形、反选、一键清除、羽化（Feather）与外扩（Expand）实时参数控制。
  - 视口交互：滚轮/双指缩放、空格拖拽平移、适应窗口 / 100% 切换。
  - 矢量命令栈撤销/重做（不依赖高内存位图快照），支持快捷键 `⌘Z` / `⌘⇧Z`。
  - Dark Studio 深色画布主题，降低视觉干扰并突出半透明蒙版边界。
  - **数据隔离铁律**：精修结果仅作为派生版本写入版本历史，绝不回写或污染原始素材区。

### 2.2 声明式多模型能力表与 Provider Adapter
- 基于 Phase 1 的 `provider-registry.mjs` 落地统一 `ImageProviderAdapter` 接口（`generate` / `edit` / `healthCheck` / `parseUsage`）：
  - **OpenAI / Azure OpenAI**：透传支持 `gpt-image-2.5`、`gpt-image-2.6` 及自定义部署名。
  - **Microsoft MAI Image**：独立 Adapter 与能力声明。
  - **Black Forest Labs (FLUX)**：支持异步轮询/结果拉取与宽高比参数映射。
  - **Custom HTTP / OpenAI-Compatible**：声明式自定义端点、鉴权头与参数模板，带严格输出校验。

### 2.3 多模型并行对比模式（Compare Mode）
- 同一提示词与参考图并行分发至多个选定模型，独立并发控制与失败隔离。
- 并排展示单张耗时、预估/实际成本、分辨率与视觉细节；支持**盲测模式（Blind Mode）**隐藏模型名以客观评审，并可一键将胜出结果送入主工作台继续精修或交付。

### 2.4 FinOps 成本账本与安全/存储治理
- **FinOps 账本**：平台零售价与供应商成本独立。上游返回金额时记录金额，只返回 token 时按用量折算，否则按目录估算；不把估值当供应商发票。平台客户以确认的报价和实际交付张数结算。
- **桌面密钥安全**：通过 Electron `safeStorage`（macOS Keychain / Windows DPAPI）加密存储本机 API Key，提供明文配置平滑迁移路径。
- **资产垃圾回收（Asset GC）**：定期识别并安全清理「彻底删除项目」或无任何版本引用的孤儿哈希图片，防止磁盘无限膨胀。
- **确定性参数化 SVG 品牌 Logo 工具**：内置确定性参数化 SVG 品牌标识生成器与多尺寸（PNG / ICO / ICNS / Web Favicon）一键导出，不消耗外部生图额度。

---

## 3. Phase 3：三栖单镜像 Web 团队版、SQLite WAL + RBAC 四角色、Guardian Sidecar 自愈更新与 Owner 管理端（已落地）

### 3.1 Monorepo 与单一多架构 OCI 镜像（Ubuntu VM / Docker Compose / ACA）
- 演进为 Monorepo 结构（`packages/shared`、`apps/desktop`、`apps/web`、`apps/server`、`infra/`），构建单一多架构容器镜像（`linux/amd64` + `linux/arm64`）发布至 GHCR（`ghcr.io/wanggaoxiong/image-studio`）。
- 部署范围与后续目标：
  1. **Ubuntu VM 自建（零云锁死）**：Docker Compose + SQLite（WAL 模式）+ Litestream 增量备份至对象存储或本地快照 + Caddy/Nginx 自动 HTTPS。
  2. **标准 Docker Compose 团队环境**：当前为 SQLite 单写，支持外接 S3 兼容对象存储。
  3. **Azure Container Apps (ACA) 目标方案，未完成数据库适配**：PostgreSQL Flexible Server + Azure Blob Storage + Managed Identity 无密连接，按需弹性伸缩。

### 3.2 RBAC 权限与双轨密钥体系（含 SSRF 防护）
- **RBAC 角色**：`Owner`（仅站长本人，独占管理端与版本发布控制）、`Member`（团队创作与项目管理）、`Viewer`（只读评审与分享查看）。
- **双轨密钥治理**：
  - **默认轨（Owner 平台托管密钥池）**：由 Owner 在管理端统一维护模型密钥池与团队预算额度，成员开箱即用。
  - **正交可选轨（BYOK — Bring Your Own Key）**：支持成员开启自带密钥，提供「仅当前会话内存（不落盘）」或「服务端信封加密托管」两种模式，可随时切换回平台托管。
  - **严格 SSRF 防护**：所有自定义 Base URL / Webhook 请求在 DNS 解析与连接层强制阻断回环地址（`127.0.0.0/8`、`::1`）、私网段（RFC1918 / ULA）、链路本地与云元数据端点（`169.254.169.254`），禁用非预期重定向。

### 3.3 GitHub Actions → GHCR → Guardian Sidecar 自愈更新
- 发布流水线自动构建并推送多架构 OCI 镜像（带 `vX.Y.Z` 与不可变 digest 标签）至 GHCR。
- **Guardian Sidecar 自愈更新器**（替代脆弱的无探活 Watchtower）：
  - 接收 Owner 管理端触发或定时检查新版本，拉取目标 digest 并滚动切换容器。
  - 切换后执行多轮 `/api/health` 与数据库只读探活；若探活超时或连续失败，**自动回滚**至上一个已知健康 digest。
  - 将失败镜像写入 **`bad_digest` 隔离清单**，避免循环拉取导致重启风暴。
  - **Rollback-Safe 数据库迁移规范**：所有 Schema 变更遵循「只增不毁（Expand-and-Contract）」原则，禁止在单次发布中直接 DROP 列/表，但旧应用不一定能读新回执，降级前必须核对运行手册。

### 3.4 仅 Owner 可见的管理端（Admin Console）
- 严格基于服务端 `Owner` 角色鉴权，非 Owner 隐藏入口并拒绝 API 访问。
- 核心面板：
  - **版本与发布控制看板**：展示当前运行镜像 tag/digest、GitHub 最新 Release、历史发布记录与健康状态。
  - **一键升级 / 回滚**：通过异步任务 + 状态轮询驱动 Guardian Sidecar 执行升级或回滚，全程展示实时阶段日志。
  - **最小源码包与多平台编译命令中心**：一键下载任意 Release 版本的最小源码包与 `SHA256SUMS.txt`，内置 macOS ARM64 / macOS x64 / Windows x64 / Windows ARM64 / Ubuntu VM 自建的可复制命令与一键脚本下载。
  - **平台密钥池、成员配额与 FinOps 汇总报表**。

### 3.5 移动端 Web、微信分享、语音草稿与极简状态条
- **手机 Web 专属极简壳层 + PWA**：针对竖屏触控重构轻量外壳，支持添加到主屏幕与离线静态资源缓存。
- **微信分享体验**：支持生成只读短链（带有效期/撤回开关）以及客户端合成的「原图/结果对比长图海报」，长按即可保存或转发微信。
- **语音输入草稿**：通过系统/浏览器语音识别将口述内容填入提示词草稿箱；**无画布悬浮球干扰**，且语音识别结束**绝不自动提交生成或扣费**，必须由用户确认后手动点击开始。
- **无事隐藏的极简今日状态条**：仅当存在进行中任务、异常告警或接近预算阈值时温和展示今日进度/成本摘要；一切正常空闲时自动隐藏，保持画布零干扰。

---

## 4. Phase 4：多租户商业化 SaaS、创始人驾驶舱 (`/ops`)、三桶算力点与 Foundry Guard 多源高可用（已落地）

### 4.1 四角色分权与源码/底价硬件级隔离
- **平台创始人（Solo Founder · `/ops`）**：一人掌控全站商业一本账（累计实收充值、客户消耗、账面待履约余额、真实上游 API 批发成本、净毛利与 `<15%` 续费雷达）、多源模型池、VM 承载评估、全链路请求 Trace 合规审计、平滑发版与最小源码编译包。
- **个人订阅用户（`Starter` 体验版 / `Pro` 专业版）**：邮箱/短信 6 位验证码秒登，多设备（Mac / Windows / iOS / Android）项目与自定义配方模板云端实时漫游；清晰查看三桶算力点余额、每次充值/兑换记录与每次模型调用扣费明细；支持可选绑定个人加密 BYOK。
- **企业团队客户（`Team` 团队版 / `Enterprise` 旗舰版）**：空间管理员拥有成员角色与月度配额分配、24h 免密邀请短链、双层信封加密（`MASTER_KEK → Tenant_DEK`）企业共享 BYOK、OIDC 单点登录与 UTF-8 CSV 财务对账单导出；离职成员删除时企业共享资产自动保权归属空间 Owner。
- **严格机密与源码防漏出（Fail-Closed）**：非平台超管调用 `/api/system/version` 与 `/api/finops/rates` 时自动剥离源码包文件名、各平台编译脚本、内网拓扑与上游批发单价，前端对外部客户彻底隐藏源码编译与底价校准入口。

### 4.2 按交付张数结算与三桶算力钱包（1.5.1）
- **统一直观计量**：`100 算力点 = $1.00 USD`（底层保持整数 `micros` 零浮点误差存储）。
- **三桶顺序抵扣与逆序退费保护**：
  1. **扣费顺序**：优先抵扣 `① 体验赠送桶 (promo)` → 次优先 `② 月度订阅桶 (monthly)` → 最后动用永不过期的 `③ 永久充值桶 (topup)`。
  2. **结算差额逆序退回**：未交付部分优先退回永久充值桶，再退月度、赠送桶。无有效图片时释放整笔预留。预留与实扣在账单及今日汇总中分开。
- **报价边界**：`web/shared/finops-estimator.mjs` 统一计算单价，先取整到 micros 再乘张数，点数显示最多四位小数。`expectedMaxTotalMicros` 即使价格版本未变也生效；旧调用方缺少报价时使用服务端预留上限。横评同时校验各路及总额。既有 `status: succeeded` 配合 `delivery.partial` 标记部分交付，避免旧客户端把已成功项再次提交。
- **结果边界**：`desktop/lib/deliverable-images.mjs` 在模型调用与故障切换结束后逐项处理，按原顺序保留前 N 张有效 PNG。校验签名、块 CRC、完整压缩流、尺寸及扫描行；远端地址先经已有出站校验下载，失败不拖累其他图片。每张不超过 48 MiB、16,777,216 像素，最多检查前 20 个候选。非 PNG 的自定义上游需先适配；本地 JPEG/WebP 导出不受影响。
- **一致性边界**：`desktop/lib/generation-service.mjs` 统一文生图、编辑、精修和多模型对比。同步平台请求与异步任务均有持久化记录。`db-core.mjs` 在同一 SQLite 事务中保存结果、终态、扣费和分桶差额。新账 `requested_image_count` / `returned_image_count` / `image_count` / `billable_image_count` 分别代表请求、返回条目、有效交付、平台计费数。未收到上游回执的返回数为未知。业务事件和请求日志不是结算依据。

### 4.3 Foundry Guard 协同、多源 `429` 自动故障切换与全链路 Trace 审计
- **Foundry Guard 原生请求头透传**：每次上游调用自动注入 `X-Trace-Id`、`X-Workspace-Id`、`X-Studio-User-Id`、`X-Studio-Model`，与 Foundry Guard 网关无缝协同并发限流与归因。
- **多源模型网关池抗 `429`**：主节点返回 `HTTP 429` 或 `5xx`/网络超时时，自动将该节点置入短暂冷却期并毫秒级切往下一健康备份节点；遇到 Azure Foundry 原生内容安全拦截（`content_filter` / `ResponsibleAIPolicyViolation`）则立即终止重试、全额退费并写入合规审计日志。
- **Cloudflare 零端口暴露与素材复制**：支持 `Cloudflare Tunnel` + 三域名隔离（`app` / `s` / `ops`）+ `Cloudflare R2` 外部化图片对象存储 + 纯 Node `docker-socket-proxy` 容器热升级回滚，当前支持单机单写；多机接管需另行实现共享数据库和任务租约。

### 4.4 超管邮件/短信验证码（OTP）热配置中心与全端极简去框体验
- **免重启多通道 OTP 热配置（`/ops → 认证与验证码`）**：内置零依赖原生签名适配器（邮件支持 `Resend` / `SendGrid` / `HTTPS Webhook`；短信支持 `阿里云短信 HMAC-SHA1` / `腾讯云短信 TC3-HMAC-SHA256` / `Twilio` / `HTTPS Webhook`），密钥经 `sealSecret` AES-256-GCM 加密入库、前端 100% 掩码。
- **前后端通道联动、反假 `200` 探针与防短信盗刷熔断**：支持「开发沙箱 / 正式生产」一键切换及邮件/短信独立启停（前端登录框自动同步提示语）；内置真实投递探针校验上游业务回执；支持「每日短信硬顶上限」（触顶仅熔断付费短信、保留免费邮箱登录不断服）与脱敏投递排障流水。
- **iOS 安全区防重叠与全局去框极简重构**：支持 `viewport-fit=cover`、动态浅/深色 `theme-color` 与 `env(safe-area-inset-top/bottom)`；合并手机单行顶栏与双层一体化圆角输入舱（零 Safari 悬浮栏遮挡）；桌面与专业版拍平多层嵌套框为单层对称 `2×2` 参数网格，SaaS 登录 `0` 点击直达创作画布。


