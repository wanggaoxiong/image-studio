# 交付与运维指南

版本号统一来自 package.json。仓库中无业务数据、签发私钥、模型权重或第三方引擎。运行 `npm run check` 后，`npm run bundle:source` 输出可编译源码，`npm run bundle:server` 输出附带 Web 静态资源的 Node 24 服务包。默认目标已存在则拒绝覆盖。解压后运行 `node scripts/verify-source.mjs` 核对清单；发行人身份另行验证。正式上线前应在预发环境演练迁移、恢复和模型调用。

**2.1.0**：新增在线席位、桌面订单与支付后续期。优先阅读 [2.1 验收与上线交接](validation-2.1.md)，下文保留旧版签发与迁移说明。

## RC3 验收与发布边界

**本机验收**：安装依赖、构建前端并准备 `tests/e2e` 后，执行 `npm run verify:commercial`。验证 Free → 取消 → Pro → 无效文件不覆盖 → Enterprise → 重启，及独立后台首次初始化、套餐变更与工作台权限。使用临时目录、合成订单和自动化文件选择，不访问真实项目。

**可安装的授权验收版**：在无正式签发配置的预发布源码中运行 `node scripts/pack-license-preview.mjs`。产生独立应用 `Image Studio Preview` 及本次构建配套的 `preview-licenses`，签名材料仅在内存生成。数据目录名 `image-studio-license-preview`，不读取标准应用的项目。依次从「系统 → 版本与授权」选择 `pro.json`、`renew.json`、`enterprise.json`。到期时间分别为构建时起 14、28、28 天，续期替换而非累加。仅适用于该次验收包。下一次构建使用另一把公钥，重新导入新样例。它不替代 Apple 公证、Windows 签名或发行方授权。验收包仍可连接外部模型，请勿输入生产密钥。

**离线签发**：只在受控签发主机操作。先核对发行公钥与用于打包的 `STUDIO_LICENSE_PUBLIC_KEY` 一致。签名文件、订单 JSON、归档目录均放在仓库外；不得把私钥或客户订单交给客户端、Web 服务或构建任务。使用专用 Ed25519 签名文件（本机仅所有者可读）、SPKI PEM 公钥、受限的持久化订单归档目录。订单例：`{"orderId":"ORDER-1001","subject":"customer-001","edition":"pro","expiresAt":"2027-12-31T16:00:00Z"}`。有效档位为 `pro` 和 `enterprise`；永久授权须显式使用 `null`。客户编号不要用个人信息。

```sh
node scripts/issue-license.mjs /issuer/private.pem /issuer/public.pem /orders/approved.json /issuer/archive
```

只有签发后回验成功才输出 `license-订单号.json`。同一归档目录同订单号拒绝覆盖；续期使用新订单号，填入**绝对截止时间**。仅交付签发后的 JSON，首次导入和替换前均需确认。离线签名不等于设备绑定、强制联网撤销或可信时间，不负责判断付款是否成功。请备份发行密钥和订单档案，升级需沿用原公钥。

**独立运营前端**：`npm run build:ops` 仅构建 `web/ops-dist`，`npm run build:web` 同时构建 `web/dist` 和 `web/ops-dist`。`npm run bundle:server -- output/runtime` 的服务 ZIP 已带两者；额外的 `Image-Studio-ops-*.zip` 是独立静态前端，不含工作台和数据库。默认由同一 SaaS 进程托管 `/ops/`，也可解压到单独静态站根目录，保留 `ops/` 子目录，将 `/` 重定向到 `/ops/`，并将同源 `/api/` 反代到同一 SaaS 服务，保持管理域名。静态资源目录可通过 `OPS_STATIC_DIR` 单独挂载，指向包含 `index.html` 的目录。设置 `OPS_ADMIN_HOST` 后使用该域名登录；非运营账号无权访问后台接口。不要启动第二个写同一数据库的 Node 实例。工作台不再加载运营组件，打开后台使用新标签，不中断编辑。

