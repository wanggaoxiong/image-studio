# Image Studio · SaaS 域名切换

域名由部署方配置，不写入前端、桌面包或用户授权。以下仅适用于 SaaS，不是修改桌面模型 Endpoint 的方法。预发和生产请使用独立的密钥、数据卷、部署目录与外部回调。不要让两个实例写入同一个数据库。

## 预发配置

本项目预发使用 [listingworker 配置片段](listingworker.env.example)，只分配 `studio-beta.listingworker.com`、`studio-ops-beta.listingworker.com` 和 `studio-share-beta.listingworker.com`，不改根站或 `admin`。桌面在线激活可在构建时指定 `STUDIO_ACTIVATION_ORIGIN=https://studio-beta.listingworker.com`，预发未上线前不要分发指向该地址的客户包。

在目标环境的 Compose `.env` 中**替换**同名行，保留原有的其他配置和密钥。先将 `example.com` 改为自己控制的域名。以下使用 Compose 变量展开；直接运行 Node 或使用托管容器时，请给三个 `*_HOST` 分别填入展开后的完整主机名。

```dotenv
STUDIO_MODE=saas
STUDIO_STRICT_DEPLOY=1
STUDIO_BASE_DOMAIN=example.com
APP_PUBLIC_HOST=studio-beta.${STUDIO_BASE_DOMAIN}
OPS_ADMIN_HOST=studio-ops-beta.${STUDIO_BASE_DOMAIN}
SHARE_PUBLIC_HOST=studio-share-beta.${STUDIO_BASE_DOMAIN}
```

只变更父域名时改 `STUDIO_BASE_DOMAIN` 即可。正式品牌可另用以下三行替换预发主机名；也可分别指定完整域名。服务端自动允许这三个 Host，不需要通配符。检查 `ALLOWED_HOSTS`、`ALLOWED_ORIGINS` 中是否残留旧项目或旧域名；同源部署无需额外跨域配置。

```dotenv
APP_PUBLIC_HOST=app.${STUDIO_BASE_DOMAIN}
OPS_ADMIN_HOST=ops.${STUDIO_BASE_DOMAIN}
SHARE_PUBLIC_HOST=share.${STUDIO_BASE_DOMAIN}
```

## 启用与验证

1. 在 DNS 控制台确认候选记录、通配符和现有代理规则不会冲突。不修改根站、其他业务记录或其管理入口。检查同一父域下其他应用是否使用父域 Cookie，无法隔离时请改用独立域名。提前配置 HTTPS 和代理，保留原始 Host、正确传递 HTTPS 协议。管理域名额外启用身份访问策略和多因素认证。
2. 三个主机名路由到同一 Image Studio 服务。工作台使用 `/`，平台运营后台使用管理域的 `/ops/`，客户审稿使用分享域的 `/s/…`。管理员应先在受控网络初始化，验证完成前不要开放公众注册。Cloudflare 部署另见 [Tunnel 配置](cloudflare-setup.md)。
3. 先执行 `docker compose config --quiet`，确认预发环境与生产完全隔离。首次部署须先准备独立密钥和持久化目录，不能仅靠本片段启动。**已有支持三域名的实例**在维护窗口运行 `docker compose up -d --no-deps --force-recreate image-studio` 以加载配置，不执行 `down -v`。使用 Cloudflare 叠加配置时，所有命令均带 `-f docker-compose.yml -f deploy/docker-compose.cloudflare.yml`。
4. 执行 `docker compose exec image-studio node deploy/check-saas.mjs` 检查配置。另行核验 DNS、证书、登录、后台权限、生成的审稿链接与支付/SSO 回调。验证工作台和分享域均不能打开 `/ops/`。配置检查本身不验证公共网络。

## 切换正式品牌

保留旧域名和证书以支持回退。先更新外部登录回调、支付通知、邮件模板及下载入口，再切流。预期用户需重新登录。旧分享链接仅对仍有效且由同一业务数据提供的 `/s/…` 保留兼容；不得把预发客户链接直接导入生产。管理入口和支付回调不要整站重定向。确认历史链接到期、旧客户端迁移完成后再下线旧域名。

当前这三个参数只管理 SaaS 入口；桌面版离线授权、GitHub 更新源和模型服务地址不随之变化。在线激活地址独立固定在客户端，换域名后需重新构建，重新发码绑定。
