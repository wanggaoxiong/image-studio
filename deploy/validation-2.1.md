# Image Studio 2.1.0 · 验收与上线交接

**版本是源码里程碑，不代表已签名或公开发布。** 升级前暂停写入，按 [备份手册](operations.md) 保存数据库与素材、独立保管原密钥。首次启动迁移到 SQLite v11：v10 增加桌面订单，v11 增加设备、激活码、续费协议与回执；不清空项目或原订阅。回退先停写，恢复旧版及其同版本备份到新目录。不得通过降级覆盖新交易。

## 本机验收（Node 24）

1. 源码 ZIP 先完整解压，在 `Image-Studio` 内运行 `node scripts/verify-source.mjs`。Git 工作区可跳过清单校验。首次运行 `npm run install:web`，随后 `npm run preview:ops`。本机沙箱不读取生产环境的支付、模型或签发配置，不响应局域网请求。默认后台 `http://127.0.0.1:8898/ops/`，工作台 `http://127.0.0.1:8898/`。先打开后台设置首位管理员和强密码，**没有默认管理员口令**。退出再启动沿用 `.local/ops-preview/`。Ctrl+C 停止；可用 `STUDIO_PREVIEW_PORT` 改端口，两个终端保持一致。
2. 后台「商业总账」在客户列表将测试空间切换为 Pro 或 Enterprise，再到工作台「系统 → 版本与授权」核对。套餐、服务期限、平台算力互相独立。企业空间管理员不自动获得平台权限；本地独立桌面应用不是 SaaS 超管入口。私有 Web 使用 `STUDIO_MODE=web`，只有私有成员与服务管理。
3. 另开终端，首次运行 `npm run install:desktop`，随后 `npm run preview:desktop`。使用 `.local/desktop-preview/`，与已安装应用数据分开。保持第一个终端运行。新客户端应为 Local Free。后台「桌面授权」创建测试客户与唯一订单，选 Local Pro 或 Enterprise → 在线激活 → 设备席位 → 创建订单。生成一次性码，在桌面「系统 → 版本与授权」输入。刷新后台查询查看设备编号；后台解绑后客户端点「刷新授权」，无离线许可时应回到 Free。此流程不触碰真实客户或付款。
4. 仅 Web 运行包无需安装依赖；解压后用 Node 24，按 [部署说明](editions.md) 配置环境并运行 `node desktop/server.mjs`。独立 ops ZIP 只有前端，需同源代理 `/api/` 至同一套 SaaS 后端。不要让两个进程共写同一数据卷。

## 桌面授权与版本管理

- 离线：按 [签发流程](editions.md) 给后台和桌面配置相同 `STUDIO_LICENSE_PUBLIC_KEY`（Ed25519 SPKI PEM）。后台创建订单、导出订单 JSON、在受控签发机人工复核并签名、上传已签文件、回验通过后下载给客户。私钥不得进入源码、客户端、CI 或 SaaS。续期另建关联订单，截止时间绝对值须晚于原值；留空为永久。关闭订单不会撤回已导出的离线签名。沙箱内没有发行公钥，签名回验用临时测试材料自动验证。
- 在线：在打包前配置 `STUDIO_ACTIVATION_ORIGIN` 为受控 HTTPS 源（无路径及末尾斜杠）。仅源码本机测试支持回环 HTTP。发行包只信任构建配置；未配置时不提供在线激活。每个订单 1–100 个席位，一次一码、15 分钟有效，再生成会替换未兑换的码。设备是一个应用数据目录中的加密凭据，不做硬件指纹。服务端仅存摘要，凭据不在渲染层返回。重启需联网核验，运行时每 2 分钟刷新，最迟 5 分钟失效；纯本地模式不联网。在线续单迁移已有席位。迁域需保留旧域名以便解绑，用新地址重建客户端并重新发码；旧凭据不会发送到新域名。
- 更新：桌面「服务管理中心」与运营后台「版本发布」手动检查 GitHub 发布。Stable 只推荐更高正式版，Beta 也允许 `-beta.N`、`-rc.N`。不把分支构建当成 Release，不自动安装。Guardian 自动检查只接受可比较版本的正式升级，默认 Compose 禁止升级；启用前另验镜像、备份、隔离和回滚。
- GitHub：用与包版本相同、指向已验收提交的 `vX.Y.Z` 标签，Release 工作流默认生成草稿，手动触发也锁定本次 SHA；分支 push 本身不建 Release。配置受保护的 `release-signing` 环境和审批，变量 `STUDIO_LICENSE_PUBLIC_KEY`、`STUDIO_MAC_IDENTITY`、可选 `STUDIO_ACTIVATION_ORIGIN`，机密 `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`、`WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD`。正式版必须实际通过 Apple 公证与 Windows 签名检查；本机开发包不能代替。GHCR 是另一个工作流，推标签也可能发布容器，先核对目标环境。

