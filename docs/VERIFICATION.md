# 验收记录

## 2026-10-25：最小源码包、四目标入口与本机安装

- 新增 `scripts/build-mac.sh` / `scripts/build-win.cmd`，在 bootstrap 同一进程中完成运行环境准备、项目依赖、检查、测试和打包。安装 Node/Homebrew/WinGet 仍要求明确参数；默认不修改系统运行环境，不自动安装产出的应用。
- Mac 一键入口默认 `dir,zip`；Windows 默认 NSIS。没有把此前 DMG 卸载“资源忙”当成已解决。x86 在本交付中指 x64，不支持 32 位。
- 最小包：`output/source-bundles/Image-New-source-1.5.0-2026-10-25.zip`，1,166,382 bytes，118 个源码文件及一份完整性清单。SHA-256：`43b5d215b126ccbe2d7203d85ea60b24013ad74f301dd962e1a093b0a80de48b`。白名单收集，无 node_modules、release、dist、.local、实际 .env、用户数据、Git、分享文档大文件或日志。
- 在全新解压目录 `output/source-validation/2026-10-25/Image-New` 中，不复制依赖，实际执行 `bash scripts/build-mac.sh --arch arm64` 成功。通过现有 Node/npm 与已校验 Electron 下载缓存完成 npm ci，故验证的是干净项目构建，不是全新操作系统/无缓存离线构建。构建前后 118 个源码文件完整性校验均通过。
- 本次测试：104 项，101 通过，3 项按平台跳过，0 失败；Vite 构建成功。ARM64 架构、ad-hoc 签名与 ZIP 摘要验证通过。
- 完整产物复制至 `release/builds/mac-arm64/1.5.0-2026-10-25T03-53-50-604Z-ad1c4054/`，`build-run.json` 为 complete。ZIP 为 125,003,440 bytes，SHA-256：`bafe874d194401d7f9ba2886dfb06f7f7f142d3b3e02eaaee61176da1aabcb0f`。
- 对该实际打包可执行文件执行全部七套 E2E：workflow、projects、connections、chrome、delivery、files、prompt，全部通过。使用隔离用户目录与 mock 请求，不调用真实模型。
- 旧应用原先直接运行自 2026-09-20 的 release 目录，而非 Applications。正常保存/退出后，将旧 `.app` 和完整用户数据备份到 `output/install-backups/2026-10-25-before-install/`，父目录权限 0700；原 release 也未删除。备份含私人数据/凭据，仅限本机保留，不能分享。
- 新版已安装并启动于 `/Applications/Image New Studio.app`；运行进程路径和 app.asar 与本次构建一致。界面确认原项目、18 条历史、连接及提示词恢复，显示已保存；连接配置与备份逐字节一致，原项目目录 85 个文件无缺失。
- 本次未在 Intel Mac / Windows x64 / Windows ARM64 上重跑构建或安装，未真正执行 Homebrew/WinGet 的系统安装流程，未配置正式发布签名/公证。
- 依赖风险单列：本次 npm audit 桌面依赖报告 9 项（2 moderate / 5 high / 2 critical），前端报告 2 high。包含 Electron 及工具链条目，不能因 package.json 将 Electron 放在 devDependencies 就视为仅开发影响。此次保持现有锁文件，没有强制升级，也不宣称安全审计通过。报告及构建/E2E 日志位于 `output/build-reports/2026-10-25/`，正式广泛分发前应单独升级并回归。

## 2026-10-25：提示词优先与模板按需使用

