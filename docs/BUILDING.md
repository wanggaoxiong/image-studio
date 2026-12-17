# 环境准备、构建与验证

本指南适用于本项目的构建工具更新。业务功能、工作模板及应用数据格式不变。

### 各入口的分工

| 入口 | 负责什么 | 不负责什么 |
| --- | --- | --- |
| `bootstrap-mac.sh` / `bootstrap-win.cmd`（调用 `.ps1`） | 新电脑初始化：发现 Node/npm、检查版本、经明确授权安装系统运行环境，然后调用项目 bootstrap | 不强制替换已可用 Node、不自动修改 shell 配置或企业安全策略 |
| `project-tools.mjs bootstrap` / `npm run bootstrap` | 安装并验证桌面与前端依赖、Electron、品牌资源 | 需要事先有 Node；不能用于安装 Node 自身 |
| `doctor-*.sh/ps1` / `npm run doctor` | 只读诊断项目路径、主机/Node/目标架构、Node/npm 路径和版本、依赖、可执行文件；输出阶段及耗时 | 不安装、不修复、不生成安装包 |
| `project-tools.mjs pack` / `npm run package` | 环境检查、回归测试、构建、打包和产物验证 | 不自动安装系统 Node，不代表目标设备功能验收通过 |

**npm 随这里选择的 Node 发行包一起安装**，不另外执行全局 npm 升级。安装 Homebrew / Node 属于系统变更，必须显式传入相应安装开关；无人值守运行也不会默认接受安装。

## 1. 支持范围

| 系统 | 目标架构 | 建议构建主机 |
| --- | --- | --- |
| macOS | `arm64` / `x64` | macOS |
| Windows | `arm64` / `x64` | Windows |

- `auto` 使用当前 **Node 进程**架构，不一定等于物理 CPU（例如 Rosetta / Windows 仿真）。需要指定交付架构时显式传参。
- `x64` 是 64 位 Intel/AMD；`x86`、`ia32` 不支持，不会再静默转换。
- 支持在同一系统上指定另一架构打包；**打包成功不等于在目标设备运行验收通过**。请分别在 Intel Mac、Apple Silicon、Windows x64、Windows ARM64 上验收对应产物。
- 此脚本不承诺跨系统构建，不新增 Linux、Universal、正式签名、公证或自动更新。
- Node.js 最低版本 **22.12.0**，建议使用 Node 24。已有低版本或不完整的 Node/npm 会要求明确升级授权；检测到版本管理器时，请用原管理器安装/选择版本，脚本不会覆盖其配置。
- **安装 Node 使用物理主机架构；`--arch` / `-Arch` 只选择应用交付目标。** 例如 ARM Surface 上指定 x64 安装包，不会因此安装 x64 Node。已可用的仿真 Node 会保留，doctor 提醒其与物理主机不同。

## 2. 常用命令

在项目根目录执行。`doctor` 是只读检查，不安装、不下载 Electron、不改动系统设置。

### 最小源码包与一键构建

跨电脑传输使用 `scripts/create-source-bundle.mjs` 生成的源码 ZIP；入口说明见根目录 `START_HERE.md`。最小包不包含 node_modules、旧产物、.local、Git 历史、个人配置或分享文档，但保留 lockfile、图标和构建需要的测试源码。创建源码包本身需要先完成本项目 bootstrap；接收者正常构建不需要先运行创建源码包命令。

```sh
# macOS 默认输出 .app + ZIP；需要 DMG 时显式添加 --targets dir,zip,dmg
bash scripts/build-mac.sh --arch arm64
# Intel Mac
bash scripts/build-mac.sh --arch x64
```

```powershell
# Windows 生成 NSIS .exe 安装器
.\scripts\build-win.cmd -Arch x64
.\scripts\build-win.cmd -Arch arm64
```

这些入口把系统 bootstrap 与项目 pack 串在同一个进程，确保新安装 Node 的 PATH 能直接用于构建。缺少 Node 时仍需明确添加 `--install-node` / `-InstallNode`；Mac 缺少 Homebrew 还需 `--install-homebrew`。支持 `--dry-run` / `-DryRun`，不会自动安装系统组件或直接覆盖应用。旧 `pack-mac.sh` 默认格式不变。

