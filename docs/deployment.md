# 服务器部署与运维

## 服务器包与 CDN

正式构建将游戏代码、图片、音频、字体、地图数据和客户端运行时发布到不可变 CDN 目录。应用仅保留入口和资源元数据清单；原有相对素材地址按 `cdn-assets-manifest.json` 跳转，不从服务器返回素材正文。不要把客户端素材复制回服务器作为回退。

发布检查还会核对实际二进制摘要及编译嵌入输入，防止素材藏在可执行文件中。没有发布清单的本地开发构建仍可加载本地资源。完整发布流程维护在源码仓库的 `rules/deploy.md`。

CDN 回读在本地进行，GitHub Actions 仅上传不可变资源并构建候选包，以避免跨区域网络问题。main 构建成功后，在本地运行 `python3 -B scripts/cdn_local_ready.py --run <运行编号> --sha <完整提交> --mark-ready`。工具下载同一次构建的资源，回读检查 SHA-256、大小、MIME、CORS 和音频 Range，保存报告并写入绑定该构建的发布状态；tag 发布缺少该状态时会拒绝执行。

## 注册邀请码

首次启动仍配置 `INVITE_CODE`。升级时将现有默认邀请码迁入数据库一次；随后在管理后台「邀请码管理」生成、复制或启停，支持多个码同时使用。环境变量只用于首次初始化，后续修改或移除不会覆盖后台配置。用户管理展示新用户注册时使用的码，历史无记录账号不补填。

邀请码配置和用户来源保存在数据卷并随 SQLite 备份。启用此管理能力的版本存储代次为 22，避免回退到只读取环境变量、忽略停用配置的旧镜像；恢复遵循兼容镜像与原卷保留规则。

## Studio 玩家记录

服务启动时在 `DATA_DIR/wire-board.db` 中创建 `studio_player_data` 表。Compose 将 `board-data` 卷挂到 `/data`。记录按 `game_id`（`ugc_<作品 ID>`）、`user_id` 和 `slot` 区分，随 SQLite 一致性备份保存，无需配置 OSS。

支持玩家云存储的镜像使用存储代次 27。旧镜像不识别房间内的存档格式和修订信息，不能回退后继续写入原卷。发布时同步更新 Studio 模板、规则工具链和平台复验环境，已开局的房间保留原游戏包。

## Caddy HTTPS 反向代理

```caddy
board.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

设置 `PUBLIC_ORIGIN=https://board.example.com`、`COOKIE_SECURE=true`。Caddy 默认支持 WebSocket。域名 DNS 指向服务器，开放 80/443 端口。

## Nginx + Docker + Certbot

服务器需要 Docker Compose v2+、Nginx、Certbot 和 `flock`。以下域名、端口是示例；实际值只写入服务器配置，不写入源码。应用部署目录可使用 `/opt/wire-board`。

1. 将 `compose.yaml`、`scripts/update.sh`（安装为 `update.sh`）、`.env.example` 放入部署目录；复制 `.env.example` 为 `.env` 并设为 `0600`，配置随机邀请码、实际 `PUBLIC_ORIGIN`、`COOKIE_SECURE=true`、`BIND_ADDRESS=127.0.0.1` 和空闲的 `PORT`。
2. 执行 `chmod +x update.sh && sudo ./update.sh`。只下载 GitHub 发布的镜像，不在服务器构建。
3. 域名解析到服务器，开放 80/443。创建 `/opt/wire-board/acme/.well-known/acme-challenge`，确保 Nginx 可以遍历父目录。先配置仅监听 80 的 server 块：

```nginx
server {
    listen 80;
    server_name board.example.com;
    location ^~ /.well-known/acme-challenge/ {
        root /opt/wire-board/acme;
        try_files $uri =404;
    }
    location / { return 503; }
}
```

执行 `nginx -t && systemctl reload nginx`，确认公网能读取 challenge 目录的测试文件，再申请证书（将域名和联系邮箱替换为服务器实际配置）：

```sh
certbot certonly --webroot -w /opt/wire-board/acme \
  -d board.example.com --non-interactive --agree-tos --email admin@example.com
```

4. 证书签发后，将配置替换为：

```nginx
map $http_upgrade $wire_board_connection {
    default upgrade;
    '' close;
}
server {
    listen 80;
    server_name board.example.com;
    location ^~ /.well-known/acme-challenge/ {
        root /opt/wire-board/acme;
        try_files $uri =404;
    }
    location / { return 301 https://$host$request_uri; }
}
server {
    listen 443 ssl;
    server_name board.example.com;
    ssl_certificate /etc/letsencrypt/live/board.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/board.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $wire_board_connection;
        proxy_read_timeout 90s;
    }
}
```

执行 `nginx -t && systemctl reload nginx`。创建专属续期钩子 `/etc/letsencrypt/renewal-hooks/deploy/wire-board-nginx`，并赋予执行权限：

```sh
#!/bin/sh
set -eu
[ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/board.example.com ] || exit 0
/usr/sbin/nginx -t
/bin/systemctl reload nginx
```

