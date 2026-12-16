# Image Studio 1.6.0 · SaaS 上线与恢复

## 上线前

1. 当前仅支持一个 SQLite 写入实例。`DATA_DIR` 挂载持久卷，保留已有主密钥及配置。不要同时启动两个服务指向同一份数据。1.5.2 新增数据库迁移 v8（任务项目索引）；旧记录的项目编号为空。
2. 使用 `.env.docker.example` 准备环境，正式租户明确设置 `STUDIO_MODE=saas`、`STUDIO_STRICT_DEPLOY=1`，禁用测试验证码和演示数据。配置独立的主密钥、Guardian 共享密钥，确认验证码投递与充值回调实际可用。Cloudflare 叠加配置强制开启严格检查并要求三个独立域名。
3. `docker compose config --quiet`；隧道方案另执行 `docker compose -f docker-compose.yml -f deploy/docker-compose.cloudflare.yml config --quiet`。验证配置不等于镜像已经启动。先在隔离预发环境部署，核对 `/api/health?deep=1` 的 `ok`、`dbHealthy` 和预期版本，再验证真实模型、跨设备和回滚。
4. 管理台的版本页显示部署检查；运维页区分 24 小时失败、主动停止、部分交付和计费张数。超过 15 分钟的预留只告警，不自动退款。待核对项先查账单和原任务，不能以重试代替对账。

## 存储和备份

Web 与 SaaS 的新任务先保存有效 PNG，再在一次 SQLite 事务中保存回执指针及结算；旧版内联回执仍可读取。启用 R2 时也保留本地素材，读取时校验内容摘要。外部对象不是账本，Litestream 仅配置核心库时也不能恢复全部图片。不要删除本地缓存或仅凭文件年龄清理对象。

**维护窗口内停止写入**，等待队列与预留归零后停止服务。以下命令使用 Node 24，在有权读取离线数据卷和写入独立备份盘的维护环境中执行，示例路径自行替换，目标父目录须已存在：

```sh
node deploy/studio-backup.mjs backup /srv/studio/data /backup/studio-before-160
node deploy/studio-backup.mjs verify /backup/studio-before-160
node deploy/studio-backup.mjs restore /backup/studio-before-160 /srv/studio/restored-160
```

工具复制核心库、遥测库和项目、分享、任务引用的本地对象，执行 SQLite 检查、SHA-256 校验和恢复后复核。只创建新目录，不覆盖已有库；若有对象仅保存在远端，先恢复至本地，缺件即中止。包含客户数据，须加密、限制访问并异地保管。校验清单不是数字签名。另行保管应用配置、密钥、Guardian 状态卷及镜像版本，不在源码包或上述备份内。未完成副本标记为 `.snapshot-incomplete`，不要使用。

## 升级和回退

- 初次从旧版本升级时，先完成离线备份并一并更新应用、Guardian 与 Compose 配置。基础 Compose 不提供镜像切换权限，需由宿主机维护。启用 Docker API 驱动的单机方案才支持控制台切换。自动跟进默认关闭，建议使用明确版本或不可变镜像。
- Guardian 在切换前检查进行中的写请求、运行或排队任务、未结算预留和两个数据库。检查失败不切换。通过后旧实例短暂停写；若守护进程消失，旧实例的维护锁最多保持 5 分钟。切换期间禁止另行启动部署任务，外部流量保持维护状态直至验收。
- Docker API 驱动保留旧容器，目标通过健康检查后才清理。版本标签 `vX.Y.Z` 还要与运行版本相符。探活失败会尝试恢复原容器并重新探活。`rollback_unverified`、`rollback_failed` 或中断状态不等于恢复成功；自动升级暂停，先核对实际容器、健康、数据卷、待处理账单，再人工处理。不要盲目删除保留容器。
- 镜像回滚不是数据回滚。1.5.x 无法直接读取 1.6.0 的新对象回执；已有新写入时优先前向修复。不得用旧备份覆盖新增交易。离线恢复后，先隔离运行新目录，核对项目定稿、分享图、任务结果、钱包和预留，确认后再切流。保留原卷用于比对。