- 任务类型后直接显示提示词，处理范围与主体工具下移；工作模板不再占用独立卡片，收为提示词标题旁的轻量入口。保留原模板库、分类、预览、替换确认、保存、删除和导入导出，不迁移或清除用户模板。
- 新 `PromptComposer` 提供默认至少 190px 的多行编辑框、字符数、克制的聚焦样式及大编辑器。展开编辑与主输入框共用同一提示词，换行/流程图文本不转换；Escape/关闭保留修改，继续通过现有项目保存机制持久化。
- 模板浏览/取消不覆盖原文；应用成功自动收起模板窗口并将焦点返回提示词。任务运行期间输入只读、模板入口不可用，大编辑器仍可用于查看。模板/编辑窗口内不触发全局画布撤销。
- 新增 `npm run verify:prompt`，通过真实 Electron 验证 1240×820 / 1600×980 布局、模板按需打开、取消/应用/焦点、长文编辑、保存/重启、无效模板导入、提交中只读。模板与编辑操作不产生生成请求，唯一生成请求为隔离 mock。
- 原有模板相关 E2E 改为通过可见入口打开窗口，继续覆盖跨项目模板、迁移、删除、防复活、导入/导出和交付预设隔离，未跳过旧断言。
- `npm run check`：100 项测试，98 通过、2 项 Windows bootstrap 测试按平台跳过；前端构建通过。七套 UI 回归包含 workflow、projects、connections、chrome、delivery、files、prompt。
- 截图复查：`output/verification/prompt-first-compact.png`、`prompt-first-wide.png`、`prompt-template-sheet.png`、`prompt-full-editor.png`。小窗口主提示词框 190px 高，标题操作栏 28px，无横向溢出。
- 未修改正式应用数据、连接或安装版，未调用真实图片 API。本轮未重新打包；现有已安装应用不会因源码变更自动更新，Windows/Surface 仍需实机验收。

## 2026-09-20：交付设置集中与独立文件导出

- 任务中心删除交付排版，主对比区删除交付模式按钮及不对称说明行；两侧统一标题、图片容器和实际尺寸栏，自动化比较其上下边界差小于 1px。
- 交付窗口使用结果清单/预览设置双列布局，固定底栏显示保存方式、参数清单、导出按钮和结果路径。1240×820 原生窗口下操作按钮仍可见，左右内容独立滚动。
- 桌面默认「保存为文件」，通过原生目录选择 API 创建独立交付目录，支持单张/多张独立图片和可选 JSON；取消不创建目录。保留 ZIP，浏览器无桌面桥时明确退回 ZIP。
- 不排版直接保存原 Blob，JPEG、PNG 端到端验证导出字节与原数据完全相同；扩展名从实际字节识别。排版仍生成 PNG 副本，自定义底色与尺寸通过像素校验。ZIP 与文件导出内容一致。
- 导出参数单独作为项目 `exportPreferences` 保存；重启保留命名、保存方式、清单和排版。旧交付配置及模板作为待主动应用的预设，不覆盖上次导出选项，也不影响生成。
- 新增受限 `exports:*` IPC，沿用主窗口/主帧/可信来源检查；主进程持有目录会话，只接受安全文件名及图片/JSON 后缀，独占写入，拒绝无效会话、路径穿越、链接和目录替换。会话限制 128MB/文件、2000 文件/2GiB；失败保留部分文件并报告，渲染进程丢失后释放会话。
- `npm run check` 通过：100 项测试，98 通过、2 项 Windows bootstrap 测试按平台跳过。新增文件导出、命名、安全、项目选项、渲染进程中断回归，生命周期测试验证导出 IPC 拒绝不可信来源。
- 六套源码 Electron UI 回归：workflow、projects、connections、chrome、delivery、files。新 `verify:files` 验证目录取消、单张/多张及可选清单、原始字节、独立目录、打开目录、ZIP 内容、底栏可见、重启、模板预设隔离、模拟磁盘失败。原生目录选择返回值和打开文件夹由隔离测试进程模拟，实际写文件链路使用正式实现；不自动操作用户目录。
- 截图：`output/verification/studio-symmetric-comparison.png`、`export-preview-and-settings.png`、`export-files-fixed-footer.png`。均已目视复查。
- 未调用真实生图服务，未更改正式连接或项目数据，未替换已安装应用，本轮未重新打包。Windows 原生目录选择与真实触屏仍需目标设备验收；下方上一轮 ZIP 产物不包含本轮更新。

## 2026-09-20：Mac ARM64 打包下载修复与实际产物