**预发检查**：在服务运行环境中执行 `node deploy/check-saas.mjs`。检查严格 SaaS 模式、三个独立域名、持久卷权限、配置路径、工作台与管理前端资源、构建版本等，不写库、不联网。不通过返回非零；通过也不代表证书、DNS、备份、支付或模型调用已经验证。容器运行时可用 `docker compose exec image-studio node deploy/check-saas.mjs`。另按 operations.md 执行上线演练。

## 2.0 候选版升级前必读

| 形态 | 商业产品 | 当前管理边界 |
|---|---|---|
| Desktop | Local Free | 单张、个人外观、项目导出与备份、BYOK、Images / ComfyUI、服务与诊断 |
| Desktop | Local Pro | 有效本机签名授权增加批量、多模型对比和原生引擎；不含白标 |
| SaaS | Cloud Pro | seed 为体验空间，Pro / Team 为云端档位；多人空间按成员角色管理，非管理员仅查个人使用记录 |
| SaaS / Private | Enterprise | SaaS 企业空间按白标开关和角色控制，企业 SSO 需企业档位；Private 是独立的受信任部署，所有者管理品牌与服务、管理员管理普通成员。签发 enterprise 本机许可可定制本地工作台 |

平台运营不是客户套餐。仅 SaaS 平台运营身份可用 `/ops` 与平台定价、构建脚本。私有化使用已有 `STUDIO_MODE=web` 部署合同模式，不代表已实现私有化订阅验签。Web 和桌面不同时连接同一个项目库。未实现自动桌面云同步、商业支付签发、租户专属原生安装包。

**升级影响**：先离线备份，并在副本验证原版项目与原授权；没有有效授权，原生推理和新批量请求暂停，不删除本机权重、原项目、授权和品牌。原生模型若仍选中，可在服务中心停用，不回退到付费服务。旧桌面授权需在打包时固定原验证公钥；缺公钥的包不能激活。既有非企业白标配置可保留展示但不再授予编辑权限，套餐迁移前核对合同。非企业 SSO 在本版不再接受登录，先确认备用管理员可登录并完成企业档位迁移。仅在隔离环境演练，未验收前不要升级生产。回退需停止服务，使用升级前同版本备份和原验证配置，不覆盖新数据。

## 桌面

使用源码或桌面安装包。桌面版不要求平台账号。系统菜单 → 服务管理中心可查看版本、队列、异常预留与磁盘，暂停/恢复接单。暂停不影响已接单的任务，进程重启后恢复接单。普通退出最多等 30 秒，超时后下次启动核对账单；不要把响应丢失视作未调用。外部引擎永远不由 Studio 关闭。检查桌面更新为用户确认后打开官方发布页，不自动执行新二进制。

纯本地开关在完全退出后生效，也可在启动前设置 `STUDIO_OFFLINE=1`。不启用远端对象存储、外部模型、GitHub 检查或外部链接。选择本机 Images 服务（需 `/v1/models` 与 `/v1/images/generations`，返回 Base64 PNG，无密钥）或 ComfyUI（固定 SD/SDXL 标准节点、safetensors），检测后启用。只支持文生图，无编辑、跨模型对比和云端回退。停止时不对外部服务发全局中断；外部进程自身的数据流须单独管理。切回普通连接需先停用自有推理。

在菜单中备份**已保存**项目，或退出桌面后执行：

```sh
node scripts/desktop-projects.mjs backup /path/to/userData /backup/new-copy
node scripts/desktop-projects.mjs verify /backup/new-copy
node scripts/desktop-projects.mjs restore /backup/new-copy /new/empty-name
```

恢复目标必须不存在。设置 `IMAGE_STUDIO_USER_DATA_DIR` 指向恢复出的新目录启动；重新配置连接。仅迁移项目、历史及模板，不包含登录、授权、账本、模型或引擎。备份不是加密文件，请限制访问。

## 私有化 Web

Node 服务包无需 npm 安装。在独立目录设置 `DATA_DIR` 和 `CONFIG_PATH`（后者放在数据目录下），使用 `STUDIO_MODE=web`、独立持久主密钥、严格部署检查和内网反代，运行 `node desktop/server.mjs`。不要将默认 desktop 模式公开。升级需保留同一主密钥。

