# Image Studio

**收到源码 ZIP？** 完整解压，双击 `Image-Studio/START_HERE.html`，按设备复制编译命令。也可阅读 [纯文本指南](START_HERE.md)。不需要再克隆仓库。

独立的 Electron + React AI 图像生成、编辑与交付工作台，支持抠图、重设计、局部精修、文生图，以及 GPT Image 2.5 Flare / Sunburst 的模型感知输出参数。三阶段架构演进蓝图见 [docs/ARCHITECTURE_ROADMAP.md](docs/ARCHITECTURE_ROADMAP.md)。

## 2.4.2 · 电商套图、审核与交付

从 **电商套图** 选择鞋靴、服装或家居方案，指定样张，按 SKU 批量制作，连续审核、退回返工，按平台预检并导出。任务单可归档，交付记录支持按文件变化补交。历史项目无须重建，升级前请先备份。

SaaS 的个人项目使用平台模型时，可在 **生产矩阵** 托管 AI 图位。看到「云端已接单」再关页，回来点「同步云端结果」。普通批次仍需保持页面打开。共享项目由空间管理员定稿，平台管理员在 `/ops/` 的 **电商交付** 查看统计并维护规则。详见 [操作与验收指南](deploy/commerce.md)。

新商品默认 **AI 专业 · 全套直出**。随拍、海报等复杂背景图直接作为模型参考，不先本地抠图或裁切。白底、透明、细节、卖点、静物、场景、穿搭和已提供对应素材的视角图各自生成，需确认费用和素材授权。可在「本款摄影」逐图设置，或切到商品保真、经济模式。透明图需要模型支持透明背景。

历史商品保留原设置。若旧图抠图失败或裁到广告，选中商品，点 **改用 AI 直出**，核对图位与报价再生产。此快捷操作跳过已定稿、已退回和已选直出的图位。

针对白底浅色商品，新增浅色主体保护、底部原投影分离和透明图深底检查。旧版合成图可在 **对比审核 → 复用原底片** 重新合成，原任务可读时不再调用模型。

渠道规格为内部预设。导出不会自动上架，预检不代表平台批准。

## 2.1.0 · 桌面授权和云端订阅

[本机验收、预发和发行指南](deploy/validation-2.1.md) · [预发域名](deploy/domains.md) · [配置片段](deploy/listingworker.env.example)

- **RC.4**：`npm run preview:ops` 独立运营后台与首次初始化，工作台和公开分享入口不代管平台权限。
- **RC.5**：客户订单、离线导出、签名回验、下载与续期。私钥仅在签发机。
- **RC.6**：统一 Stable / Beta 版本比较，桌面手动下载，服务端独立升级。
- **2.0.0**：四产品共用版本和发布流程，正式发行要求签名、公证及平台验收。
- **2.1.0**：在线激活、设备席位、解绑和续单，支付网关已结算回执驱动云端自动续期。数据库升级至 v11，先做备份。本地构建不代表已上线或发布。

## 2.0.0-rc.3 · 版本与授权、独立运营前端

- 系统 → 版本与授权：查看当前产品、可用权限和期限。仅带发行公钥的桌面包可导入或续期。Image Studio Preview 是隔离的限时验收包，不是正式客户授权。
- `npm run build:web` 同时构建工作台和独立的运营前端；`npm run bundle:server` 生成完整运行包及可单独托管的 ops 静态包。仅 SaaS 平台运营账号可使用 `/ops/`。私有部署继续通过系统菜单管理成员和服务。
- 打包、离线签发和上线检查详见 [部署与授权说明](deploy/editions.md)。预发环境使用 `npm run check:saas` 做只读检查。真实支付与商业签发由发行方在受控环境对接。

## 2.0.0-rc.1 · 四种产品的候选版

- **1.8.1**：官方 SVG、ICNS、ICO 与 PWA 图标统一；参数化标志默认跟随主色，可独立选色。品牌保存以写入回执为准。
- **1.8.2**：桌面、SaaS、私有部署共享权益规则；个人外观不等于企业白标。系统菜单按授权与角色显示。
- **1.8.3**：桌面支持签名授权离线导入、续期与过期回退。无发行方公钥的候选包只提供 Local Free。
- **1.9.0**：私有部署成员与服务管理、企业空间品牌与 SSO、平台运营分离。
- **2.0 候选版**：右上角按端点快速切换已保存部署，支持同端点添加模型及两种 2.6 兼容预设；正式构建增加签名校验。未签发商业授权、未完成跨平台签名验收前不可作为正式发行版。