### macOS

```sh
bash scripts/bootstrap-mac.sh --arch arm64
bash scripts/doctor-mac.sh --arch arm64
bash scripts/pack-mac.sh --arch arm64

# Intel Mac 安装包
bash scripts/pack-mac.sh --arch x64
# 仅生成 .app，或仅 ZIP
bash scripts/pack-mac.sh --arch arm64 --targets dir
bash scripts/pack-mac.sh --arch arm64 --targets zip
```

也可以使用 `npm run bootstrap:mac`、`npm run doctor:mac`、`npm run package:mac -- --arch x64`。

新电脑没有 Node/npm 时：

```sh
# 先预览，不下载、不安装、不运行项目 bootstrap
bash scripts/bootstrap-mac.sh --install-node --install-homebrew --dry-run
# 同意安装 Node；如已有 Homebrew，可省略 --install-homebrew
bash scripts/bootstrap-mac.sh --install-node --install-homebrew --arch arm64
# 已有 Node 太旧，或 npm 损坏：明确同意 Homebrew Node 24 升级/修复
bash scripts/bootstrap-mac.sh --upgrade-node --arch arm64
```

脚本查找 PATH 以及主机对应的标准 Homebrew 路径，安装/升级 `node@24`。只临时添加路径，打印后续终端的 PATH 配置方法，不改 shell 配置、不强制链接或卸载其他 Node。Apple Silicon 上进行系统安装时，拒绝 Rosetta 终端或错误架构的 Homebrew，要求在原生终端继续。已有正常 Node/npm 直接复用，不强制升级；只有 `--upgrade-node` 才会主动进入升级流程。

### Windows PowerShell

```powershell
# 推荐入口，不要求先安装 Node/npm
.\scripts\bootstrap-win.cmd -Arch arm64
# 没有 Node 的新电脑，先看计划，再明确授权安装
.\scripts\bootstrap-win.cmd -InstallNode -Arch arm64 -DryRun
.\scripts\bootstrap-win.cmd -InstallNode -Arch arm64
# 现有 Node 太旧/npm 不完整，需要明确授权升级
.\scripts\bootstrap-win.cmd -UpgradeNode -Arch arm64

# 也可直接使用 PowerShell 脚本
powershell -ExecutionPolicy Bypass -File .\scripts\bootstrap-win.ps1 -Arch x64
powershell -ExecutionPolicy Bypass -File .\scripts\doctor-win.ps1 -Arch x64
powershell -ExecutionPolicy Bypass -File .\scripts\pack-win.ps1 -Arch x64

# Windows ARM64
powershell -ExecutionPolicy Bypass -File .\scripts\pack-win.ps1 -Arch arm64
# 仅生成 unpacked 应用目录
powershell -ExecutionPolicy Bypass -File .\scripts\pack-win.ps1 -Arch arm64 -Targets dir
```

已有 Node 后，可使用 `npm run package:win:x64` / `npm run package:win:arm64`。显式安装使用 WinGet 的 `OpenJS.NodeJS.LTS`，指定**主机架构**；实际版本由 WinGet 源决定，不固定为 Surface 现有的 24.14.1。`-InstallNode` / `-UpgradeNode` 同意对应的包/源协议与安装提示，可能需要管理员确认。缺少 WinGet、企业网络阻止下载或安装失败时停止，并给出手动安装提示。

安装后合并刷新本次进程的 PATH，保留原有临时 PATH 条目；再次核验 Node/npm 版本和架构。多个 Node 遮蔽新版本时明确报错，请用 `where.exe node` / `where.exe npm` 检查顺序并重新打开终端。不会默默删除旧版本或版本管理器。

`.cmd` 入口仅对本次 PowerShell 进程使用 `-ExecutionPolicy Bypass`，**不执行永久 Set-ExecutionPolicy**。公司 Group Policy 仍然有效；如被禁止，请遵循 IT 策略，使用批准的 Node 环境及统一 Node 入口。Developer Mode、签名和 TLS 安全检查不会被自动关闭或改动。

### 统一 Node 入口

```sh
npm run doctor
npm run bootstrap
npm run package -- --arch arm64
```