## 支付网关与自动续费

支付渠道负责结账、客户同意、周期扣款和取消。**本项目实现已支付回执自动续期，不是银行卡扣款系统，也不直接接收支付平台的原始事件。** 不配置密钥时禁用。后台「商业总账 → 云端创作订阅」选择空间，先核实客户与网关协议，再登记渠道编号、金额（最小货币单位，USD/CNY）、周期天数，记录返回的协议号。每空间仅允许一个有效协议。测试沙箱仅用于创建/停止协议，使用随机临时密钥，不接收正式交易。

真实网关适配层必须先按渠道要求验真和核对实际到账，再按以下格式转发到工作台域 `POST /api/webhooks/payment`。设独立随机 `PAYMENT_WEBHOOK_SECRET`（至少 32 字符），`X-Payment-Signature: sha256=<hex>` 为原始 UTF-8 请求体的 HMAC-SHA256。不可把密钥交给浏览器。示例值须替换为后台实际记录：

```json
{"type":"subscription.paid","provider":"gateway","agreementId":"协议号","workspaceId":"空间号","cycle":1,"invoiceId":"inv-0001","externalEventId":"evt-0001","amountCents":1000,"currency":"USD"}
```

按周期从 1 连续提交。重投使用同一事件、发票及周期。相同回执只延长一次，金额/渠道不匹配、跳期或冲突不入账；409 先对账，不能换编号盲重试。订阅回执与续期同事务，不增加算力、不修改套餐，不自动签发桌面订单。续期从原到期时间与当前时间较晚者开始，宽限期 7 天。停用时先在支付渠道取消扣款，再在后台停止接收续费；已付期限不变。拒付或退款需人工对账，非自动冲销。

## 上线前

`npm run check` 后执行 `npm run verify:staging`，在回环地址核对 [预发配置](listingworker.env.example) 与三个 Host 的权限边界，不查询 DNS。部署按 [域名说明](domains.md) 操作，并在真实容器中运行 `node deploy/check-saas.mjs`。预发是独立环境，需独立主密钥、Guardian 密钥、访问策略、验证码投递、HTTPS、备份。确认管理入口已限定访问后再初始化平台管理员并开放注册。外部证书、支付沙箱、真实模型和多系统安装验收未通过前不要转正式环境。

## 微信支付 · 周期扣费前期演练（非官方沙箱）

在源码根目录执行 `node --test tests/wechatpay.test.mjs`。`scripts/lib/wechatpay-rehearsal.mjs` 使用内部事件模型和内存订单，在临时 SQLite 复用真实订阅结算逻辑。仅测试人民币分；显式授权后才可准备订单；受理、处理中和结果未知只查原单，不续期；确认失败才允许显式新尝试；到账核对商户、应用、签约号、金额、订单、周期与支付流水，按服务器协议续期。同笔重复回执不重复延期；取消后禁止新申请，在途结果交人工核对。演练不操作线上数据，不读取商户配置，不调用支付网络。后台和回调均拒绝 `wechatpay-test`。

尚不支持真实签约或扣款。后续先确认商户已开通的具体委托扣款产品、签约模板、通知时限与接口版本，再接入用户签约及解约、扣费前通知、持久订单与定时任务、官方验签及主动查单、异常对账和退款。**不要把微信支付通知地址直接指向内部 HMAC 接口**，不能把 API 密钥当作 `PAYMENT_WEBHOOK_SECRET`。回调网关须独立部署、认证并转换渠道回执。未对接时该变量留空；人工开通仍可用。

## 2.1.0 正式发行门槛

- 分支与 main 的 Build Desktop App 产物仅内部验证。macOS 可用 ad-hoc，Windows 可未签名；不能按公证或受信任发行宣传。CI 交叉编译不等于真机验收。
- GitHub 受保护环境 `release-signing`：变量 `STUDIO_LICENSE_PUBLIC_KEY`（仅 Ed25519 公钥）、`STUDIO_MAC_IDENTITY`，需要在线激活时设置 `STUDIO_ACTIVATION_ORIGIN`；密钥 `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`、`WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD`。只在受控环境配置，不上传许可私钥。
- 正式版 macOS 校验 Developer ID 签名、公证票据与系统评估；Windows 校验应用及安装器的 Authenticode。测试机逐项记录 CPU、操作系统、提交号和文件摘要：首次安装、启动、旧版升级保留项目、离线授权、在线激活/解绑、更新检查与卸载。四目标分别验收，不能用云端编译替代。
- 先确认待发布 SHA 和签名材料，在该提交手动运行 Release 工作流并保留 draft，复查制品后再发布。不要为测试分支提前推送正式标签：当前仓库的 `vX.Y.Z` push 也会触发 GHCR 正式镜像渠道。main 自动构建只更新 edge 和带 SHA 的测试镜像。