- 用户日志中环境检查、91 项测试及前端构建均通过，实际失败为 electron-builder 下载阶段 `ENETUNREACH 6.6.0.38:443`，不是 ARM 架构错误。现有 builder 的缓存下载路径可能另行获取校验文件；没有把日志中的 100% 当成所有下载均完成。
- pack 增加严格校验后的 Electron ZIP 缓存复用：与 lockfile 一致的安装版本、目标平台/架构、npm Electron 包自带 checksums.json 的 SHA-256 全部匹配才使用。坏缓存不删除、不使用；缺少缓存继续标准下载，未关闭 TLS/校验或修改代理。
- 新增 4 项缓存测试；实际 pack 运行 95 项测试：93 通过、2 项 Windows 平台测试跳过。版本/架构不匹配、损坏/缺少校验、后续有效缓存与跨平台缓存路径覆盖通过。
- 第一次默认 `.app + ZIP + DMG` 重跑通过 Electron 解包和签名，但 DMG 在 `hdiutil detach` 报资源忙，整次仍标记失败：`release/builds/mac-arm64/1.5.0-2026-09-20T07-16-24-915Z-484a6f76/`。未忽略失败、未把它宣布为成功 DMG，也未修改默认交付格式。
- 随后显式选择 `--targets dir,zip`，成功产物目录：`release/builds/mac-arm64/1.5.0-2026-09-20T07-18-45-835Z-75215578/`。包含 ARM64 `.app` 和约 119 MiB ZIP；构建清单状态 complete，校验目标架构、文件大小和 SHA-256，保留 Electron 许可证。
- 此目录中的真实打包应用已运行 `verify-delivery-regions.mjs`：滚动衔接、等比例缩略图、手动框选、独立说明、交付预览/实际导出像素、错误交付参数不阻断生成、本地透明裁切和项目重启恢复全部通过。使用隔离数据与模拟 API，未修改正式配置或替换已安装应用。
- DMG 资源忙仍是待排查的独立环境问题；ZIP 成功不代表 DMG 已修复。产物为 ad-hoc 签名，未公证；本轮未验证 Windows 缓存复用实机打包。

## 2026-09-20：主体交互与非破坏性交付

- 清单滚动到顶部/底部可以继续滚动任务中心；清单自动定位只调整自身滚动，不再无谓带动外层。横向与竖向选区缩略图完整等比例显示，点击可看大图。
- 主体编辑拆成独立组件，支持拖拽新建、放大画布、单独显示当前框、重叠框下拉选择；归一化坐标不受缩放影响。画框新增、移动与缩放沿用撤销事务。
- 独立处理说明进入当前主体的实际请求提示词，并保存在项目与尝试快照中。透明图直接本地裁切明确标注未调用模型；填写独立说明后不再绕过模型处理。
- 新结果始终保留原始输出，不在生成成功时执行交付排版。结果区可切换原图与交付预览；下载原始结果不受当前预览模式影响。交付配置错误只影响预览/导出，不阻止生成。
- 交付副本支持固定尺寸/跟随实际原始结果尺寸、透明/白色/自定义底色；保持比例，预览显示实际尺寸及放大提示。参数清单记录实际解析后的交付规格。旧历史保留原记录并优先用已有未排版原图导出，旧精修底图和蒙版坐标不迁移。
- 模板保留两组参数，预览明确展示交付规格；旧模板迁移签名保持兼容，不因新增默认字段重复迁入已删除模板。
- `npm run check` 通过：91 项测试，89 通过，2 项 Windows bootstrap 测试按平台跳过；前端构建通过。
- 五套源码 Electron 界面回归通过：workflow、projects、connections、chrome、delivery。新增 `npm run verify:delivery` 使用真实鼠标滚轮和拖拽，验证两端滚动、横竖缩略图、框选/缩放/撤销、独立提示词、原图保护、交付尺寸切换、自定义底色实际像素、错误交付参数隔离、重启恢复、本地裁切与模型路径区分。
- 截图复查：`output/verification/subject-full-preview.png`、`subject-expanded-editor.png`、`delivery-source-and-copy.png`。新增交付预览控件曾被原双行网格遮挡，已调整为三行布局并通过实际按钮点击回归。
- 测试全部使用隔离 userData、合成图片和模拟 API，没有真实生图请求；未修改正式项目、连接配置或已安装应用。未新增智能分割/原图图层恢复；Windows/Surface 的触控硬件行为仍需实机验收。本轮未重新生成安装包。