旧命令 `pack:mac`、`dist:mac`、`dist:mac:zip`、`dist:win:x64`、`dist:win:arm64` 保留，但统一使用新流程和新输出目录。

Surface 已有可用环境时，原命令不必更换：

```powershell
node .\scripts\project-tools.mjs doctor --platform win --arch arm64
node .\scripts\project-tools.mjs pack --platform win --arch arm64 --skip-install 2>&1 | Tee-Object -FilePath .\pack-surface.log
```

请在包含 `package.json` 和 `scripts` 的实际项目根目录执行。若外层还有同名 `Image-New` 文件夹，先进入内层；工具会打印识别出的项目绝对路径。

## 3. 依赖检查与安装

- 根目录和 `web/` 各自有 lockfile，安装使用 `npm ci`。
- `npm run install:desktop` / `npm run install:web` 在安装验证成功后，在对应 `node_modules/` 写入本机安装记录。
- 记录包含 package.json、lockfile、操作系统、Node 架构、Node 主版本的指纹；这些变化会要求重新安装。旧安装没有记录，第一次 bootstrap 会重新安装。
- 还会检查直接依赖是否与 lockfile 一致、npm 依赖状态、Electron 实际运行版本/架构、Vite 能否执行。
- Electron 二进制通过显式安装器下载；doctor 不通过可能触发自动下载的 Electron 模块入口检查文件。
- `--skip-project-install`（Windows `-SkipProjectInstall`）仅跳过 bootstrap 的项目依赖安装，不宣称构建就绪。
- `--skip-install`（Windows `-SkipInstall`）跳过 pack 的自动安装，**不跳过依赖检查或测试**；缺少依赖则失败。
- 无论源码还是 node_modules，损坏的任意文件不可能仅靠指纹完全识别；构建前的可执行验证、回归测试和实际构建作为后续检查。

安装需要联网访问 lockfile 中的 npm tarball 地址，以及 Electron 下载镜像。现有主项目 lockfile 保留原依赖来源和完整性校验；企业代理、防火墙和镜像访问需按实际环境配置，脚本不会修改用户的全局 npm 配置。可通过 `ELECTRON_MIRROR` 覆盖依赖安装时的 Electron 下载来源；打包器本身的下载配置见 package.json 中的 `build.electronDownload`。

### 打包时 Electron 下载失败

`doctor` 通过表示本机构建前置条件满足，**不表示所有远程打包资源都能连接**。如果测试和 Vite 构建已通过，而 electron-builder 显示 `ENETUNREACH` / `ETIMEDOUT`，应检查它当时下载的资源与网络，而不是删除源码或跳过测试。

pack 现在优先查找本机 Electron 下载缓存（标准平台缓存及可选 `electron_config_cache`），并用已安装、与 lockfile 版本一致的 Electron npm 包内 `checksums.json` 验证 SHA-256。只有版本、系统、目标架构和校验值全部匹配的 ZIP 才会传给 electron-builder 的 `electronDist`，避免同一包已经下载后仍再次联网取包/校验文件。

- ARM 与 x64 分开匹配；不会拿主机 ARM 包冒充 x64 包。
- 缓存损坏或缺少对应校验值时不使用，不删除缓存、不关闭 TLS/完整性检查，继续标准下载流程。
- 这不是“完全离线打包”承诺：其他 electron-builder 工具、首次安装依赖、未缓存架构仍可能需要联网。
- 不更改系统 DNS、VPN、代理或全局 npm 配置。企业环境请使用批准的网络/代理配置。

已有依赖时，在项目根目录重新打包：

```sh
node scripts/project-tools.mjs pack --platform mac --arch arm64 --skip-install
```

如果只是需要应用及 ZIP、不需要 DMG，可显式添加 `--targets dir,zip`；这是更改交付格式，不代表 DMG 构建已成功。默认仍构建并验证 `.app + ZIP + DMG`，任一失败都不会宣布整次成功。

### 慢机器与超时诊断

依赖树、npm 版本、Electron、Vite 等每项可执行检查默认上限 **180 秒**（此前依赖树为 30 秒）。检查打印当前阶段和实际耗时，不显示虚假进度。安装、下载、测试、打包不受该检查时限控制。