[授权与升级须知](deploy/editions.md) · [模型设置](docs/MODEL_CAPABILITIES.md) · [打包与验证](docs/BUILDING.md)

## 1.8.0 · 本机推理与统一交付

- **1.6.1–1.6.2**：系统 → 服务管理中心，检查队列、暂停接单、恢复服务、项目备份及纯本地策略。
- **1.6.3–1.6.4**：本机 Images、ComfyUI 文生图，明确切换来源，停止不干扰其他用户，禁止自动切回平台模型。
- **1.6.5–1.6.6**：签名授权、独立云端订阅、续期与只读导出；企业网关、离线部署模板和运维事件。
- **1.7.0**：独立 Web/SaaS Node 24 运行包、源码和桌面发行校验。
- **1.8.0**：接入用户安装的 stable-diffusion.cpp，校验模型和程序，按设备串行执行。非内置权重，不保证任意硬件或模型可用。

请先看 [版本与部署指南](deploy/editions.md)。首次升级会自动迁移到数据库 v9，请按 [备份流程](deploy/operations.md) 先做离线备份。不要将老版本启动在新库上绕开订阅期管理。

## 1.6.0 · SaaS 运维与恢复

- **1.5.2**：系统菜单提供云端任务列表；丢回执只查单，未结算任务可以停止，重试需用户确认。
- **1.5.3**：统一移动版与专业版的项目、排版和当前版本；星标定稿生成固定 PNG，审稿与导出复用同一快照。
- **1.6.0**：持久任务结果按内容寻址存储；增加部署检查、可验证备份、升级前停写、版本匹配与回滚验证。仍为单写入实例，切换期间有维护窗口。

[跨端操作与找回](docs/WORKFLOW_GUIDE.md) · [SaaS 升级与恢复手册](deploy/operations.md)。`npm run test:offline` 可在不监听端口的环境运行，`npm test` 包含真实本机 HTTP 测试。`npm run start:saas` 仅用于开发沙箱，不用于生产。

## 1.5.1：按可交付图片结算

平台池按提交时确认的单张报价和可取回的有效 PNG 张数结算。空结果不扣点；只交付部分时保留成功项、释放差额；超出订购数量的结果不交付、不加收。上游用量单独记录，不会变成额外扣款。自备密钥不扣平台算力，供应商仍可能计费。

使用与升级说明见 [工作流指南](docs/WORKFLOW_GUIDE.md)。可在项目根目录运行以下离线回归，无需配置密钥或启动 HTTP 服务：

```sh
node --test tests/generation-settlement.test.mjs tests/generation-client.test.mjs
```

## 快速开始

开发需要 Node.js **22.12+**（建议 Node 24 LTS）及 npm。安装包用户不需要安装 Node。

```sh
git clone https://github.com/wanggaoxiong/image-studio.git
cd image-studio
npm run install:desktop
npm run install:web
npm run dev
```

- Vite：`http://127.0.0.1:3100`，端口占用时直接报错，不静默切换。
- API：`http://127.0.0.1:8798`。
- 首次使用在「连接设置」填写自己的 Azure Endpoint、部署名称与 Key。
- 推荐 Endpoint 形式：`https://your-resource.openai.azure.com/openai/v1`。
- 标准模型名称自动识别，不显示额外选项；仅当部署名无法识别时显示「实际模型」，例如部署名 `my-images` 对应 `gpt-image-2.5-sunburst`。
- 界面支持某模型不代表你的 Azure 资源已部署或获准使用该模型。需要自行确认区域、部署及服务配额。
- `.env.example` 是环境变量示例，不会自动加载；可以通过 shell 注入变量或直接使用应用内配置。

## 与旧版隔离

| 项目 | Image Studio（新版） |
| --- | --- |
| 名称 | Image Studio |
| 包名 | image-studio |
| Bundle ID | com.wanggaoxiong.imagestudio |
| GitHub 仓库 | `wanggaoxiong/image-studio` |
| macOS 正式数据 | `~/Library/Application Support/image-studio/` |
| macOS 开发版历史 | `~/Library/Application Support/image-studio-dev/` |
| 开发 API 配置 | 本项目 `.local/image-studio.config.json` |

