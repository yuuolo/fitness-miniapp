# 健身娱乐系统 · 第一阶段

微信小程序 + **自建后端**（Node + Express + PostgreSQL，Docker 部署在店内服务器，HTTPS 走 `https://gym.novrein.com`）。
这一阶段**不接在线支付**：会员在前台线下付款，由前台在小程序里开卡。

> 后端已从「微信云开发」全量迁移到自建服务（2026-11）。云函数版本仍保留在 `cloudfunctions/` 作为回滚参考，
> 小程序侧的云开发请求封装备份在 `cloudfunctions/legacy/api-cloud.js`。

## 功能

| 角色 | 能做什么 |
| --- | --- |
| 会员 | 完善资料、看身体数据与力量排行榜、看/参加门店竞赛、发健身友圈（视频/照片）；会员卡、团课、娱乐预约按功能开关开启后可用 |
| 教练 | 搜索会员、查看会员详情、录入身体数据与力量成绩、管理竞赛（发起/录成绩/传视频） |
| 管理员 | 教练的全部能力，另外可以代会员补充资料、设置角色、排行榜项目管理、首页布局、上传存储与功能开关 |

> 角色已收敛为三级（会员 / 教练 / 管理员），原「前台」角色已移除：
> 历史 staff 账号在服务启动时会自动迁移成管理员。
> 权限矩阵实测见 `deploy/scripts/verify-roles.sh`。

主要规则：

- 每天首次入场 +10 积分，上课签到 +5 积分
- 开课前 2 小时内不能取消团课；娱乐项目在开始前都可以取消
- 累计缺席 3 次，暂停预约 7 天；下课 30 分钟后仍未签到的预约会被自动记为缺席
- 停卡期间有效期不计时，恢复时自动顺延
- 订阅消息（会员授权后才会发送）：预约成功通知、开课前 2 小时提醒、会员卡到期前 3 天提醒（只在 9:00–21:00 发送）

## 目录

**只有 `miniprogram/` 会被打进小程序包**（`project.config.json` 的 `miniprogramRoot`）。
后端、脚本、文档、素材都在包外，改它们不影响小程序体积，也不需要重新上传。

```
miniprogram/                小程序源码（唯一上传内容）
  pages/                    会员与员工页面
  components/               自定义组件（含自定义 tabBar）
  utils/api.js              调自建后端 + 文件上传
  utils/features.js         功能开关状态
  assets/sfx/               音效素材
  app.js / app.json / app.wxss

art/                        小程序美术素材源（徽标等，不打包）
tools/                      小程序开发工具（不打包、不上传）
  build-engine-module.js    由 H5 战斗页生成原生引擎（一次性迁移用）
  build-sprites-module.js   生成精灵绘制模块
  check.js                  页面/事件/action 一致性检查
  check-wxml-*.js           WXML 结构检查
  check-wxss-health.js      WXSS 语法与硬编码色值检查
  check-requires.js         require 路径可解析检查
  test-engine.js            战斗引擎逻辑测试
  automator/                开发者工具自动化回归
  browser/                  截图与配色样张
  legacy/                   历史一次性改造脚本（仅存档，路径基于旧目录）

deploy/                     自建后端与运维（当前生产）
  server/index.js           HTTP 入口：登录换 openid、action 路由、上传、媒体、定时任务
  server/lib/*.js           业务模块：system / member / admin / fitness / moment /
                            competition / challenge / subscriptions / game …
  server/public/            管理页 admin.html、H5 版游戏、微信校验文件
  server/schema.sql         PostgreSQL 表结构（幂等，启动时自动执行）
  server/test/              后端集成测试
  docker-compose.yml        db(Postgres 16) + server(Node 20)
  docker-compose.staging.yml 体验版专用测试环境（独立库、端口 8081）
  ocr/                      体测报告识别服务
  scripts/                  部署、备份、审计、验证脚本
  scripts/oneoff/           历史一次性脚本（仅存档）

docs/                       设计与实现文档、截图（32MB，不打包）
cloudfunctions/             旧云开发后端（回滚用，不部署）
  test/                     旧云开发的本地流程测试（内存数据库模拟）
  legacy/                   旧云开发的请求封装备份

project.config.json         微信工程配置（miniprogramRoot → miniprogram/）
```


## 部署步骤

### 1. 服务器准备（一次性，已完成）

```bash
ssh gym                       # 见 deploy/scripts/prepare.ps1 配好的免密别名
```

已经装好 Docker 29 + Compose 2，服务器上目录结构：

| 路径 | 内容 |
| --- | --- |
| `/opt/gym` | 部署包 + `.env`（数据库密码、微信凭据） |
| Docker 卷 `gym_pgdata` | Postgres 数据 |

前置 nginx（内网 `192.168.1.3`）已为 `gym.novrein.com` 配置好证书和反代，转发到 `192.168.1.31:80`，
所以 `caddy` 服务不启动，由 `docker-compose.override.yml` 把 `server` 直接映射到 80。

### 2. 更新后端

```bash
cd deploy
tar -czf /tmp/deploy.tar.gz -C . .
scp /tmp/deploy.tar.gz gym:/tmp/
ssh gym 'tar -xzf /tmp/deploy.tar.gz -C /opt/gym && cd /opt/gym && docker compose build server && docker compose up -d server'
```

### 3. 跑集成测试

```bash
ssh gym 'bash /tmp/run-tests.sh'    # 会自动建 gym_test 库、重建镜像并跑 test/run.js
```