## 2026-09-20：系统初始化入口与 Surface 诊断完善

- 用户反馈上一轮修复后的 Surface Windows ARM64 打包成功，仍使用统一 `project-tools.mjs pack --platform win --arch arm64 --skip-install`。这是用户提供的打包结果，不等于本轮脚本已在 Surface 重跑，也不代表安装、启动和 UI 已验收。
- macOS / Windows bootstrap 增加明确的系统安装与升级授权、只预览模式、主机/目标架构区分和 PATH 诊断。Windows 增加 `.cmd` 入口；不持久修改 PowerShell 执行策略，不自动改动版本管理器。
- doctor 保持只读；增加 Node/npm 实际路径、版本、各阶段耗时，默认每项可执行检查上限 180 秒，可通过 `IMAGE_NEW_CHECK_TIMEOUT_MS` 调整。优先由 Node 直接调用 npm CLI；超时保留原因，不在当次流程中自动重装依赖。
- 本机 `npm run check` 通过：84 项测试，82 通过、2 项 Windows 原生测试按平台跳过；前端构建通过。新增测试覆盖 npm CLI 选择、超时与失败传播、缺少/旧/不完整运行环境、安装授权、dry-run 不执行安装以及目标参数转发。
- 本机实际运行 macOS bootstrap dry-run、bootstrap 复用已有运行环境与依赖、只读 doctor 均通过；Bash 语法检查和 `git diff --check` 通过。mock 测试不会真正执行 Homebrew / WinGet 安装。
- 新增 Windows PowerShell dry-run 测试由 Windows 上的 `npm test` 自动运行（CI 现有打包步骤包含它）。本机没有 Windows / PowerShell，不宣称 WinGet 安装或 Windows 新入口已实测通过。
- 本轮未安装/升级本机 Node、未替换应用、未重新打包或清理既有 release。

## 2026-09-20：Surface ARM64 打包前测试修复

- 用户提供的 `pack-surface.log` 显示 Windows ARM64 / Node 24.14.1 环境检查全部通过，回归统计为 73 项：71 通过、1 失败、1 跳过。日志中的临时 `mac-x64` 构建及故意失败输出属于构建工具测试夹具，不是实际交付包。
- 唯一失败来自 `tests/lifecycle.test.mjs`：虚拟 process.platform 使用 darwin，但 node:path 仍来自 Windows 主机，导致实际反斜杠路径与 macOS 预期不一致。失败发生在打包前测试阶段，不能据此判断 Windows 应用不兼容。
- 测试改为显式注入与模拟平台匹配的 path.posix / path.win32，分别检查 macOS 与 Windows 生命周期、用户数据和服务资源路径。保留关闭前保存、取消退出和服务回收断言，不跳过测试，不修改应用路径逻辑。
- 修复后本机 macOS 回归 74 项全部通过，包含两种平台的模拟测试。修复后的 Surface 实跑及 Windows 安装包构建仍需用户验证，不能用本机模拟代替。

## 2026-09-19：构建工具与验证脚本可移植性

- 业务代码和应用数据格式未改动；没有替换已安装应用，也没有清理旧 release 产物。
- `bootstrap:mac` 实际完成桌面/前端依赖的 npm ci、Electron 显式安装和安装记录写入；`doctor:mac` 在 arm64 和显式 x64 目标下通过。
- `npm run check` 通过；最后一次 `npm test` **73 项全部通过**，包括新增 17 项构建工具回归。覆盖版本门槛、严格架构参数、锁文件变化、品牌资源、只读 Electron 检查、失败传播、目标隔离清理、包内架构与 shell 参数转发。
- `npm run setup:e2e` 通过。四套 `verify:e2e` 使用独立锁定的 Playwright 及其 Chromium 均通过，不依赖原来的 Homebrew 全局 Playwright / Edge 固定路径。安装只下载实际需要的完整 Chromium，不再额外下载 headless shell。
- 真实 ARM64 `.app + ZIP` 构建成功：`release/builds/mac-arm64/1.5.0-2026-09-19T09-00-19-109Z-0e970d62/`。该包额外通过连接流程 UI 验证；ASAR 检查确认没有 scripts/tests 条目。
- 真实 x64 `.app` 构建成功并通过 lipo 架构检查：`release/builds/mac-x64/1.5.0-2026-09-19T09-04-46-163Z-cf47b617/`。未在 Intel 设备上执行验收。
- 完整 ARM64 DMG 构建在本机遇到 `hdiutil` 卸载“资源忙”。脚本正确返回非零状态并将该次目录记录为 `failed`，没有将已有 DMG 冒充成功产物。随后显式选择 `dir,zip` 重新构建，不掩盖 DMG 失败。
- Shell 与 JavaScript 语法检查、`git diff --check` 通过。Windows PowerShell 包装脚本完成静态检查；Windows 构建/运行尚未实际验证。CI 已配置 macOS/Windows × arm64/x64，并提供可选的构建主机 UI 验收，不代表 CI 已运行通过。
- 原 `scripts/verify-*.mjs` 和 `scripts/studio-ui.mjs` 已迁至 `tests/e2e/`；下方历史记录保留当时路径。当前操作方式见 [BUILDING.md](BUILDING.md)。

