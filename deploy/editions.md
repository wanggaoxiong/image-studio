# 交付与运维指南

版本号统一来自 package.json。仓库中无业务数据、签发私钥、模型权重或第三方引擎。运行 `npm run check` 后，`npm run bundle:source` 输出可编译源码，`npm run bundle:server` 输出附带 Web 静态资源的 Node 24 服务包。默认目标已存在则拒绝覆盖。解压后运行 `node scripts/verify-source.mjs` 核对清单；发行人身份另行验证。正式上线前应在预发环境演练迁移、恢复和模型调用。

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

桌面基础功能默认不限制。可选 `STUDIO_REQUIRE_PRO_BATCH=1` 仅控制桌面 BYOM 多张请求。配置 `STUDIO_LICENSE_PUBLIC_KEY` 为受信任的 Ed25519 PEM 公钥，在数据目录放 `studio-license.json`，包含 `payload`（JSON 文本，字段 product=image-studio、subject、edition=pro 或 enterprise、expiresAt=ISO 时间或 null 代表永久）及 `signature`（发行方对 payload 原始 UTF-8 字节签名后的 Base64）。签发系统、可信时间及公钥分发由发行方负责，不在客户端持有私钥。无效或过期不影响单张生成和项目导出。