```powershell
# 仅当前 PowerShell 会话；范围 1000–600000 毫秒
$env:IMAGE_NEW_CHECK_TIMEOUT_MS = "300000"
node .\scripts\project-tools.mjs doctor --platform win --arch arm64
```

```sh
IMAGE_NEW_CHECK_TIMEOUT_MS=300000 bash scripts/doctor-mac.sh --arch arm64
```

优先用所选 Node 直接执行 npm 的 CLI 文件，减少 `cmd.exe` / `npm.ps1` 启动环节。超时与依赖缺失分开报告，超时不会在当次流程中触发自动 `npm ci`。先提高时限并重跑 doctor，不要直接删除依赖。若超时发生在首次安装的末尾，安装记录尚未验证完成，doctor 仍会报告未就绪；调整时限后需再运行 bootstrap 完成安装与验证。

PowerShell 将 npm 的标准错误流（例如 deprecated 警告）显示为红色，不等于安装失败。以工具退出码和最后的 `[ready]` / 错误信息判断；不要隐藏真实错误。

## 4. 输出目录、失败与清理

```text
release/builds/
  mac-arm64/<版本>-<时间>-<随机标识>/
  mac-x64/<版本>-<时间>-<随机标识>/
  win-arm64/<版本>-<时间>-<随机标识>/
  win-x64/<版本>-<时间>-<随机标识>/
```

- 每次使用新目录，不在旧产物中搜索“最新文件”。原有 `release/*-update/` 等目录不迁移、不覆盖。
- 先检查环境、运行回归测试，再构建前端一次，最后由一次 electron-builder 调用生成全部指定格式。
- 默认 macOS 生成 `.app` / ZIP / DMG；Windows 生成 NSIS 安装包和 unpacked 应用。
- 校验当次安装包存在且非空、macOS DMG 校验、Mac 可执行架构、Windows 应用 PE 架构。
- `build-run.json` 记录目标、版本、请求格式、开始/结束时间、完成/失败状态及成功产物的文件大小和 SHA-256。不是签名证书，也不证明目标设备运行正常。
- 任一步失败返回非零状态。部分产物保留用于排查，记录为 `failed`；不宣称可交付。即使是 DMG detach 错误，也不会静默改成成功。
- `--clean-release` / `-CleanRelease` **只清理当前目标目录内有本工具标记的旧构建目录**，不会删除其他架构、历史安装包或未标记目录。这个选项仍是永久删除，请仅在不需要这些旧构建时使用。
- 拒绝以符号链接/junction 作为受管理输出目录。
- `.local/project-build.lock` 防止本工具同时修改共享的 node_modules / web/dist。若进程异常退出，先确认没有 bootstrap / pack 正在运行，再手动删除此锁；不要在构建期间另外执行原始 `npm ci` / Vite 构建。

## 5. 品牌资源

已有提交的资源齐全时，不要求安装 Python。

检查包括 ICO、SVG、favicon、全部 PNG 尺寸，macOS 还要求 ICNS；空文件视为缺失。资源损坏或缺失时，优先从版本控制恢复。确需重新生成时，可以在项目独立虚拟环境安装 Pillow，而不是向全局 Python 自动执行 pip：

```sh
# macOS
python3 -m venv .venv-brand
source .venv-brand/bin/activate
python -m pip install Pillow
npm run generate:brand
```

```powershell
# Windows：激活可能受 PowerShell 执行策略影响，也可手动把虚拟环境 Scripts 目录加到本次 PATH
py -3 -m venv .venv-brand
.\.venv-brand\Scripts\Activate.ps1
python -m pip install Pillow
npm run generate:brand
```

macOS 的 ICNS 生成还使用系统 `iconutil`。Windows 不要求生成 ICNS。

## 6. 测试代码不是运行时核心代码

| 目录 | 用途 |
| --- | --- |
| `desktop/`、`web/src/`、`web/shared/` | 应用运行代码 |
| `scripts/`、`scripts/lib/` | 环境准备、开发启动、构建工具 |
| `tests/*.test.mjs` | 自动化回归测试，包括构建工具测试 |
| `tests/e2e/` | 真实界面交互验证、共享操作助手、独立测试依赖 |