---

日期：2026-09-16。所有自动化请求使用临时配置和假密钥；未调用实际 Azure / OpenAI 图片服务。

## 自动化回归

`npm run install:desktop`（全新 npm ci + Electron 安装器、使用已校验缓存）及 `npm run check`：通过。当前包含 21 项测试（含 API 父测试）：

- Flare / Sunburst 的透明背景、auto/low/medium/high/xhigh/max 档位及日期快照识别。
- 4K 横竖版、16 倍数、最大边、最小/最大像素量、3:1 比例约束。
- 旧模型兼容与未知部署名的保守行为。
- 自定义尺寸适配和实验性尺寸提示阈值。
- 跨站、伪造 Host、未认证导出、静态目录穿越与符号链接防护。
- 配置导出不包含 Key；删除非活动配置不切换环境；导入 ID 映射及重复项合并。
- mock 上游确认生成 JSON 和编辑 multipart 正确传递 2.5 质量、透明背景、尺寸、PNG 输出及自定义部署名称。
- 下载表单会话认证、请求体大小限制、损坏配置拒绝覆盖。
- 历史图片去重、读写队列、原子文件权限、清空备份、损坏索引恢复。
- 模拟 macOS 窗口关闭/重开，确认单服务复用及退出清理。

## 浏览器交互验收

基于构建后的页面和真实本地 API，图片生成/编辑结果以 Playwright mock 代替云端响应：

- 首次连接设置保存（假密钥），已保存配置重新加载。
- 文生图选择 3840×2160 + max + transparent，确认实际提交字段一致。
- 3840×3840 显示错误并禁用执行；改为 3840×2160 恢复。
- PNG 下载成功。
- 切换 Flare → Sunburst → GPT Image 2，旧模型自动回退合法质量/背景，不残留 max 或 transparent。
- Azure 自定义部署名 + Sunburst 能力映射，界面识别正确。
- 透明 PNG 素材上传，抠图默认 transparent，编辑请求提交正确。
- 1600×980、1240×820 两种窗口检查，修复输出控件文字截断。
- 上述测试中没有 pageerror。

## macOS 桌面包验收

`npm run pack:mac`：通过。输出为 `release/mac-arm64/Image New Studio.app`，版本 1.1.0，运行时 Electron 44.3.0。

- 启动真实打包应用，核对 isPackaged=true、版本和独立的临时 userData。
- preload 在 sandbox=true 下正常工作，history IPC 来源校验不阻断合法调用。
- UI 提交 4K + max + transparent（云端返回使用 mock），历史实际写入新存储。
- 关闭窗口后激活应用：同一个服务地址被复用，历史条目重新加载成功。
- 退出应用后健康检查连接被拒绝，确认服务已退出。
- 使用本地 ad-hoc 签名，不使用开发者发布证书，也不进行公证。
- 验收截图：`output/verification/native-output-settings.png`（测试图，不是真实模型生成效果）。
- 标准开发命令的 Vite 3100 → API 8798 会话代理已实际验证。

## 依赖

