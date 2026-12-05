# 已下线的代码（不打进小程序包）

## game-roguelike —— 旧肉鸽「炼体者 / 无尽试炼」（2026-12-05 下线）

炼体宗 2.0 的秘境、渡劫、斗法台都换成了 `miniprogram/pages/trib/arena.js` 单人擂台引擎，
旧的多人合作肉鸽（canvas 引擎约 4400 行 + 精灵库）按用户决定下线：

- 小程序里所有入口已移除（首页快捷格、我的、竞赛页、员工建赛的「炼体者闯关」项目）。
- 服务端的游戏接口（gameSnapshot / gameSavePut / coop-ws 等）暂时保留，不影响其它功能；
  旧装备在会员第一次打开「储物袋」时熔炼成同部位、同品质的法宝（lib/xiu.js migrateLegacy）。
- 要恢复：把本目录移回 `miniprogram/pages/game`，并把 app.json 里的 5 个页面、各入口加回来。
- `audio/`：旧游戏的音效与背景音乐（原 miniprogram/audio，scripts/gen-game-audio.js 生成），一起移出小程序包。

### server/ —— 旧游戏的服务端（2026-12-05 第二次清理时移出 deploy/server）

- `lib/`：game（快照 / 存档 / 游戏设置）、game-token、achievement（成就与排行）、coop-ws（合作房间 WebSocket）、race（周赛）
- `test/`、`scripts/`：对应的测试与跑测试脚本、铸测试票据脚本、H5 同步脚本
- `public/game/`：H5 版游戏页（原来挂在 /game/）
- 服务端已不再注册这些模块：`index.js` 去掉了游戏票据鉴权、/game 页面、游戏二维码、合作房间 WebSocket 与管理页游戏接口；
  `package.json` 去掉了只给它们用的 ws、qrcode 依赖；功能开关 webgame 删除；竞赛不能再新建「炼体者闯关」。
- 历史数据表（game_saves、member_wardrobe、member_achievements、game_stats、game_runs、race_*）保留，照常每日备份。