`.mjs` 是 JavaScript 模块的文件格式，不代表业务核心代码。`scripts/`、`tests/` 不在应用打包资源清单内，不应为了发布应用把测试代码删掉。

```sh
npm test               # 不启动界面、不调用云端
npm run check          # 语法检查 + 回归测试 + 前端构建
npm run setup:e2e      # 可选：安装 tests/e2e 的锁定依赖和 Chromium（需要下载）
npm run build:web
npm run verify:e2e     # 按顺序执行七套界面验收
# 也可分别运行：verify:workflow / verify:projects / verify:connections / verify:chrome / verify:delivery / verify:files / verify:prompt
```

E2E 默认使用项目中安装的 Electron 及 Playwright 管理的 Chromium，不依赖 Homebrew 全局包或 Edge 的固定路径。需要有桌面会话；不是无界面的单元测试。验证使用临时 userData、合成素材和模拟 API，不使用正式项目或 API Key。输出截图在 `output/verification/`；临时数据路径打印在测试结果中，保留用于排查。

可选覆盖：
- `IMAGE_NEW_EXECUTABLE`：已打包应用的**可执行文件绝对路径**。macOS 需指向 `.app/Contents/MacOS/Image New Studio`，不是 `.app` 目录。
- `PLAYWRIGHT_MODULE`：自备 Playwright 模块文件的绝对路径或 file URL。
- `PLAYWRIGHT_BROWSER`：自备 Chromium 系浏览器的可执行文件绝对路径。

测试依赖有独立 `tests/e2e/package-lock.json`，普通 bootstrap/pack 不会自动安装它们。更换 Playwright 版本后应重新运行 setup:e2e。

## 7. CI 与验收边界

CI 配置在 macOS / Windows 上分别为 x64、arm64 构建独立产物，沿用同一 pack 检查流程。CI 的目标矩阵是配置，只有实际运行成功才算通过；跨架构产物还需要对应设备验收。UI 验证可在手动触发 CI 时选择启用，使用构建主机架构的源码 Electron，不代表另一架构已经运行验收。

macOS 继续使用本地 ad-hoc 签名，未配置公证；Windows 尚未配置正式签名。本工具更新不会自动安装或替换用户正在使用的 Image New Studio。

## 2.0 候选版与正式发行

运行 `npm run check`，安装 tests/e2e 依赖后运行 `npm run verify:editions`、`npm run verify:endpoints`、`npm run verify:native`（原生合成引擎需 POSIX）。测试使用隔离配置；不代表上游真实模型、签名或生产验收。测试打包候选版时把 `IMAGE_STUDIO_EXECUTABLE` 指向可执行文件，`verify:editions` 将验证无公钥成品不信任运行时测试公钥。macOS 本地 `node scripts/project-tools.mjs pack --platform mac --arch arm64 --targets dir,zip,dmg`。图标已提交；手动重绘 `npm run generate:brand -- --force` 需 Python 3 + Pillow，macOS 使用 sips / iconutil，其他平台需 CairoSVG。发布前在 Mac 上重绘并核对 ICNS。

`STUDIO_LICENSE_PUBLIC_KEY` 是签发方 **Ed25519 SPKI PEM 公钥**，打包时写入构建元数据；签名私钥不进客户端。未配置时只有 Local Free。构建候选包不会自动发布。正式 `BUILD_GIT_TAG=vX.Y.Z` 或 `STUDIO_DISTRIBUTION=stable` 开启发行门禁。由受控签名主机预配 Apple Developer ID、`STUDIO_MAC_IDENTITY`（非 `-`）、公证环境或 Windows 受信任签名，缺少时构建必须失败；不要将签名材料提交仓库。正式 Mac 需通过 codesign、stapler 和 spctl；Windows 应用和安装器需通过 Authenticode。仓库的通用托管 runner 未自带商业证书。发布工作流默认创建草稿，拒绝覆盖既有发布。正式交付前另需在各系统真机核验安装、旧版升级、原项目打开与导出、有效授权与过期、备份恢复和卸载保留数据。