- 保留 React 工作台；移除未使用的 Vue / Vue Vite 插件。
- Vite 8.2.2、React Vite 插件 6.1.1、Electron 44.3.0、electron-builder 26.16.1。
- `npm audit`（根目录）和 `npm audit --prefix web` 当前均报告 0 vulnerabilities。
- 这不是未来永不出现漏洞的保证；请在后续依赖升级时重复审计和验收。

## 尚不代表完成的验证

- 未验证真实 Azure 部署、区域/配额、真实生成质量、延迟、成本。
- 未在 Windows 原生环境执行桌面 GUI / 安装器验收。
- 未配置签名、公证、自动更新。

## 连接设置简化（2026-09-16）

- 标准模型名及日期快照自动识别，隐藏额外模型选项；空名称同样不显示。
- 自定义部署名才显示「实际模型」，选择保存后重新打开可保留。
- 自定义部署名切换回标准名后，自动能力优先，避免旧手动配置残留。
- 22 项自动化测试及前端构建通过；1240×820 浏览器实际交互和布局验收通过。
- 当前应用运行中，更新包独立输出到 `release/settings-update/mac-arm64/Image New Studio.app`，不覆盖运行中应用或改动用户配置。

## 多主体失败重试（2026-09-16）

- 新增逐主体状态调度器测试：并发上限、非连续编号、部分失败、仅选失败、成功状态保留、裁剪准备失败及全部失败。
- 25 项自动化测试通过。
- 1240×820 浏览器 mock 验收：4 主体中 2、4 失败，逐项原因可展开；只选失败后请求仅包含原编号 2、4。
- 重试成功后四项均显示成功；再次模拟全部失败后重试入口仍可用，切换整图/多主体模式后状态保留。无 pageerror。
- 未发出真实云端图片请求。当前会话内继续有效，不包括重启后的失败任务恢复。
- 更新应用包独立输出到 `release/subject-retry-update/mac-arm64/Image New Studio.app`。

## 项目保存与恢复 1.2.0（2026-09-17）

- 31 项自动化测试通过，包括新增项目的持久化、进程间加载、图片去重、掩码、凭据过滤、项目隔离、过期写入拒绝、备份恢复、损坏文件保护、连接变化及保存失败阻止云端请求。
- 生命周期测试包含退出前保存握手、取消/失败时保持窗口、拒绝其他 IPC 来源及下载子框架不关闭保护。
- 使用独立临时 userData、假密钥和 mock 图片响应进行 Electron 交互验收；没有真实云端图片调用。
- 实际重启后，4 主体中失败的 2、4 号保持原编号，素材、提示词、max 质量、1536×864 自定义尺寸和历史结果完整；重试只发出两个请求。
- 新建空白项目后，其素材/历史为空；切回原项目恢复完整现场。
- 连接改为不同模型时，开始按钮禁用且保留项目原参数，直到确认连接。
- 退出前立即改项目名，重启后修改仍在；局部修复绘制的掩码数据与重启前逐字节一致。
- 在持久化 running 状态后强制终止进程，重启后两项为 interrupted，其他成功项保留；未自动发出任何图片请求。
- 执行中选择退出，取消会保留窗口；确认后先保存再退出。
- 首轮验收发现素材时间字段恢复为字符串导致格式化错误，已修复，后续冷启动验证无此错误。
- 更新包输出：`release/project-recovery-update/mac-arm64/Image New Studio.app`。

- 已启动真实 1.2.0 打包应用（isPackaged=true），读取源码验收产生的临时项目成功；1240×820 检查项目工具条和恢复提示，修复新增工具条挤占高度造成的预览裁切。
- 浏览器开发模式的 IndexedDB 保存与刷新恢复已验证。
- 项目恢复界面截图：`output/verification/project-recovery.png`，图像为测试素材。
- 在独立临时目录预置旧版历史后启动打包应用，自动生成「原有历史」项目；旧历史 JSON 与原始文本逐字节一致，未被覆盖。

## 工作流升级 1.3.0（2026-09-17）

