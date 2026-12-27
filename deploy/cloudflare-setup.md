# Listingworker · Ubuntu 测试环境（不占用已有站点）

## 1. 你在 Cloudflare 控制台完成

先核对 DNS 记录与现有通配规则，**不要改根域或 `admin.listingworker.com`**。先在 Access 创建覆盖整个 `studio-ops-beta.listingworker.com` 的自托管应用（包括 `/api/*`），只允许指定管理员，通过身份提供商执行 MFA。不要只保护 `/ops/` 静态页面。随后创建一个独立的远程管理 Tunnel，在同一隧道配置三条 Public Hostname，保留原始 Host，不覆盖为容器名：

| 用途 | Host | Service（Docker 内网） |
|---|---|---|
| 管理后台，访问 `/ops/` | `studio-ops-beta.listingworker.com` | `http://image-studio:8798` |
| 工作台、API、桌面激活 | `studio-beta.listingworker.com` | `http://image-studio:8798` |
| 客户分享 `/s/…` | `studio-share-beta.listingworker.com` | `http://image-studio:8798` |

建议先只配管理域，验证 Access 并建立首个管理员，再开放另两条。三域测试期全部绕过缓存，保持 HTTPS；不要让工作台 `/api/activation` 跳到交互式 Access 登录页。此方案使用 Docker 中的 cloudflared，不要再运行控制台给出的宿主机安装命令，也不要用 localhost 作容器间回源地址。无需开放公网 8798。受限网络需允许 DNS、拉取镜像、构建依赖及连接 Cloudflare Tunnel 的出站流量。不要在聊天、GitHub、截图或 shell 历史中提供 Token。

## 2. 在独立 Ubuntu 测试机预备（无 Token）

使用完整源码、Ubuntu amd64/arm64、Python 3、OpenSSL、可访问本机 Docker Engine 的账户及支持 `!reset`、`--wait` 的 Compose 插件。不要与其他 Image Studio 共用容器名、卷或已有生产目录。以下从仓库根目录用 Bash 执行：

```bash
bash deploy/prepare-cloudflared.sh --check
bash deploy/prepare-cloudflared.sh --prepare
```

`--check` 只校验示例拓扑。`--prepare` 首次拉取官方镜像，记录内容摘要，断网运行 `version`；生成独立 `.env.staging`（0600），含两个随机密钥和空的隧道、支付配置。再次执行复用摘要，不覆盖文件。不会创建隧道、启动服务、开放端口、安装系统服务或修改防火墙。备份主密钥到安全位置。GitHub 的 Ubuntu Staging Check 在临时 runner 重复此流程并预检应用，**不等于你的 VM 已部署**。

## 3. 准备好后由你手动上线

在测试机用编辑器打开 `.env.staging`，填 `CLOUDFLARE_TUNNEL_TOKEN`（只填 token）；支付回调保持空白。按需要配置独立的验证码投递服务、模型、授权公钥及备份。使用新终端，避免导出的旧环境变量覆盖文件。不要把 `docker compose config` 完整输出发给他人。

```bash
studio=(docker compose -p image-studio-beta --env-file .env.staging -f docker-compose.yml -f deploy/docker-compose.cloudflare.yml)
"${studio[@]}" config --quiet
"${studio[@]}" up -d --no-deps --build --wait --wait-timeout 90 image-studio
"${studio[@]}" exec -T image-studio node deploy/check-saas.mjs
docker port image-studio  # 应无输出
# 仅在以上检查通过且 Access 策略已启用时执行下一行
"${studio[@]}" up -d --no-deps cloudflared
"${studio[@]}" ps
```

只启动应用与连接器；不启动 Docker socket 代理或 Guardian，后台自动升级不可用。不要混用全栈的 `ubuntu-install.sh --cloudflare`。先在控制台确认 Tunnel 健康，无痕窗口验证管理域要求身份认证，授权用户再访问 `/ops/` 初始化。确认工作台与分享域访问 `/ops/` 返回 404，分享域不提供工作台会话。实测登录、分享和授权前不要发客户包。断开入口用 `"${studio[@]}" stop cloudflared`，不要删除数据卷。换域见 [域名切换](domains.md)，备份见 [运维手册](operations.md)。
