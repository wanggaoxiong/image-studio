# Image Studio — 最小可编译源码包

这不是已安装应用，也不是离线依赖包。请**先完整解压**，进入里面唯一的 `Image-Studio` 文件夹，再执行命令，不要在 ZIP 中直接运行。

**建议先双击同目录的 `START_HERE.html`，按设备选择命令。** 这份 ZIP 已包含本次源码快照，和 GitHub 默认分支不一定相同，不要再克隆或覆盖它。首次构建需要联网下载依赖，但不需要模型密钥或 GitHub 账号。

推荐在全新、可写的目录中解压。Windows 可在文件夹地址栏输入 `powershell` 并回车；Mac 可在「终端」输入 `cd ` 后拖入 `Image-Studio` 文件夹并回车。看到 `package.json`、`desktop`、`web` 和 `scripts` 才是正确位置。

如收到 `.sha256`，先在 ZIP 所在目录比对摘要：macOS `shasum -a 256 文件名.zip`，Linux `sha256sum 文件名.zip`，Windows PowerShell `Get-FileHash .\文件名.zip -Algorithm SHA256`。把文件名换成实际名称。确认来源可信后，使用 Node 24 在解压目录运行 `node scripts/verify-source.mjs`；输出 `[ok]` 再继续。如校验失败，先重新获取原包，不要在受损副本中安装依赖。

**想测试 SaaS 与桌面联动？** 安装 Node 24，运行 `npm run install:web`、`npm run preview:ops`，先在 `http://127.0.0.1:8898/ops/` 初始化管理员。再按 [2.1.0 验收指南](deploy/validation-2.1.md) 在另一个终端运行桌面沙箱。正式客户授权、支付与部署需另行配置。

## 四种目标，一条命令完成环境准备、测试与打包

这里 x64 表示 64 位 Intel/AMD，不支持 32 位 x86。Mac 包在 macOS 构建；Windows 包在 Windows 构建。未提供跨操作系统构建。

| 构建电脑 / 目标 | 在项目根目录运行 |
|---|---|
| Apple Silicon Mac / ARM64 | `bash scripts/build-mac.sh --arch arm64` |
| Intel Mac / x64 | `bash scripts/build-mac.sh --arch x64` |
| Windows Intel/AMD / x64 | `.\scripts\build-win.cmd -Arch x64` |
| Windows Surface ARM / ARM64 | `.\scripts\build-win.cmd -Arch arm64` |

入口会依次检查 Node/npm → 安装/验证项目依赖 → 检查 Electron/资源 → 运行回归测试 → 构建前端 → 打包 → 验证本次产物。失败即停、退出码非零，不拿旧产物充当成功。

### 全新电脑还没有 Node/npm

明确授权系统环境安装（可能需要管理员确认、公司网络允许）：

```sh
# Apple Silicon；Intel Mac 把 arm64 改为 x64
bash scripts/build-mac.sh --arch arm64 --install-node --install-homebrew
# 仅查看计划，不下载、不安装、不构建
bash scripts/build-mac.sh --arch arm64 --install-node --install-homebrew --dry-run
```

```powershell
# Surface ARM；普通 Windows 电脑把 arm64 改为 x64
.\scripts\build-win.cmd -Arch arm64 -InstallNode
# 仅查看计划
.\scripts\build-win.cmd -Arch arm64 -InstallNode -DryRun
```

- npm 随所选 Node 发行包一起安装。已有可用 Node/npm 直接复用，不自动升级。
- Node 最低 22.12.0，建议 Node 24；已有旧版本可明确使用 `--upgrade-node` / `-UpgradeNode`。如果由 nvm/fnm/Volta 等管理，请用原管理器升级后重试。
- macOS 使用 Homebrew node@24；Windows 使用 WinGet 的 Node LTS（版本由源决定）。安装 Node 使用物理主机架构，应用打包架构由 `--arch` / `-Arch` 决定。
- 安装后和打包共用同一进程的 PATH，不需要再猜测 Node 路径；后续 Mac 终端的 PATH 按脚本提示设置。
- 没有 WinGet 或组织策略禁止安装时，先通过 IT 批准方式安装 Node/npm，再执行普通构建命令。
- 不永久修改 PowerShell 执行策略，不关闭 TLS/校验，不改变 VPN/代理/全局 npm 配置。企业 Group Policy 优先。

## 产物与安装

仅当日志出现 `[done] Verified artifacts`，且本次目录的 `build-run.json` 为 `complete`，才算该次构建验证成功。

```text
release/builds/mac-arm64/<本次构建>/
release/builds/mac-x64/<本次构建>/
release/builds/win-arm64/<本次构建>/
release/builds/win-x64/<本次构建>/
```