- `npm run check` 通过：41 项自动化测试及前端构建。新增覆盖暂停/继续/停止、并发边界、串行持久化检查点、保存失败唤醒暂停队列避免死锁、重试尝试追加、恢复中断尝试、等比居中、画布限制、安全命名、配方白名单及新项目字段。
- 新增可复跑 `scripts/verify-workflow.mjs`。源码 Electron 与实际打包应用均通过完整 UI 流程，使用各自临时 userData、合成图片、模拟 API，不消耗真实云端额度。
- 四主体：暂停后仅两个已提交请求继续完成，其余未提交；停止后保留状态。模拟超时再重试后补回原组，重新生成成功项仍保留旧图、父版本和全部尝试。
- 主体重命名、选区定位、删除选区撤销/重做均通过。精修圈选撤销恢复为 0 个，重做恢复为 1 个；精修提交追加新版本、父 ID、参数和请求掩码。
- 修复旧精修组件在状态变化时自动重建并回写标注造成的循环；标注资产仅在编辑时更新，不再破坏撤销栈。
- 透明结果真实信息为 300×400 PNG；100% 保留各自自然像素尺寸，双图平移变换完全一致；黑白背景及滑杆可切换。
- 原生 ZIP 实际落盘验证：4 个主体只导出 4 张最新成功项，不混入第五张旧尝试；输出 640×480，主体非透明边界 `[176,40,463,439]`，四周透明、比例 180:250 不拉伸、命名包含原编号；参数清单不含模拟密钥。原历史图逐字节未修改。
- 最近删除恢复、从旧版分支但不自动发请求、配方应用/保存/导出/导入通过；真实退出重启后，历史、最近删除、配方、掩码和版本关系完整。
- 另外强制终止隔离进程：第四主体的 running 尝试恢复为 interrupted，其他成功主体保留，重启没有自动图片请求。
- 浏览器 IndexedDB 模式创建自建配方并刷新，项目名称、配方和参数恢复，未出现 pageerror。
- 1240×820 原生最小窗口复查：修复新增工具条引起的网格行重叠，工具区底边小于对比区顶边，预览保持可用；新增模态窗口通过 portal 覆盖完整视口并管理焦点，关闭后恢复原控件焦点。
- 更新包：`release/studio-workflow-update/mac-arm64/Image New Studio.app`，版本 1.3.0，ad-hoc 签名（非公证发布）。不覆盖用户正在运行的旧包，不更改 Image Tools 源项目。
- 验收图片：`output/verification/workflow-inspection.png`、`workflow-export.png`、`workflow-versions.png`、`workflow-restored.png`。
- 范围：验证的是本地工作流、请求传递与恢复；未以真实付费服务验证生成内容质量。Windows 安装包本轮未构建。

## 工作模板与项目管理 1.4.0（2026-09-17）

- 50 项自动化测试通过。新增覆盖全库旧配方迁移、重复迁移去重、删除模板不被旧项目重新导入、模板密钥过滤、并发模板添加、项目重命名/软删除/恢复/彻底删除、旧版本写入拒绝、占用空间、路径与符号链接保护、模板库损坏恢复、清理中断后重试。
- `scripts/verify-project-management.mjs` 在隔离 userData 中预置两个 1.3.0 格式项目和旧历史文件，真实点击确认流程。未打开的旧项目配方同样迁移；原提示词恢复不变；筛选分类和浏览模板不修改参数；取消替换保留手动提示词。
- 项目删除前最后修改成功保存；取消删除不改变项目；恢复后名称、提示词和结果保留。处理中 UI 与主进程 IPC 均拒绝项目删除。
- 彻底删除需要完整项目名称，错误名称不能确认；实际目录已清理，其他项目、全局模板和配置文件不受影响。所有项目删除后重启为空列表，不重建空项目，不重新导入旧历史文件。
- 新项目能继续使用迁移模板和自建模板；删除模板后重启不会被迁移记录重新导入。
- 浏览器通过旧 IndexedDB v1 项目升级到 v2，旧配方迁移、项目彻底删除、刷新后新建项目和全局模板保留全部通过。
- 原 `scripts/verify-workflow.mjs` 已适配新版模板入口和独立模板库，继续覆盖主体队列、重试归组、透明验收、交付 ZIP、版本/掩码撤销、结果回收区、模板导出导入和重启恢复。
- 1240×820 原生窗口项目管理面板和紧凑模板入口进行了截图复查。截图：`output/verification/templates-unified.png`、`projects-recently-deleted.png`、`projects-manager-compact.png`。
- 使用独立发布目录 `release/template-project-update/mac-arm64/Image New Studio.app`，不覆盖用户正在运行的旧应用，不修改原 Image Tools 项目。
- 实际 1.4.0 打包应用（不是仅开发服务器）已分别通过项目管理/浏览器迁移脚本和完整图像工作流脚本。所有测试使用假密钥与模拟响应，没有真实图片 API 调用；本轮未构建 Windows 安装包。