Windows 数据在 Electron 的用户 AppData 目录下对应的独立子目录。正式版服务使用随机回环端口。自动化桌面验收可显式设置 `IMAGE_STUDIO_USER_DATA_DIR`（兼容 `IMAGE_NEW_USER_DATA_DIR`）为临时目录，不会使用正式数据。

旧版 `image-new-studio` / `image-tools-desktop` 的配置和历史**不会被自动读取、覆盖或删除**，但保留项目数据结构（`schemaVersion: 1`）兼容。

## 版本元数据、最小源码包与自动发布（Phase 1）

- **版本与构建面板**：点击顶部项目菜单 →「版本与构建」，可查看当前运行实例的 Version / Tag / Commit / 构建时间、GitHub Releases 与最小源码包下载链接，以及 Mac ARM64 / Mac Intel x64 / Windows x64 / Windows ARM64 / Ubuntu 自建的可复制编译命令。
- **构建元数据**：`npm run generate:build-info`（已集成进 `npm run build:web` 与 `pack`）生成 `build-info.json` 并随桌面 `extraResources` 分发；只读接口 `GET /api/system/version` 受同源与会话 Token 保护且不含任何密钥。
- **最小源码包**：运行 `npm run bundle:source`（`scripts/create-source-bundle.mjs`）生成最小可编译源码 ZIP 与 `.sha256` 校验文件，排除 `node_modules`、`release`、`output`、`.local`、`.git` 与 `docs/technical-assets`。
- **四平台自动发布**：推送 `v*.*.*` Tag 或手动触发 `.github/workflows/release.yml` 即可自动校验单测、构建 macOS ARM64 / macOS x64 / Windows x64 / Windows ARM64 安装包与最小源码包、生成 `SHA256SUMS.txt` 并发布至 GitHub Release。

## Ubuntu 服务器容器化 Web 部署与测试

内置多架构（`linux/amd64` / `linux/arm64`）零运行时 npm 依赖的精简 `Dockerfile` 与加固 `docker-compose.yml`（非 root 运行、只读根文件系统、健康探针、严格 SSRF/IMDS 防护）：

```sh
git clone https://github.com/wanggaoxiong/image-studio.git
cd image-studio
cp .env.docker.example .env
# 按需编辑 .env：
# - 本机/SSH 隧道或 Nginx/Caddy 反代：保持 BIND_HOST=127.0.0.1
# - 局域网/公网 IP 直测：设置 BIND_HOST=0.0.0.0、ALLOWED_HOSTS=<你的IP:8798或域名>、STUDIO_ACCESS_TOKEN=<强口令>
# - 密钥支持双模式：可在 .env 填入 AZURE_OPENAI_*（并可设 LOCK_SERVER_CONFIG=1 锁死服务端配置），或在网页「连接设置」切换「仅当前会话生效（不落盘）」使用浏览器内存级 BYOK。
docker compose up -d --build
docker compose ps
```

> 同机混跑其他容器时，建议在 Ubuntu 宿主机阻断容器访问云主机元数据端点：`sudo iptables -I DOCKER-USER -d 169.254.169.254/32 -j DROP`。

## 输出参数

- Flare / Sunburst：`auto`、`low`、`medium`、`high`、`xhigh`、`max`。
- 背景：自动、不透明、透明 PNG；GPT Image 2 不开放透明背景。
- 自定义：宽高为 16 的倍数、单边 ≤3840、比例 1:3～3:1、总像素 655,360～8,294,400。
- 4K 横/竖版预设；超过 2560×1440 像素量提示实验性输出。
- 手动无效尺寸明确报错并阻止提交；不会偷偷取整或把透明背景改成其他格式。
- 「适配原图比例」才会主动建议合法尺寸，极端比例会限制到支持范围。
- 服务端与前端共用同一能力表并分别校验，防止仅改变 UI 而 API 仍发送旧参数。

模型文档核验记录见 [docs/MODEL_CAPABILITIES.md](docs/MODEL_CAPABILITIES.md)。

## 精简工作台（1.5.0）