离线 Docker 交付：联网构建机用源码构建目标架构镜像，`docker image save -o studio.tar image-studio:VERSION`，离线端核验摘要并 `docker image load -i studio.tar`。单独使用 `deploy/docker-compose.enterprise.yml`；设置 `IMAGE_STUDIO_IMAGE` 为本地镜像名、`STUDIO_DATA_VOLUME` 为可由容器 node 用户写入的独立绝对路径，配置模板中所列主机、来源、主密钥及网关。`docker compose -f deploy/docker-compose.enterprise.yml config --quiet` 后再 `up -d --no-build`。固定网关为运维方指定的 HTTPS `/v1` Images 接口，`STUDIO_ENTERPRISE_TOKEN` 可选，需返回内联 PNG。内网证书须受服务端信任。限制出口到批准的服务；禁用拉取并不代表主机已物理隔离。

每日维护窗口停写、等任务完成并离线备份，至少每月在新目录演练恢复，保留最近一次已验证副本和异地加密副本。参考 operations.md。审计导出仅含最近 500 条服务事件，包含操作者与时间，不是不可篡改总账。运维操作必须在管理域名执行。

## SaaS 与授权

按照 operations.md 部署。数据库 v9 追加订阅订单表；没有新订单的存量空间保持原行为。运营驾驶舱中使用真实唯一订单号开通/续期，重复同一订单不延长；与充值、兑换码、套餐等级分开。宽限期后云端创作只读，仍能读取、导出项目及停止任务，不删除作品。订阅目前由管理员确认，并非自动续扣。

2.0 不再使用 `STUDIO_REQUIRE_PRO_BATCH`。打包之前配置 `STUDIO_LICENSE_PUBLIC_KEY` 为受信任的 Ed25519 PEM 公钥，在服务管理中心导入授权 JSON，或在数据目录放 `studio-license.json`，包含 `payload`（JSON 文本，字段 product=image-studio、subject、edition=pro 或 enterprise、expiresAt=ISO 时间或 null 代表永久）及 `signature`（发行方对 payload 原始 UTF-8 字节签名后的 Base64）。签发系统、可信时间及公钥分发由发行方负责，不在客户端持有私钥。无效或过期不影响单张生成和项目导出。

## 1.8 桌面原生引擎

1. 准备由你信任的 stable-diffusion.cpp `sd-cli`（Windows 为 `sd-cli.exe`）及其依赖。需支持 `--prompt-file`、`--seed`、`--steps`、`-W/-H` 和 `-o`；仅 CPU 模式还需 `--backend cpu`。不附带引擎或模型，不自动下载权重。
2. 在桌面服务中心选择「原生推理」，检测硬件，选择引擎并对照发行方摘要确认。系统检测到 GPU 不代表引擎编译时已启用该后端。默认由引擎选择设备；可强制 CPU。仅使用有授权的、包含所需组件的 SD 或 SDXL 单文件 `.safetensors`。暂不处理分体权重、LoRA 或任意自定义工作流。
3. 导入会在数据目录 `native-models` 创建校验后的独立副本；检测并选中后启用。引擎及模型在每次推理前校验 SHA-256。文生图按张串行启动，生成结束释放引擎。停止中断当前托管进程，不杀其他程序。先停用再移除副本；不会删除原始权重。模型图片与提示词可能保存在项目、日志或引擎输出中。
4. 健康检查应包括真实文生图、取消、并发排队、断网和可用内存验证。`npm run verify:native` 是 macOS/Linux 隔离 Electron 验收，使用合成权重和测试进程，不证明真实模型、GPU 或画质已验证。运行前安装桌面、Web 与 tests/e2e 依赖并构建前端。

桌面服务异常退出后会尝试在原端口恢复一次，60 秒内重复异常则暂停恢复并提示。已提交任务不会在重启后自动重复生成；可在系统菜单中查看本机任务。
