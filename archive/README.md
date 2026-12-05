# 已下线的代码（不打进小程序包）

## game-roguelike —— 旧肉鸽「炼体者 / 无尽试炼」（2026-12-05 下线）

炼体宗 2.0 的秘境、渡劫、斗法台都换成了 `miniprogram/pages/trib/arena.js` 单人擂台引擎，
旧的多人合作肉鸽（canvas 引擎约 4400 行 + 精灵库）按用户决定下线：

- 小程序里所有入口已移除（首页快捷格、我的、竞赛页、员工建赛的「炼体者闯关」项目）。
- 服务端的游戏接口（gameSnapshot / gameSavePut / coop-ws 等）暂时保留，不影响其它功能；
  旧装备在会员第一次打开「储物袋」时熔炼成同部位、同品质的法宝（lib/xiu.js migrateLegacy）。
- 要恢复：把本目录移回 `miniprogram/pages/game`，并把 app.json 里的 5 个页面、各入口加回来。
- `audio/`：旧游戏的音效与背景音乐（原 miniprogram/audio，scripts/gen-game-audio.js 生成），一起移出小程序包。