- 顶部改为一条项目栏：小品牌、项目名称菜单、自动保存状态、当前模型。去掉大 Logo、重复项目名、常驻介绍和长连接说明。
- 点击项目名称：切换项目、保存、重命名、新建和管理项目；仍支持 ⌘S / Ctrl+S。
- 点击右上模型名称：查看当前/历史连接详情，进入连接设置，不增加重复设置入口。
- 正常恢复显示约 4.5 秒的轻提示；有中断任务保留“有 N 个中断任务 · 查看”，保存失败保留详细错误与重试入口。
- 工作区单行工具栏：对比 / 精修 / 历史、撤销 / 重做、验收查看、导出、更多。
- 导出菜单包含下载当前图、打包原图＋结果、批量交付；更多菜单包含版本 / 最近删除和清空历史。
- 清空历史需确认，可从最近删除恢复。本版也修复了批量清空/删除任务组时，异步状态更新可能漏存回收项的问题。
- 独立更新包：`release/compact-studio-update/mac-arm64/Image New Studio.app`。

## 连接切换简化（1.4.1）

- 「保存并设为当前」「另存为新环境」「使用所选环境」直接应用到当前项目，不再要求点击“改用当前连接”。
- 打开旧项目遇到不同连接仅显示非阻断说明；兼容参数可以直接生成。
- 不再因切换模型自动修改提示词、质量、背景和尺寸。输出设置保留不兼容选项并明确提示调整，开始按钮显示具体原因。
- 历史结果保留实际生成时的模型和连接快照（无 Key），不随新连接改变；旧结果缺失的记录不臆造补写。
- 独立更新包：`release/connection-simplify-update/mac-arm64/Image New Studio.app`。

## 工作模板与项目管理（1.4.0）

- 原「行业场景」和「工作配方」合并为 **工作模板**：行业仅作为分类，浏览分类/模板不改变提示词或参数；点击应用后确认替换。
- 原有行业指导与提示词风格收进内置模板，支持人物、电商、餐饮、空间、品牌、教育、健康、文旅、工业等分类。
- **我的模板跨项目保存**。首次升级自动迁移所有本机项目中的旧配方（包括未打开的项目），不包含连接或 API Key；删除项目不会删除模板。
- 顶部项目名称菜单中的 **管理项目** 支持查看修改时间、素材数、结果数、占用空间、打开、重命名和删除。
- 默认 **移入最近删除**，可恢复且不自动过期；只有在最近删除中输入完整项目名称、确认彻底删除，才清理该项目及其图片、版本、备份。
- 处理任务时禁止删除。删除当前项目后回到项目列表，不自动生成空项目；删除全部项目后重启也不会重新导入旧历史。
- 彻底删除清理中断时会留下待清理项，可重试；不影响其他项目、我的模板、连接设置或 API Key。

升级前请退出旧版；不要使用旧版保存已升级的项目。详见 [项目与模板管理说明](docs/PROJECT_TEMPLATE_GUIDE.md)。

## 图像工作流（1.3.0 起）

- **主体清单**：保留原编号、重命名、缩略图、状态筛选，清单和选区双向定位；逐项查看、下载、重试或重新生成。
- **原组续做**：失败重试补回原任务组，旧尝试与旧成功版本保留；历史缩略图默认显示各主体最新成功项。
- **验收查看**：滑杆对比、同步缩放/移动、适合窗口/100%，棋盘格/黑/白/自定义预览背景，以及真实尺寸、格式、大小和透明信息。预览不修改图片。
- **任务控制**：排队清单、暂停后续、继续、停止剩余；显示真实阶段与耗时。已提交请求继续完成，不承诺取消云端处理或计费。
- **版本管理**：为版本命名、查看父版本链和提示词/参数、返回任意版本、从旧版本分支；移除结果进入「最近删除」，可恢复。
- **画布撤销**：主体选区调整/删除、掩码和精修标注支持撤销/重做；快捷键 ⌘Z / Ctrl+Z、⌘⇧Z / Ctrl+Shift+Z。仅当前项目会话最近 30 步本地编辑，不撤销生成请求。
- **交付导出**：勾选结果、导出当前任务全部成功项、自定义命名、裁透明空白、等比居中、统一画布/留白和可选参数清单。导出独立 PNG 副本，原结果保留。
- **工作模板**：内置行业模板可调整；保存当前设置为跨项目的「我的模板」，支持 JSON 导入/导出，兼容旧配方文件，不包含连接或 Key。