### 4. 小程序侧

1. 用微信开发者工具导入本目录（`project.config.json` 里已是正式 AppID）。
2. 小程序后台 → 开发管理 → 开发设置 → **服务器域名** → request 合法域名填 `https://gym.novrein.com`
   （必须是 HTTPS、不能带端口、不能用 IP；域名需已备案）。
3. 开发者工具里勾选「不校验合法域名」只用于本地调试，真机必须配好合法域名。
4. 初始化：店长打开「我的」页面点「初始化系统」，第一个点击的人成为管理员，
   系统自动写入示例卡种、娱乐项目和未来 3 天的团课。

### 5. 订阅消息（可选）

小程序后台「功能 → 订阅消息」选用三个模板后，把模板 ID 填到：

- 服务端 `/opt/gym/.env`：`WX_TPL_BOOKING_SUCCESS`、`WX_TPL_CLASS_REMINDER`、`WX_TPL_CARD_EXPIRE`（留空则不发送）
- 小程序 `miniprogram/config.local.js` 的 `templates`（用于向会员申请授权）

`WX_MP_STATE` 控制跳转的小程序版本：体验版 `trial`、正式版 `formal`、开发版 `developer`。

## 日常使用

- **录数据**：教练在会员详情里录身体数据与力量成绩，也可以直接拍体测报告识别后核对保存
- **看榜单**：会员在首页看综合评分榜与力量榜；教练在员工台维护排行榜项目、发起竞赛并录成绩
- **约战**：会员在「会员挑战」发起挑战并指定教练裁判，对方应战、双方上传视频、裁判判决
- **发友圈**：会员发照片/视频动态，教练可代会员发布

## 本地测试

### 小程序静态自检（最快，不用开开发者工具）

```bash
node tools/check.js
```

检查 29 个页面的：JSON 是否合法、**wxml 绑定的 275 个事件在 JS 里是否都存在**、
tabBar 图标文件是否缺失、wxml 引用的字段有没有拼错、小程序调的 62 个 action 后端是否都实现了。
改动小程序后建议先跑这个，能在打开开发者工具之前拦下大部分低级错误。

检查器本身有自测（确保它真的能抓到问题，而不是永远通过）：

```bash
node tools/check.selftest.js
```

### 小程序自动化回归（模拟器里真跑）

用微信开发者工具的自动化接口驱动小程序，详见 [tools/automator/README.md](tools/automator/README.md)。
覆盖：真实 `wx.login` → 自建后端建档、订阅模板读取、8 个页面打开、点击预约、发友圈、
入场码生成 + 前台扫码核验扣次。

```bash
cd tools/automator
$env:NODE_PATH = "$PWD\node_modules"
node regression.js      # 页面级
node interaction.js     # 交互级（真点按钮）
```

### 自建后端（当前）

两套测试，都在独立测试库上跑，不碰生产数据：

```bash
# 业务逻辑（55 项断言）
scp deploy/scripts/run-tests.sh gym:/tmp/ && ssh gym 'bash /tmp/run-tests.sh'

# HTTP 层端到端（20 项断言：登录、JSON 协议、上传、媒体、错误映射）
scp deploy/scripts/run-http-tests.sh gym:/tmp/ && ssh gym 'bash /tmp/run-http-tests.sh'
```

也可以本地直连测试库跑业务逻辑部分：

```bash
DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/gym_test node deploy/server/test/run.js
```

### 旧云开发后端

不需要微信环境，用内存数据库模拟云开发：

```bash
node cloudfunctions/test/run.js
```

## 服务器管理页

浏览器打开 **https://gym.novrein.com/admin**，用服务器 `.env` 里的 `ADMIN_PASSWORD` 登录。

能看到运行状态与业务数据，并且**切换上传文件的存储位置**：服务器数据库（默认）/
腾讯云 COS / 阿里云 OSS。点「测试连接」会真传一个探针文件再删掉，通过才算配好。

还能按模块**隐藏/打开功能**（友圈、友圈海报、健身数据、微信提醒、排行榜、会员挑战、小游戏），
改完几秒生效、不用重新发布小程序。

- 切换存储只影响新上传的文件，已存在的文件仍可通过原地址访问
- 云存储密钥加密后存库，页面不回显明文
- 没配 `ADMIN_PASSWORD` 时管理入口整体关闭
- 上传的图片/视频是公有读：友圈内容所有会员可见

详见 [deploy/README.md](deploy/README.md#服务器管理页-admin)。

## 关键运维命令

```bash
ssh gym 'cd /opt/gym && docker compose ps'          # 容器状态
ssh gym 'cd /opt/gym && docker compose logs -f server'  # 实时日志
ssh gym 'cd /opt/gym && docker compose exec -T db psql -U postgres -d gym'  # 进数据库
curl -s https://gym.novrein.com/health              # 健康检查
```

数据库密码在 `/opt/gym/.env`（权限 600）。改密码要删卷重建：
`docker compose down -v` 会清空所有业务数据。

## 第一阶段没有做的

- 在线支付和退款（第二阶段接入微信支付）
- 闸机等硬件对接（目前由前台用手机扫码代替）
- 网页版管理后台、经营报表
- 挑战赛、成就徽章、积分商城
- 视频转码 / 对象存储（目前上传的文件存在 Postgres 的 `media` 表，单文件上限 12MB，视频建议后续接对象存储）

