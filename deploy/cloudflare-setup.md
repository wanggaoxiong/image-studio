# Cloudflare 零暴露部署、多二级域名分流与多 VM 弹性扩缩指南

本指南用于在 **1 台 Ubuntu VM** 上快速跑通测试/生产环境，并在业务增长后 **零改代码扩展到多台 Ubuntu VM 负载均衡**。

---

## 一、扁平二级域名规划（避开三级域名免费证书报错）

Cloudflare 免费 Universal SSL 默认覆盖 `yourdomain.com` 与 `*.yourdomain.com`（二级域名），**不覆盖三级子域**（如 `a.b.yourdomain.com`）。请统一采用连字符二级域名：

| 用途 | 测试预发（Staging） | 正式生产（Production） | Cloudflare Tunnel 目标服务 |
| :--- | :--- | :--- | :--- |
| **主创作工作台** | `stg-app.yourdomain.com` | `app.yourdomain.com` | `http://image-studio:8798` |
| **公开审稿/改稿短链（断连坐）** | `stg-s.yourdomain.com` | `s.yourdomain.com` | `http://image-studio:8798` |
| **平台超管控制台（`/ops`）** | `stg-ops.yourdomain.com` | `ops.yourdomain.com` | `http://image-studio:8798`（外挂 Cloudflare Access MFA） |

---

## 二、Cloudflare 控制台 3 分钟配置核对单

1. **Zero Trust -> Networks -> Tunnels**：
   - 新建 `Cloudflared` 隧道，复制 `CLOUDFLARE_TUNNEL_TOKEN` 填入 Ubuntu `.env`；
   - 添加上方 3 条 Public Hostname，全部指向 `http://image-studio:8798`。
2. **Zero Trust -> Access -> Applications（保护超管台）**：
   - 为 `ops.yourdomain.com`（及 `stg-ops.*`）添加 Self-hosted 应用策略：仅允许您的管理员邮箱或 GitHub 账号通过，边缘直接拦截一切未授权扫描。
3. **Caching -> Cache Rules（防登录态串号）**：
   - 新建规则：当 URI Path 以 `/api/`、`/s/`、`/invite/`、`/first-login/`、`/ops` 开头时 -> **Bypass Cache**；
   - 仅缓存 `/assets/*` 带指纹静态资源。
4. **R2 Object Storage（可选强烈推荐 · $0 出网流量费）**：
   - 创建桶（如 `image-studio-prod`），获取 S3 API 凭证填入 `.env` 的 `R2_ENDPOINT`、`R2_BUCKET`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`。

---

## 三、Ubuntu VM 一键启动命令

在 `.env` 中配置：
```bash
STUDIO_MODE=saas
ALLOWED_HOSTS=app.yourdomain.com,s.yourdomain.com,ops.yourdomain.com
APP_PUBLIC_HOST=app.yourdomain.com
SHARE_PUBLIC_HOST=s.yourdomain.com
OPS_ADMIN_HOST=ops.yourdomain.com
CLOUDFLARE_TUNNEL_TOKEN=您的隧道Token
# 测试环境如需自动跟进最新 GitHub Release 并带自愈回滚，设 GUARDIAN_AUTO_POLL_RELEASE=1；正式环境保持 0 由 /ops 手动点升级
GUARDIAN_AUTO_POLL_RELEASE=0
```

启动零公网端口暴露全栈：
```bash
bash deploy/ubuntu-install.sh --cloudflare
```

---

## 四、未来扩缩至多台 Ubuntu VM 负载均衡步骤

1. 确保已配置共享 `R2_*` 对象存储，并将 `DATABASE_URL` 指向托管 PostgreSQL；
2. 在新开的第 2..N 台 Ubuntu VM 上拉取同一镜像，填入**同一份 `.env`（含同一个 `CLOUDFLARE_TUNNEL_TOKEN`）** 启动；
3. Cloudflare 边缘将自动在多台健康 VM 的 `cloudflared` 副本间分发流量；如需按地区/健康探针精细切流，开启 Cloudflare Load Balancer 指向 `/api/health` 即可。