启用 `systemctl enable --now certbot.timer`，运行 `certbot renew --cert-name board.example.com --dry-run` 验证续期。实际签发后钩子会重载 Nginx 使新证书生效；旧版 Certbot 的 dry-run 不执行 deploy hook，需要单独验证钩子。

## Nginx（已有 HTTPS 站点）

在已有 HTTPS server 块中添加：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 90s;
}
```

应用默认不信任转发头。反向代理须设置 `proxy_set_header X-Forwarded-For $remote_addr;`，覆盖客户端提供的头；在应用 `.env` 的 `TRUSTED_PROXIES` 中配置实际代理的 IP 或 CIDR，多个值用逗号分隔。Docker 部署应填入容器实际看到的代理地址（通常为该 Compose 网络的网关），不要信任整个公网网段。应用从右向左检查代理链，在第一个不受信任的地址处停止。注册、登录、玩家动态和管理操作记录使用该客户端地址；登录和注册按同一地址共享每分钟 20 次的限额。正常游戏行动不受该限额影响。

## systemd（二进制部署）

以下为服务器管理员执行的示例路径；根据部署目录调整。程序以专用低权限账号运行，二进制和静态资源只读，仅数据目录可写。

```ini
[Unit]
Description=Wire Board private board game lobby
After=network.target

[Service]
Type=simple
User=wire-board
Group=wire-board
WorkingDirectory=/opt/wire-board
EnvironmentFile=/opt/wire-board/.env
Environment=ADDR=127.0.0.1:8080
Environment=DATA_DIR=/var/lib/wire-board
ExecStart=/opt/wire-board/wire-board
Restart=on-failure
RestartSec=3
TimeoutStopSec=15
StateDirectory=wire-board
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/wire-board