详细操作、边界与升级说明见 [docs/WORKFLOW_GUIDE.md](docs/WORKFLOW_GUIDE.md)。

## 项目保存与恢复（1.2.0）

- 点击顶部项目名称菜单 →「重命名项目」命名；自动保存间隔约 0.5 秒，也可通过菜单点击「保存项目」或按 ⌘S / Ctrl+S。
- 「新建项目」会先保存当前项目；「打开项目」可在多个本机项目间切换。处理任务/读取素材期间禁用切换。
- 下次启动自动打开最近保存的项目，恢复素材、原始选区编号、提示词、尺寸/质量/背景、掩码、精修标记、历史结果和各主体状态。
- **恢复不会自动生图或重发请求。** 正在处理/尚未完成的主体转为「已中断」；手动点击「选择失败 / 中断主体」，再点击开始按钮，以当前项目参数继续。
- 中断只代表本机没有保存到完成结果，不代表云端没有处理或计费；本版不能找回云端已生成但未返回到本机的结果。
- 连接信息只保存模型、Endpoint、API 版本与档案标识，**不保存 API Key**。1.4.1 起，连接设置中的当前连接直接决定后续请求；打开旧项目时历史连接差异收在模型菜单中，不再二次确认。新模型不支持的尺寸、质量或背景保留原值，需手动调整后才能生成。
- 项目保存在桌面 `userData/projects/<项目 ID>/project.json`，图片存放于同目录的 `assets/`；采用原子替换、上一份 `.bak` 备份和写入版本校验。备份本机项目时请复制整个 `projects/` 目录，不要只复制 JSON。
- 大图片按内容去重；保存失败时明确报错。任务开始前/主体状态变化时等待保存成功；失败时不继续提交后续请求。
- 正常关闭窗口/退出会等待保存。任务仍在执行时先确认；取消或保存失败会保留窗口。突然断电/强制终止只能恢复到最后成功保存的检查点。
- 浏览器开发模式使用当前站点的 IndexedDB；它与桌面项目不互通，清理浏览器数据会删除该副本，关闭标签页前请确认已保存。
- 首次建立项目库时会将旧版历史复制为「原有历史」项目，不修改旧历史文件。初始化状态独立保存，删除所有项目后也不重复导入。旧版本没有持久化的素材区/选区/失败任务无法追溯恢复。
- 本轮为本机保存与继续工作，不包含跨设备同步、独立项目包导入导出或任务自动重跑。

## 多主体失败重试

- 每个主体显示待处理、处理中、成功或失败状态；失败选区标红。
- 「仅选择失败主体」取消勾选成功项，保留失败项；再点击下方「处理 N 个主体」开始重试。
- 展开「查看失败原因」查看每个失败主体的错误；重试后的名称和主体编号保持原编号。
- 状态按项目、主图和工作流保存；切换图片/处理范围不会串用状态。重新识别选区会清除旧选区状态。
- 仅重新执行所勾选的主体，沿用当前提示词、尺寸、质量等设置；不会自动发起付费重试。
- 本轮进度只统计这次提交的主体；未重试的成功标记保留。
- 1.2.0 起已保存项目可在重启后继续失败/中断主体；旧版本未保存的信息仍无法补回。

## 开发与验证

提示词优先界面：任务类型下方直接编辑提示词，工作模板收纳为标题旁的按需入口；「展开编辑」适合长文和流程图要求，修改同步回项目。模板预览、确认替换、保存与导入导出能力保持不变。

主体与交付更新：清单滚动到边界可继续滚动任务中心；缩略图等比例显示，支持放大框选、重叠选区隔离与独立处理说明。排版设置和预览只在交付导出窗口中出现，主对比区保持左右对称。导出支持独立图片及可选参数清单或 ZIP；默认原样保存图片，开启排版才生成副本。详见 [工作流指南](docs/WORKFLOW_GUIDE.md)。

环境准备、架构选择、输出目录及可选界面验收见 **[构建与验证指南](docs/BUILDING.md)**。`doctor` 只读检查，`bootstrap` 准备依赖，`package` 构建并校验当次产物。