## 连接交互简化 1.4.1（2026-09-17）

- 53 项自动化测试通过。新增输出兼容性测试验证模型切换不改写参数、兼容参数无需确认、不支持的自定义尺寸不静默转换。
- 新增 `scripts/verify-connections.mjs`。源码与真实打包应用在临时 userData 上验证：保存当前、另存新连接、启用所选环境均无二次确认；旧项目与当前连接不同仅非阻断提示，仍可直接发送模拟请求。
- Sunburst 的 2048×2048 自定义尺寸、max 和透明背景在切换 GPT Image 2 后原样保留，质量/背景分别报错且阻止生成；手动改 high、不透明后立即可生成。切换到 GPT Image 1.5 后自定义尺寸保持并明确要求选择标准尺寸。
- 新结果记录无密钥的连接快照；旧结果序列化内容完全不变。测试发出的 3 个图片请求均由本地 mock 返回，不调用真实云端服务。
- 真实 1.4.1 包同时通过完整图像工作流端到端回归：主体重试归组、队列、透明验收、ZIP、精修版本、撤销和项目重启恢复。
- 1240×820 非阻断连接提示与参数错误截图：`output/verification/connection-info.png`、`connection-incompatible.png`。
- 输出到 `release/connection-simplify-update/mac-arm64/Image New Studio.app`，不覆盖已有发布包；ad-hoc 签名，未公证，未构建 Windows 包。

## 精简工作台 1.5.0（2026-09-17）

- 新增可复跑 `scripts/verify-studio-chrome.mjs`，与原有三套端到端脚本共享 `scripts/studio-ui.mjs`，通过真实新菜单操作，不依赖隐藏控件。
- 56 项自动化测试通过；新增中断任务摘要测试：普通恢复无常驻警告、多队列计数不重复、重试后旧中断尝试不形成残留提示。
- 1240×820 原生窗口实测项目栏 58px、工作区栏 47px，空白比较预览高度 573px；长项目名省略、按钮中心对齐且无横向溢出。1600×980 同样检查。
- 项目菜单可保存、重命名、新建/切换/管理；模型详情收纳当前/历史连接与连接设置。键盘方向键、Escape 返回焦点和外部点击关闭均已验证。
- 导出三项入口可用；版本面板入口可用；清空历史的取消、确认、移入最近删除和恢复经过完整 UI 验证。
- 发现并修复旧清空历史/删除任务组中的闭包问题：回收项先捕获，再清空历史，避免后续状态更新从已清空的 ref 读到空数组。
- 注入旧 revision 模拟保存失败：顶部持续显示错误详情，不随普通提示自动消失。重新加载较新记录后可正常恢复。
- 普通恢复提示自动收起且项目栏高度不变；两项中断恢复显示计数，可展开/收起费用风险说明，切换项目后不残留前一项目提示。
- 新版截图：`output/verification/studio-toolbar-compact.png`、`studio-toolbar-wide.png`、`studio-connection-menu.png`、`studio-save-error.png`、`studio-recovery-chip.png`。
- 发布目录：`release/compact-studio-update/mac-arm64/Image New Studio.app`，沿用旧数据目录，不覆盖运行中的旧发布包。所有测试使用隔离 userData、合成图片和模拟响应，无真实生图调用。
- 实际 1.5.0 打包应用分别通过四套端到端回归：studio chrome、完整 workflow、connections、project management（含浏览器 IndexedDB 升级）。不是只验证开发服务器。macOS arm64 ad-hoc 签名，未公证；Windows 本轮未打包。