[Install]
WantedBy=multi-user.target
```

创建 `wire-board` 系统账号，将服务文件保存为 `/etc/systemd/system/wire-board.service`，然后执行 `systemctl daemon-reload` 和 `systemctl enable --now wire-board`。这是部署说明，GitHub Actions 不会自动执行这些服务器操作。

## 备份和恢复

数据库含账号密码哈希、有效会话和秘密游戏状态，应作为私有数据保存。备份时不要只复制正在写入的 `.db` 而漏掉 WAL。

最简单的可靠方式：

1. 停止服务或执行 `docker compose stop`。
2. 备份整个数据目录或整个 `board-data` 卷，包括数据库及存在的 `-wal`、`-shm` 文件。
3. 启动服务。已经提交的对局动作不会丢失。

也可以在服务器上安装 SQLite CLI 后使用 `sqlite3 wire-board.db '.backup backup.db'` 在线一致性备份。恢复时停止服务，替换数据目录，保留正确的文件归属权限后再启动。

## 更新和回滚

启动时会按最近持久化的真人操作时间清理房间。等待开局或进行中对局满 10 分钟无人操作即关闭，暂停和停服时间也计入。更新不会重置计时或自动创建存档，已保存及等待续玩的存档继续保留。已有计分合作挑战仍按[到期规则](ratings.md)结算。

- 容器：进入部署目录运行 `sudo ./update.sh`；可传版本标签。脚本先拉取 GHCR 镜像、校验 Compose 配置，再通过新镜像内的 SQLite 工具在线备份数据库、校验并压缩到私有 `backups/`；这些准备工作不停止正在玩的服务。准备完成后才由 Compose 停止旧容器，按不可变 digest 启动新容器。重复运行仍会执行备份与容器更新。
- 在线备份包含已提交的 WAL 数据，归档内只有完整的 `wire-board.db`，不依赖额外的 WAL 文件。它反映备份时点；备份后提交的动作继续写入原数据卷，更新直接使用该卷，不会用较早的备份覆盖它。恢复在线快照时必须先停服，将旧数据库及其 `-wal`、`-shm` 一并移走留存后再放入快照。
- 如果唯一的应用容器已停止，更新脚本先将主库和存在的 WAL 复制到私有临时目录，再通过 SQLite 生成并核验备份。临时副本不会替换原数据库。
- 下载、备份、压缩耗时不再计入停服窗口。正常情况下目标为几秒内切换；数据库规模、磁盘速度、正在处理的请求与容器启动失败都可能增加耗时，不能保证固定秒数。应用退出会等待正在处理的 HTTP 请求；容器每 2 秒探测健康状态，浏览器断线后约 250–400ms 开始重连，失败时逐步退避至约 2 秒。旧页面刷新后才获得新的重连逻辑。
- 新镜像的健康检查有 60 秒启动宽限期。启动时每 2 秒探测一次，首次成功立即就绪，无需等满一分钟。宽限期结束或首次成功后，连续失败 15 次才判为不健康。更新脚本仍限制 Compose 等待时间为 90 秒。宽限期能避免慢启动被提前中止，无法缩短初始化本身的耗时。
- 脚本固定 Compose 项目名 `wire-board`。既有手动部署若使用其他项目名，应先安排数据迁移，不要直接用脚本创建第二套服务。
- 成功的镜像 digest 保存到 `.image.env`；手动启动时使用 `docker compose -p wire-board --env-file .env --env-file .image.env up -d --no-build`，避免绕过版本固定。
- 下载、配置校验或在线备份失败不停止现有服务。目标镜像的存档兼容代次低于当前镜像或 `.storage-generation` 记录时，脚本在备份和切换前退出。同代次切换失败会尝试重启旧镜像；跨代次切换失败时，脚本保留原数据卷及在线备份，不让旧镜像打开该数据卷。如果旧容器尚未被替换，脚本保留它；如果候选容器已经启动，脚本尝试停止候选。
- 使用支持已记录代次的镜像重新更新，可保留切换期间写入的存档。确需恢复不兼容的旧版时，在独立数据卷使用升级前备份，并保留升级后的原卷。不要删除 `.storage-generation` 或绕过更新脚本让旧镜像打开原卷。备份包含敏感数据，保存在服务器上，不自动删除。
- 更新脚本不会改写 `.env`、Nginx 或证书配置，也不会自动更新自身。升级部署工具时，从所选 GitHub Release 取出 `update.sh` 和 `compose.yaml` 后替换。在线备份脚本需配合含 `sqlite3` 的新版镜像；不满足时会在停服前退出，自动回滚旧镜像不受此限制。
- 二进制：先备份，停止进程，替换二进制，重新启动。
- 当前版本只在启动时创建缺失表，不执行破坏性迁移。
- main 提交触发 `Check main and build`，按模块选择快速检查、公共检查和受影响游戏任务。每个受影响游戏独立并行；仅修改 CI 或文档不构建应用。手动 `validation=quick` 只做定向验证，不上传 CDN 或打包。该工作流不发布镜像。版本 tag 触发 `Publish version tag`，复用相同提交的已验证构建产物，详见 [CI 检查范围](../scripts/ci/README.md)。

## 常见问题

- **启动提示 INVITE_CODE**：程序不直接解析 `.env`。使用 Compose、systemd 的 EnvironmentFile，或通过 shell 导出环境变量。
- **登录后反复回到登录页**：HTTP 页面不能设置 secure cookie；内网 HTTP 设 `COOKIE_SECURE=false`，HTTPS 设 `true`。
- **请求来源不匹配**：`PUBLIC_ORIGIN` 必须与浏览器地址的协议、域名和端口一致，不要加末尾斜杠；代理需要保留 Host。
- **掉线重连中**：检查代理的 WebSocket Upgrade 设置。页面有定期同步兜底，已提交进度保留。
- **无法拉取 GHCR**：本项目镜像公开，可匿名拉取。若 fork 使用私有镜像，需要有权限的 GitHub 账号和 `read:packages` 令牌；源码仓库和镜像的可见性是独立设置。
- **忘记账号密码**：当前无邮箱找回；管理员应保留可用账号，或用邀请码注册新账号。不要直接分享数据库。

## 发布已经验证的构建产物

完整检查只在 main 提交时运行，版本 tag 不重复执行规则分片、竞态检查或完整对局矩阵。发布约定同时记录在[通用开发规范](../rules/common.md)。

正常流程：将提交推送到 main，等待该提交的 `Test and Linux amd64 binary` 作业成功，再为同一提交推送 `vX.Y.Z` tag。tag 自动触发 `Publish version tag`，Actions 运行名称为 `Release vX.Y.Z`，运行 ref 为版本 tag，查找同一 SHA 的 main 构建及未过期的 `wire-board-linux-amd64` 产物。若 tag 比构建先到，工作流会短暂等待；找不到匹配产物、构建未通过或来源存在已知失败检查时，停止发布，不重跑整套检查，也不改用其他提交。

也可在对应版本 tag 上手动运行 `Publish version tag`（禁止选择 main），指定 `source_run`、40 位 `source_sha` 和 `version`。这保留了旧版发布入口，并允许显式选择同一版本历史 tag 流程中已成功的构建作业，便于迁移尚未发布的版本。现有版本 tag 必须指向指定 SHA；已公开的 Release 不会被覆盖。已有 tag 而没有 Release 时，按该 tag 自动创建草稿；发布内容以已核对的 tag SHA 为准。手动发布尚无 tag 的版本时，须先由发布者创建目标为完整 SHA 的草稿。

发布流程下载并核验原构建附件的 SHA-256，沿用来源提交 Dockerfile 的运行阶段打包，不重新编译应用。容器启动及 SQLite 备份工具检查通过后，发布版本、提交和 `latest` 三种镜像标签，上传原附件并公开 Release。main 构建产物保留 30 天；产物过期时须先在 main 恢复对应提交的有效构建，不能让 tag 发布绕过来源校验。

功能代码的验证在 main 的检查流程和开发验收中完成。发布复用成功的二进制作业，不要求再等一套由 tag 触发的矩阵；已知失败不得被当作通过。不要为了发版取消正常的 main 检查或另启重复的完整检查流水线。

服务器更新执行既有 `update.sh vX.Y.Z`，由脚本在线备份数据库并固定镜像 digest。部署不得自动上架新游戏。