新电脑还没有 Node/npm 时，使用系统入口（不是 `npm run bootstrap`）：

```sh
# macOS：显式同意安装 Node；已有 Homebrew 可省略 --install-homebrew
bash scripts/bootstrap-mac.sh --install-node --install-homebrew
```

```powershell
# Windows / Surface：显式同意安装主机架构的 Node（包含 npm）
.\scripts\bootstrap-win.cmd -InstallNode -Arch arm64
```

先查看计划可添加 `--dry-run` / `-DryRun`，不会安装或修改项目。已有可用 Node/npm 会复用；旧版本升级需显式 `--upgrade-node` / `-UpgradeNode`。已有环境的统一 Node 打包命令保持不变。

```sh
npm test          # 本地回归测试，无真实云端调用
npm run check     # 语法检查 + 测试 + 前端构建
npm run pack:mac  # macOS .app，输出至 release/builds/mac-<架构>/<本次构建>/
npm run dist:mac:zip
npm run dist:mac
npm run dist:win:x64
npm run dist:win:arm64
```

依赖按 lockfile 使用 `npm ci` 安装。CI 在 macOS / Windows 运行测试并构建；构建不需要 API Key。macOS 默认只使用本地 ad-hoc 签名，禁用公证，不会自动选择个人发布证书。尚未设置正式发布签名、公证或自动更新；本地包不是已公证的生产安装包。

## 代码结构

```text
desktop/main.cjs               应用生命周期、独立目录、受限 IPC
desktop/preload.cjs           沙箱中的窄接口桥接
desktop/history-store.cjs     原子索引、备份与内容去重图片存储
desktop/project-store.cjs     多项目、版本校验及本机项目文件
desktop/server.mjs            开发与打包共用的唯一 API 实现
web/shared/model-capabilities.mjs  模型能力、尺寸/质量/背景校验
web/src/components/OutputSettings.jsx  任务中心输出控件
web/src/api.js                 本地会话请求客户端
web/src/App.jsx                工作流及其余工作台 UI
web/src/components/ProjectWorkspace.jsx 项目切换、自动保存、退出前保存
web/shared/project-schema.mjs 项目格式、敏感字段过滤与中断恢复
web/src/components/workflow/ 主体清单、验收、版本、交付、工作模板、项目管理与队列界面
web/shared/workflow.mjs      任务控制、交付布局、命名和模板设置规则
web/shared/template-library.mjs 应用模板库、分类与旧配方迁移规则
web/shared/industry-scenes.mjs 内置行业指导（模板分类，不再是独立生成参数）
web/src/imageDelivery.js     透明检测与非破坏性本地图片排版
tests/e2e/verify-workflow.mjs  隔离数据的完整工作流验收（无真实云端调用）
tests/e2e/verify-project-management.mjs 项目生命周期、模板迁移与浏览器升级验收
scripts/dev-api.mjs            可移植的开发服务入口
tests/                        能力、服务、历史与生命周期回归
```

## 安全与持久化

- 本地服务校验 Host / Origin / Fetch Metadata，敏感 API 需要会话 token；不再开放任意跨域读取。
- 配置模板导出不包含 Key；导入后单独填写。模板重复项合并且保持活动环境。
- 配置文件采用原子替换及 `0600` 权限，新保存的密钥使用加密信封。桌面端优先使用系统 safeStorage 保护主密钥，不可用时可能回退到本地密钥文件；本地恶意软件/同一 OS 用户不在会话防护边界内。
- 历史索引原子写入，上一份为 `.bak`；图片按内容哈希分离存储。损坏索引可恢复备份，无法恢复时暂停自动保存，不把错误静默当空历史。
- 「清空历史」和删除结果均移入项目的「最近删除」，不会自动过期；可在版本面板恢复。不是安全擦除，尚未自动垃圾回收资产。
- 桌面窗口重开复用服务；退出清理服务，父进程意外退出时子进程也会退出。
- 不同于完整重写，本轮仅拆出了能力表、输出控件、请求客户端和历史存储；剩余较大的 App.jsx 可在后续按工作流逐步拆分。

测试交接：[Ubuntu / Cloudflare Tunnel 准备](deploy/cloudflare-setup.md) · [微信支付离线演练、桌面签名及发行门槛](deploy/validation-2.1.md)。