- **Mac 一键入口默认 `.app + ZIP`**：解压 ZIP，退出旧应用后将新 `.app` 放入“应用程序”（首次启动请遵循系统与组织安全策略）。用户项目、连接位于独立用户数据目录，不在应用包中。
- 如需 DMG，显式执行 `bash scripts/build-mac.sh --arch arm64 --targets dir,zip,dmg`，Intel Mac 改用 `x64`。仅在当前电脑运行可把目标改为 `--targets dir`，省去压缩包和镜像。
- **Windows 默认 NSIS `.exe` 安装器**：运行本次目录中匹配架构的安装器，按照向导安装。构建脚本不会自动运行安装器或覆盖已有应用。
- 尚未配置正式发布签名/公证；Mac 使用 ad-hoc 签名，Windows 无正式签名。不要全局关闭系统安全防护。
- 同系统可指定另一架构打包；编译/包头验证通过不等于目标设备运行通过。请分别在四种目标电脑上启动、导入图片、检查生成/导出/项目恢复。

## Linux / macOS / Windows：只运行 Web，不下载 Electron

在新解压的根目录中逐行执行，遇到错误立即停止。Windows PowerShell 如限制 `npm.ps1`，用 `npm.cmd` 代替 `npm`。

```sh
npm run install:web
npm run build:web
node desktop/server.mjs
```

默认本机模式：访问 `http://127.0.0.1:8798/`；`http://127.0.0.1:8798/api/health?deep=1` 中 `ok`、`dbHealthy` 应为 `true`。按 Ctrl+C 停止。不要直接双击 `web/dist/index.html`。工作台和运营前端分别生成到 `web/dist` 和 `web/ops-dist`；`/ops/` 的使用权属于 SaaS 平台运营账号。本机服务默认数据在 `.local/`，不要随源码发送。

若要在 Linux 主机**从源码构建容器**，安装 Docker 和 Compose 后在根目录执行 `docker compose config --quiet`、`docker compose build image-studio`。不需要传输预制镜像。启动团队版前以 `.env.docker.example` 为模板在目标机配置独立 `.env`，保留本地绑定，为 `IMAGE_STUDIO_MASTER_KEY` 和 `GUARDIAN_SHARED_SECRET` 设置不同的随机长密钥并妥善备份，再运行 `docker compose up -d`、`docker compose ps`。不要在已有部署目录覆盖 `.env` 或直接替换数据卷。生产部署及 SaaS 上线另见 [授权说明](deploy/editions.md) 和 [备份与恢复](deploy/operations.md)。

## 首次使用与再次分享

普通桌面构建默认 Local Free，不包含商业授权。连接模型时填写接收者自己的端点、实际部署名和密钥。测试连接不等于验证具体模型能出图。调用外部模型可能收费。更新现有软件前先退出旧应用并备份项目。

要再次分享，在已安装 Web 依赖的根目录执行 `npm run bundle:source`，把 `output/source-bundles/` 下新生成的 `.zip` 和 `.zip.sha256` 发给对方即可。同一天重复生成可用 `npm run bundle:source -- --out-dir output/share-02` 选择另一目录。不要压缩整个开发目录，也不要把真实配置写入示例文件或源码。

## 为什么压缩包很小

保留：桌面/前端源码、三份 package-lock、品牌图标、跨平台脚本、打包必跑测试、可选 UI 测试源码及少量操作文档。

未包含：所有 node_modules、release、web/dist、.local、.env（仅脱敏示例保留）、用户项目、API Key、.git、Python 虚拟环境、缓存、日志、截图、PPT/PDF/Word 分享文件。

测试源码必须保留，因为构建会执行测试，部分构建测试还引用 E2E 共享模块。UI 测试依赖并未打入压缩包，也不会随正常构建自动安装。已有品牌资源齐全时不需要 Python。

## 可选检查与排错

```sh
# Node 可用后；核对传输完整性，不验证发布者身份
node scripts/verify-source.mjs
# 原有命令仍可用
npm run doctor
npm run bootstrap
npm run package -- --arch arm64 --targets dir,zip
# 可选 UI 测试，需要额外下载 Playwright/Chromium
npm run setup:e2e
npm run verify:e2e
```

Windows 日志示例（避免把命令名和参数连写）：

```powershell
.\scripts\build-win.cmd -Arch arm64 2>&1 | Tee-Object -FilePath .\build-win-arm64.log
$LASTEXITCODE
```

检查过慢可在当前会话设置 `IMAGE_STUDIO_CHECK_TIMEOUT_MS=300000`（兼容 `IMAGE_NEW_CHECK_TIMEOUT_MS`，PowerShell 用 `$env:IMAGE_STUDIO_CHECK_TIMEOUT_MS = "300000"`）。网络失败需检查 npm/Electron/builder 的下载地址与企业网络；已校验缓存会被复用，但本包不承诺离线构建。警告、测试夹具故意打印的失败不等于整次构建失败，请看最终测试汇总和退出码。

`SOURCE_MANIFEST.json` 记录每个源码文件的 SHA-256。自行修改源码后完整性检查不再匹配是正常现象；不要篡改清单掩盖传输损坏。完整指南见 `docs/BUILDING.md`，应用操作见 `docs/WORKFLOW_GUIDE.md`。
