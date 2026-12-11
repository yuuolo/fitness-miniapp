// 炼体宗 · 渡劫擂台引擎（小程序 canvas 2d）
//
// 和秘境（pages/game/engine，多人合作的肉鸽引擎）分开：渡劫是单人、单场地、固定流程的战斗，
// 单独一个小引擎更好维护，以后的斗法台（打同门分身）也在这上面做。
//
// 流程：开场心魔台词 → 三波天雷（每波约 28 秒，落雷前 1 秒地面出现预警圈，伴随小心魔）→ 心魔首领战
//   三九小天劫：首领「懒魔」—— 你站着不动它就越来越强（懒惰层数，每层 +10% 伤害）
//   雷火劫：落雷留下火圈、场地逐波收缩；首领「馋鬼」—— 会去抢场上的回血灵果，吃到就回血
// 胜：打倒心魔；败：生命归零。数值全部来自服务端 xiuTribStart 下发的 params。
//
// mode = 'mijing'（秘境章节，数值来自 xiuMijingStart）：5 层 —— 1、2 普通战 → 3 随机奇遇 → 4 精英 → 5 首领。
//   战斗清场后直接进下一层；第三层奇遇：灵泉（回满）/ 古修遗府（宝箱）/ 心魔考验（20 秒清怪，成功奖励翻倍、失败气血减半）
//   精英词缀：狂暴 / 分裂 / 护盾 / 五行护体（非克制属性只吃一半伤害）
//   首领：血量 70%、35% 时护体，场上出现 3 个阵眼，全部击碎才能继续打；50% 以下狂躁
//   寒潭水府（terrain = 'ice'）：冰面打滑、寒气池里站久了会冻住
//
// mode = 'duel'（斗法台，数值来自 xiuDuelStart）：对手是同门的分身，由 AI 用对方携带的法术来打。
//   双方各有「本命五行」（携带法术里最多的那种），克制照常 +30% / -15%；限时 90 秒，到时比剩余生命百分比。
//
// mode = 'dummy'（木人桩，数值来自 xiuDummyStart）：场上 1 或 3 个木人桩，不动、不还手、打不坏；
//   顶上实时显示总伤害、秒伤、最高一击，a.dummyReset() 清零重计。不结算，随时离开。
//
// 用法：const a = createArena({ canvas, ctx, dpr, width, height, params, images, rigs, onHud, onEnd })
//       a.start(); a.setMove(dx, dy); a.attack(true|false); a.cast('dash'|'fireball'|'heal'|'guard'); a.destroy()
// rigs：{ player, opp } 纸娃娃角色素材（fighter.js loadPack 的结果）；没有就用静态立绘
// fx：特效序列帧（PixelLab vfx_workbench 做的，服务器 /xiu/fx/fx.json）{ key: { img, w, h, cols, n, ms, ax, ay, loop } }；
//     拿不到就退回代码画的圆圈 / 线条
// mon：怪物动作序列帧（服务器 /xiu/mon/mon.json）{ key: { img, w, h, anims: { idle / attack / hurt: { row, n, ms, loop } } } }；
//     key 是首领的 boss 名、秘境小怪的 kind（lazy → minion）、渡劫小心魔 minion。没有就画静态图 + 上下浮动
//
// 普攻是手动的：按一下出一拳，连按三段连击（第三段重击带击退和震屏），按住不放就一直连下去。
//   离得近是拳拳到肉（顿帧、闪白、火花、击退）；够不着就打出一道拳劲，伤害打七五折。

const ART_W = 288
const ART_H = 512
// 背景图里祭坛台面的位置（美术像素）
const ARENA = { cx: 144, cy: 256, rx: 112, ry: 76 }
const WAVE_SEC = 28
const { createRig, dirOf, DIR_VEC, silhouette } = require('./fighter')
const { createOrbRenderer } = require('./orb-fx')
// 普攻三段：时长（秒）、伤害倍率、近身范围、击退、顿帧、扇形半角、动作
// 普攻只打身前：reach = 够得着的距离（短），arc = 扇形半角（宽，扇形里的敌人全打到）；不再打出远程拳劲
const HITS = [
  { dur: 0.30, dmg: 0.6, reach: 40, kb: 10, stop: 0.045, arc: 1.2, anim: 'jab' },
  { dur: 0.30, dmg: 0.7, reach: 40, kb: 12, stop: 0.05, arc: 1.2, anim: 'cross' },
  { dur: 0.46, dmg: 1.25, reach: 48, kb: 30, stop: 0.09, arc: 1.7, anim: 'upper' }
]
// 兵器（法宝第六件）决定普攻招式：空手是拳；剑 = 横斩、直刺、上撩（第三段放剑气，穿透）
const WEAPONS = {
  fist: HITS,
  // 剑：剑不在手上，浮在身后（御剑）。出招时剑飞到目标身上砍（够得着的距离按品阶，见 SW_RANGE；splash = 砍中目标时顺带扫到周围多远），
  //   怪死了 / 走远了 / 一会儿没出招，剑飞回身边。没有纸娃娃剑图时退回手持近战（reach / arc / qi）
  sword: [
    { dur: 0.32, dmg: 0.62, reach: 52, kb: 12, stop: 0.05, arc: 1.4, anim: 'slash', splash: 22 },
    { dur: 0.30, dmg: 0.66, reach: 60, kb: 10, stop: 0.05, arc: 0.7, anim: 'stab', splash: 0 },
    { dur: 0.48, dmg: 1.0, reach: 54, kb: 22, stop: 0.08, arc: 1.7, anim: 'rising', qi: 0.6, splash: 34, flyDmg: 1.3 }
  ],
  // 刀：宽弧重劈、高伤破阵
  blade: [
    { dur: 0.36, dmg: 0.78, reach: 58, kb: 18, stop: 0.06, arc: 1.8, anim: 'slash', splash: 26 },
    { dur: 0.34, dmg: 0.82, reach: 64, kb: 16, stop: 0.06, arc: 1.4, anim: 'cross', splash: 22 },
    { dur: 0.52, dmg: 1.28, reach: 62, kb: 30, stop: 0.09, arc: 2.1, anim: 'rising', qi: 0.75, splash: 40 }
  ],
  // 长棍：长距横扫、强击退控场
  staff: [
    { dur: 0.34, dmg: 0.64, reach: 74, kb: 24, stop: 0.05, arc: 1.6, anim: 'slash', splash: 28 },
    { dur: 0.32, dmg: 0.68, reach: 80, kb: 22, stop: 0.05, arc: 1.1, anim: 'stab', splash: 18 },
    { dur: 0.46, dmg: 1.05, reach: 76, kb: 36, stop: 0.08, arc: 2.2, anim: 'upper', qi: 0.55, splash: 42 }
  ],
  // 拳套：极速疾风连段
  fist_w: [
    { dur: 0.22, dmg: 0.56, reach: 42, kb: 10, stop: 0.03, arc: 1.1, anim: 'jab' },
    { dur: 0.22, dmg: 0.60, reach: 44, kb: 10, stop: 0.03, arc: 1.1, anim: 'cross' },
    { dur: 0.34, dmg: 0.95, reach: 46, kb: 22, stop: 0.06, arc: 1.4, anim: 'upper' }
  ]
}
// 场景灯光（背景美术像素坐标）：[x, y, 半径, 'r,g,b', 强度]。四张战场构图一致：左前、右后各一盏石灯，中间法阵
const SCENE_LIGHTS = {
  trib: [[39, 266, 54, '120,220,255', 0.22], [247, 177, 46, '120,220,255', 0.2], [150, 252, 86, '110,200,255', 0.1]],
  lingu: [[47, 276, 50, '170,255,220', 0.2], [241, 181, 44, '170,255,220', 0.18], [144, 30, 180, '255,245,210', 0.1]],
  hantan: [[40, 282, 52, '170,240,255', 0.22], [247, 189, 46, '170,240,255', 0.2], [144, 250, 84, '150,230,255', 0.12], [110, 10, 180, '200,240,255', 0.12]],
  duel: [[31, 278, 52, '255,200,130', 0.24], [242, 167, 46, '255,200,130', 0.22], [142, 247, 74, '255,170,80', 0.1]],
  yanyu: [[42, 274, 58, '255,110,45', 0.28], [246, 178, 52, '255,130,50', 0.25], [144, 248, 92, '255,90,30', 0.16]],
  jinge: [[42, 270, 56, '255,214,107', 0.24], [244, 178, 52, '255,190,90', 0.22], [144, 248, 86, '255,200,110', 0.12]]
}
// 秘境精英的招：dmg = 占你生命上限的比例（再乘章节伤害系数）；蓄力时间按伤害算（eliteWind）
//   near = 只在贴近时用；range = 多远以内会出这一招（背景美术像素）；r = 判定半径；color = 蓄力妖气颜色
const ELITE_SK = [
  { key: 'rend', name: '裂爪', dmg: 0.06, near: true, range: 80, r: 44, color: '255,140,110' },
  { key: 'volley', name: '妖弹', dmg: 0.045, range: 220, color: '200,160,255' },
  { key: 'pounce', name: '猛扑', dmg: 0.11, range: 200, r: 34, color: '255,200,110' },
  { key: 'blast', name: '妖气爆', dmg: 0.16, near: true, range: 90, r: 64, color: '220,120,255' }
]
// 首领招式表：保持距离的区间（背景美术像素）、普攻、技能。big = 大招，先快速拉开距离再放；p2 = 狂躁后才有
//   伤害都是「首领基础伤害」（渡劫 bossDmg / 秘境 BOSS_DMG，占你生命上限的比例）的倍数
const BOSS_KIT = {
  lanmo: {
    range: [80, 140], walk: 0.9,
    basic: { name: '懒散一指', type: 'orb', wind: 0.75, cd: 1.8, dmg: 1.4 },
    skills: [
      { key: 'doze', name: '倦怠瘴', cd: 4.5, wind: 0.6 },
      { key: 'vinebind', name: '枯藤缚', cd: 7.5, wind: 0.8, big: true },
      { key: 'dream', name: '大梦千秋', cd: 11, wind: 1.1, big: true, p2: true }
    ]
  },
  changgui: {
    range: [20, 60], walk: 1.05,
    basic: { name: '抓挠', type: 'melee', wind: 0.55, cd: 1.3, dmg: 2.7, reach: 50, arc: 1.15 },
    skills: [
      { key: 'pounce', name: '饿鬼扑食', cd: 3.6, wind: 0.6 },
      { key: 'devour', name: '吞天口', cd: 9, wind: 0.4, big: true },
      { key: 'spit', name: '涎水弹', cd: 6, wind: 0.5, p2: true }
    ]
  },
  zhuwang: {
    range: [30, 90], walk: 1,
    basic: { name: '獠牙挑', type: 'melee', wind: 0.65, cd: 1.8, dmg: 1.05, reach: 54, arc: 1.0 },
    skills: [
      { key: 'charge', name: '蛮牛冲', cd: 4.8, wind: 0.6, big: true },
      // 撼山跺：不给预警圈、不喊招式名 —— 蹲一下就跳，空中翻滚着追到你头顶，然后猛砸下来（看影子躲）
      { key: 'quake', name: '撼山跺', cd: 7, wind: 0.22, silent: true }
    ]
  },
  // 秘境第三章「炎狱火山」：赤焰蟾王——一坐三百年的火蟾，跳起来砸、吐火涎、招火雨
  chanwang: {
    range: [40, 110], walk: 0.75,
    basic: { name: '长舌卷', type: 'melee', wind: 0.6, cd: 1.6, dmg: 1.5, reach: 72, arc: 0.6 },
    skills: [
      { key: 'quake', name: '蟾跃砸', cd: 6.5, wind: 0.22, silent: true },
      { key: 'firespit', name: '火涎弹', cd: 5, wind: 0.5 },
      { key: 'firerain', name: '火雨', cd: 10, wind: 1.0, big: true }
    ]
  },
  // 秘境第四章「金戈古战场」（元婴）：战魂将军——金戈横扫、破阵枪冲、万剑雨
  zhanjiang: {
    range: [35, 105], walk: 0.9,
    basic: { name: '金戈横扫', type: 'melee', wind: 0.55, cd: 1.5, dmg: 1.65, reach: 78, arc: 0.65 },
    skills: [
      { key: 'charge', name: '破阵枪冲', cd: 6.5, wind: 0.65, big: true },
      { key: 'quake', name: '战戟震地', cd: 7.5, wind: 0.35, silent: true },
      { key: 'firerain', name: '万剑归宗雨', cd: 10, wind: 0.95, big: true }
    ]
  },
  // 元婴天劫「天魔劫」：坐忘魔君——懒魔、馋鬼背后的主人；坐着不挨打就回血，扔蒲团把你按住，还会懒魔和馋鬼的招
  zuowang: {
    range: [90, 150], walk: 0.6,
    basic: { name: '倦意一点', type: 'orb', wind: 0.7, cd: 1.7, dmg: 1.4 },
    skills: [
      { key: 'seat', name: '坐忘蒲团', cd: 7, wind: 0.8, big: true },
      { key: 'doze', name: '倦怠瘴', cd: 5, wind: 0.6 },
      { key: 'devour', name: '吞天口', cd: 10, wind: 0.4, big: true, p2: true },
      { key: 'dream', name: '大梦千秋', cd: 12, wind: 1.1, big: true, p2: true }
    ]
  },
  jiao: {
    range: [130, 200], walk: 0.95,
    basic: { name: '霜息', type: 'frostSpray', wind: 0.5, cd: 3.6, dmg: 0.55 },   // cd 含扫射本身的 1.8 秒
    skills: [
      { key: 'breath', name: '寒潮吐息', cd: 5, wind: 0.7 },
      { key: 'pool', name: '冰封领域', cd: 7, wind: 0.6 },
      { key: 'icerain', name: '冰锥雨', cd: 10, wind: 1.0, big: true }
    ]
  }
}
// 场景镜头：zoom = 场景放大倍数（只放大场地和背景，人物 / 怪物 / 特效不变大；一屏只看到场地的一部分，镜头跟着人走）；
//   top = 镜头还能越过场地上沿多少（美术像素），露出更多远景
//   layers = 视差图层（images 里的 key、视差系数 f：<1 在场地后面移动更慢，>1 在人物前面移动更快、半透明，
//   x / y 是图层左上角在世界里的位置（背景美术像素），w = 宽度（美术像素，默认原图宽））
//   没配置的场景：一屏铺满、镜头不动，和以前一样
//   files = 要和背景图同目录加载的分层图（<场景>_bg.png → <场景>_<名>.png，bg.png → <名>.png；images 里叫 L_<名>）；
//   floor = 地面层（抠掉天空和浮岛下方的背景），有它就代替整张背景
const SCENE_CAM = {
  lingu: {
    zoom: 1.25,
    lv: 3,
    top: 40,   // 镜头还能再往上抬 40（美术像素）：走到场地上边时多看一截远山和天空
    files: ['low', 'far', 'mid', 'floor', 'near'],
    floor: 'L_floor',
    layers: [
      // 底：竖版远景，填浮岛下面的云海
      { key: 'L_low', f: 0.1 },
      // 远景：横向宽幅群山，从围栏后面露出来，移动最慢
      { key: 'L_far', f: 0.15, x: -82, y: -10, w: 452 },
      // 中景：两侧古树山崖
      { key: 'L_mid', f: 0.5, x: -16, y: -24, w: 320 },
      // 近景放大一圈、居中，只露出四周的枝叶和蕨草
      { key: 'L_near', f: 1.35, x: -72, y: -128, w: 432, alpha: 0.92 }
    ]
  },
  // 渡劫 / 寒潭 / 斗法台：远景（整张竖版）+ 中景（两侧景物）+ 抠出来的场地
  trib: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  hantan: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  yanyu: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  jinge: { zoom: 1.25, lv: 2, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  duel: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() }
}
function THREE () {
  return [
    { key: 'L_low', f: 0.12, x: -16, y: -24, w: 320 },
    { key: 'L_mid', f: 0.5, x: -16, y: -24, w: 320 }
  ]
}
function sceneOf (bg) {
  bg = String(bg || '')
  return /lingu/.test(bg) ? 'lingu' : (/hantan/.test(bg) ? 'hantan' : (/yanyu/.test(bg) ? 'yanyu' : (/jinge/.test(bg) ? 'jinge' : (/duel/.test(bg) ? 'duel' : 'trib'))))
}
// 页面加载用：这个背景要额外加载哪些分层图 { L_far: url, ... }
function sceneImages (bg) {
  const C = SCENE_CAM[sceneOf(bg)]
  const out = {}
  if (!C || !C.files || !/bg\.png/.test(bg)) return out
  // lv = 分层图版本：换图时加一，绕过手机上 7 天的图片缓存
  const lv = (/\?/.test(bg) ? '&' : '?') + 'lv=' + (C.lv || 1)
  // lingu_bg.png → lingu_far.png；trib/bg.png → trib/low.png
  C.files.forEach(n => { out['L_' + n] = String(bg).replace(/(_?)bg\.png/, '$1' + n + '.png') + lv })
  return out
}
const COMBO_WIN = 0.42   // 一段打完后多久内再按算连击
// 连击数到 6 从头来：第 3 下、第 6 下是重击（额外效果 + 伤害加成，和招式表里第三段本身的伤害相乘）
const COMBO_MAX = 6
const ICE_FREEZE = 0.3   // 玄冰锥命中冻住的几率
const ATK_MOVE = 0.2     // 近身普攻（空手出拳 / 手持剑砍）连招时的移速比例；御剑出手时站定
const HAND_NEAR = 40     // 御剑：怪贴到这么近（背景美术像素，算上怪的身形），就不放剑，手持着砍（手持三段够得着 52~60）
// 玄冰蛟霜息：一次扫射多久（秒）、冰雾团初速（背景美术像素 / 秒）和减速系数（初速 / 系数 ≈ 能喷多远）
const FROST_SWEEP_T = 1.8
const MIST_SPEED = 380
const MIST_DRAG = 1.1
const ICE_FREEZE_T = 3.5 // 小怪冻住多久（首领 0.6、斗法分身 1.2 不变）
const HEAL_BASE = 0.20   // 回春术 5 秒回多少最大生命（每级 +15%，5 级 32%）
const COMBO_BONUS = { 3: 1.35, 6: 1.9 }
const RANGE = 170        // 普攻锁定范围（和原来自动普攻一样）
const CH_H = 60          // 角色在场地里的身高（背景美术像素）
const BREAK_SEC = 2.6

// 法术（和服务端 lib/xiu.js 的 SPELLS 对应：key / cd 要一致）。等级每升 1 级效果 +15%
const SPELL_DEF = {
  dash: { name: '缩地成寸', elem: '', cd: 4 },
  fireball: { name: '火弹术', elem: '火', cd: 4 },
  heal: { name: '回春术', elem: '木', cd: 14 },
  ice: { name: '玄冰锥', elem: '水', cd: 5 },
  guard: { name: '金刚护体', elem: '金', cd: 15 },
  spike: { name: '戊土锥', elem: '土', cd: 6 },
  vine: { name: '缚灵藤', elem: '木', cd: 9 },
  palm: { name: '掌心雷', elem: '木', cd: 8 },   // 雷为震卦，震属木
  shield: { name: '玄水罩', elem: '水', cd: 16 },
  sword: { name: '御剑术', elem: '金', cd: 14 },
  // 元婴期四门上乘仙术
  zhenhuo: { name: '三昧真火', elem: '火', cd: 12 },
  yishan: { name: '移山术', elem: '土', cd: 14 },
  yinlei: { name: '引雷诀', elem: '木', cd: 11 },
  fatian: { name: '法天象地', elem: '金', cd: 22 },
  // 阵修：战斗里的「布阵」键；丹修：「丹」键；符修：「符」键
  zhen: { name: '布阵', elem: '', cd: 1 },
  dan: { name: '丹火', elem: '木', cd: 12 },
  fu: { name: '灵符', elem: '金', cd: 5 },
  custom: { name: '道统仙术', elem: '金', cd: 16 }
}
// ---- 二期流派（设定见草案「文字修仙玩法方案」；规则 2026-12-08 定）----
// 剑修：装备剑时，普攻每次打中叠 1 层剑意（一下打中几个都只算 1 层），御剑术法术不叠；连招断了清零。
//   满 JIAN_MAX 层后，第 6 连「天剑坠」落地后点亮「剑分三光」派生窗口；随后再按普攻触发「剑分三光」：
//   分出青/金/紫三把彩色飞剑，先向外飞散、再回旋一圈，随后刺向附近目标并消失。坟前悟过剑意（jianyi）开局自带 1 层。
const JIAN_MAX = 5
const JIAN_SPLIT_DMG = 1.3   // 每柄三光飞剑突刺的伤害倍率
const JIAN_SPLIT_WIN = 3.0   // 天剑坠后接普攻触发剑分三光的派生窗口（秒）
const DASH_MAX = 2           // 缩地成寸：最多 2 层充能（一定时间内可连用两次）
// 阵修：「布阵」键在脚下落阵眼，持续到这一场结束；数量按境界（服务端 zhenMax：筑基 1、金丹 2、元婴 3）。
//   阵内：布阵的一方每秒回 1% 生命，对方减速 30%。对方站在阵眼上会把它踩碎（小怪每秒磨掉 10%，首领 / 分身 / 你 25%），
//   对方的弹道打到阵眼也算。首领护体时的阵眼（kind: 'node'，蓝色）是另一回事，不受影响。
const ZHEN_R = 90
const ZHEN_CORE = 30
const ZHEN_REGEN = 0.01
const ZHEN_SLOW = 0.7
const ZHEN_HP = 0.2          // 阵眼耐久 = 布阵者生命上限的 20%
// 五行相克：金克木、木克土、土克水、水克火、火克金
const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }
const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }
function elemMul (atk, def) {
  if (!atk || !def) return 1
  if (BEATS[atk] === def) return 1.3
  if (BEATS[def] === atk) return 0.85
  return 1
}

function createArena (opt) {
  const cv = opt.canvas
  const ctx = opt.ctx
  const drawOrb = createOrbRenderer(ctx, opt.offscreen)
  const DPR = opt.dpr || 2
  const W = opt.width
  const H = opt.height
  const P0 = opt.params || {}
  const IMG = opt.images || {}
  const speedMul = opt.speedMul || 1
  const rnd = Math.random

  // 背景铺满（cover），祭坛台面换算到屏幕坐标
  // 场景镜头（试点：秘境灵谷）
  const BGKEY = String((P0.art && P0.art.bg) || '')
  const CAM = SCENE_CAM[sceneOf(BGKEY)] || {}
  const ZOOM = CAM.zoom || 1
  // S = 人物 / 怪物 / 特效 / 速度的缩放（不随镜头放大）；AS = 场景美术的缩放（放大 ZOOM 倍：场地变大、人不变大）
  const S = Math.max(W / ART_W, H / ART_H)
  const AS = S * ZOOM
  // 放大时世界比屏幕大：世界原点在左上角，镜头在世界里平移；不放大时和以前一样居中铺满
  const OX = ZOOM > 1 ? 0 : (W - ART_W * AS) / 2
  const OY = ZOOM > 1 ? 0 : (H - ART_H * AS) / 2
  const WW = ART_W * AS
  const WH = ART_H * AS
  const cam = { x: 0, y: 0, scale: 1, tgt: null, tgtHold: 0 }
  const A = { cx: OX + ARENA.cx * AS, cy: OY + ARENA.cy * AS, rx: ARENA.rx * AS, ry: ARENA.ry * AS }
  let shrink = 1   // 雷火劫：场地逐波收缩

  const stats = P0.player || {}
  const CFG = P0.combatCfg || {}
  const cfgN = (k, d) => (CFG[k] !== undefined && Number.isFinite(Number(CFG[k]))) ? Number(CFG[k]) : d
  const C_SPELL_MAX_LV = Math.max(1, Math.round(cfgN('spellMaxLv', 5)))
  const C_SPELL_STEP = cfgN('spellLevelStep', 15) / 100
  const C_DASH_MAX = Math.max(1, Math.round(cfgN('dashMax', DASH_MAX)))
  const C_DASH_INVUL = cfgN('dashInvul', 0.34)
  const C_DASH_GAP = cfgN('dashGap', 0.22)
  const C_CHG_MAX = cfgN('chargeMaxSec', 3)
  const C_CHG_T2 = cfgN('chargeT2Sec', 2)
  const C_CHG_T3 = cfgN('chargeT3Sec', 3)
  const C_CHG_INT = cfgN('chargeInterrupt', 1) !== 0
  const C_FB_DMG = cfgN('fireballDmg', 4.3)
  const C_FB_SPLASH = cfgN('fireballSplashPct', 50) / 100
  const C_FB_CRIT1 = cfgN('fireballCrit1', 30) / 100
  const C_FB_CRIT2 = cfgN('fireballCrit2', 60) / 100
  const C_FB_CRIT3 = cfgN('fireballCrit3', 90) / 100
  const C_FB_DMG2 = cfgN('fireballDmg2', 2.0)
  const C_FB_DMG3 = cfgN('fireballDmg3', 3.0)
  const C_FB_SC2 = cfgN('fireballScale2', 1.25)
  const C_FB_SC3 = cfgN('fireballScale3', 1.5)
  const C_ICE_DMG = cfgN('iceDmg', 3.0)
  const C_ICE_FRZ = cfgN('iceFreezePct', ICE_FREEZE * 100) / 100
  const C_ICE_FRZ_T = cfgN('iceFreezeSec', ICE_FREEZE_T)
  const C_ICE_SLOW_T = cfgN('iceSlowSec', 2.5)
  const C_ICE_DMG2 = cfgN('iceDmg2', 1.2)
  const C_ICE_DMG3 = cfgN('iceDmg3', 1.45)
  const C_ICE_T2_FRZ = cfgN('iceT2FreezeSec', 3.0)
  const C_ICE_RING_R = cfgN('iceRingR', 88)
  const C_ICE_RING_FRZ = cfgN('iceRingFreezePct', 30) / 100
  const C_ICE_RING_FRZ_T = cfgN('iceRingFreezeSec', 2.0)
  const C_ICE_RING_SLOW_MUL = Math.max(0.05, 1 - cfgN('iceRingSlowPct', 70) / 100)
  const C_ICE_RING_SLOW_T = cfgN('iceRingSlowSec', 5.0)
  const C_HEAL_BASE = cfgN('healBasePct', HEAL_BASE * 100) / 100
  const C_HEAL_DUR = cfgN('healDur', 5)
  const C_HEAL_DUEL = cfgN('healDuelPct', 70) / 100
  const C_HEAL_INT = cfgN('healInterrupt', 1) !== 0
  const C_GUARD_DUR = cfgN('guardDur', 3.0)
  const C_GUARD_MUL = cfgN('guardDmgPct', 50) / 100
  const C_SPIKE_DMG = cfgN('spikeDmg', 3.5)
  const C_VINE_DMG = cfgN('vineDmg', 1.6)
  const C_VINE_ROOT = cfgN('vineRootSec', 1.5)
  const C_PALM_DMG = cfgN('palmDmg', 4.1)
  const C_PALM_STUN = cfgN('palmStunSec', 1.0)
  const C_SHIELD_PCT = cfgN('shieldPct', 25) / 100
  const C_SHIELD_DUR = cfgN('shieldDur', 6.0)
  const C_SWORD_DMG = cfgN('swordDmg', 1.1)
  const C_SWORD_DUR = cfgN('swordDur', 8.0)
  const C_SWORD_TICK = cfgN('swordTickSec', 0.6)
  const C_ZHENHUO_DMG = cfgN('zhenhuoDmg', 1.8)
  const C_ZHENHUO_DUR = cfgN('zhenhuoDur', 5.0)
  const C_YISHAN_DMG = cfgN('yishanDmg', 5.2)
  const C_YISHAN_STUN = cfgN('yishanStunSec', 1.8)
  const C_YINLEI_DMG = cfgN('yinleiDmg', 2.3)
  const C_FATIAN_DUR = cfgN('fatianDur', 8.0)
  const C_FATIAN_ATK = 1 + cfgN('fatianAtkPct', 35) / 100
  const C_FATIAN_DR = Math.max(0.3, 1 - cfgN('fatianDrPct', 30) / 100)
  const C_CUSTOM_CD = cfgN('customCd', 16)
  const C_COMBO_BONUS = { 3: cfgN('comboBonus3', COMBO_BONUS[3]), 6: cfgN('comboBonus6', COMBO_BONUS[6]) }
  const C_BURST3 = cfgN('burstMul3', 0.45)
  const C_BURST6 = cfgN('burstMul6', 0.95)
  const C_CRIT_MUL = cfgN('critDmgMul', 1.8)
  const C_JIAN_MAX = Math.max(1, Math.round(cfgN('jianMax', JIAN_MAX)))
  const C_JIAN_SPLIT_DMG = cfgN('jianSplitDmg', JIAN_SPLIT_DMG)
  const C_JIAN_SPLIT_WIN = cfgN('jianSplitWin', JIAN_SPLIT_WIN)
  const C_ZHEN_R = cfgN('zhenR', ZHEN_R)
  const C_ZHEN_REGEN = cfgN('zhenRegenPct', ZHEN_REGEN * 100) / 100
  const C_ZHEN_SLOW = Math.max(0.2, 1 - cfgN('zhenSlowPct', 30) / 100)
  const C_ZHEN_HP = cfgN('zhenHpPct', ZHEN_HP * 100) / 100
  const C_DAN_HEAL = cfgN('danHealPct', 22) / 100
  const C_DAN_ATK_MUL = 1 + cfgN('danAtkBuffPct', 28) / 100
  const C_DAN_SHIELD = cfgN('danShieldPct', 30) / 100
  const C_DAN_DUR = cfgN('danBuffDur', 10)
  const C_FU_DMG = cfgN('fuDmg', 3.8)
  const C_FU_STUN = cfgN('fuStunSec', 1.4)
  const C_FU_SHIELD = cfgN('fuShieldPct', 26) / 100
  const C_BOSS_SK_MUL = cfgN('bossSkillDmgMul', 1.0)
  const C_ELEM_BEAT = 1 + cfgN('elemBeatPct', 30) / 100
  const C_ELEM_WEAK = Math.max(0.2, 1 - cfgN('elemWeakPct', 15) / 100)
  const spellCdOf = k => cfgN(k + 'Cd', (SPELL_DEF[k] && SPELL_DEF[k].cd) || 5)
  const elemMulDyn = (atk, def) => {
    if (!atk || !def) return 1
    if (BEATS[atk] === def) return C_ELEM_BEAT
    if (BEATS[def] === atk) return C_ELEM_WEAK
    return 1
  }
  const red = Math.max(0, Math.min(60, Number(P0.reduction) || 0)) / 100
  const P = {
    x: A.cx, y: A.cy + A.ry * 0.45, r: 9 * S,
    hp: stats.maxHp || 300, maxHp: stats.maxHp || 300, atk: stats.atk || 20,
    spd: 78 * S * (stats.spdMul || 1), face: 1, vx: 0, vy: 0,
    atkCd: 0, invul: 0, guardT: 0, healT: 0, healPer: 0, dash: null, hurtFlash: 0,
    shield: 0, shieldT: 0, swordsT: 0, swordCd: 0, guardMul: C_GUARD_MUL,
    dashChg: C_DASH_MAX, dashGap: 0,
    hpTrail: stats.maxHp || 300, hpTrailHold: 0, hpHitT: 0, hpHitHeavy: false,
    ivx: 0, ivy: 0, slowT: 0, frozenT: 0, chill: 0, rootT: 0, stunT: 0, elem: stats.elem || '',
    moved: 0, stillT: 0,
    dir: 4, act: null, combo: 0, comboT: 0, atkBuf: 0, rig: null
  }
  // 纸娃娃角色（没有素材时为 null，退回静态立绘）
  const RIGS = opt.rigs || {}
  if (RIGS.player) P.rig = createRig(RIGS.player)
  const rigK = pk => CH_H * S / ((pk && pk.body.height) || 60)
  let atkHeld = false
  let botDanger = false
  const WTYPE = (stats.weapon && WEAPONS[stats.weapon.type]) ? stats.weapon.type : 'fist'
  const WHITS = WEAPONS[WTYPE]
  // 流派：剑修要拿着剑才有剑意；阵修按境界能布几个阵眼
  const SCHOOL = stats.school || ''
  const SWORD_LIGHT = { cyan: '#46e6db', gold: '#ffd25e', violet: '#bc83ff' }
  const SWORD_LIGHT_RGB = { '#46e6db': '70,230,219', '#ffd25e': '255,210,94', '#bc83ff': '188,131,255' }
  const swordLights = [SWORD_LIGHT.cyan, SWORD_LIGHT.gold, SWORD_LIGHT.violet]   // 不用 Object.values：编译成 ES5 时要的 babel helper 包里可能没有
  const SPLIT_SW = []  // 剑分三光：青/金/紫三把一次性飞剑（外飞 → 回旋 → 刺向目标后消失）
  function rollSwordLight () { return swordLights[Math.floor(rnd() * swordLights.length)] }
  // 剑影：剑图染成剑光色的剪影（按颜色缓存）；做不了离屏画布时返回 null，退回剑身一圈光晕
  const SWORD_SHADOW = {}
  function swordShadow (light) {
    const W = light && RIGS.player && RIGS.player.weapon
    if (!W || !W.img) return null
    if (SWORD_SHADOW[light] === undefined) SWORD_SHADOW[light] = silhouette(W.img, opt.offscreen, light)
    return SWORD_SHADOW[light]
  }
  const JIAN_ON = SCHOOL === 'jian' && WTYPE === 'sword'
  P.jy = JIAN_ON && stats.jianyi ? 1 : 0
  P.jyT = P.jy ? 1e9 : 0
  const ZHEN_MAX = SCHOOL === 'zhen' ? Math.max(0, Math.min(3, Math.floor(Number(stats.zhenMax) || 0))) : 0
  const ZH = []     // 阵眼：{ own: 'p' 你 / 'c' 分身, x, y, hp, maxHp, t }
  // 三期流派：丹修 / 符修 + 战斗功法被动
  const DAN_MAX = SCHOOL === 'dan' ? Math.max(0, Math.min(6, Math.floor(Number(stats.danMax) || 0))) : 0
  const DAN_EQUIP = stats.danEquip || 'huichun'
  const DAN_ENH = stats.danEnhanced ? 1.35 : 1
  const DAN_MASTERY = SCHOOL === 'dan' ? (1 + (Number(stats.danMasteryPct) || 0) / 100) : 1
  P.danLeft = DAN_MAX
  P.danAtkT = 0
  P.danAtkMul = C_DAN_ATK_MUL
  P.danDrT = 0
  const FU_MAX = SCHOOL === 'fu' ? Math.max(0, Math.min(8, Math.floor(Number(stats.fuMax) || 0))) : 0
  const FU_EQUIP = stats.fuEquip || 'leihuo'
  const FU_ENH = stats.fuEnhanced ? 1.35 : 1
  P.fuLeft = FU_MAX
  const GF = stats.gongfa || null
  const GF_DR_MUL = Math.max(0.45, 1 - ((GF && Number(GF.drPct)) || 0) / 100)
  const GF_REGEN = ((GF && Number(GF.regenPct)) || 0) / 100
  const GF_SPELL_MUL = 1 + ((GF && Number(GF.spellPct)) || 0) / 100
  const CUSTOM_ART = stats.customArt || null
  // ---- 音效：引擎只发事件，页面去播（opt.onSfx(name)）----
  function sfx (name) { if (opt.onSfx) { try { opt.onSfx(name) } catch (e) {} } }
  // 换背景音乐（首领二阶段换更紧的那首）
  function music (name) { if (opt.onMusic) { try { opt.onMusic(name) } catch (e) {} } }
  // 场景灯光用哪一套：按背景图判断
  const ARTBG = String((P0.art && P0.art.bg) || '')
  const SCENE = /lingu/.test(ARTBG) ? 'lingu' : (/hantan/.test(ARTBG) ? 'hantan' : (/yanyu/.test(ARTBG) ? 'yanyu' : (/jinge/.test(ARTBG) ? 'jinge' : (/duel/.test(ARTBG) || P0.mode === 'duel' ? 'duel' : 'trib'))))
  // 后山灵谷首领赤鬃猪王：獠牙挑 / 蛮牛冲 / 撼山跺 有自己的动作和画面（zwPose、quakeCracks），其它首领不受影响
  const ZW = P0.boss === 'zhuwang'
  // ---- 怪物动作 ----
  const MON = opt.mon || {}
  function monOf (e) {
    if (e.kind === 'clone' || e.kind === 'node' || e.kind === 'dummy') return null
    const k = e.boss ? P0.boss : (e.kind === 'lazy' ? 'minion' : e.kind)
    return (MON[k] && MON[k].img) ? MON[k] : (!e.boss && MON.minion && MON.minion.img && !MJ ? MON.minion : null)
  }
  /** 怪物做一个动作（attack / hurt）；出招中不被受击打断 */
  function monAct (e, name) {
    const M = monOf(e)
    if (!M || !M.anims[name]) return
    if (name === 'hurt' && e.ma && e.ma.name === 'attack' && e.ma.t < M.anims.attack.n * M.anims.attack.ms / 1000) return
    e.ma = { name, t: 0 }
  }
  // ---- 赤鬃猪王的专属动作 ----
  // 四蹄着地的姿势图（zhuwang_q：160×128，比站姿宽；stomp 原地跺脚、gallop 狂奔，都是朝右画的）
  function QM () { const q = MON.zhuwang_q; return q && q.img ? q : null }
  // 四只脚在图上的位置（朝右，按身高 sz 算）：近侧前、远侧前、近侧后、远侧后 —— 蓄力时按这个顺序依次跺
  const ZW_FEET = [[0.34, 1], [0.09, -3], [-0.41, 1], [-0.16, -3]]
  const ZW_LIFT = 0.05      // 四蹄图的脚底离图底还有一点，往下挪这么多才踩到地
  function puffAt (x, y, n, k) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2
      FX.push({ k: 'dust', x: x + Math.cos(a) * 10 * S, y: y + Math.sin(a) * 4 * S, vx: Math.cos(a) * (25 + rnd() * 25) * S * k, vy: -(6 + rnd() * 10) * S, t: 0, life: 0.4, r: (3 + rnd() * 2.5) * S * k })
    }
  }
  function zwFootDust (e, foot, back, n) {
    const q = e.quad
    const sz = e.size
    const fx = e.x + q.dir * foot[0] * sz
    const fy = e.y + foot[1] * S
    for (let i = 0; i < n; i++) {
      // back：只往身后扬（冲锋时）；否则往两边溅一小撮（原地跺脚）
      const vx = back ? -q.dir * (40 + rnd() * 45) * S : (rnd() - 0.5) * 60 * S
      FX.push({ k: 'dust', x: fx + (rnd() - 0.5) * 4 * S, y: fy, vx, vy: -(8 + rnd() * 16) * S, t: 0, life: back ? 0.42 : 0.36, r: (2.4 + rnd() * 2) * S })
    }
  }
  function zwQuadUpdate (e, dt) {
    const q = e.quad
    q.t += dt
    if (q.jolt > 0) q.jolt -= dt
    if (q.ram > 0) q.ram -= dt
    const L = e.lunge
    if (q.ph === 'stomp') {
      if (!L) { e.quad = null; return }
      if (Math.abs(P.x - e.x) > 4 * S) q.dir = P.x < e.x ? -1 : 1
      // 依次跺四只脚：每一脚身子一沉、落点扬一小撮土
      if (q.t >= 0.16 + q.n * 0.24) { zwFootDust(e, ZW_FEET[q.n % 4], false, 3); q.jolt = 0.08; q.n++ }
      // 鼻孔短促喷两团白气
      if (q.t >= 0.3 + q.sn * 0.55) {
        q.sn++
        const nx = e.x + q.dir * 0.47 * e.size
        const ny = e.y - (0.34 - ZW_LIFT) * e.size
        for (let i = 0; i < 2; i++) FX.push({ k: 'snort', x: nx, y: ny + i * 2 * S, vx: q.dir * (30 + rnd() * 18) * S, vy: (5 + rnd() * 8) * S, s: 2.4 * S, t: 0, life: 0.32 })
      }
      if (L.t >= L.wind) { q.ph = 'run'; q.t = 0; q.dir = L.x < e.x ? -1 : (L.x > e.x ? 1 : q.dir); q.ux = L.x - e.x; q.uy = L.y - e.y }
    } else if (q.ph === 'run') {
      // 狂奔：哪只蹄子刚踩地，土就从哪只蹄下往后扬
      const fr = Math.floor(q.t / 0.055) % 8
      if (fr !== q.lf) {
        q.lf = fr
        if (fr === 5) { zwFootDust(e, ZW_FEET[0], true, 2); zwFootDust(e, ZW_FEET[1], true, 1) }
        if (fr === 0) { zwFootDust(e, ZW_FEET[2], true, 2); zwFootDust(e, ZW_FEET[3], true, 1) }
      }
      if (!L) { q.ph = 'stop'; q.t = 0; zwFootDust(e, ZW_FEET[0], true, 2) }
    } else if (q.ph === 'stop') {
      // 收住：前蹄一撑，站起来（弹一下）
      if (q.t >= 0.16) { e.quad = null; e.sqT = SQ_DUR; e.sqA = 0.08 }
    }
  }
  // 当前该画哪张图、哪一帧、怎么挪：{ sheet, an, f, flip, dx, dy, rot, sx, sy }；不归这里管就返回 null
  function zwPose (e) {
    const sz = e.size
    const q = e.quad
    const Q = QM()
    if (q && Q) {
      const o = { sheet: Q, an: 'stomp', f: 0, flip: q.dir < 0, dx: 0, dy: ZW_LIFT * sz, rot: 0, sx: 1.02, sy: 0.97 }
      if (q.ph === 'stomp') {
        o.f = Math.floor(q.t / 0.09) % 8
        if (q.t < 0.14) { const k = q.t / 0.14; o.sy = 0.84 + 0.13 * k; o.sx = 1.1 - 0.08 * k }   // 刚趴下：一压
        if (q.jolt > 0) o.dy += 2.2 * S * Math.sin(Math.PI * q.jolt / 0.08)
        // 低着头冲你（上下方向的偏一点点，看得出要往哪冲）
        o.rot = Math.max(-0.12, Math.min(0.12, Math.atan2(P.y - e.y, Math.abs(P.x - e.x) + 30 * S) * 0.35))
      } else {
        o.an = 'gallop'
        o.f = q.ph === 'run' ? Math.floor(q.t / 0.055) % 8 : 6
        // 肩背随步子起伏：腾空那几帧高一点
        const st = (q.t / 0.44) % 1
        o.dy -= Math.abs(Math.sin(st * Math.PI * 2)) * 3 * S
        o.rot = Math.sin(st * Math.PI * 2) * 0.035
        o.sx = 1; o.sy = 1
        if (q.ux !== undefined) o.rot += Math.max(-0.25, Math.min(0.25, Math.atan2(q.uy, Math.abs(q.ux) + 1) * 0.5))
      }
      if (q.ram > 0) { const k = Math.sin(Math.PI * (1 - q.ram / 0.2)); o.dx += q.dir * 9 * S * k; o.rot += 0.07 * k }
      return o
    }
    const M = monOf(e)
    if (e.tusk && M && M.anims.tusk) {
      // 獠牙挑：起手前 80% 压低、低头亮牙（0 → 5 帧）；最后 20% 蹬直仰头（6、7）；到点（伤害那一帧）在最高处；挑完回站
      const T = e.tusk
      const o = { sheet: M, an: 'tusk', f: 0, flip: P.x < e.x, dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 }
      if (T.rel < 0) {
        const p = Math.min(1, e.ai.t / BOSS_KIT.zhuwang.basic.wind)
        if (p < 0.8) { const k = 1 - (1 - p / 0.8) * (1 - p / 0.8); o.f = Math.min(5, Math.floor(k * 6)); o.sy = 1 - 0.04 * k; o.sx = 1 + 0.03 * k } else { const k = (p - 0.8) / 0.2; o.f = k < 0.5 ? 6 : 7; o.sy = 0.96 + 0.11 * k; o.sx = 1.03 - 0.05 * k; o.dy = -5 * S * k }
      } else if (T.rel < 0.1) { const k = T.rel / 0.1; o.f = 7; o.sy = 1.07 - 0.07 * k; o.sx = 0.98 + 0.02 * k; o.dy = -5 * S * (1 - k) } else o.f = 8
      return o
    }
    return null
  }
  // ---- 序列帧特效 ----
  const VFX = opt.fx || {}
  // 特效按角色素材的像素比例画（特效是围着 88px 角色做的）
  const fxK = () => (RIGS.player ? rigK(RIGS.player) : 0.78 * S)
  function hasFx (key) { return !!(VFX[key] && VFX[key].img) }
  /** 播一次特效（一次性的按帧数定时长）；o: { ang 旋转弧度, scale, life 循环特效播多久 } */
  function playFx (key, x, y, o) {
    const F = VFX[key]
    if (!F || !F.img) return false
    o = o || {}
    FX.push({ k: 'vfx', key, x, y, ang: o.ang || 0, flip: !!o.flip, scale: o.scale || 1, t: 0, life: o.life || F.n * F.ms / 1000 })
    return true
  }
  /** 画特效的某一帧：t 秒；锚点对准 (x, y) */
  function drawFx (key, x, y, t, o) {
    const F = VFX[key]
    if (!F || !F.img) return false
    o = o || {}
    let f = Math.floor(t * 1000 / F.ms)
    f = F.loop ? f % F.n : Math.min(F.n - 1, f)
    const k = fxK() * (o.scale || 1)
    ctx.save()
    ctx.translate(x, y)
    if (o.ang) ctx.rotate(o.ang)
    if (o.flip) ctx.scale(-1, 1)
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
    try {
      ctx.drawImage(F.img, (f % F.cols) * F.w, Math.floor(f / F.cols) * F.h, F.w, F.h, -F.ax * k, -F.ay * k, F.w * k, F.h * k)
    } catch (e) {}
    ctx.restore()
    return true
  }
  let hitStop = 0
  // 携带的法术：服务端给 [{key, lv}]（老格式是纯 key 数组，按 1 级）
  const LV = { dash: 1 }
  const spells = ['dash']
  for (const it of stats.spells || ['fireball', 'heal']) {
    const k = typeof it === 'string' ? it : it && it.key
    if (!k || !SPELL_DEF[k] || spells.indexOf(k) >= 0) continue
    spells.push(k)
    LV[k] = Math.max(1, Math.min(C_SPELL_MAX_LV, Number(it && it.lv) || 1))
  }
  if (ZHEN_MAX) spells.push('zhen')
  if (DAN_MAX) spells.push('dan')
  if (FU_MAX) spells.push('fu')
  if (CUSTOM_ART) spells.push('custom')
  const pw = k => (1 + C_SPELL_STEP * ((LV[k] || 1) - 1)) * (k === 'dash' ? 1 : GF_SPELL_MUL) * (k === 'heal' ? DAN_MASTERY : 1)
  const CD = {}
  spells.forEach(k => { CD[k] = 0 })
  const ENEMY_ELEM = P0.bossElem || ''
  let counterTipT = 0

  const E = []      // 敌人
  const B = []      // 弹道
  const STK = []    // 落雷（预警 → 劈下）
  const FIRE = []   // 火圈
  const FRUIT = []  // 灵果
  const FX = []     // 特效：bolt / ring / text / after
  const SCHED = []  // 本波落雷时间表
  const PATCH = []  // 地上残留：zap 残雷 / vine 藤蔓 / crack 地裂 / water 涎水（踩进去有效果）
  const WAVES = []  // 首领放出的扩散环（大梦千秋）

  let phase = 'intro'   // intro / wave / break / boss / win / lose
  let wave = 0
  let phaseT = 0
  let total = 0
  let flash = 0
  let shake = 0
  let roarFlash = 0   // 猪王护体声浪：屏幕四周泛红
  // 镜头冲击：zoom 往里推一下再弹回；kx / ky 顺着打击方向顶一下
  const camKick = { zoom: 0, kx: 0, ky: 0 }
  function punchCam (zoom, ux, uy, d) {
    camKick.zoom = Math.max(camKick.zoom, zoom)
    if (ux || uy) { camKick.kx += ux * d * S; camKick.ky += uy * d * S }
  }
  // 击杀慢动作：slowMo 秒（真实时间）里游戏按 slowK 倍速走
  let slowMo = 0
  let slowK = 1
  function slowDown (sec, k) {
    if (slowMo <= 0 || k < slowK) slowK = k
    slowMo = Math.max(slowMo, sec)
  }
  // 手机震动（node 模拟里没有 wx）；同一时间只震一下
  let buzzT = 0
  function buzz (type) {
    if (buzzT > 0) return
    buzzT = 0.12
    try { if (typeof wx !== 'undefined' && wx.vibrateShort) wx.vibrateShort({ type: type || 'medium' }) } catch (er) {}
  }
  let boss = null
  let ended = false
  let running = false
  let raf = 0
  let lastTs = 0
  let hudT = 0
  let moveX = 0
  let moveY = 0
  let banner = { t1: P0.name || '天劫', t2: P0.taunt || '', life: 3.2 }
  let bot = false
  let stats2 = { hits: 0, strikesTaken: 0, by: {}, dealt: {} }
  // ---- 秘境 ----
  const MJ = P0.mode === 'mijing'
  const ICE = MJ && P0.terrain === 'ice'
  // 炎狱火山（terrain = 'lava'）：地上隔一会儿就有岩浆从裂缝里喷出来（先冒红圈），落下留一片火
  const LAVA = MJ && P0.terrain === 'lava'
  const BLADE = MJ && P0.terrain === 'blade'
  let lavaT = 4
  const ZHENHUO_ZONES = []  // 三昧真火持续火海：{ x, y, r, t, tick, dmg }
  const DMGK = (P0.dmgMul || 1)
  const BOSS_DMG = (P0.bossDmg || 0.05) * DMGK
  let floor = 0
  let floorType = ''
  let queue = []          // 本层还没出场的怪（每波数量）
  let loot = 0            // 场上捡到的灵石
  let doubled = false
  let chest = false       // 奇遇选了「古修遗府」（结算时送一件法宝）
  let trialT = 0
  const ORBS = []         // 掉在地上的灵石
  const FROST = []        // 寒气池
  const MIST = []         // 玄冰蛟喷出的冰雾团
  const FROST_KIT = !!(BOSS_KIT[P0.boss] && BOSS_KIT[P0.boss].basic.type === 'frostSpray')
  // 法宝加成（服务端 fighterStats 给）：冷却、暴击率和克制伤害
  const MOD = { cd: stats.cdMul || 1, crit: Math.max(0, Math.min(40, Number(stats.critPct) || 0)) / 100, elem: stats.elemPlus || 0 }
  if (MJ) banner = { t1: P0.name || '秘境', t2: '第一层', life: 2.6 }
  // ---- 斗法 ----
  const DUEL = P0.mode === 'duel'
  const OPP = P0.opp || {}
  const DUEL_T = P0.timeLimit || 90
  let clone = null
  if (DUEL) banner = { t1: '斗法', t2: (stats.name || '你') + '  VS  ' + (OPP.name || '分身'), life: 2.6 }
  // ---- 木人桩 ----
  const DUMMY = P0.mode === 'dummy'
  const DUMMY_N = Math.max(1, Math.min(3, Math.floor(Number(P0.dummies) || 1)))
  // 伤害统计：total 总伤害、basic 其中普攻、max 最高一击、t0 第一下的时间、log 近 5 秒每一下 [时间, 伤害]
  let DS = { total: 0, basic: 0, hits: 0, max: 0, maxCrit: false, t0: -1, log: [] }
  if (DUMMY) banner = { t1: '木人桩', t2: '随便打，打不坏', life: 2.2 }

  // ---------- 工具 ----------
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  function inArena (x, y, pad) {
    const rx = A.rx * shrink - (pad || 0)
    const ry = A.ry * shrink - (pad || 0) * (A.ry / A.rx)
    const dx = (x - A.cx) / rx
    const dy = (y - A.cy) / ry
    return dx * dx + dy * dy <= 1
  }
  function clampToArena (o, pad) {
    const rx = A.rx * shrink - (pad || 0)
    const ry = A.ry * shrink - (pad || 0) * (A.ry / A.rx)
    const dx = (o.x - A.cx) / rx
    const dy = (o.y - A.cy) / ry
    const d = Math.sqrt(dx * dx + dy * dy)
    if (d > 1) { o.x = A.cx + dx / d * rx; o.y = A.cy + dy / d * ry }
  }
  function randInArena (pad) {
    for (let i = 0; i < 30; i++) {
      const a = rnd() * Math.PI * 2
      const k = Math.sqrt(rnd())
      const x = A.cx + Math.cos(a) * A.rx * shrink * k
      const y = A.cy + Math.sin(a) * A.ry * shrink * k
      if (inArena(x, y, pad)) return { x, y }
    }
    return { x: A.cx, y: A.cy }
  }
  function edgePoint () {
    const a = rnd() * Math.PI * 2
    return { x: A.cx + Math.cos(a) * A.rx * shrink * 0.92, y: A.cy + Math.sin(a) * A.ry * shrink * 0.92 }
  }
  function text (x, y, s, color, size) { FX.push({ k: 'text', x, y, s, c: color, size: size || 13, t: 0, life: 0.9 }) }

  // ---------- 伤害 ----------
  function hurtPlayer (dmg, why, elem, mustCrit) {
    if ((P.invul > 0 && !(why === 'basic' && !P.dash) && why !== 'roar') || ended) return
    let d = dmg * (DUEL && elem ? elemMulDyn(elem, P.elem) : 1)
    // 斗法：分身也吃它兵器的暴击率
    let crit = false
    if (mustCrit || (DUEL && (why === 'basic' || why === 'spell') && OPP.critPct && rnd() < Math.min(40, OPP.critPct) / 100)) { d *= C_CRIT_MUL; crit = true; sfx('crit') }
    if (P.guardT > 0) d *= P.guardMul
    if (P.fatianT > 0) d *= C_FATIAN_DR
    if (P.danDrT > 0) d *= 0.7
    if (GF_DR_MUL < 1) d *= GF_DR_MUL
    // 玄水罩 / 丹符护盾：护盾先吃伤害
    if (P.shield > 0) {
      const eat = Math.min(P.shield, d)
      P.shield -= eat
      d -= eat
      if (d <= 0.5) { text(P.x, P.y - 40 * S, '护盾', '#7ec8ff', 12); return }
    }
    d = Math.max(1, Math.round(d))
    stats2.by[why] = (stats2.by[why] || 0) + d
    const prevHp = P.hp
    P.hp -= d
    P.hurtFlash = 0.25
    // 血条细节：延迟追赶 + 受击闪抖
    P.hpTrail = Math.max(P.hpTrail || prevHp, prevHp)
    P.hpTrailHold = 0.34
    // 蓄力期间受击打断；回春术期间受击中止回复
    if (C_CHG_INT && P.chg) {
      P.chg = null
      sfx('charge_stop')
      text(P.x, P.y - 54 * S, '蓄力打断！', '#ff8a6a', 13)
    }
    if (C_HEAL_INT && P.healT > 0) {
      P.healT = 0
      P.healPer = 0
      text(P.x, P.y - 54 * S, '回春中止！', '#ffb36b', 13)
    }
    // 挨打：手机震动（重的震得更重）+ 镜头一推
    const heavy = d >= P.maxHp * 0.08
    P.hpHitT = heavy || crit ? 0.28 : 0.18
    P.hpHitHeavy = !!(heavy || crit)
    pushHud(true)
    if (why !== 'fire' && why !== 'roar') emote('pain')
    if (why === 'roar') buzz('light')
    else if (why !== 'fire') { buzz(heavy || crit ? 'heavy' : 'medium'); punchCam(heavy ? 0.05 : 0.025, 0, 0, 0); if (heavy) sfx('thump') }
    // 受击后短暂无敌：避免一圈弹幕同时命中瞬间暴毙（火圈持续伤害不给无敌）
    // 分身的普攻连击（basic）和你打它一样，不触发也不受这个无敌限制
    if (why !== 'fire' && why !== 'basic' && why !== 'roar') P.invul = Math.max(P.invul, 0.4)
    stats2.hits++
    sfx('hurt')
    if (why !== 'fire' && why !== 'roar' && (heavy || crit || rnd() < 0.35)) sfx('vox:hurt')
    text(P.x, P.y - 40 * S, (crit ? '暴 ' : '') + '-' + d, crit ? '#ff3b3b' : '#ff6b6b', crit ? 16 : 14)
    // 受击硬直动作：出拳中不打断（霸体），其余时候抖一下
    if (why !== 'fire' && why !== 'roar' && (!P.act || P.act.kind !== 'atk')) {
      P.act = { kind: 'hurt', t: 0, dur: 0.24 }
      if (P.rig) P.rig.play('hurt', { dur: 0.24, restart: true })
    }
    if (P.hp <= 0) {
      P.hp = 0
      finish(false)
    }
  }
  // 玄冰锥冻住：动不了、出不了招（支持自定义时长 dur）；身上一层冰
  function freezeEnemy (e, dur) {
    if (e.dead || e.kind === 'node') return
    const t = dur != null ? dur : (e.boss ? 0.6 : (e.kind === 'clone' ? 1.2 : C_ICE_FRZ_T))
    if (!(e.frozenT > 0)) {
      // 冰晶：从脚底长到腰，每只怪的冰棱长得不一样
      e.icyS = []
      for (let i = 0; i < 5; i++) e.icyS.push({ ox: -0.8 + i * 0.4 + (rnd() - 0.5) * 0.18, h: 0.6 + rnd() * 0.5, w: 0.2 + rnd() * 0.12, tilt: (rnd() - 0.5) * 0.35 })
      e.frzMax = t
      e.frzAt = total
    } else e.frzMax = Math.max(e.frzMax || 0, e.frozenT, t)
    e.frozenT = Math.max(e.frozenT || 0, t)
    e.icy = true
    e.stunT = Math.max(e.stunT || 0, t)
    if (e.ai && e.ai.mode === 'wind') { e.ai.mode = 'recover'; e.ai.t = 0 }
    if (!e.boss) e.lunge = null
    e.wasFrozen = true
    text(e.x, e.y - (e.size || 30 * S) - 6 * S, '冻住！', '#bfe8ff', 14)
    sfx('freeze')
  }
  // 冰化开：冰晶碎成几片往外崩
  function iceShatter (e) {
    e.icy = false
    // 统计：解冻（不是被打死）时冻了多久，平衡模拟看
    if (!e.dead && e.frzAt != null) { const k = e.boss ? 'thawBoss' : (e.kind === 'clone' ? 'thawClone' : 'thawMinion'); (stats2[k] = stats2[k] || []).length < 20 && stats2[k].push(+(total - e.frzAt).toFixed(2)) }
    const sz = e.kind === 'clone' ? 54 * S : (e.size || 30 * S)
    const y = e.y - (e.hop || 0)
    sfx('shatter')
    playFx('ice_hit', e.x, y - sz * 0.25, { scale: 0.9 })
    const ps = []
    for (let i = 0; i < 10; i++) ps.push({ dx: (rnd() - 0.5) * sz * 0.7, dy: -rnd() * sz * 0.5, vx: (rnd() - 0.5) * 170 * S, vy: -(50 + rnd() * 120) * S, s: (2.5 + rnd() * 4) * S, r: rnd() * 6, vr: (rnd() - 0.5) * 14 })
    FX.push({ k: 'shard', x: e.x, y, ps, t: 0, life: 0.6 })
  }
  // 冰晶：从脚底往上包到腰（刚冻时 0.18 秒长上来，快化时裂纹闪）
  function drawIce (e, sz) {
    if (!e.icyS) return
    const g = Math.min(1, ((e.frzMax || 1) - e.frozenT) / 0.18)
    const H = sz * 0.5 * (0.25 + 0.75 * g)
    const W = sz * 0.36
    const x = e.x
    const base = e.y - (e.hop || 0) + 2 * S
    ctx.save()
    // 后面一整块冰
    ctx.beginPath()
    ctx.moveTo(x - W, base); ctx.lineTo(x - W * 0.96, base - H * 0.72); ctx.lineTo(x - W * 0.45, base - H)
    ctx.lineTo(x + W * 0.4, base - H * 0.9); ctx.lineTo(x + W, base - H * 0.66); ctx.lineTo(x + W, base); ctx.closePath()
    ctx.fillStyle = 'rgba(150,215,255,0.36)'; ctx.fill()
    ctx.lineWidth = 1.5 * S; ctx.strokeStyle = 'rgba(225,248,255,0.85)'; ctx.stroke()
    // 前面一圈冰棱：左面亮、右面暗、中间一道高光
    for (const c of e.icyS) {
      const cx = x + c.ox * W
      const cw = c.w * W * 1.6
      const tx = cx + c.tilt * H
      const ty = base - H * c.h
      ctx.beginPath(); ctx.moveTo(cx - cw, base); ctx.lineTo(tx, ty); ctx.lineTo(cx, base); ctx.closePath()
      ctx.fillStyle = 'rgba(205,240,255,0.72)'; ctx.fill()
      ctx.beginPath(); ctx.moveTo(cx, base); ctx.lineTo(tx, ty); ctx.lineTo(cx + cw, base); ctx.closePath()
      ctx.fillStyle = 'rgba(110,185,235,0.72)'; ctx.fill()
      ctx.beginPath(); ctx.moveTo(cx - cw, base); ctx.lineTo(tx, ty); ctx.lineTo(cx + cw, base)
      ctx.lineWidth = 1.2 * S; ctx.strokeStyle = 'rgba(235,250,255,0.9)'; ctx.stroke()
    }
    // 快化了：冰面裂纹一闪一闪
    if (e.frozenT < 0.6 && Math.sin(total * 30) > -0.3) {
      ctx.lineWidth = 1.2 * S; ctx.strokeStyle = 'rgba(255,255,255,0.95)'
      ctx.beginPath()
      ctx.moveTo(x - W * 0.5, base - H * 0.15); ctx.lineTo(x - W * 0.2, base - H * 0.5); ctx.lineTo(x - W * 0.35, base - H * 0.8)
      ctx.moveTo(x + W * 0.55, base - H * 0.1); ctx.lineTo(x + W * 0.25, base - H * 0.45); ctx.lineTo(x + W * 0.45, base - H * 0.7)
      ctx.stroke()
    }
    ctx.restore()
  }
  // 火弹术炸飞：小怪沿方向腾空飞出一段，落地扬尘；首领只后仰一下；阵眼 / 护体 / 斗法分身不动
  function launch (e, ux, uy, d, top, dur, how) {
    if (e.kind === 'node' || e.kind === 'clone' || e.shielded) return
    if (e.dead) { if (!e.boss) flyCorpse(e, ux, uy, d, top, how); return }
    if (e.boss || e.kind === 'dummy') { e.leanT = 0.35; e.leanDir = ux >= 0 ? 1 : -1; stats2.lean = (stats2.lean || 0) + 1; return }
    stats2.launch = (stats2.launch || 0) + 1
    e.fly = { t: 0, dur, x0: e.x, y0: e.y, x1: e.x + ux * d, y1: e.y + uy * d * 0.85, top, dir: ux >= 0 ? 1 : -1 }
    e.kbT = 0; e.jx = 0
    e.stunT = Math.max(e.stunT || 0, dur + 0.15)
    if (e.ai && (e.ai.mode === 'wind' || e.ai.mode === 'leap')) { e.ai.mode = 'recover'; e.ai.t = 0 }
  }
  // 火弹打死的小怪：残影（不在 E 里，不参与任何结算）沿方向飞出、翻滚、淡掉，落点冒一团烟
  let deferPoof = false
  function flyCorpse (e, ux, uy, d, top, how) {
    if (e.corpse) return
    e.corpse = true
    const g = Object.assign({}, e, { ghost: true, dead: false, frozenT: 0, icyS: null, icy: false, shout: null, ai: null, lunge: null, charge: null, ma: null, quad: null, tusk: null, elite: false, eshield: 0, slowT: 0, rootT: 0, stunT: 0, flash: 0.12, white: 0.12, fade: 1, hop: 0, lean: 0 })
    const k = 1.25   // 死了飞得比活着远一点
    FX.push({ k: 'corpse', g, t: 0, life: 0.55, x0: e.x, y0: e.y, x1: e.x + ux * d * k, y1: e.y + uy * d * k * 0.85, top: top * 1.2, dir: ux >= 0 ? 1 : -1, poof: !!e.poofLater, size: e.size })
    stats2.corpse = stats2.corpse || { direct: 0, splash: 0 }
    stats2.corpse[how || 'direct']++
  }
  // crit：必定暴击（火弹术）
  // 受击变形：先被打扁（变宽变矮），再弹成瘦高，来回两下停住。amp 越大越夸张，首领减半
  const SQ_DUR = 0.32
  function squish (e, amp) {
    const a = amp * (e.boss ? 0.5 : 1)
    if (!(e.sqT > 0) || a >= (e.sqA || 0) * (e.sqT / SQ_DUR)) { e.sqT = SQ_DUR; e.sqA = a }
  }
  function sqScale (e) {
    if (!(e.sqT > 0)) return null
    const k = 1 - e.sqT / SQ_DUR
    const v = e.sqA * Math.cos(k * Math.PI * 2.6) * Math.pow(1 - k, 1.6)
    return [1 + v, 1 - v * 1.15]
  }
  function hurtEnemy (e, dmg, color, elem, basic, crit, light) {
    if (e.hp <= 0) return
    // 斗法：分身和你一样，挨一下法术有 0.4 秒无敌（公平）；普攻连击不受这个限制，也不触发它
    if (e.kind === 'clone' && !basic) { if (e.invul > 0) return; e.invul = 0.4 }
    if (e.kind === 'clone') { e.hitAt = (e.hitAt || []).filter(t => total - t < 1.2); e.hitAt.push(total) }
    e.lastHit = total
    if (e.shielded) { e.wardHit = 0.3; if (counterTipT <= 0) { counterTipT = 1.2; text(e.x, e.y - e.size * 0.9, '护体中！先打阵眼', '#9fd4ff', 13) } return }
    let m = elemMulDyn(elem, e.elem)
    if (m > 1) m += MOD.elem
    if (m > 1 && counterTipT <= 0) { counterTipT = 2.5; text(e.x, e.y - e.size * 0.95, elem + '克' + e.elem + '！', ELEM_COLOR[elem] || '#fff', 14) }
    // 精英「五行护体」：不是克制属性只吃一半
    if (e.affix === 'elem' && !(m > 1)) m *= 0.5
    let raw = dmg * m
    if (P.danAtkT > 0) raw *= P.danAtkMul
    if (P.fatianT > 0) raw *= C_FATIAN_ATK
    if (e.guardT > 0) raw *= 0.5
    if (e.kind === 'clone' && e.fatianT > 0) raw *= C_FATIAN_DR
    if (e.kind === 'clone' && e.danDrT > 0) raw *= 0.7
    if (e.kind === 'clone' && e.gfDrMul && e.gfDrMul < 1) raw *= e.gfDrMul
    let isCrit = !!crit || (MOD.crit && rnd() < MOD.crit)
    if (isCrit) {
      raw *= light === SWORD_LIGHT.gold ? (C_CRIT_MUL + 0.4) : C_CRIT_MUL; color = '#ff5a5a'; sfx('crit')
      // 剑修暴击攒剑意（非三光分剑自身触发，且 0.4s 冷却防群攻暴击瞬间满格）
      if (!light && JIAN_ON && total - (P.jyCritAt || -9) > 0.4) { P.jyCritAt = total; jianAdd(1) }
    }
    // 精英「护盾」：先打掉护盾
    if (e.eshield > 0) {
      const eat = Math.min(e.eshield, raw)
      e.eshield -= eat
      raw -= eat
      if (raw <= 0.5) { e.flash = 0.08; return }
    }
    const d = Math.max(1, Math.round(raw))
    stats2.dealt[basic ? 'basic' : 'other'] = (stats2.dealt[basic ? 'basic' : 'other'] || 0) + d
    if (light === SWORD_LIGHT.cyan) P.hp = Math.min(P.maxHp, P.hp + Math.min(e.hp, d) * 0.03)
    if (light === SWORD_LIGHT.violet && e.hp > d && e.kind !== 'node') {
      if (!(e.sleepT > 0)) text(e.x, e.y - e.size, '睡眠', light, 12)
      e.sleepT = 1
    }
    const prevEhp = e.hp
    e.hp -= d
    e.hpTrail = Math.max(e.hpTrail === undefined ? prevEhp : e.hpTrail, prevEhp)
    e.hpTrailHold = 0.26
    e.hpHitT = isCrit ? 0.24 : 0.15
    if (e.boss && (isCrit || total - (e._hudAt || -9) > 0.09)) { e._hudAt = total; pushHud(true) }
    // 木人桩：记伤害、晃一下，血立刻补满（打不坏）
    if (e.kind === 'dummy') { dummyHit(e, d, isCrit, basic); e.hp = e.maxHp }
    e.flash = 0.12
    squish(e, isCrit ? 0.26 : 0.16)
    if (isCrit) punchCam(0.035, 0, 0, 0)
    monAct(e, 'hurt')
    text(e.x, e.y - e.size * 0.6, (isCrit ? '暴 ' : '') + d, color || '#ffe08a', (e.boss ? 15 : 12) + (isCrit ? 3 : 0))
    if (e.hp <= 0) {
      e.hp = 0
      e.dead = true
      if (e.icy) iceShatter(e)
      if (e.kind === 'firerat') FIRE.push({ x: e.x, y: e.y, r: 16 * S, t: 0, life: 3.5 })
      // 击杀慢动作：首领最长、精英 / 斗法分身其次、小怪一闪
      if (e.boss || e.kind === 'clone') { slowDown(1.3, 0.22); punchCam(0.1, 0, 0, 0); buzz('heavy'); sfx('kill') } else if (e.elite) { slowDown(0.4, 0.3); punchCam(0.05, 0, 0, 0); buzz('medium'); sfx('kill') } else slowDown(0.09, 0.4)
      sfx('poof')
      // 火弹打死的小怪：烟留到残影落地再冒（首领 / 分身 / 阵眼不飞，照常当场冒）
      if (deferPoof && !e.boss && e.kind !== 'clone' && e.kind !== 'node') e.poofLater = true
      else if (!playFx('poof', e.x, e.y - e.size * 0.35, { scale: Math.max(0.8, e.size / (40 * S)) })) FX.push({ k: 'ring', x: e.x, y: e.y, r: e.size * 0.6, c: 'rgba(180,160,255,', t: 0, life: 0.5 })
      if (MJ) mjOnKill(e)
      if (e.boss) finish(true)
    }
  }

  // ---------- 生成 ----------
  // 木人桩：1 个立在场地中间偏上；3 个排成品字（打分剑、溅射、火弹炸飞看得出来）
  function startDummy () {
    phase = 'dummy'; phaseT = 0
    const at = DUMMY_N === 1
      ? [[0, -0.3]]
      : [[0, -0.42], [-0.42, -0.08], [0.42, -0.08]]
    for (const [kx, ky] of at) {
      E.push({
        kind: 'dummy', elem: '', x: A.cx + kx * A.rx, y: A.cy + ky * A.ry, r: 12 * S, size: 62 * S,
        hp: 1e6, maxHp: 1e6, spd: 0, slowT: 0, rootT: 0, stunT: 0, hitCd: 0, flash: 0, bob: 0, wobT: 0, wobDir: 1
      })
    }
    sfx('thump')
  }
  function dummyHit (e, d, crit, basic) {
    if (DS.t0 < 0) DS.t0 = total
    DS.total += d
    DS.hits++
    if (basic) DS.basic += d
    if (d > DS.max) { DS.max = d; DS.maxCrit = !!crit }
    DS.log.push([total, d])
    e.wobT = 0.5
    e.wobDir = P.x <= e.x ? 1 : -1
  }
  // 近 5 秒的秒伤（刚开打不满 5 秒时按实际时长算，最少按 1 秒）；平均秒伤 = 总伤害 / 第一下到现在
  function dummyView () {
    while (DS.log.length && total - DS.log[0][0] > 5) DS.log.shift()
    const recent = DS.log.reduce((a, x) => a + x[1], 0)
    const span = DS.t0 < 0 ? 1 : Math.max(1, Math.min(5, total - DS.t0))
    return {
      total: DS.total, hits: DS.hits, max: DS.max, maxCrit: DS.maxCrit,
      dps: DS.log.length ? Math.round(recent / span) : 0,
      avg: DS.t0 < 0 ? 0 : Math.round(DS.total / Math.max(1, total - DS.t0)),
      basicPct: DS.total ? Math.round(DS.basic * 100 / DS.total) : 0,
      secs: DS.t0 < 0 ? 0 : Math.floor(total - DS.t0)
    }
  }
  function spawnMinion () {
    const p = edgePoint()
    E.push({
      kind: 'minion', elem: ENEMY_ELEM, x: p.x, y: p.y, r: 9 * S, size: 30 * S, slowT: 0, rootT: 0, stunT: 0,
      hp: P0.minionHp || 60, maxHp: P0.minionHp || 60,
      spd: (30 + rnd() * 14) * S, hitCd: 0, flash: 0, bob: rnd() * 6
    })
  }
  function spawnBoss () {
    const hp = P0.bossHp || 2000
    boss = {
      kind: 'boss', boss: true, elem: ENEMY_ELEM, slowT: 0, rootT: 0, stunT: 0, x: A.cx, y: A.cy - A.ry * 0.55 * shrink, r: 22 * S, size: 78 * S,
      hp, maxHp: hp, spd: 26 * S, hitCd: 0, flash: 0, bob: 0,
      skillT: 4, slamT: 6, lungeT: 4, lunge: null, stacks: 0, stackT: 0, phase2: false, eat: 0
    }
    E.push(boss)
  }

  // 一波落雷时间表：9 道均匀撒在 2s ~ 25s；第三波成对落下
  function scheduleWave (w) {
    SCHED.length = 0
    const n = Math.max(1, Math.round((P0.strikes || 27) / 3))
    const t0 = 2
    const t1 = WAVE_SEC - 3
    for (let i = 0; i < n; i++) {
      const at = t0 + (t1 - t0) * (i + 0.5) / n + (rnd() - 0.5) * 1.2
      SCHED.push({ at, pair: w === 3 })
    }
    SCHED.sort((a, b) => a.at - b.at)
  }
  function addStrike (targetPlayer, warn) {
    let x, y
    if (targetPlayer) {
      // 预判：落在你前进方向上一点
      x = P.x + P.vx * 0.55 + (rnd() - 0.5) * 30 * S
      y = P.y + P.vy * 0.55 + (rnd() - 0.5) * 22 * S
      const o = { x, y }
      clampToArena(o, 6 * S)
      x = o.x; y = o.y
    } else {
      const p = randInArena(10 * S); x = p.x; y = p.y
    }
    STK.push({ x, y, r: 27 * S, warn: warn || 1.0, t: 0, hit: false })
  }
  function strikeLand (s) {
    s.hit = true
    if (s.kind) { bossHazardLand(s); return }
    shake = 0.25
    if (MJ && s.slam) {
      // 秘境首领的震地 / 重砸：冲击环，不是天雷
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.1, c: 'rgba(255,170,120,', t: 0, life: 0.5 })
    } else {
      flash = 0.18
      FX.push({ k: 'bolt', x: s.x, y: s.y, t: 0, life: 0.32, seed: rnd() * 1000 })
      playFx('thunder', s.x, s.y + 2 * S, { scale: 1.1 })
      sfx('thunder')
      // 雷落地后残留一片电弧，噼啪 2.6 秒：踩进去麻（减速 + 小伤害）
      PATCH.push({ kind: 'zap', x: s.x, y: s.y, r: s.r * 0.95, t: 0, life: 2.6, tick: 0, seed: rnd() * 1000 })
    }
    FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r, c: 'rgba(170,210,255,', t: 0, life: 0.45 })
    if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) {
      stats2.strikesTaken++
      // 心魔重砸按心魔伤害算（不吃天雷减伤）；天雷吃「近期坚持」减伤
      if (s.slam) hurtPlayer(P.maxHp * (MJ ? BOSS_DMG : (P0.bossDmg || 0.08)) * 1.5, 'slam')
      else hurtPlayer(P.maxHp * (P0.strikeDmg || 0.1) * (1 - red), 'strike')
    }
    // 天雷不长眼：小心魔也会被劈
    for (const e of E) {
      if (!e.boss && !e.dead && Math.hypot((e.x - s.x) / s.r, (e.y - s.y) / (s.r * 0.7)) < 1.1) hurtEnemy(e, e.maxHp * 0.6, '#aad2ff')
    }
    if (P0.fire && !s.slam) FIRE.push({ x: s.x, y: s.y, r: 20 * S, t: 0, life: 9 })
  }

  // ---------- 阶段 ----------
  function startWave (w) {
    wave = w
    phase = 'wave'
    phaseT = 0
    if (P0.shrink) shrink = [1, 0.88, 0.78][w - 1] || 0.78
    scheduleWave(w)
    const mins = (P0.minions || [3, 4, 5])[w - 1] || 3
    for (let i = 0; i < mins; i++) spawnMinion()
    banner = { t1: '第 ' + ['一', '二', '三'][w - 1] + ' 波天雷', t2: w === 3 ? '雷霆成双，留神！' : '看准地上的预警圈，及时闪开', life: 2.2 }
    clampToArena(P, P.r)
  }
  function startBoss () {
    phase = 'boss'
    phaseT = 0
    // 小心魔归位，心魔现身
    for (const e of E) if (!e.boss) { e.dead = true; FX.push({ k: 'ring', x: e.x, y: e.y, r: e.size * 0.5, c: 'rgba(160,140,220,', t: 0, life: 0.4 }) }
    STK.length = 0
    FIRE.length = 0
    spawnBoss()
    banner = { t1: '心魔 · ' + (P0.bossName || '心魔'), t2: P0.bossLine || '', life: 3.4 }
  }
  function finish (win) {
    if (ended) return
    ended = true
    if (P.chg) { P.chg = null; sfx('charge_stop') }
    sfx(win ? 'win' : 'lose')
    phase = win ? 'win' : 'lose'
    phaseT = 0
    banner = win
      ? { t1: '渡劫成功', t2: '突破' + (P0.targetName || ''), life: 99 }
      : { t1: '渡劫失败', t2: '失败不掉修为，回去练一次再来', life: 99 }
    if (MJ) banner = win ? { t1: '秘境通关', t2: P0.name || '', life: 99 } : { t1: '力竭', t2: '止步第 ' + floor + ' 层', life: 99 }
    if (DUEL) banner = win ? { t1: '斗法胜', t2: '胜过 ' + (OPP.name || '分身'), life: 99 } : { t1: '斗法负', t2: '输了不掉任何东西，再练练', life: 99 }
    pushHud(true)
    setTimeout(() => {
      try {
        opt.onEnd && opt.onEnd({
          win, ms: Math.round(total * 1000 / speedMul), hits: stats2.hits, strikesTaken: stats2.strikesTaken,
          hpPct: Math.round(P.hp * 100 / P.maxHp), floor, loot, doubled,
          oppHpPct: clone ? Math.round(clone.hp * 100 / clone.maxHp) : 0,
          chest
        })
      } catch (e) {}
    }, 1400)
  }

  // ---------- 法术 ----------
  function aimAt (e) {
    if (!e) return { x: DIR_VEC[P.dir][0], y: DIR_VEC[P.dir][1] }
    const l = dist(P, e) || 1
    return { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
  }
  function nearestEnemy (range, visibleSwordTarget) {
    let best = null
    let bd = range || 1e9
    for (const e of E) {
      // 护体中的首领打不动：自动瞄准跳过它（去打阵眼和小怪）
      if (e.dead || e.shielded) continue
      if (visibleSwordTarget && !swordTargetInView(e)) continue
      const d = dist(P, e)
      if (d < bd) { bd = d; best = e }
    }
    return best
  }
  // 满级（LV >= C_SPELL_MAX_LV）火弹术 / 玄冰锥支持按住蓄力 + 拖动方向放出
  function canCharge (k) {
    return (k === 'fireball' || k === 'ice') && (LV[k] || 1) >= C_SPELL_MAX_LV && !ended && phase !== 'intro' && P.stunT <= 0 && (k in CD) && CD[k] <= 0 && !P.dash
  }
  function startCharge (k) {
    if (!canCharge(k)) return false
    const ne = nearestEnemy(420 * S)
    const a = aimAt(ne)
    P.chg = { k, t: 0, dx: a.x, dy: a.y, aimed: false }
    P.dir = dirOf(a.x, a.y)
    P.face = a.x < -0.1 ? -1 : (a.x > 0.1 ? 1 : P.face)
    sfx(k === 'ice' ? 'charge_ice' : 'charge_fire')
    pushHud(true)
    return true
  }
  function aimCharge (dx, dy) {
    if (!P.chg) return
    const l = Math.hypot(dx, dy)
    if (l < 0.05) return
    P.chg.dx = dx / l
    P.chg.dy = dy / l
    P.chg.aimed = true
    P.dir = dirOf(P.chg.dx, P.chg.dy)
    P.face = P.chg.dx < -0.1 ? -1 : (P.chg.dx > 0.1 ? 1 : P.face)
  }
  function releaseCharge () {
    const chg = P.chg
    if (!chg) return false
    P.chg = null
    sfx('charge_stop')
    return cast(chg.k, { chargeT: chg.t, dir: chg.aimed ? { x: chg.dx, y: chg.dy } : null })
  }
  function cast (k, optCast) {
    if (ended || phase === 'intro' || !(k in CD)) return false
    if (P.stunT > 0) return false
    if (k === 'dash') {
      if (P.dashChg <= 0 || P.dashGap > 0 || P.dash) return false
      if (P.chg) { P.chg = null; sfx('charge_stop') }
    } else if (CD[k] > 0) return false
    if (k === 'zhen') return placeZhen()
    if (k === 'dan') return castDan()
    if (k === 'fu') return castFu()
    if (k === 'custom') return castCustomArt()
    const chargeT = (optCast && optCast.chargeT) || 0
    const customDir = optCast && optCast.dir
    if (k === 'dash') {
      let dx = moveX
      let dy = moveY
      if (Math.hypot(dx, dy) < 0.2) { dx = DIR_VEC[P.dir][0]; dy = DIR_VEC[P.dir][1] }
      const l = Math.hypot(dx, dy) || 1
      P.dash = { dx: dx / l, dy: dy / l, t: 0.18 }
      P.invul = Math.max(P.invul, C_DASH_INVUL)
      P.dashChg = Math.max(0, P.dashChg - 1)
      P.dashGap = C_DASH_GAP
      // 身法打断出拳 / 硬直（闪避优先）
      P.act = null
      P.dir = dirOf(dx, dy)
      playFx('dash', P.x, P.y + 2 * S, { flip: dx < 0 })
      FX.push({ k: 'after', x: P.x, y: P.y, t: 0, life: 0.35, snap: P.rig ? Object.assign(P.rig.snap(), { dir: P.dir }) : null })
    } else if (k === 'fireball' || k === 'ice') {
      const e = nearestEnemy(420 * S)
      const a = customDir || aimAt(e)
      const ice = k === 'ice'
      const lvMax = (LV[k] || 1) >= C_SPELL_MAX_LV
      const tier = lvMax ? (chargeT >= C_CHG_T3 ? 3 : (chargeT >= C_CHG_T2 ? 2 : 1)) : 1
      recoil(a.x, a.y, (ice ? 7 : 10) * (1 + (tier - 1) * 0.35))
      if (ice) {
        B.push({
          x: P.x, y: P.y - 22 * S, vx: a.x * (260 + (tier - 1) * 35) * S, vy: a.y * (260 + (tier - 1) * 35) * S,
          r: 6 * S * (tier === 3 ? 1.55 : (tier === 2 ? 1.3 : 1)),
          scale: tier === 3 ? 1.55 : (tier === 2 ? 1.3 : 1),
          dmg: P.atk * C_ICE_DMG * pw(k) * (tier === 3 ? C_ICE_DMG3 : (tier === 2 ? C_ICE_DMG2 : 1)),
          mine: true, fire: false, ice: true, elem: SPELL_DEF[k].elem, life: 2.2,
          iceTier: tier
        })
      } else {
        // 火弹术：瞬放 / 二档 / 三档暴击率、伤害与体积倍率均读取动态技能配置
        const dmgMul = tier === 3 ? C_FB_DMG3 : (tier === 2 ? C_FB_DMG2 : 1)
        const volScale = tier === 3 ? C_FB_SC3 : (tier === 2 ? C_FB_SC2 : 1)
        const critProb = tier === 3 ? C_FB_CRIT3 : (tier === 2 ? C_FB_CRIT2 : C_FB_CRIT1)
        B.push({
          x: P.x, y: P.y - 22 * S, vx: a.x * 210 * S, vy: a.y * 210 * S,
          r: 8 * S * volScale, scale: volScale,
          dmg: P.atk * C_FB_DMG * pw(k) * dmgMul, mine: true,
          fire: true, ice: false, elem: SPELL_DEF[k].elem, life: 2.2,
          crit: rnd() < critProb
        })
      }
    } else if (k === 'heal') {
      P.healT = C_HEAL_DUR
      P.healPer = P.maxHp * C_HEAL_BASE * pw(k) * (DUEL ? C_HEAL_DUEL : 1) / Math.max(0.5, C_HEAL_DUR)
      for (let i = 0; i < 10; i++) healMote(P.x, P.y, 54 * S)
    } else if (k === 'guard') {
      P.guardT = C_GUARD_DUR * pw(k)
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 26 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
    } else if (k === 'spike') {
      // 戊土锥：朝最近的敌人方向扇形突刺，击退
      const a = aimAt(nearestEnemy(260 * S))
      const ang = Math.atan2(a.y, a.x)
      recoil(a.x, a.y, 8)
      // 沿出手方向冒三簇石锥
      if (hasFx('spike')) for (let i = 1; i <= 3; i++) playFx('spike', P.x + Math.cos(ang) * 30 * i * S, P.y + Math.sin(ang) * 30 * i * S * 0.85 + 4 * S, { scale: 0.45 + 0.1 * i })
      else FX.push({ k: 'spike', x: P.x, y: P.y, ang, t: 0, life: 0.45 })
      for (const e of E) {
        if (e.dead) continue
        const dx = e.x - P.x
        const dy = (e.y - P.y) / 0.85
        const d = Math.hypot(dx, dy)
        let da = Math.abs(Math.atan2(dy, dx) - ang)
        if (da > Math.PI) da = Math.PI * 2 - da
        if (d < 100 * S + e.r && da < 0.75) {
          hurtEnemy(e, P.atk * C_SPIKE_DMG * pw(k), ELEM_COLOR.土, '土')
          spray(e.x, e.y - e.size * 0.35, dx / (d || 1), dy / (d || 1), 10, true, '土', e.y + 2 * S)
          const kb = (e.boss ? 14 : 34) * S
          e.x += dx / (d || 1) * kb
          e.y += dy / (d || 1) * kb * 0.85
          clampToArena(e, e.r)
        }
      }
    } else if (k === 'vine') {
      const e = nearestEnemy(280 * S)
      if (!e) return false
      e.rootT = Math.max(e.rootT || 0, C_VINE_ROOT * pw(k) * (e.boss ? 0.5 : 1))
      hurtEnemy(e, P.atk * C_VINE_DMG * pw(k), ELEM_COLOR.木, '木')
      FX.push({ k: 'vine', x: P.x, y: P.y - 20 * S, tx: e.x, ty: e.y - e.size * 0.3, t: 0, life: 0.5 })
      playFx('vine', e.x, e.y + 2 * S, { scale: Math.max(0.9, e.size / (45 * S)) })
    } else if (k === 'palm') {
      if (!playFx('zap', P.x, P.y - 20 * S, { scale: 1.1 })) {
        FX.push({ k: 'ring', x: P.x, y: P.y, r: 60 * S, c: 'rgba(255,230,120,', t: 0, life: 0.45 })
        FX.push({ k: 'bolt', x: P.x, y: P.y, t: 0, life: 0.25, seed: rnd() * 1000 })
      }
      for (const e of E) {
        if (e.dead || Math.hypot(e.x - P.x, (e.y - P.y) / 0.85) > 62 * S + e.r) continue
        hurtEnemy(e, P.atk * C_PALM_DMG * pw(k), ELEM_COLOR.木, '木')
        { const l = Math.hypot(e.x - P.x, e.y - P.y) || 1; spray(e.x, e.y - e.size * 0.35, (e.x - P.x) / l, (e.y - P.y) / l, 8, false, '金', e.y + 2 * S) }
        e.stunT = Math.max(e.stunT || 0, e.boss ? C_PALM_STUN * 0.5 : C_PALM_STUN)
      }
    } else if (k === 'shield') {
      P.shield = P.maxHp * C_SHIELD_PCT * pw(k)
      P.shieldT = C_SHIELD_DUR
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 30 * S, c: 'rgba(126,200,255,', t: 0, life: 0.6 })
    } else if (k === 'sword') {
      P.swordsT = C_SWORD_DUR
      P.swordCd = 0
    } else if (k === 'zhenhuo') {
      const e = nearestEnemy(360 * S)
      const tx = e ? e.x : P.x + DIR_VEC[P.dir][0] * 90 * S
      const ty = e ? e.y : P.y + DIR_VEC[P.dir][1] * 60 * S
      const rad = 78 * S
      ZHENHUO_ZONES.push({ x: tx, y: ty, r: rad, t: C_ZHENHUO_DUR, tick: 0, dmg: P.atk * C_ZHENHUO_DMG * pw(k), own: 'p' })
      FX.push({ k: 'ring', x: tx, y: ty, r: rad, c: 'rgba(255,110,40,', t: 0, life: 0.65 })
      shake = Math.max(shake, 0.25)
    } else if (k === 'yishan') {
      const e = nearestEnemy(340 * S)
      const tx = e ? e.x : P.x + DIR_VEC[P.dir][0] * 80 * S
      const ty = e ? e.y : P.y + DIR_VEC[P.dir][1] * 55 * S
      const rad = 96 * S
      FX.push({ k: 'ring', x: tx, y: ty, r: rad, c: 'rgba(217,168,106,', t: 0, life: 0.7 })
      FX.push({ k: 'ring', x: tx, y: ty, r: rad * 0.5, c: 'rgba(255,220,140,', t: 0, life: 0.5 })
      shake = Math.max(shake, 0.45)
      for (const t2 of E) {
        if (t2.dead) continue
        if (Math.hypot(t2.x - tx, (t2.y - ty) / 0.8) <= rad + t2.r) {
          hurtEnemy(t2, P.atk * C_YISHAN_DMG * pw(k), ELEM_COLOR.土, '土')
          if (t2.kind !== 'node') t2.stunT = Math.max(t2.stunT || 0, C_YISHAN_STUN * (t2.boss ? 0.6 : 1))
        }
      }
    } else if (k === 'yinlei') {
      const alive = E.filter(x => !x.dead && dist(P, x) < 360 * S).sort((a, b) => dist(P, a) - dist(P, b))
      for (let i = 0; i < 3; i++) {
        const tg = alive[i % Math.max(1, alive.length)]
        const tx = tg ? tg.x : P.x + (rnd() - 0.5) * 140 * S
        const ty = tg ? tg.y : P.y + (rnd() - 0.5) * 100 * S
        FX.push({ k: 'bolt', x: tx, y: ty, t: 0, life: 0.42, seed: (rnd() * 9999) | 0 })
        FX.push({ k: 'ring', x: tx, y: ty, r: 46 * S, c: 'rgba(175,140,255,', t: 0, life: 0.45 })
        for (const t2 of E) {
          if (t2.dead) continue
          if (Math.hypot(t2.x - tx, (t2.y - ty) / 0.8) <= 48 * S + t2.r) {
            hurtEnemy(t2, P.atk * C_YINLEI_DMG * pw(k), ELEM_COLOR.木, '木')
            if (t2.kind !== 'node') t2.slowT = Math.max(t2.slowT || 0, 2.5)
          }
        }
      }
      shake = Math.max(shake, 0.3)
    } else if (k === 'fatian') {
      P.fatianT = C_FATIAN_DUR
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 72 * S, c: 'rgba(255,214,107,', t: 0, life: 0.7 })
      text(P.x, P.y - 62 * S, '法天象地！', '#ffe08a', 15)
      shake = Math.max(shake, 0.25)
    }
    if (k === 'dash') {
      jianAdd(1)
      // 两层充能：若当前没有在走恢复倒计时，开启一层恢复
      if (CD.dash <= 0) CD.dash = spellCdOf('dash')
    } else {
      CD[k] = spellCdOf(k) * MOD.cd
    }
    swRecall()
    if (k !== 'dash') { shout(SPELL_DEF[k].name + '！', ELEM_COLOR[SPELL_DEF[k].elem] || '#9ff0ff'); sfx('vox:' + k) }
    sfx({ dash: 'dash', fireball: 'fire_cast', ice: 'ice_cast', heal: 'heal', guard: 'guard', spike: 'spike', vine: 'vine', palm: 'zap', shield: 'shield', sword: 'sword_fly', zhenhuo: 'boom', yishan: 'thump', yinlei: 'thunder', fatian: 'guard' }[k] || 'cast')
    if (k !== 'dash') {
      // 掐诀施法：蓄力拖动方向时朝拖动方向释放，否则面向最近目标
      if (customDir) {
        P.dir = dirOf(customDir.x, customDir.y)
        P.face = customDir.x < -0.1 ? -1 : (customDir.x > 0.1 ? 1 : P.face)
      } else {
        const tg = nearestEnemy(420 * S)
        if (tg) P.dir = dirOf(tg.x - P.x, tg.y - P.y)
      }
      const castDur = chargeT >= 2 ? 0.44 : 0.36
      const castAnim = chargeT > 0 ? 'release' : 'cast'
      P.act = { kind: 'cast', t: 0, dur: castDur }
      if (P.rig) P.rig.play(castAnim, { dur: castDur, restart: true })
      FX.push({ k: 'sigil', x: P.x, y: P.y, c: ELEM_COLOR[SPELL_DEF[k].elem] || '#9ff0ff', t: 0, life: 0.5 })
    }
    pushHud(true)
    return true
  }

  // ---------- 普攻：三段连击 ----------
  function canAct () {
    return !ended && !P.dash && !P.chg && P.frozenT <= 0 && P.stunT <= 0 && phase !== 'intro'
  }
  function tickAttack (dt) {
    if (P.atkBuf > 0) P.atkBuf -= dt
    if (P.comboT > 0) { P.comboT -= dt; if (P.comboT <= 0) P.combo = 0 }
    if (P.hand && !(P.act && P.act.kind === 'atk') && !(P.comboT > 0)) handOff()
    if (P.splitReady > 0) { P.splitReady -= dt; if (P.splitReady <= 0) P.splitReady = 0 }
    if (P.shownT > 0) { P.shownT -= dt; if (P.shownT <= 0) P.shownCombo = 0 }
    if (P.shout) P.shout.t += dt
    if (P.emote) P.emote.t += dt
    if (P.lean) { P.lean.t += dt; if (P.lean.t >= P.lean.dur) P.lean = null }
    const act = P.act
    if (act) {
      act.t += dt
      if (act.kind === 'atk' && !act.hit && !trackTarget(act)) {
        // 收招了：这一下不算
      } else if (act.kind === 'atk') {
        if (!act.hit && act.t >= act.hitAt) { act.hit = true; landHit(act) }
        if (act.t >= act.dur) {
          P.act = null
          // 打满 6 下从头来；其余每下打完留一个连击窗口（断了就从第 1 下数）
          if (act.n >= COMBO_MAX) { P.combo = 0; P.comboT = 0 } else P.comboT = COMBO_WIN
        }
      } else if (act.t >= act.dur) P.act = null
    }
    // 出下一拳：没在出拳（硬直 / 施法后半段可以接）且按了或按住
    // 够得着才出手（不再对着空气挥）；够不着就朝最近的怪走过去（摇杆没在推时），走进范围再打
    P.chase = null
    const free = (!P.act || P.act.kind === 'hurt' || (P.act.kind === 'cast' && P.act.t > 0.18)) && !SW.mustReturn
    if (free && (P.atkBuf > 0 || atkHeld) && canAct()) {
      // 天剑坠后的派生窗口：再点普攻立刻触发「剑分三光」
      if (P.splitReady > 0 && JIAN_ON) {
        P.splitReady = 0
        P.atkBuf = 0
        P.combo = 0
        P.comboT = 0
        const near = nearestEnemy(320 * S, flyOn())
        if (near) {
          P.dir = dirOf(near.x - P.x, near.y - P.y)
          P.face = DIR_VEC[P.dir][0] < -0.1 ? -1 : (DIR_VEC[P.dir][0] > 0.1 ? 1 : P.face)
        }
        P.act = { kind: 'cast', t: 0, dur: 0.24 }
        if (P.rig) P.rig.play('cast', { dur: 0.24, restart: true })
        const sx = flyNow() && SW.init ? SW.x : P.x + DIR_VEC[P.dir][0] * 14 * S
        const sy = flyNow() && SW.init ? SW.y : P.y - 26 * S + DIR_VEC[P.dir][1] * 8 * S
        jianSplit(sx, sy, near)
      } else {
        const e = hitTarget()
        if (e) startHit(e)
        else {
          const far = nearestEnemy(320 * S)
          if (far) {
            P.chase = far
            if (flyOn() && P.atkBuf > 0 && !(P.rangeTipT > 0)) { P.rangeTipT = 1.5; text(P.x, P.y - 62 * S, '超出御剑距离', '#bfe8ff', 12) }
          }
          P.atkBuf = 0
        }
      }
    }
    if (P.rangeTipT > 0) P.rangeTipT -= dt
  }
  // 够不够得着：拳 / 手持剑 = 招式距离 + 垫步能补上的 20；御剑 = 剑的品阶距离
  //（以前拳放宽到 +44，但垫步最多只补 24，中间那段必打空）
  function inReach (e, i, keep) {
    if (!e || e.dead || e.shielded || e.hp <= 0) return false
    if (flyOn() && !swordTargetInView(e, keep)) return false
    const d = dist(P, e)
    const hyst = keep ? 14 * S : 0
    return d <= (flyOn() ? SW_RANGE * S : (WHITS[i].reach + 20) * S) + e.r + hyst
  }
  // 这一下能打到谁（i = 第几段招式）
  function hitTarget (i) {
    if (i === undefined) i = P.combo % 3
    const e = nearestEnemy((flyOn() ? SW_RANGE : RANGE) * S, flyOn())
    return inReach(e, i) ? e : null
  }
  // 出手到打中之间：目标死了 / 跑出范围就换一个够得着的；一个都没有就收招（不对着空气打完）；
  // 一直转身对着目标（目标绕到身后也不会背对着它挥）
  function trackTarget (act) {
    if (!inReach(act.tgt, act.i, true)) {
      const t2 = hitTarget(act.i)
      if (!t2) {
        P.act = null
        P.combo = Math.max(0, act.n - 1)
        P.comboT = COMBO_WIN
        if (P.rig) P.rig.play('idle')
        return false
      }
      act.tgt = t2
    }
    const e = act.tgt
    P.dir = dirOf(e.x - P.x, e.y - P.y)
    P.face = DIR_VEC[P.dir][0] < -0.1 ? -1 : (DIR_VEC[P.dir][0] > 0.1 ? 1 : P.face)
    return true
  }
  function startHit (e) {
    const i = P.combo % 3
    const n = P.combo + 1
    const H = WHITS[i]
    if (e) P.dir = dirOf(e.x - P.x, e.y - P.y)
    P.face = DIR_VEC[P.dir][0] < -0.1 ? -1 : (DIR_VEC[P.dir][0] > 0.1 ? 1 : P.face)
    const dur = H.dur
    const hand = flyOn() && nearForHand(e)
    if (flyOn()) { if (hand) handOn(); else handOff() }
    P.act = { kind: 'atk', i, n, t: 0, dur, hitAt: dur * (P.rig ? P.rig.hitFrac(H.anim) : 0.45), hit: false, tgt: e, hand, light: hand && n === 6 && jianFull() ? rollSwordLight() : null }
    P.combo = n
    P.comboT = 0
    P.atkBuf = 0
    if (P.rig) P.rig.play(H.anim, { dur, restart: true })
    // 目标就在拳头外一点：往前垫半步（御剑不用）
    if (e && !flyNow()) {
      const d = dist(P, e)
      const want = H.reach * S + e.r
      if (d > want && d < want + 44 * S) {
        const step = Math.min(24 * S, d - want + 4 * S)
        P.x += (e.x - P.x) / d * step
        P.y += (e.y - P.y) / d * step * 0.85
        clampToArena(P, P.r)
      }
    }
  }
  // ---------- 御剑：剑浮在身后，出招时飞到目标身上砍，怪死了飞回来 ----------
  // SW.mode：hover（身后）→ fly（飞向目标）→ strike（在目标身上砍一招）→ perch（停在目标头顶等下一招）→ back（飞回）
  // 御剑站得远、更安全，伤害打个折，和手持剑大体持平
  // 御剑够得着的距离（背景美术像素）：按剑的品阶 0~4
  const SW_RANGE = [95, 115, 135, 155, 180][Math.max(0, Math.min(4, (stats.weapon && stats.weapon.q) || 0))]
  const FLY_K = DUEL ? 1 : cfgN('flyDmgK', 0.72)   // 斗法里对面也远近都能打，站远不占便宜，不打折
  // 剑弧颜色按剑的品阶（和装备品质色一致）：铁白 / 青 / 蓝 / 紫 / 金
  const SW_RGB = ['225,235,245', '140,235,170', '120,195,255', '205,150,255', '255,212,110'][Math.max(0, Math.min(4, (stats.weapon && stats.weapon.q) || 0))]
  const SW_ARC_LIFE = 0.16
  function swLen () { const FW = RIGS.player && RIGS.player.weapon; return FW ? FW.w * rigK(RIGS.player) * (FW.scale || 1) * 1.15 : 30 * S }
  const SW = { arc: [], mode: 'hover', x: 0, y: 0, ang: -Math.PI / 2, tgt: null, queue: null, cut: null, idle: 0, trail: [], init: false, mustReturn: false }
  function flyOn () { return WTYPE === 'sword' && !!(RIGS.player && RIGS.player.weapon && RIGS.player.weapon.img) }
  function flyNow () { return flyOn() && !P.hand }
  // 怪贴得太近：剑收回手里，手持劈砍（连招不断）；打完连击窗口剑再浮回身后
  function nearForHand (e) { return !!e && dist(P, e) <= HAND_NEAR * S + e.r }
  function handOn () {
    if (P.hand) return
    P.hand = true
    if (SW.mode !== 'hover') FX.push({ k: 'ring', x: SW.x, y: SW.y, r: 12 * S, c: 'rgba(' + SW_RGB + ',', t: 0, life: 0.2 })
    SW.mode = 'hover'; SW.tgt = null; SW.queue = null; SW.cut = null; SW.trail.length = 0; SW.arc.length = 0
    stats2.handOn = (stats2.handOn || 0) + 1
  }
  function handOff () {
    if (!P.hand) return
    P.hand = false
    const h = swHome()
    SW.x = h.x; SW.y = h.y; SW.mode = 'hover'
    FX.push({ k: 'ring', x: h.x, y: h.y, r: 12 * S, c: 'rgba(' + SW_RGB + ',', t: 0, life: 0.25 })
  }
  function swHome () { return { x: P.x - (P.face || 1) * 14 * S, y: P.y - 50 * S + Math.sin(total * 2.4) * 2.5 * S } }
  function swCenter (e) { return { x: e.x, y: e.y - (e.size || 30 * S) * 0.42 } }
  function swordTargetInView (e, keep) {
    const center = swCenter(e)
    const z = cam.scale || 1
    const x = W / 2 + z * (center.x - cam.x - W / 2)
    const y = H * 0.55 + z * (center.y - cam.y - H * 0.55)
    // 已锁定的目标留出屏外迟滞容差，避免镜头微调把边界怪弹掉导致来回抖动
    const pad = keep ? -28 * S : Math.min(e.r, 12 * S)
    return x >= pad && x <= W - pad && y >= pad && y <= H - pad
  }
  // 一招在目标身上怎么走：返回 t（0~1）时剑的位置和朝向
  function swPose (cut, p) {
    const T = swCenter(cut.e)
    const u = cut.u
    const side = u.x >= 0 ? 1 : -1
    if (cut.k === 'spin') {
      // 剑旋：贴着它转两圈
      const a = -Math.PI / 2 + side * p * Math.PI * 4
      return { x: T.x + Math.cos(a) * 22 * S, y: T.y + Math.sin(a) * 22 * S * 0.75, ang: a + side * Math.PI / 2 }
    }
    if (cut.k === 'plunge') {
      // 天剑坠：先拔到头顶高处（剑尖朝上转成朝下），再一下子扎下去
      if (p < 0.65) {
        const q = p / 0.65
        return { x: T.x, y: T.y - 20 * S - 70 * S * (1 - Math.pow(1 - q, 2)), ang: -Math.PI / 2 + Math.PI * Math.min(1, q * 1.3) }
      }
      const q = (p - 0.65) / 0.35
      return { x: T.x, y: T.y - 90 * S + 100 * S * Math.min(1, q * q * 1.6), ang: Math.PI / 2 }
    }
    if (cut.i === 1) {
      // 直刺：先往回抽，再一下穿过去
      const k = p < 0.35 ? -p / 0.35 * 0.6 : -0.6 + (p - 0.35) / 0.65 * 1.6
      return { x: T.x + u.x * 30 * S * k, y: T.y + u.y * 22 * S * k, ang: Math.atan2(u.y, u.x) }
    }
    // 横斩：从上方绕过目标往下劈；上撩：从下往上撩，半径更大
    const R = (cut.i === 2 ? 24 : 18) * S
    const a0 = cut.i === 2 ? (side > 0 ? 2.3 : 0.85) : (side > 0 ? -2.5 : -0.65)
    const a1 = cut.i === 2 ? (side > 0 ? -1.0 : -2.15) : (side > 0 ? 0.6 : 2.55)
    const a = a0 + (a1 - a0) * (1 - Math.pow(1 - p, 2))
    const dirSign = a1 > a0 ? 1 : -1
    return { x: T.x + Math.cos(a) * R, y: T.y + Math.sin(a) * R * 0.8, ang: a + dirSign * Math.PI / 2 }
  }
  // 普攻落下（landHit）时：剑已经停在这个目标上就直接砍，否则先飞过去（到了再砍）
  function swAttack (i, e, n, light) {
    const l = dist(P, e) || 1
    const u = { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
    SW.idle = 0
    if ((SW.mode === 'perch' || SW.mode === 'strike') && SW.tgt === e) {
      if (SW.mode === 'strike') SW.queue = { i, e, u, n, light }
      else swCut(i, e, u, n, light)
      return
    }
    SW.tgt = e
    SW.queue = { i, e, u, n, light }
    SW.mode = 'fly'
    sfx('sword_fly')
  }
  // 剑立刻往回飞（停手 0.5 秒、放法术 / 身法、目标死了或出了范围）
  function swRecall () {
    if (!flyOn() || SW.mode === 'hover' || SW.mode === 'back') return
    SW.mode = 'back'; SW.tgt = null; SW.queue = null; SW.cut = null
  }
  function swCut (i, e, u, n, light) {
    SW.mode = 'strike'
    // 第 3 下：剑绕着它转两圈；第 6 下：剑拔高再直坠下来
    const k = n === 6 ? 'plunge' : (n === 3 ? 'spin' : '')
    SW.cut = { i, e, u, n, k, light: n === 6 && jianFull() ? light || rollSwordLight() : null, t: 0, dur: k === 'plunge' ? 0.5 : (k === 'spin' ? 0.34 : (i === 2 ? 0.22 : 0.15)), hit: false }
  }
  // 砍到：目标吃满伤害，周围 splash 以内的顺带扫到
  function swLand (cut) {
    const H = WHITS[cut.i]
    const e = cut.e
    const elem = DUEL ? P.elem : ''
    const color = cut.i === 2 ? '#ffb347' : '#ffe08a'
    const big = cut.i === 2
    const T = swCenter(e)
    let n = 0
    for (const o of E) {
      if (o.dead) continue
      if (o !== e && !(H.splash && Math.hypot(o.x - e.x, (o.y - e.y) / 0.85) < H.splash * S + o.r)) continue
      hurtEnemy(o, P.atk * (H.flyDmg || H.dmg) * FLY_K * (C_COMBO_BONUS[cut.n] || 1), color, elem, true, false, cut.light)
      impact(o, cut.u.x, cut.u.y, H.kb, big)
      n++
    }
    // 剑意大节点攒层：剑旋（第 3 连）+1，天剑坠（第 6 连）+2（常驻跨波次保留，断连不清零）
    if (n) {
      if (cut.n === 3) jianAdd(1)
      else if (cut.n === 6) jianAdd(2)
    }
    const readySplit = cut.n === 6 && jianFull()
    if (n) {
      comboShow(cut.n)
      if (cut.k) { comboCall(cut.n); comboBurst(cut.n, e.x, e.y, cut.e, cut.light) }
    }
    // 天剑坠打完且剑意满：点亮「剑分三光」派生窗口，待剑飞回人物身后接普攻触发剑分三光
    if (readySplit) {
      P.splitReady = C_JIAN_SPLIT_WIN
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 34 * S, c: 'rgba(255,210,94,', t: 0, life: 0.35 })
    }
    // 剑光：不再贴白色剑锋图，剑走过的路径本身留一道剑弧（swTick 记、drawSword 画）
    if (n) {
      hitStop = Math.max(hitStop, H.stop)
      if (big) shake = Math.max(shake, 0.14)
      sfx(big ? 'slice_big' : 'slice')
    } else sfx('swing')
  }
  function swTick (dt) {
    if (!flyOn()) return
    const home = swHome()
    if (P.hand) { SW.init = true; SW.x = home.x; SW.y = home.y; SW.mode = 'hover'; SW.trail.length = 0; return }
    if (!SW.init) { SW.init = true; SW.x = home.x; SW.y = home.y }
    const x0 = SW.x
    const y0 = SW.y
    const e = SW.tgt
    if (e && !swordTargetInView(e, true)) swRecall()
    // 目标没了 / 走太远 / 一会儿没出招：飞回来（距离留 14px 迟滞避免边界反复撤剑）
    if (SW.mode !== 'hover' && SW.mode !== 'back' && SW.mode !== 'strike') {
      SW.idle += dt
      if (!e || e.dead || e.hp <= 0 || dist(P, e) > (SW_RANGE + 14) * S + e.r || SW.idle > 0.5) swRecall()
    }
    const goTo = (tx, ty, spd) => {
      const d = Math.hypot(tx - SW.x, ty - SW.y)
      const step = spd * S * dt
      if (d <= step) { SW.x = tx; SW.y = ty; return true }
      SW.x += (tx - SW.x) / d * step
      SW.y += (ty - SW.y) / d * step
      SW.ang = Math.atan2(ty - y0, tx - x0)
      return false
    }
    if (SW.mode === 'hover') {
      const k = 1 - Math.exp(-dt * 10)
      SW.x += (home.x - SW.x) * k
      SW.y += (home.y - SW.y) * k
      SW.ang += (-Math.PI / 2 + 0.25 * (P.face || 1) - SW.ang) * k
    } else if (SW.mode === 'back') {
      if (goTo(home.x, home.y, 620)) { SW.mode = 'hover'; SW.mustReturn = false }
    } else if (SW.mode === 'fly') {
      const q = SW.queue
      if (!q) { SW.mode = 'back' } else {
        const st = swPose({ i: q.i, e: q.e, u: q.u }, 0)
        if (goTo(st.x, st.y, 900)) { swCut(q.i, q.e, q.u, q.n, q.light); SW.queue = null }
      }
    } else if (SW.mode === 'strike' && SW.cut) {
      const c = SW.cut
      c.t += dt
      const p = Math.min(1, c.t / c.dur)
      const ps = swPose(c, p)
      SW.x = ps.x; SW.y = ps.y; SW.ang = ps.ang
      // 剑弧：记下这一刻剑尖和剑身中段的位置
      const L = swLen()
      const cx = Math.cos(SW.ang)
      const cy = Math.sin(SW.ang)
      SW.arc.push({ tx: SW.x + cx * L * 0.55, ty: SW.y + cy * L * 0.55, bx: SW.x - cx * L * 0.1, by: SW.y - cy * L * 0.1, t: total, big: c.i === 2 || !!c.k })
      if (!c.hit && p >= (c.k === 'plunge' ? 0.8 : 0.5)) { c.hit = true; if (!c.e.dead) swLand(c) }
      if (p >= 1) {
        if (c.k === 'plunge') { SW.mode = 'back'; SW.tgt = null; SW.queue = null; SW.cut = null; SW.mustReturn = true }
        else if (SW.queue && !SW.queue.e.dead && SW.queue.e === c.e) { const q = SW.queue; SW.queue = null; swCut(q.i, q.e, q.u, q.n, q.light) }
        else if (c.e.dead || c.e.hp <= 0) { SW.mode = 'back'; SW.tgt = null }
        else SW.mode = 'perch'
      }
    } else if (SW.mode === 'perch') {
      // 停在目标头顶斜上方，剑尖朝下对着它，轻轻晃
      const T = swCenter(e)
      const side = P.x < e.x ? -1 : 1
      const tx = T.x + side * 14 * S
      const ty = T.y - 26 * S + Math.sin(total * 3) * 2 * S
      const k = 1 - Math.exp(-dt * 12)
      SW.x += (tx - SW.x) * k
      SW.y += (ty - SW.y) * k
      SW.ang += (Math.PI / 2 - side * 0.35 - SW.ang) * k
    }
    // 拖影：飞 / 砍的时候记位置
    const moving = Math.hypot(SW.x - x0, SW.y - y0) > 60 * S * dt
    if (moving) SW.trail.unshift({ x: SW.x, y: SW.y, ang: SW.ang })
    else if (SW.trail.length) SW.trail.pop()
    if (SW.trail.length > (SW.mode === 'strike' ? 7 : 5)) SW.trail.length = SW.mode === 'strike' ? 7 : 5
  }
  // 连击数：人物头顶右边，2 连起显示，第 3 / 6 下放大变色
  function drawCombo (o) {
    o = o || P
    const n = (o === P ? P.shownCombo : o.shownN) || 0
    if (n < 2 || !(o.shownT > 0)) return
    const hot = n === 3 || n === 6
    const age = total - (o.shownAt || 0)
    const pop = 1 + Math.max(0, 0.35 - age) * (hot ? 1.6 : 0.8)
    ctx.save()
    ctx.translate(o.x + 18 * S, o.y - 66 * S)
    ctx.scale(pop, pop)
    ctx.font = 'bold ' + Math.round((hot ? 15 : 12) * S) + 'px sans-serif'
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    ctx.lineWidth = 3 * S; ctx.strokeStyle = 'rgba(30,20,10,0.75)'
    const str = n + ' 连'
    ctx.strokeText(str, 0, 0)
    ctx.fillStyle = n === 6 ? '#ffb347' : (n === 3 ? '#ffe08a' : '#ffffff')
    ctx.fillText(str, 0, 0)
    ctx.restore()
  }
  function drawSword () {
    if (!flyNow() || !SW.init) return
    const FW = RIGS.player.weapon
    const wk = rigK(RIGS.player) * (FW.scale || 1) * 1.15
    // 天剑坠这一剑带剑光色：残影换成那个颜色的剑影（做不了剑影时剑身一圈该色光晕）
    const lt = SW.mode === 'strike' && SW.cut && SW.cut.light
    const SH = swordShadow(lt)
    const paint = (x, y, ang, alpha, add) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang)
      ctx.globalAlpha = add && SH ? Math.min(0.85, alpha * 2.2) : alpha
      if (!add && lt && !SH) {
        ctx.shadowColor = lt
        ctx.shadowBlur = 7 * S
      }
      if (add && !SH) ctx.globalCompositeOperation = 'lighter'
      try { ctx.drawImage(add && SH ? SH : FW.img, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
      ctx.restore()
    }
    // 剑弧：剑尖走过的路径连成一条渐隐的光带（外层品阶色、里层白芯），越早越淡越细
    while (SW.arc.length && total - SW.arc[0].t > SW_ARC_LIFE) SW.arc.shift()
    const A = SW.arc
    if (A.length >= 2) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'
      for (let i = 1; i < A.length; i++) {
        const q0 = A[i - 1]
        const q1 = A[i]
        const k = 1 - (total - q1.t) / SW_ARC_LIFE
        if (k <= 0) continue
        ctx.globalAlpha = 0.55 * k * (q1.big ? 1.2 : 1)
        ctx.fillStyle = 'rgb(' + SW_RGB + ')'
        ctx.beginPath(); ctx.moveTo(q0.tx, q0.ty); ctx.lineTo(q1.tx, q1.ty); ctx.lineTo(q1.bx, q1.by); ctx.lineTo(q0.bx, q0.by); ctx.closePath(); ctx.fill()
        ctx.globalAlpha = 0.9 * k
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = (q1.big ? 2.4 : 1.6) * S * k
        ctx.beginPath(); ctx.moveTo(q0.tx, q0.ty); ctx.lineTo(q1.tx, q1.ty); ctx.stroke()
      }
      ctx.restore()
    }
    // 挥剑残影：砍的时候多留几把，带品阶色
    for (let i = SW.trail.length - 1; i >= 1; i--) paint(SW.trail[i].x, SW.trail[i].y, SW.trail[i].ang, (SW.mode === 'strike' ? 0.42 : 0.3) - i * (SW.mode === 'strike' ? 0.06 : 0.05), true)
    // 剑身一圈淡淡的灵光
    glow(SW.x, SW.y, 20 * S, '190,230,255', SW.mode === 'hover' ? 0.12 : 0.22)
    paint(SW.x, SW.y, SW.ang, 1, false)
  }
  function landHit (act) {
    const H = WHITS[act.i]
    if (act.hand && act.tgt && !act.tgt.dead && dist(P, act.tgt) > (H.reach + 24) * S + act.tgt.r) { act.hand = false; handOff() }
    if (WTYPE === 'sword') { const k = flyOn() && !act.hand ? 'flyHits' : 'handHits'; stats2[k] = (stats2[k] || 0) + 1 }
    if (flyOn() && !act.hand) {
      // 御剑：剑飞到目标身上砍；附近没有怪就往身前刺一下再回来
      let e = act.tgt
      if (!e || !inReach(e, act.i)) e = nearestEnemy(SW_RANGE * S, true)
      stats2.swings = (stats2.swings || 0) + 1
      if (e && dist(P, e) <= SW_RANGE * S + e.r) swAttack(act.i, e, act.n, act.light)
      else { sfx('swing'); comboBreak(); stats2.whiffs = (stats2.whiffs || 0) + 1 }
      return
    }
    let e = act.tgt
    if (!e || e.dead) e = nearestEnemy(RANGE * S)
    if (e) {
      const d = dist(P, e)
      const want = H.reach * S + e.r
      if (d > want) {
        const step = Math.min(24 * S, d - want + 4 * S)
        P.x += (e.x - P.x) / d * step
        P.y += (e.y - P.y) / d * step * 0.85
        clampToArena(P, P.r)
      }
    }
    let ux = DIR_VEC[P.dir][0]
    let uy = DIR_VEC[P.dir][1]
    if (e) { const l = dist(P, e) || 1; ux = (e.x - P.x) / l; uy = (e.y - P.y) / l }
    const ang = Math.atan2(uy, ux)
    const elem = DUEL ? P.elem : ''
    const color = act.i === 2 ? '#ffb347' : '#ffe08a'
    const fx = P.x + ux * 16 * S
    const fy = P.y - 24 * S + uy * 10 * S
    // 挥拳的风 / 剑光：每一下都有，第三段更大更亮
    // 拿剑/刀/棍时由兵器残影勾勒轨迹；空手与拳套画拳风弧光
    if ((WTYPE === 'fist' || WTYPE === 'fist_w') && !(H.fx && playFx(H.fx, P.x + ux * 22 * S, P.y - 24 * S + uy * 12 * S, { ang: ang, scale: act.i === 2 ? 1.3 : 1 }))) {
      FX.push({ k: 'swoosh', x: fx, y: fy, ang, big: act.i === 2, t: 0, life: act.i === 2 ? 0.22 : 0.14 })
    }
    sfx((WTYPE === 'fist' || WTYPE === 'fist_w') ? 'whoosh' : 'swing')
    if (act.i < 2 && rnd() < 0.35) sfx('vox:atk')
    // 第三段兵器特色派生：剑放飞剑、刀劈刀罡波、棍扫震撼波、拳套重拳
    if (H.qi && !act.hand) {
      if (WTYPE === 'sword') {
        B.push({ x: fx, y: fy, vx: ux * 330 * S, vy: uy * 330 * S, r: 8 * S, dmg: P.atk * H.qi, mine: true, life: 0.4, elem, wave: true, qi: true, flysword: true, big: true, ang, kb: 10, pierce: true, hit: [] })
        sfx('sword_fly')
      } else if (WTYPE === 'blade') {
        B.push({ x: fx, y: fy, vx: ux * 290 * S, vy: uy * 290 * S, r: 12 * S, dmg: P.atk * H.qi, mine: true, life: 0.38, elem, wave: true, qi: true, big: true, ang, kb: 20, pierce: true, hit: [] })
        FX.push({ k: 'swoosh', x: fx, y: fy, ang, big: true, t: 0, life: 0.26 })
        sfx('slice_big')
      } else if (WTYPE === 'staff') {
        FX.push({ k: 'ring', x: P.x, y: P.y, r: 82 * S, c: 'rgba(255,214,120,', t: 0, life: 0.4 })
        for (const t2 of E) {
          if (t2.dead) continue
          if (dist(P, t2) <= 84 * S + t2.r) {
            hurtEnemy(t2, P.atk * H.qi, '#ffe08a', elem, true)
            if (!t2.boss && t2.kind !== 'node') { const a2 = Math.atan2(t2.y - P.y, t2.x - P.x); t2.x += Math.cos(a2) * 32 * S; t2.y += Math.sin(a2) * 24 * S; clampToArena(t2, t2.r) }
          }
        }
        sfx('thump')
      }
    }
    // 近身：扇形里的都打到
    let n = 0
    for (const o of E) {
      if (o.dead) continue
      const dx = o.x - P.x
      const dy = (o.y - P.y) / 0.85
      const d = Math.hypot(dx, dy)
      // 瞄准的那只：和「够不够得着」用同一个量法（直线距离，不看扇面），垫过步就一定打得到
      if (o === e) { if (dist(P, o) > H.reach * S + o.r + 2 * S) continue } else {
        if (d > H.reach * S + o.r) continue
        let da = Math.abs(Math.atan2(dy, dx) - ang)
        if (da > Math.PI) da = Math.PI * 2 - da
        if (d > o.r && da > H.arc) continue
      }
      hurtEnemy(o, P.atk * H.dmg * (C_COMBO_BONUS[act.n] || 1), color, elem, true, false, act.light)
      impact(o, ux, uy, H.kb, act.i === 2)
      n++
    }
    stats2.swings = (stats2.swings || 0) + 1
    if (!n) stats2.whiffs = (stats2.whiffs || 0) + 1
    if (n) {
      if (act.n === 3) jianAdd(1)
      else if (act.n === 6) jianAdd(2)
      comboShow(act.n)
      if (C_COMBO_BONUS[act.n]) { comboCall(act.n); comboBurst(act.n, P.x + ux * 28 * S, P.y + uy * 20 * S, null, act.light) }
    } else comboBreak()
    // 天剑坠打完且剑意满：点亮「剑分三光」派生窗口，接下一次普攻触发剑分三光
    if (act.n === 6 && WTYPE === 'sword' && n && jianFull()) {
      P.splitReady = C_JIAN_SPLIT_WIN
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 34 * S, c: 'rgba(255,210,94,', t: 0, life: 0.35 })
    }
    if (n) {
      hitStop = Math.max(hitStop, H.stop)
      if (act.i === 2) shake = Math.max(shake, 0.14)
      const hitSfx = (WTYPE === 'fist' || WTYPE === 'fist_w')
        ? (act.i === 2 ? 'punch_big' : 'punch')
        : (WTYPE === 'staff' ? (act.i === 2 ? 'thump' : 'punch_big') : (act.i === 2 ? 'slice_big' : 'slice'))
      sfx(hitSfx)
    }
    // 够不着就是打空（普攻只打身前，不再放远程拳劲）
  }
  // 头顶「N 连」只显示真打中的；打空 / 断了清零（剑意常驻跨波次保留，不随断连清零）
  function comboShow (n) { P.shownCombo = n; P.shownT = 1.0; P.shownAt = total }
  function comboBreak () { P.combo = 0; P.comboT = 0; P.shownCombo = 0; P.shownT = 0 }
  // ---------- 剑修：剑意（常驻蓄能：剑旋+1、天剑坠+2、暴击+1、闪避+1，满 C_JIAN_MAX 层待发）----------
  function jianFull () { return JIAN_ON && P.jy >= C_JIAN_MAX }
  function jianReset () { P.jy = 0; P.jyT = 0 }
  function jianAdd (delta) {
    if (!JIAN_ON) return
    const addN = delta || 1
    if (P.jy >= C_JIAN_MAX) return
    const prev = P.jy
    P.jy = Math.min(C_JIAN_MAX, P.jy + addN)
    if (prev < C_JIAN_MAX && P.jy === C_JIAN_MAX) {
      text(P.x, P.y - 70 * S, '剑意圆满', '#ffd25e', 13)
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 30 * S, c: 'rgba(255,210,94,', t: 0, life: 0.35 })
    }
  }
  // 剑分三光（天剑坠后的普攻派生）：分出青/金/紫三把一次性飞剑
  // 三阶段：out（往外飞散）→ loop（回旋一圈）→ pierce（高速刺向附近目标后消失）
  function jianSplit (x, y, main) {
    const base = main ? Math.atan2(main.y - y, main.x - x) : Math.atan2(DIR_VEC[P.dir][1], DIR_VEC[P.dir][0])
    const pool = E.filter(o => !o.dead && o.hp > 0 && !o.shielded && swordTargetInView(o)).sort((a, b) => dist(P, a) - dist(P, b))
    if (main && !main.dead && pool.indexOf(main) > 0) { pool.splice(pool.indexOf(main), 1); pool.unshift(main) }
    for (let i = 0; i < 3; i++) {
      // 往外散开的三个方向（左斜、中后上、右斜），并错开一点回旋方向
      const outAng = base + (i === 0 ? -1.25 : (i === 1 ? Math.PI : 1.25))
      const spinDir = i === 0 ? 1 : (i === 2 ? -1 : (rnd() < 0.5 ? 1 : -1))
      SPLIT_SW.push({
        i,
        light: swordLights[i],
        x, y,
        ang: outAng,
        vx: Math.cos(outAng) * 320 * S,
        vy: Math.sin(outAng) * 260 * S,
        phase: 'out',   // out → loop → pierce → fade
        t: 0,
        spinDir,
        loopCx: 0, loopCy: 0, loopA0: 0, loopR: 22 * S,
        tgt: pool[i] || pool[0] || null,
        baseAng: base + (i - 1) * 0.16,
        hit: false,
        fadeT: 0.16,
        pierceT: 0.45,
        trail: []
      })
    }
    P.jy = 0
    P.jyT = 0
    P.splitReady = 0
    shout('剑分三光！', '#bfe8ff', true)
    P.shout.split = true
    FX.push({ k: 'ring', x, y, r: 40 * S, c: 'rgba(190,230,255,', t: 0, life: 0.38 })
    sfx('sword_split')
    sfx('vox:split')
    stats2.splits = (stats2.splits || 0) + 1
  }
  function tickSplitSwords (dt) {
    if (!SPLIT_SW.length) return
    const elem = DUEL ? P.elem : ''
    for (let idx = SPLIT_SW.length - 1; idx >= 0; idx--) {
      const s = SPLIT_SW[idx]
      const x0 = s.x
      const y0 = s.y
      s.t += dt
      if (s.phase === 'out') {
        // 往外飞 0.22 秒，逐渐减速
        s.x += s.vx * dt
        s.y += s.vy * dt
        s.vx *= Math.pow(0.18, dt)
        s.vy *= Math.pow(0.18, dt)
        s.ang = Math.atan2(s.vy, s.vx)
        if (s.t >= 0.22) {
          s.phase = 'loop'
          s.t = 0
          // 在外端顺着切线定圆心，准备回旋一圈
          const perp = s.ang + s.spinDir * Math.PI / 2
          s.loopCx = s.x + Math.cos(perp) * s.loopR
          s.loopCy = s.y + Math.sin(perp) * s.loopR * 0.78
          s.loopA0 = perp + Math.PI
        }
      } else if (s.phase === 'loop') {
        // 回旋 0.26 秒（绕弧约 240°）
        const dur = 0.26
        const p = Math.min(1, s.t / dur)
        const a = s.loopA0 + s.spinDir * p * 4.2
        s.x = s.loopCx + Math.cos(a) * s.loopR
        s.y = s.loopCy + Math.sin(a) * s.loopR * 0.78
        s.ang = a + s.spinDir * Math.PI / 2
        if (p >= 1) {
          // 回旋完毕，重新校验附近活目标（多怪尽量错开，单怪合击）
          const pool = E.filter(o => !o.dead && o.hp > 0 && !o.shielded && swordTargetInView(o)).sort((a2, b2) => dist(P, a2) - dist(P, b2))
          if (!s.tgt || s.tgt.dead || s.tgt.shielded || pool.indexOf(s.tgt) < 0) {
            s.tgt = pool[s.i % Math.max(1, pool.length)] || null
          }
          const dirA = s.tgt ? Math.atan2((s.tgt.y - s.tgt.size * 0.35) - s.y, s.tgt.x - s.x) : s.baseAng
          s.ang = dirA
          s.vx = Math.cos(dirA) * 760 * S
          s.vy = Math.sin(dirA) * 760 * S
          s.phase = 'pierce'
          s.t = 0
          sfx('sword_fly')
        }
      } else if (s.phase === 'pierce') {
        // 高速刺向目标，轻微追踪确保命中
        if (s.tgt && !s.tgt.dead && !s.tgt.shielded) {
          const tx = s.tgt.x
          const ty = s.tgt.y - s.tgt.size * 0.35
          const dx = tx - s.x
          const dy = ty - s.y
          const d = Math.hypot(dx, dy) || 1
          s.vx = dx / d * 780 * S
          s.vy = dy / d * 780 * S
          s.ang = Math.atan2(s.vy, s.vx)
        }
        s.x += s.vx * dt
        s.y += s.vy * dt
        // 命中判定（优先刺中锁定目标或路径上的附近怪）
        for (const o of E) {
          if (o.dead || o.shielded) continue
          if (s.tgt && !s.tgt.dead && o !== s.tgt && Math.hypot(o.x - s.x, (o.y - o.size * 0.35) - s.y) > o.r + 8 * S) continue
          if (Math.hypot(o.x - s.x, (o.y - o.size * 0.35) - s.y) <= o.r + 16 * S) {
            const dmg = P.atk * C_JIAN_SPLIT_DMG * (flyNow() ? FLY_K : 1)
            hurtEnemy(o, dmg, s.light, elem, true, false, s.light)
            impact(o, Math.cos(s.ang), Math.sin(s.ang), 12, true)
            const rgb = SWORD_LIGHT_RGB[s.light] || '190,230,255'
            FX.push({ k: 'ring', x: s.x, y: s.y, r: 24 * S, c: 'rgba(' + rgb + ',', t: 0, life: 0.25 })
            sfx('slice_big')
            s.hit = true
            s.phase = 'fade'
            s.t = 0
            break
          }
        }
        if (!s.hit && s.t >= s.pierceT) { s.phase = 'fade'; s.t = 0 }
      } else if (s.phase === 'fade') {
        // 刺穿后滑行极短一截并消散
        s.x += s.vx * 0.25 * dt
        s.y += s.vy * 0.25 * dt
        if (s.t >= s.fadeT) { SPLIT_SW.splice(idx, 1); continue }
      }
      if (Math.hypot(s.x - x0, s.y - y0) > 20 * S * dt) s.trail.unshift({ x: s.x, y: s.y, ang: s.ang })
      if (s.trail.length > 7) s.trail.length = 7
    }
  }
  function drawSplitSwords () {
    if (!SPLIT_SW.length) return
    const FW = RIGS.player && RIGS.player.weapon
    const wk = FW && FW.img ? rigK(RIGS.player) * (FW.scale || 1) * 1.12 : 0
    for (const s of SPLIT_SW) {
      const fade = s.phase === 'fade' ? Math.max(0, 1 - s.t / s.fadeT) : 1
      const SH = swordShadow(s.light)
      const rgb = SWORD_LIGHT_RGB[s.light] || '190,230,255'
      // 拖尾剑影（对应青/金/紫色）
      for (let t = s.trail.length - 1; t >= 1; t--) {
        const tr = s.trail[t]
        ctx.save(); ctx.translate(tr.x, tr.y); ctx.rotate(tr.ang)
        ctx.globalAlpha = fade * (0.72 - t * 0.09)
        if (SH && wk) {
          try { ctx.drawImage(SH, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
        } else {
          ctx.fillStyle = s.light
          ctx.fillRect(-10 * S, -1.6 * S, 20 * S, 3.2 * S)
        }
        ctx.restore()
      }
      // 剑身灵光
      glow(s.x, s.y, 20 * S, rgb, 0.34 * fade)
      // 彩色剑体：先画满色剪影，再轻叠原剑纹理保留细节
      ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.ang)
      ctx.globalAlpha = fade
      if (SH && wk) {
        try { ctx.drawImage(SH, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
        ctx.globalAlpha = fade * 0.42
        try { ctx.drawImage(FW.img, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
      } else if (FW && FW.img && wk) {
        ctx.shadowColor = s.light; ctx.shadowBlur = 8 * S
        try { ctx.drawImage(FW.img, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
      } else {
        ctx.fillStyle = s.light; ctx.fillRect(-12 * S, -2 * S, 22 * S, 4 * S)
        ctx.fillStyle = '#ffffff'; ctx.fillRect(-10 * S, -0.8 * S, 18 * S, 1.6 * S)
      }
      ctx.restore()
    }
  }
  // 脚下圆弧剑意指示（与头顶「N 连」/ 喊招彻底分离）：亮几个就是几层，满 5 层泛金光；派生就绪时微闪
  function drawJian () {
    if (!JIAN_ON || P.hp <= 0) return
    const full = P.jy >= C_JIAN_MAX
    const ready = P.splitReady > 0
    const pulse = ready ? (0.7 + 0.3 * Math.sin(total * 14)) : 1
    for (let i = 0; i < C_JIAN_MAX; i++) {
      const t = C_JIAN_MAX <= 1 ? 0 : (i - (C_JIAN_MAX - 1) / 2) / ((C_JIAN_MAX - 1) / 2) // -1 .. +1
      const x = P.x + t * 18 * S
      const y = P.y + (11 - t * t * 3.5) * S
      const on = i < P.jy
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4)
      ctx.globalAlpha = on ? pulse : 0.65
      ctx.fillStyle = on ? (ready ? '#ffe999' : (full ? 'rgba(255,218,120,0.95)' : 'rgba(130,220,255,0.95)')) : 'rgba(20,30,48,0.65)'
      const sz = (ready ? 2.8 : 2.3) * S
      ctx.fillRect(-sz, -sz, sz * 2, sz * 2)
      if (on) {
        ctx.strokeStyle = full ? 'rgba(255,248,210,0.9)' : 'rgba(220,245,255,0.75)'
        ctx.lineWidth = 0.8 * S
        ctx.strokeRect(-sz, -sz, sz * 2, sz * 2)
      }
      ctx.restore()
    }
  }

  // ---------- 阵修：阵眼 ----------
  function zhenTip (s2) { if (!(P.zhTipT > 0)) { P.zhTipT = 1.2; text(P.x, P.y - 62 * S, s2, '#ffe08a', 12) } }
  function addZhen (own, x, y, maxHp) {
    ZH.push({ own, x, y, hp: maxHp * C_ZHEN_HP, maxHp: maxHp * C_ZHEN_HP, t: 0, hitT: 0 })
    FX.push({ k: 'ring', x, y, r: C_ZHEN_R * S, c: own === 'p' ? 'rgba(255,214,120,' : 'rgba(255,120,150,', t: 0, life: 0.5 })
  }
  function placeZhen () {
    const mine = ZH.filter(z => z.own === 'p')
    if (mine.length >= ZHEN_MAX) { zhenTip('阵眼已布满（' + ZHEN_MAX + ' 个）'); return false }
    if (mine.some(z => Math.hypot(z.x - P.x, z.y - P.y) < ZHEN_CORE * 2 * S)) { zhenTip('离上一个阵眼太近'); return false }
    addZhen('p', P.x, P.y + 2 * S, P.maxHp)
    CD.zhen = spellCdOf('zhen')
    shout('布阵！', '#ffe08a')
    sfx('zhen_cast')
    sfx('vox:zhen')
    stats2.zhen = (stats2.zhen || 0) + 1
    pushHud(true)
    return true
  }
  // ---------- 丹修：战丹 / 丹火 ----------
  function castDan () {
    if (P.danLeft <= 0) { zhenTip('本场战丹已用完'); return false }
    P.danLeft--
    CD.dan = spellCdOf('dan') * MOD.cd
    const enhTag = DAN_ENH > 1 ? '·真丹' : ''
    if (DAN_EQUIP === 'kuangbao') {
      P.danAtkT = C_DAN_DUR
      P.danAtkMul = 1 + (C_DAN_ATK_MUL - 1) * DAN_ENH
      shout('赤焰狂体丹' + enhTag + '！', '#ff8c4a')
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 52 * S, c: 'rgba(255,140,74,', t: 0, life: 0.55 })
      FX.push({ k: 'sigil', x: P.x, y: P.y, c: '#ff8c4a', t: 0, life: 0.5 })
      text(P.x, P.y - 54 * S, '狂体增攻 +' + Math.round((P.danAtkMul - 1) * 100) + '%', '#ffb36b', 13)
      sfx('guard')
      sfx('vox:dan_kb')
    } else if (DAN_EQUIP === 'huxin') {
      const sh = Math.round(P.maxHp * C_DAN_SHIELD * DAN_MASTERY * DAN_ENH)
      P.shield = Math.max(P.shield, sh)
      P.shieldT = Math.max(P.shieldT, C_DAN_DUR)
      P.danDrT = C_DAN_DUR
      shout('玄甲护心丹' + enhTag + '！', '#6ef0c8')
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 46 * S, c: 'rgba(110,240,200,', t: 0, life: 0.55 })
      FX.push({ k: 'sigil', x: P.x, y: P.y, c: '#6ef0c8', t: 0, life: 0.5 })
      text(P.x, P.y - 54 * S, '护心护盾 +' + sh, '#7ef5d4', 13)
      sfx('shield')
      sfx('vox:dan_hx')
    } else {
      const duelK = DUEL ? C_HEAL_DUEL : 1
      const add = Math.round(P.maxHp * C_DAN_HEAL * DAN_MASTERY * DAN_ENH * duelK)
      P.hp = Math.min(P.maxHp, P.hp + add)
      P.slowT = 0; P.rootT = 0; P.chill = 0
      shout('回春丹' + enhTag + '！', '#8fd48a')
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 48 * S, c: 'rgba(143,212,138,', t: 0, life: 0.55 })
      for (let i = 0; i < 8; i++) healMote(P.x + (rnd() - 0.5) * 26 * S, P.y, 44 * S)
      text(P.x, P.y - 54 * S, '丹火回元 +' + add, '#8fd48a', 14)
      sfx('heal')
      sfx('vox:dan')
    }
    P.act = { kind: 'cast', t: 0, dur: 0.3 }
    if (P.rig) P.rig.play('cast', { dur: 0.3, restart: true })
    stats2.dan = (stats2.dan || 0) + 1
    pushHud(true)
    return true
  }
  // ---------- 符修：本命灵符 ----------
  function castFu () {
    if (P.fuLeft <= 0) { zhenTip('本场灵符已用尽'); return false }
    P.fuLeft--
    CD.fu = spellCdOf('fu') * MOD.cd
    const enhTag = FU_ENH > 1 ? '·真符' : ''
    const near = nearestEnemy(380 * S)
    if (near) P.dir = dirOf(near.x - P.x, near.y - P.y)
    if (FU_EQUIP === 'jindun') {
      const sh = Math.round(P.maxHp * C_FU_SHIELD * FU_ENH)
      P.shield = Math.max(P.shield, sh)
      P.shieldT = Math.max(P.shieldT, 6.0)
      P.invul = Math.max(P.invul, 0.5)
      P.slowT = 0; P.rootT = 0; P.chill = 0
      shout('金刚护身符' + enhTag + '！', '#ffd66b')
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 48 * S, c: 'rgba(255,214,107,', t: 0, life: 0.55 })
      FX.push({ k: 'sigil', x: P.x, y: P.y, c: '#ffd66b', t: 0, life: 0.5 })
      text(P.x, P.y - 54 * S, '金盾 +' + sh, '#ffe08a', 13)
      sfx('shield')
      sfx('vox:fu_jd')
    } else if (FU_EQUIP === 'zhenyao') {
      const tx = near ? near.x : P.x + DIR_VEC[P.dir][0] * 70 * S
      const ty = near ? near.y : P.y + DIR_VEC[P.dir][1] * 50 * S
      const rad = 88 * S
      shout('镇妖定身符' + enhTag + '！', '#f5c85b')
      FX.push({ k: 'ring', x: tx, y: ty, r: rad, c: 'rgba(245,200,91,', t: 0, life: 0.65 })
      FX.push({ k: 'sigil', x: tx, y: ty, c: '#f5c85b', t: 0, life: 0.65 })
      for (const e of E) {
        if (e.dead) continue
        if (Math.hypot(e.x - tx, (e.y - ty) / 0.8) <= rad + e.r) {
          hurtEnemy(e, P.atk * C_FU_DMG * 0.65 * FU_ENH, '#f5c85b', '金')
          if (e.kind !== 'node') {
            const stSec = C_FU_STUN * FU_ENH * (e.boss ? 0.55 : 1)
            e.stunT = Math.max(e.stunT || 0, stSec)
            e.slowT = Math.max(e.slowT || 0, 4.0)
          }
        }
      }
      sfx('vine')
      sfx('vox:fu_zy')
    } else {
      const tx = near ? near.x : P.x + DIR_VEC[P.dir][0] * 90 * S
      const ty = near ? near.y : P.y + DIR_VEC[P.dir][1] * 60 * S
      const rad = 82 * S
      shout('天雷火符' + enhTag + '！', '#ffaa44')
      FX.push({ k: 'bolt', x: tx, y: ty, t: 0, life: 0.4, seed: (rnd() * 9999) | 0 })
      FX.push({ k: 'ring', x: tx, y: ty, r: rad, c: 'rgba(255,170,68,', t: 0, life: 0.55 })
      FX.push({ k: 'ring', x: tx, y: ty, r: rad * 0.55, c: 'rgba(255,235,140,', t: 0, life: 0.4 })
      shake = Math.max(shake, 0.28)
      for (const e of E) {
        if (e.dead) continue
        const dd = Math.hypot(e.x - tx, (e.y - ty) / 0.8)
        if (dd <= rad + e.r) {
          const mul = e === near ? 1 : 0.7
          hurtEnemy(e, P.atk * C_FU_DMG * FU_ENH * mul, '#ffaa44', '火')
          if (!e.boss && e.kind !== 'node') {
            const ang = Math.atan2(e.y - ty, e.x - tx)
            e.x += Math.cos(ang) * 26 * S; e.y += Math.sin(ang) * 20 * S
            clampToArena(e, e.r)
          }
        }
      }
      sfx('thunder')
      sfx('boom')
      sfx('vox:fu')
    }
    P.act = { kind: 'cast', t: 0, dur: 0.32 }
    if (P.rig) P.rig.play('cast', { dur: 0.32, restart: true })
    stats2.fu = (stats2.fu || 0) + 1
    pushHud(true)
    return true
  }
  // ---------- 第四期：蓬莱遗府道统自创仙术 ----------
  function castCustomArt () {
    if (!CUSTOM_ART) return false
    CD.custom = C_CUSTOM_CD * MOD.cd
    const elem = CUSTOM_ART.elem || '金'
    const col = ELEM_COLOR[elem] || '#ffd66b'
    const form = CUSTOM_ART.form || 'slash'
    const bonus = CUSTOM_ART.bonus || 'crit'
    const mustCrit = bonus === 'crit'
    const healScale = DUEL ? C_HEAL_DUEL : 1
    const near = nearestEnemy(360 * S)
    if (near) P.dir = dirOf(near.x - P.x, near.y - P.y)
    shout(CUSTOM_ART.name + '！', col)
    text(P.x, P.y - 72 * S, (CUSTOM_ART.creatorName || '前辈') + ' · 道统', '#ffe39b', 11)
    sfx('vox:custom')
    if (form === 'ward') {
      const sh = Math.round(P.maxHp * 0.28)
      P.shield = Math.max(P.shield, sh)
      P.shieldT = Math.max(P.shieldT, 7)
      const add = Math.round(P.maxHp * 0.16 * healScale)
      P.hp = Math.min(P.maxHp, P.hp + add)
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 64 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
      if (mustCrit || bonus === 'stun') {
        for (const e of E) {
          if (e.dead) continue
          if (dist(P, e) <= 72 * S + e.r) {
            hurtEnemy(e, P.atk * 2.2 * GF_SPELL_MUL, col, elem, false, mustCrit)
            if (bonus === 'stun' && e.kind !== 'node') e.stunT = Math.max(e.stunT || 0, e.boss ? 0.7 : 1.2)
          }
        }
      }
      sfx('shield')
    } else if (form === 'seal') {
      const tx = near ? near.x : P.x + DIR_VEC[P.dir][0] * 80 * S
      const ty = near ? near.y : P.y + DIR_VEC[P.dir][1] * 55 * S
      FX.push({ k: 'ring', x: tx, y: ty, r: 92 * S, c: 'rgba(245,200,91,', t: 0, life: 0.65 })
      FX.push({ k: 'sigil', x: tx, y: ty, c: col, t: 0, life: 0.65 })
      for (const e of E) {
        if (e.dead) continue
        if (Math.hypot(e.x - tx, (e.y - ty) / 0.8) <= 92 * S + e.r) {
          hurtEnemy(e, P.atk * 3.8 * GF_SPELL_MUL, col, elem, false, mustCrit)
          if (e.kind !== 'node') {
            e.stunT = Math.max(e.stunT || 0, (e.boss ? 1.0 : 1.8))
            e.slowT = Math.max(e.slowT || 0, 4.0)
          }
        }
      }
      sfx('vine')
    } else if (form === 'blast') {
      const tx = near ? near.x : P.x + DIR_VEC[P.dir][0] * 90 * S
      const ty = near ? near.y : P.y + DIR_VEC[P.dir][1] * 60 * S
      FX.push({ k: 'bolt', x: tx, y: ty, t: 0, life: 0.42, seed: (rnd() * 9999) | 0 })
      FX.push({ k: 'ring', x: tx, y: ty, r: 96 * S, c: 'rgba(255,160,70,', t: 0, life: 0.6 })
      shake = Math.max(shake, 0.38)
      for (const e of E) {
        if (e.dead) continue
        if (Math.hypot(e.x - tx, (e.y - ty) / 0.8) <= 96 * S + e.r) {
          hurtEnemy(e, P.atk * 4.8 * GF_SPELL_MUL, col, elem, false, mustCrit)
          if (bonus === 'stun' && e.kind !== 'node') e.stunT = Math.max(e.stunT || 0, e.boss ? 0.8 : 1.4)
        }
      }
      sfx('boom')
    } else {
      // slash：破空斩
      const tx = near ? near.x : P.x + DIR_VEC[P.dir][0] * 85 * S
      const ty = near ? near.y : P.y + DIR_VEC[P.dir][1] * 55 * S
      FX.push({ k: 'ring', x: tx, y: ty, r: 72 * S, c: 'rgba(130,220,255,', t: 0, life: 0.5 })
      shake = Math.max(shake, 0.3)
      for (const e of E) {
        if (e.dead) continue
        if (Math.hypot(e.x - tx, (e.y - ty) / 0.8) <= 74 * S + e.r) {
          hurtEnemy(e, P.atk * 5.2 * GF_SPELL_MUL, col, elem, false, mustCrit)
          if (bonus === 'stun' && e.kind !== 'node') e.stunT = Math.max(e.stunT || 0, e.boss ? 0.8 : 1.4)
        }
      }
      sfx('sword_split')
    }
    if (bonus === 'heal') {
      const add = Math.round(P.maxHp * 0.14 * healScale)
      P.hp = Math.min(P.maxHp, P.hp + add)
      text(P.x, P.y - 46 * S, '道韵回春 +' + add, '#8fd48a', 13)
    } else if (bonus === 'shield') {
      const sh = Math.round(P.maxHp * 0.18)
      P.shield = Math.max(P.shield, sh)
      P.shieldT = Math.max(P.shieldT, 6)
    }
    P.act = { kind: 'cast', t: 0, dur: 0.36 }
    if (P.rig) P.rig.play('cast', { dur: 0.36, restart: true })
    pushHud(true)
    return true
  }
  function inZhen (z, o) { return Math.hypot(o.x - z.x, (o.y - z.y) / 0.72) < C_ZHEN_R * S }
  // 被对方的阵罩住：移速 ×C_ZHEN_SLOW
  function zhenSlowOf (o) {
    const foe = o === P ? 'c' : 'p'
    return ZH.some(z => z.own === foe && inZhen(z, o)) ? C_ZHEN_SLOW : 1
  }
  function zhenBreak (z, i) {
    ZH.splice(i, 1)
    text(z.x, z.y - 40 * S, '阵眼碎了', z.own === 'p' ? '#ffb08a' : '#ffe08a', 12)
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2
      FX.push({ k: 'dust', x: z.x, y: z.y - 10 * S, vx: Math.cos(a) * 60 * S, vy: Math.sin(a) * 40 * S, t: 0, life: 0.4, r: 4 * S })
    }
    sfx('zhen_break')
  }
  function updateZhen (dt) {
    if (P.zhTipT > 0) P.zhTipT -= dt
    for (let i = ZH.length - 1; i >= 0; i--) {
      const z = ZH[i]
      z.t += dt
      if (z.hitT > 0) z.hitT -= dt
      // 对方站在阵眼上：一点点踩碎
      const foes = z.own === 'p' ? E.filter(o => !o.dead && o.kind !== 'node') : [P]
      let wear = 0
      for (const o of foes) if (Math.hypot(o.x - z.x, (o.y - z.y) / 0.85) < ZHEN_CORE * S + o.r) wear += (o.boss || o === P) ? 0.25 : 0.1
      if (wear) { z.hp -= z.maxHp * wear * dt; z.hitT = 0.15 }
      if (z.hp <= 0) zhenBreak(z, i)
    }
    // 阵内回血：同一方几个阵眼叠在一起也只算一份
    if (!ended && P.hp > 0 && ZH.some(z => z.own === 'p' && inZhen(z, P))) {
      P.hp = Math.min(P.maxHp, P.hp + P.maxHp * C_ZHEN_REGEN * dt)
      P.zhMoteT = (P.zhMoteT || 0) - dt
      if (P.zhMoteT <= 0) { P.zhMoteT = 0.35; healMote(P.x, P.y, 40 * S) }
    }
    if (clone && !clone.dead && ZH.some(z => z.own === 'c' && inZhen(z, clone))) clone.hp = Math.min(clone.maxHp, clone.hp + clone.maxHp * C_ZHEN_REGEN * dt)
  }
  // 弹道打到对方的阵眼：mine 的打分身的阵眼，不是 mine 的打你的
  function zhenBullet (b) {
    const foe = b.mine ? 'c' : 'p'
    for (let i = ZH.length - 1; i >= 0; i--) {
      const z = ZH[i]
      if (z.own !== foe || Math.hypot(b.x - z.x, (b.y - (z.y - 16 * S)) / 0.85) > ZHEN_CORE * 0.6 * S + b.r) continue
      z.hp -= b.dmg
      z.hitT = 0.15
      if (z.hp <= 0) zhenBreak(z, i)
      return true
    }
    return false
  }
  // 地上一圈符文阵（你：金色，分身：赤色）+ 中间一根小石柱 + 耐久条；首领护体阵眼是蓝色石柱，不一样
  function drawZhenGround () {
    for (const z of ZH) {
      const c = z.own === 'p' ? '255,214,120' : '255,120,150'
      const a = Math.min(1, z.t / 0.4)
      const pulse = 0.5 + 0.5 * Math.sin(total * 3 + z.x)
      ellipse(z.x, z.y, C_ZHEN_R * S, C_ZHEN_R * 0.72 * S, 'rgba(' + c + ',' + (0.06 * a).toFixed(3) + ')', 'rgba(' + c + ',' + ((0.35 + 0.25 * pulse) * a).toFixed(3) + ')', 1.5)
      ellipse(z.x, z.y, C_ZHEN_R * 0.8 * S, C_ZHEN_R * 0.58 * S, null, 'rgba(' + c + ',' + (0.25 * a).toFixed(3) + ')', 1)
      ctx.fillStyle = 'rgba(' + c + ',' + (0.8 * a).toFixed(3) + ')'
      for (let k = 0; k < 8; k++) {
        const ang = total * (z.own === 'p' ? 0.6 : -0.6) + k * Math.PI / 4
        ctx.fillRect(z.x + Math.cos(ang) * C_ZHEN_R * 0.9 * S - 2 * S, z.y + Math.sin(ang) * C_ZHEN_R * 0.65 * S - 2 * S, 4 * S, 4 * S)
      }
    }
  }
  function drawZhenStone (z) {
    const c = z.own === 'p' ? '255,214,120' : '255,120,150'
    const glow = 0.5 + 0.4 * Math.sin(total * 5 + z.x)
    ellipse(z.x, z.y + 2 * S, 10 * S, 3.5 * S, 'rgba(0,0,0,0.35)')
    ctx.fillStyle = z.hitT > 0 ? '#ffffff' : (z.own === 'p' ? '#6b5a3a' : '#5e3a46')
    ctx.fillRect(z.x - 6 * S, z.y - 26 * S, 12 * S, 26 * S)
    ctx.fillStyle = 'rgba(' + c + ',' + (0.6 + 0.4 * glow).toFixed(3) + ')'; ctx.fillRect(z.x - 1.5 * S, z.y - 23 * S, 3 * S, 18 * S)
    const w = 22 * S
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(z.x - w / 2, z.y - 32 * S, w, 3 * S)
    ctx.fillStyle = 'rgb(' + c + ')'; ctx.fillRect(z.x - w / 2, z.y - 32 * S, w * Math.max(0, z.hp) / z.maxHp, 3 * S)
  }
  // 连击第 3 / 6 下：喊一声
  function comboCall (n) {
    // 同一下刚喊过「剑分三光」：不顶掉它
    if (P.shout && P.shout.split && P.shout.t < 0.5) return
    const label = n === 6
      ? (WTYPE === 'sword' ? '天剑坠！' : (WTYPE === 'blade' ? '断山斩！' : '崩山！'))
      : (WTYPE === 'sword' ? '剑旋！' : (WTYPE === 'blade' ? '断山斩！' : (WTYPE === 'staff' ? '横扫千军！' : '重拳！')))
    const vox = n === 6
      ? (WTYPE === 'sword' ? 'tianjian' : (WTYPE === 'blade' ? 'dao' : 'bengshan'))
      : (WTYPE === 'sword' ? 'jianxuan' : (WTYPE === 'blade' ? 'dao' : (WTYPE === 'staff' ? 'gun' : 'zhongquan')))
    shout(label, n === 6 ? '#ffb347' : '#ffe08a', n === 6)
    sfx('vox:' + vox)
  }
  // 人物喊招：头顶冒出招式名（先放大再落定，停 0.9 秒淡出），新喊的顶掉旧的
  // 世界 x ↔ 屏幕 x（按 render 记下的这一帧换算）
  const VIEW = { sx: 0, sy: 0, z: 1, kx: 0, ky: 0, cx: 0, cy: 0 }
  const SHOUT_BOX = {}  // 上一帧喊招字在屏幕上的左右边（验证用）
  const SHOUT_PAD = 6   // 喊招字离屏幕左右边至少留这么多（屏幕像素）
  function screenX (wx) { return VIEW.sx + W / 2 + VIEW.kx + VIEW.z * (wx - VIEW.cx - W / 2) }
  function worldX (sx) { return VIEW.cx + W / 2 + (sx - VIEW.sx - W / 2 - VIEW.kx) / VIEW.z }
  function shout (str, color, big) { P.shout = { s: str, c: color || '#ffe08a', big: !!big, t: 0 } }
  function drawShout (o) {
    o = o || P
    const sh = o.shout
    if (!sh) return
    const life = 1.0
    if (sh.t >= life) { o.shout = null; return }
    const pop = 1 + Math.max(0, 0.12 - sh.t) / 0.12 * 0.6
    const a = sh.t < life - 0.25 ? 1 : (life - sh.t) / 0.25
    const fs = Math.round((sh.big ? 17 : 14) * Math.min(1.3, S) * pop)
    ctx.save(); ctx.globalAlpha = Math.max(0, a)
    ctx.font = 'bold ' + fs + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const y = o.y - 86 * S - sh.t * 8 * S
    const lw = 4 * S
    // 平时居中悬在头顶；贴近左右边时只往里挪到整句（含描边）露出来，再留一点边
    // 宽度按这一帧的字号现量，乘上镜头冲击的缩放；震屏 / 镜头位移在 screenX / worldX 里算
    // 量字：有实际字形边界（actualBoundingBox）就用它，没有退回排版宽度；两边各加半个描边宽
    const m = ctx.measureText && ctx.measureText(sh.s)
    const adv = (m && m.width) || fs * sh.s.length
    const inkL = (m && m.actualBoundingBoxLeft > 0 ? m.actualBoundingBoxLeft : adv / 2) + lw / 2
    const inkR = (m && m.actualBoundingBoxRight > 0 ? m.actualBoundingBoxRight : adv / 2) + lw / 2
    // 超窄屏：这一帧整句（含描边、乘镜头缩放）比屏幕可用宽度还宽，才整体等比缩小到两边各留 SHOUT_PAD；放得下就是原字号
    const full = (inkL + inkR) * VIEW.z
    const avail = W - SHOUT_PAD * 2
    const k = full > avail ? avail / full : 1
    const sl = inkL * VIEW.z * k   // 字的锚点（中心）到左 / 右墨迹边的屏幕距离
    const sr = inkR * VIEW.z * k
    const lo = SHOUT_PAD + sl
    const hi = W - SHOUT_PAD - sr
    const c0 = screenX(o.x)
    const c1 = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, c0))
    const x = c1 === c0 ? o.x : worldX(c1)
    SHOUT_BOX.l = c1 - sl; SHOUT_BOX.r = c1 + sr; SHOUT_BOX.c0 = c0; SHOUT_BOX.fs = fs; SHOUT_BOX.z = VIEW.z; SHOUT_BOX.t = sh.t; SHOUT_BOX.k = k
    // 以字的中心为轴缩放：字形和描边一起等比缩，位置不变
    ctx.translate(x, y); if (k < 1) ctx.scale(k, k)
    ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(20,12,6,0.85)'; ctx.strokeText(sh.s, 0, 0)   // 圆角描边：笔画尖角不往外刺
    ctx.fillStyle = sh.c; ctx.fillText(sh.s, 0, 0)
    ctx.restore()
  }
  // 连击第 3 / 6 下的额外效果（在 (x, y) 炸开）：
  //   第 3 下：一圈气浪，周围 40 内的怪再吃 0.2 倍攻击、往外推
  //   第 6 下：大冲击波，周围 56 内的怪吃 0.5 倍攻击、眩晕 0.6 秒（首领 0.2 秒），震屏
  function comboBurst (n, x, y, main, light) {
    const big = n === 6
    const R = (big ? 56 : 40) * S
    const sw = WTYPE === 'sword'
    const rgb = sw ? '190,230,255' : '255,214,120'
    FX.push({ k: 'ring', x, y, r: R, c: 'rgba(' + rgb + ',', t: 0, life: big ? 0.45 : 0.3 })
    if (big) {
      FX.push({ k: 'ring', x, y, r: R * 0.6, c: 'rgba(255,255,255,', t: 0, life: 0.3 })
      shake = Math.max(shake, 0.3)
      hitStop = Math.max(hitStop, 0.1)
      sfx('thump')
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2
        FX.push({ k: 'dust', x: x + Math.cos(a) * 10 * S, y: y + Math.sin(a) * 7 * S, vx: Math.cos(a) * 90 * S, vy: Math.sin(a) * 60 * S, t: 0, life: 0.5, r: 5 * S })
      }
      // 御剑：四把剑影从天上落在周围
      if (sw && !light) for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + 0.6; FX.push({ k: 'phsword', x: x + Math.cos(a) * R * 0.7, y: y + Math.sin(a) * R * 0.5, t: 0, life: 0.45 }) }
      sfx('boom')
    }
    const elem = DUEL ? P.elem : ''
    for (const o of E) {
      if (o.dead || o.kind === 'node') continue
      const dx = o.x - x
      const dy = (o.y - y) / 0.75
      const d = Math.hypot(dx, dy)
      if (d > R + o.r) continue
      hurtEnemy(o, P.atk * (big ? C_BURST6 : C_BURST3) * (sw ? FLY_K : 1), big ? '#ffb347' : '#ffe08a', elem, true, false, light)
      if (big) o.stunT = Math.max(o.stunT || 0, o.boss ? 0.2 : 0.6)
      if (o !== main) impact(o, dx / (d || 1), dy / (d || 1), big ? 26 : 16, big)
    }
  }
  // 打中的反馈：闪白、火花、击退（首领只退一点，阵眼不动），敌人短暂僵直
  // 飞溅：顺着打击方向喷出一把像素碎屑（亮的火星 + 本属性颜色的碎块），有重力，落地淡出
  const SPRAY_C = { 木: '120,220,110', 火: '255,130,70', 土: '210,170,100', 金: '255,225,140', 水: '120,190,255' }
  function spray (x, y, ux, uy, n, big, elem, groundY) {
    const ps = []
    const base = Math.atan2(uy, ux)
    const c2 = SPRAY_C[elem] || '200,170,255'
    for (let i = 0; i < n; i++) {
      const a = base + (rnd() - 0.5) * (big ? 1.1 : 0.8)
      const v = (90 + rnd() * 150) * (big ? 1.3 : 1) * S
      ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8 - (30 + rnd() * 50) * S, s: (1.4 + rnd() * (big ? 2.2 : 1.6)) * S, c: rnd() < 0.45 ? '255,240,200' : c2 })
    }
    FX.push({ k: 'spray', ps, gy: groundY, t: 0, life: big ? 0.55 : 0.42 })
  }
  function impact (o, ux, uy, kb, big) {
    o.white = big ? 0.16 : 0.1
    squish(o, big ? 0.3 : 0.2)
    spray(o.x - ux * o.r * 0.3, o.y - (o.size || 30 * S) * 0.42, ux, uy, big ? 14 : 8, big, o.elem, o.y + 2 * S)
    if (big) punchCam(0.03, ux, uy, 5)
    const n = big ? 12 : 7
    const ps = []
    for (let i = 0; i < n; i++) ps.push({ a: Math.atan2(uy, ux) + (rnd() - 0.5) * 2.2, v: (0.6 + rnd() * 0.8) * (big ? 1.4 : 1) })
    const hx = o.x - ux * o.r * 0.5
    const hy = o.y - (o.size || 30 * S) * 0.4
    if (!playFx(big ? 'hit_big' : 'hit', hx, hy, { scale: big ? 1 : 0.9 })) FX.push({ k: 'spark', x: hx, y: hy, ps, c: big ? '#ffcf6b' : '#fff1c2', t: 0, life: big ? 0.3 : 0.22 })
    if (big && !hasFx('hit_big')) FX.push({ k: 'ring', x: o.x, y: o.y - (o.size || 30 * S) * 0.35, r: 22 * S, c: 'rgba(255,214,120,', t: 0, life: 0.25 })
    if (o.kind === 'node') return
    const k = (o.boss ? 0.25 : 1) * kb * S
    o.kbx = ux * k / 0.12
    o.kby = uy * k * 0.85 / 0.12
    o.kbT = 0.12
    o.stagger = Math.max(o.stagger || 0, o.boss ? 0.05 : (big ? 0.35 : 0.18))
  }

  // ---------- 镜头：跟着人走，人在屏幕中间略偏下（前面多看一点），不出世界边界 ----------
  function updateCam (dt, snap) {
    const rawTarget = [SW.tgt, P.act && P.act.tgt, P.chase].find(e => e && !e.dead && e.hp > 0)
    // 目标滞留（0.65s 迟滞）：在武器距离边界进出或收招间隙时稳住镜头焦点，防止反复缩放与晃动
    if (rawTarget) {
      cam.tgt = rawTarget
      cam.tgtHold = 0.65
    } else if (cam.tgt) {
      cam.tgtHold -= dt
      if (cam.tgtHold <= 0 || cam.tgt.dead || cam.tgt.hp <= 0 || dist(P, cam.tgt) > 340 * S) {
        cam.tgt = null
        cam.tgtHold = 0
      }
    }
    const target = cam.tgt
    const chief = boss && !boss.dead && boss.hp > 0 ? boss : null
    let left = P.x - P.r
    let right = P.x + P.r
    let top = P.y - 60 * S
    let bottom = P.y + P.r
    for (const e of [target, chief]) {
      if (!e) continue
      left = Math.min(left, e.x - e.r)
      right = Math.max(right, e.x + e.r)
      top = Math.min(top, e.y - e.size)
      bottom = Math.max(bottom, e.y + e.r)
    }
    const minScale = Math.max(0.80, W / WW, H / WH)
    const desired = target || chief
      ? Math.max(minScale, Math.min(1.05, W * 0.78 / (right - left), H * 0.72 / (bottom - top)))
      : 1
    // 缩放死区（±0.03）+ 柔化缩放阻尼，杜绝边界微小位移引起镜头呼吸抖动
    if (snap) cam.scale = desired
    else if (Math.abs(desired - cam.scale) > 0.03) {
      const zoomRate = desired < cam.scale ? 3.5 : 1.8
      cam.scale += (desired - cam.scale) * (1 - Math.exp(-dt * zoomRate))
    }
    const k = snap ? 1 : 1 - Math.exp(-dt * 4.5)
    const w = W / cam.scale
    const h = H / cam.scale
    // 极远的首领放不进来时，优先保住人物和当前交手目标。
    function focus (mid, player, enemy, radius) {
      const near = enemy == null ? player : Math.max(player - 2 * radius, Math.min(player + 2 * radius, enemy))
      return Math.max(Math.max(player, near) - radius, Math.min(Math.min(player, near) + radius, mid))
    }
    const cx = focus((left + right) / 2, P.x, target && target.x, w * 0.37)
    const cy = focus((top + bottom) / 2, P.y - 25 * S, target && target.y - target.size * 0.45, h * 0.34)
    const tx = cx - W / 2
    const ty = (target || chief ? cy + h * 0.05 : P.y) - H * 0.55
    cam.x = Math.max(OX + (w - W) / 2, Math.min(OX + WW - (w + W) / 2, cam.x + (tx - cam.x) * k))
    cam.y = Math.max(OY - (CAM.top || 0) * AS + (h - H) * 0.55,
      Math.min(OY + WH - h * 0.45 - H * 0.55, cam.y + (ty - cam.y) * k))
  }
  // 视差图层：f < 1 画在场地后面（远景 / 中景），f > 1 画在人物前面（近景）
  function drawLayers (front) {
    for (const L of CAM.layers || []) {
      if ((L.f > 1) !== front) continue
      const img = IMG[L.key]
      if (!img) continue
      const w = (L.w || img.width) * AS
      const h = w * img.height / img.width
      // 世界坐标里画（外面已经平移了 -cam），视差差额补回 cam × (1 - f)
      const x = OX + (L.x || 0) * AS + cam.x * (1 - L.f)
      const y = OY + (L.y || 0) * AS + cam.y * (1 - L.f)
      drawImg(img, x, y, w, h, false, L.alpha)
    }
  }

  // ---------- 纸娃娃动作：按状态选动作 ----------
  function rigTick (dt) {
    const R = P.rig
    if (!R) return
    R.dir = P.dir
    if (phase === 'lose') R.play('die', { loop: false })
    // 蓄力时播放 PixelLab 专属蓄力聚气动画（charge，满 2 秒后节奏稍快）
    else if (P.chg && !P.act) R.play('charge', { rate: P.chg.t >= 2 ? 10 : 7 })
    else if (!P.act || P.act.kind === 'hurt' && R.done) {
      const v = Math.hypot(P.vx, P.vy)
      if (P.dash || v > 12 * S) R.play('run', { rate: 12 * Math.max(0.7, Math.min(1.4, v / (P.spd || 1))) })
      else R.play('idle')
    }
    R.update(dt)
  }

  // ---------- 自动驾驶（自测 / 演示用：躲预警圈、绕着打、法术好了就放） ----------
  function botThink () {
    let dx = 0
    let dy = 0
    // 躲最近的预警圈 / 火圈
    let danger = null
    let dd = 1e9
    for (const s of STK) {
      if (s.hit) continue
      const d = Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7))
      if (d < 1.5 && d < dd) { dd = d; danger = s }
    }
    for (const f of FIRE.concat(FROST, PATCH)) {
      const d = Math.hypot(P.x - f.x, P.y - f.y) / f.r
      if (d < 1.3 && d < dd) { dd = d; danger = { x: f.x, y: f.y, r: f.r, warn: 9, t: 0 } }
    }
    // 没有预警圈的：猪王在空中（看影子落点）、精英蓄力妖气爆 / 猛扑 —— 像玩家一样看动作躲
    const J = boss && boss.ai && boss.ai.jump
    if (J && (J.ph === 'slide' || J.ph === 'drop')) {
      const d = Math.hypot((P.x - J.tx) / (46 * S), (P.y - J.ty) / (32 * S))
      if (d < 1.5 && d < dd) { dd = d; danger = { x: J.tx, y: J.ty, r: 46 * S, warn: 0.44, t: J.ph === 'drop' ? 0.4 : J.t } }
    }
    for (const o of E) {
      if (o.dead || !o.elite || !o.ai || o.ai.mode !== 'wind' || o.ai.t < o.ai.dur * 0.5) continue
      const sk = o.ai.sk
      if (sk.key !== 'blast' && sk.key !== 'pounce') continue
      const cx = sk.key === 'blast' ? o.x : o.ai.aim.x
      const cy = sk.key === 'blast' ? o.y : o.ai.aim.y
      const d = Math.hypot(P.x - cx, P.y - cy) / ((sk.r + 10) * S)
      if (d < 1.4 && d < dd) { dd = d; danger = { x: cx, y: cy, r: sk.r * S, warn: o.ai.dur, t: o.ai.t } }
    }
    botDanger = !!danger
    if (danger) {
      dx = P.x - danger.x; dy = P.y - danger.y
      if (Math.hypot(dx, dy) < 1) { dx = rnd() - 0.5; dy = rnd() - 0.5 }
      if (danger.warn - danger.t < 0.35 && dd < 1) cast('dash')
    } else {
      let e = boss && !boss.dead ? boss : nearestEnemy()
      // 首领护体：先去打阵眼
      if (boss && boss.shielded) {
        let bd = 1e9
        for (const o of E) if (o.kind === 'node' && !o.dead) { const d = dist(P, o); if (d < bd) { bd = d; e = o } }
      }
      // 馋鬼：抢灵果
      if (FRUIT.length) { const f = FRUIT[0]; dx = f.x - P.x; dy = f.y - P.y }
      else if (e) {
        const d = dist(P, e)
        // 普攻只打身前：站到够得着的距离
        const want = (flyOn() ? SW_RANGE * 0.6 : WHITS[0].reach * 0.8) * S + e.r
        const tx = e.x - P.x
        const ty = e.y - P.y
        if (d > want * 1.2) { dx = tx; dy = ty } else if (d < want * 0.8) { dx = -tx; dy = -ty } else { dx = -ty; dy = tx }
      } else { dx = A.cx - P.x; dy = A.cy - P.y }
      // 懒魔：别站着
      if (Math.hypot(dx, dy) < 2) { dx = Math.cos(total); dy = Math.sin(total) }
      // 馋鬼扑咬蓄力中、瞄着自己：横向闪开
      const lunger = E.find(o => !o.dead && o.lunge && o.lunge.t > o.lunge.wind - 0.25 && o.lunge.t < o.lunge.wind && dist(P, o) < 160 * S)
      if (MJ && lunger && lunger !== boss && CD.dash <= 0) {
        moveX = -(lunger.y - P.y); moveY = lunger.x - P.x
        const l3 = Math.hypot(moveX, moveY) || 1
        moveX /= l3; moveY /= l3
        cast('dash')
        return
      }
      if (boss && boss.lunge && boss.lunge.t > boss.lunge.wind - 0.25 && boss.lunge.t < boss.lunge.wind && dist(P, boss) < 160 * S) {
        const lx = boss.x - P.x
        const ly = boss.y - P.y
        moveX = -ly; moveY = lx
        const l2 = Math.hypot(moveX, moveY) || 1
        moveX /= l2; moveY /= l2
        cast('dash')
        return
      }
    }
    const l = Math.hypot(dx, dy) || 1
    moveX = dx / l; moveY = dy / l
    // 斗法：和分身一样，看到法球飞来横向闪开
    if (DUEL && CD.dash <= 0) {
      for (const b of B) {
        if (b.mine || !b.spell) continue
        const bd = Math.hypot(b.x - P.x, b.y - P.y)
        if (bd < 80 * S && (b.vx * (P.x - b.x) + b.vy * (P.y - b.y)) > 0) {
          const bl = Math.hypot(b.vx, b.vy) || 1
          moveX = -b.vy / bl; moveY = b.vx / bl
          cast('dash')
          break
        }
      }
    }
    if (P.hp < P.maxHp * 0.55) cast('heal')
    const near = nearestEnemy(400 * S)
    const nd = near ? dist(P, near) : 1e9
    if (boss && !boss.dead && dist(P, boss) < 100 * S) { cast('guard'); cast('shield') }
    if (P.hp < P.maxHp * 0.7) cast('shield')
    cast('fireball'); cast('ice')
    if (nd < 250 * S) { cast('vine'); cast('sword'); cast('zhenhuo'); cast('yinlei'); cast('yishan') }
    if (nd < 180 * S) cast('fatian')
    if (nd < 95 * S) cast('spike')
    if (nd < 58 * S) cast('palm')
    // 阵修：有怪在附近、脚下没有自己的阵时布一个
    if (ZHEN_MAX && nd < 160 * S && !ZH.some(z => z.own === 'p' && inZhen(z, P))) cast('zhen')
    // 丹修 / 符修自动释放
    if (DAN_MAX && P.danLeft > 0) {
      if ((DAN_EQUIP === 'kuangbao' && nd < 220 * S) || (DAN_EQUIP !== 'kuangbao' && P.hp < P.maxHp * 0.62)) cast('dan')
    }
    if (FU_MAX && P.fuLeft > 0) {
      if ((FU_EQUIP === 'jindun' && P.hp < P.maxHp * 0.65) || (FU_EQUIP !== 'jindun' && nd < 260 * S)) cast('fu')
    }
    if (CUSTOM_ART && nd < 260 * S) cast('custom')
  }

  // ---------- 更新 ----------
  function update (dt) {
    // 兜底：受伤 / 击杀的代码中途出错时，死亡判定可能没跑到，这里每帧再查一次，保证一定会结束
    if (!ended) {
      if (P.hp <= 0) { P.hp = 0; finish(false); return }
      if (boss && boss.hp <= 0 && (boss.kind === 'clone' || phase === 'boss')) { boss.dead = true; finish(true); return }
    }
    // 顿帧：打中的一瞬间整个画面停住几十毫秒
    if (hitStop > 0) { hitStop -= dt; return }
    total += dt
    phaseT += dt
    if (banner && banner.life < 90) banner.life -= dt
    if (flash > 0) flash -= dt
    if (shake > 0) shake -= dt
    if (roarFlash > 0) roarFlash -= dt
    for (const k in CD) {
      if (CD[k] > 0) {
        CD[k] = Math.max(0, CD[k] - dt)
        if (k === 'dash' && CD.dash <= 0 && P.dashChg < C_DASH_MAX) {
          P.dashChg++
          if (P.dashChg < C_DASH_MAX) CD.dash = spellCdOf('dash')
        }
      }
    }
    if (P.dashGap > 0) P.dashGap = Math.max(0, P.dashGap - dt)

    if (phase === 'intro') { rigTick(dt); updateCam(dt, phaseT < 0.05); if (phaseT > (MJ || DUEL || DUMMY ? 2.4 : 3.2)) { if (MJ) startFloor(1); else if (DUEL) startDuel(); else if (DUMMY) startDummy(); else startWave(1) } return }
    if (ended) { updateFx(dt); rigTick(dt); return }
    if (bot) botThink()

    // 阶段推进
    if (MJ) mjTick(dt)
    else if (DUEL) {
      if (phase === 'duel' && phaseT >= DUEL_T && clone && !clone.dead) {
        // 时间到：比剩余生命百分比，平手算守方赢
        finish(P.hp / P.maxHp > clone.hp / clone.maxHp)
      }
    } else if (phase === 'wave') {
      while (SCHED.length && SCHED[0].at <= phaseT) {
        const s = SCHED.shift()
        const warn = wave === 3 ? 0.85 : 1.0
        addStrike(rnd() < 0.6, warn)
        if (s.pair) addStrike(false, warn)
      }
      if (phaseT >= WAVE_SEC) {
        if (wave < 3) {
          phase = 'break'; phaseT = 0
          // 调息：回 15% 生命
          const add = Math.round(P.maxHp * 0.15)
          P.hp = Math.min(P.maxHp, P.hp + add)
          text(P.x, P.y - 44 * S, '调息 +' + add, '#8fd48a', 13)
          banner = { t1: '天雷暂歇', t2: '调息片刻，回复生命', life: BREAK_SEC }
        } else startBoss()
      }
    } else if (phase === 'break') {
      if (phaseT >= BREAK_SEC) startWave(wave + 1)
    } else if (phase === 'boss') {
      // 心魔战里偶尔还有落雷
      if (Math.floor((phaseT - dt) / 5) !== Math.floor(phaseT / 5)) addStrike(true, 1.0)
    }

    // 玩家移动
    let mx = moveX
    let my = moveY
    if (P.chase && !P.chase.dead && Math.hypot(mx, my) < 0.15 && !P.act) {
      const l = dist(P, P.chase) || 1
      mx = (P.chase.x - P.x) / l; my = (P.chase.y - P.y) / l
    }
    const ml = Math.hypot(mx, my)
    if (ml > 1) { mx /= ml; my /= ml }
    const px0 = P.x
    const py0 = P.y
    if (P.kb) {
      // 被首领弹开：一段不受控的滑行
      P.x += P.kb.vx * dt
      P.y += P.kb.vy * dt
      P.kb.t -= dt
      if (P.kb.t <= 0) P.kb = null
      if (P.stunT > 0) P.stunT -= dt
    } else if (P.dash) {
      const sp = 70 * S / 0.18
      P.x += P.dash.dx * sp * dt
      P.y += P.dash.dy * sp * dt
      P.dash.t -= dt
      if (P.dash.t <= 0) P.dash = null
    } else if (P.frozenT > 0 || P.rootT > 0 || P.stunT > 0) {
      if (P.frozenT > 0) P.frozenT -= dt
      if (P.rootT > 0) P.rootT -= dt
      if (P.stunT > 0) P.stunT -= dt
      P.ivx = 0; P.ivy = 0
    } else if (P.chg) {
      // 蓄力全程扎马步站定聚能，不能移动
      P.ivx = 0; P.ivy = 0
    } else if ((P.act && P.act.kind === 'atk' && flyOn() && !P.act.hand) || (flyNow() && (SW.mode === 'fly' || SW.mode === 'strike'))) {
      // 御剑：这一下放剑出去、剑在飞 / 在砍的时候站定不动（冰面也不滑）；剑停在怪头顶 / 飞回来时能走
      P.ivx = 0; P.ivy = 0
    } else {
      // 施法不影响走位；近身普攻（出拳、手持剑砍）连招时只能挪 20% 的速度（朝向仍对着目标）
      const atkK = P.act && P.act.kind === 'atk' ? ATK_MOVE : 1
      const danSpdK = P.danAtkT > 0 ? 1.15 : 1
      const sp = P.spd * atkK * danSpdK * (P.chg ? 0.45 : 1) * (P.slowT > 0 ? 0.6 : 1) * (ZH.length ? zhenSlowOf(P) : 1)
      if (ICE) {
        // 冰面：速度慢慢跟上摇杆，松手还会滑一段
        const k = Math.min(1, 3.4 * dt)
        P.ivx += (mx * sp - P.ivx) * k
        P.ivy += (my * sp * 0.85 - P.ivy) * k
        P.x += P.ivx * dt
        P.y += P.ivy * dt
      } else {
        P.x += mx * sp * dt
        P.y += my * sp * dt * 0.85
      }
    }
    if (P.slowT > 0) P.slowT -= dt
    if (P.drowsyT > 0) P.drowsyT -= dt
    clampToArena(P, P.r)
    P.vx = (P.x - px0) / Math.max(dt, 1e-3)
    P.vy = (P.y - py0) / Math.max(dt, 1e-3)
    if (Math.abs(mx) > 0.15) P.face = mx > 0 ? 1 : -1
    // 朝向：出拳 / 施法时朝着目标，其余时候朝移动方向
    if ((!P.act || P.act.kind === 'hurt') && !P.dash && Math.hypot(mx, my) > 0.25) P.dir = dirOf(mx, my)
    const step = Math.hypot(P.x - px0, P.y - py0)
    if (step < 6 * S * dt) P.stillT += dt; else P.stillT = 0
    if (P.invul > 0) P.invul -= dt
    if (P.guardT > 0) P.guardT -= dt
    if (P.fatianT > 0) P.fatianT -= dt
    if (P.danAtkT > 0) P.danAtkT -= dt
    if (P.danDrT > 0) P.danDrT -= dt
    for (let i = ZHENHUO_ZONES.length - 1; i >= 0; i--) {
      const z = ZHENHUO_ZONES[i]
      z.t -= dt; z.tick -= dt
      if (z.tick <= 0) {
        z.tick = 0.5
        FX.push({ k: 'ring', x: z.x, y: z.y, r: z.r * (0.75 + rnd() * 0.25), c: z.own === 'c' ? 'rgba(255,70,120,' : 'rgba(255,110,40,', t: 0, life: 0.45 })
        if (z.own === 'c') {
          if (Math.hypot(P.x - z.x, (P.y - z.y) / 0.8) <= z.r + P.r) hurtPlayer(z.dmg, 'spell', '火')
        } else {
          for (const t2 of E) {
            if (t2.dead) continue
            if (Math.hypot(t2.x - z.x, (t2.y - z.y) / 0.8) <= z.r + t2.r) hurtEnemy(t2, z.dmg, ELEM_COLOR.火, '火')
          }
        }
      }
      if (z.t <= 0) ZHENHUO_ZONES.splice(i, 1)
    }
    if (GF_REGEN > 0 && P.hp > 0 && P.hp < P.maxHp) P.hp = Math.min(P.maxHp, P.hp + P.maxHp * GF_REGEN * dt)
    if (counterTipT > 0) counterTipT -= dt
    if (P.shieldT > 0) { P.shieldT -= dt; if (P.shieldT <= 0) P.shield = 0 }
    // 御剑术：三柄飞剑，每 0.6 秒追击一次附近的敌人
    if (P.swordsT > 0) {
      P.swordsT -= dt
      P.swordCd -= dt
      if (P.swordCd <= 0) {
        const e = nearestEnemy(170 * S)
        if (e) {
          P.swordCd = C_SWORD_TICK
          hurtEnemy(e, P.atk * C_SWORD_DMG * pw('sword'), ELEM_COLOR.金, '金')
          if (!playFx('slash', e.x - 6 * S, e.y - e.size * 0.4, { flip: rnd() < 0.5 })) FX.push({ k: 'slash', x: e.x, y: e.y - e.size * 0.4, t: 0, life: 0.25 })
        } else P.swordCd = 0.15
      }
    }
    if (P.chg) {
      P.chg.t = Math.min(C_CHG_MAX, P.chg.t + dt)
      if (!P.chg.aimed) {
        const ne = nearestEnemy(420 * S)
        if (ne) { const a = aimAt(ne); P.chg.dx = a.x; P.chg.dy = a.y; P.dir = dirOf(a.x, a.y); P.face = a.x < -0.1 ? -1 : (a.x > 0.1 ? 1 : P.face) }
      }
    }
    if (P.hurtFlash > 0) P.hurtFlash -= dt
    if (P.hpHitT > 0) P.hpHitT = Math.max(0, P.hpHitT - dt)
    if (P.hpTrailHold > 0) P.hpTrailHold -= dt
    else if (P.hpTrail > P.hp) P.hpTrail = Math.max(P.hp, P.hpTrail - P.maxHp * 0.44 * dt)
    if (P.hpTrail < P.hp) P.hpTrail = P.hp
    // 敌人（含首领/分身）血条延迟追赶与受击闪白衰减
    for (const e of E) {
      if (e.hpHitT > 0) e.hpHitT = Math.max(0, e.hpHitT - dt)
      if (e.hpTrail === undefined) e.hpTrail = e.hp
      if (e.hpTrailHold > 0) e.hpTrailHold -= dt
      else if (e.hpTrail > e.hp) e.hpTrail = Math.max(e.hp, e.hpTrail - e.maxHp * 0.52 * dt)
      if (e.hpTrail < e.hp) e.hpTrail = e.hp
    }
    if (P.healT > 0) {
      P.healT -= dt
      P.hp = Math.min(P.maxHp, P.hp + P.healPer * dt)
      P.moteT = (P.moteT || 0) - dt
      if (P.moteT <= 0) { P.moteT = 0.06; healMote(P.x, P.y, 54 * S) }
    }

    // 普攻：手动三段连击（自动战斗 / 自测时，附近有敌人就一直按着）
    if (bot) { const ne = nearestEnemy(RANGE * S); atkHeld = !botDanger && !!ne && dist(P, ne) < (flyOn() ? SW_RANGE - 10 : WHITS[0].reach) * S + ne.r + 30 * S }
    tickAttack(dt)
    swTick(dt)
    tickSplitSwords(dt)

    // 落雷
    for (let i = STK.length - 1; i >= 0; i--) {
      const s = STK[i]
      s.t += dt
      if (!s.hit && s.t >= s.warn) strikeLand(s)
      if (s.hit && s.t >= s.warn + 0.35) STK.splice(i, 1)
    }
    // 火圈
    for (let i = FIRE.length - 1; i >= 0; i--) {
      const f = FIRE[i]
      f.t += dt
      if (f.t >= f.life) { FIRE.splice(i, 1); continue }
      if (Math.hypot(P.x - f.x, (P.y - f.y) / 0.7) < f.r) {
        f.tick = (f.tick || 0) - dt
        if (f.tick <= 0) { f.tick = 0.5; hurtPlayer(P.maxHp * 0.02 * (1 - red), 'fire') }
      }
    }
    updatePatches(dt)
    // 雷火劫：场地收缩时把人推回来
    if (P0.shrink) clampToArena(P, P.r)

    updateEnemies(dt)
    updateBullets(dt)
    updateZhen(dt)
    updateFruit(dt)
    updateLava(dt)
    updateFx(dt)
    rigTick(dt)
    updateCam(dt)
    // 清掉死亡的敌人
    for (let i = E.length - 1; i >= 0; i--) if (E[i].dead && !E[i].boss) E.splice(i, 1)
  }

  function updateEnemies (dt) {
    for (const e of E) {
      if (e.dead) continue
      const sleeping = e.sleepT > 0
      if (sleeping) e.sleepT = Math.max(0, e.sleepT - dt)
      e.bob += dt
      if (e.flash > 0) e.flash -= dt
      if (e.wardHit > 0) e.wardHit -= dt
      if (e.hitCd > 0) e.hitCd -= dt
      if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowMul = 0 }
      if (e.rootT > 0) e.rootT -= dt
      if (e.stunT > 0) e.stunT -= dt
      if (e.frozenT > 0) e.frozenT -= dt
      if (e.icy && !(e.frozenT > 0)) iceShatter(e)
      if (e.leanT > 0) { e.leanT -= dt; e.lean = e.leanDir * 0.14 * Math.sin(Math.PI * Math.max(0, e.leanT) / 0.35) } else if (!e.fly) e.lean = 0
      if (e.white > 0) e.white -= dt
      if (e.sqT > 0) e.sqT -= dt
      // 怪物动作：蓄力 / 扑咬开始时出招
      if (e.ma) e.ma.t += dt
      if ((e.charge && !e.wasCharge) || (e.lunge && !e.wasLunge)) monAct(e, 'attack')
      e.wasCharge = !!e.charge
      e.wasLunge = !!e.lunge
      if (e.tusk) {
        // 獠牙挑：起手被打断就收；挑完 0.35 秒回站姿
        if (e.tusk.rel >= 0) { e.tusk.rel += dt; if (e.tusk.rel > 0.35) e.tusk = null } else if (!(e.ai && e.ai.mode === 'wind')) e.tusk = null
      }
      if (e.quad) zwQuadUpdate(e, dt)
      // 木人桩：钉在地上，只晃（受击晃动在 dummyHit 里起）
      if (e.kind === 'dummy') { e.kbT = 0; if (e.wobT > 0) e.wobT -= dt; continue }
      // 挨了重拳：被打退一小段，短暂僵直
      if (e.kbT > 0) { e.kbT -= dt; e.x += e.kbx * dt; e.y += e.kby * dt; clampToArena(e, e.r) }
      // 被火弹炸飞：抛物线飞出去，空中翻一下，落地扬尘，飞的时候什么也做不了
      if (e.fly) {
        const F = e.fly
        F.t += dt
        const p = Math.min(1, F.t / F.dur)
        const q = 1 - (1 - p) * (1 - p)
        e.x = F.x0 + (F.x1 - F.x0) * q
        e.y = F.y0 + (F.y1 - F.y0) * q
        clampToArena(e, e.r)
        e.hop = Math.sin(Math.PI * p) * F.top
        e.lean = F.dir * 0.55 * Math.sin(Math.PI * p)
        if (p >= 1) {
          stats2.flyD = Math.max(stats2.flyD || 0, Math.round(Math.hypot(e.x - F.x0, e.y - F.y0) / S))
          e.fly = null; e.hop = 0; e.lean = 0
          squish(e, 0.3)
          FX.push({ k: 'dust', x: e.x - 8 * S, y: e.y, vx: -36 * S, vy: -16 * S, t: 0, life: 0.45, r: 4 * S })
          FX.push({ k: 'dust', x: e.x + 8 * S, y: e.y, vx: 36 * S, vy: -16 * S, t: 0, life: 0.45, r: 4 * S })
        } else continue
      }
      if (e.stagger > 0) e.stagger -= dt
      if (sleeping) continue
      let tx = P.x
      let ty = P.y
      const slowK = e.slowT > 0 ? (e.slowMul || 0.6) : 1
      let spd = e.spd * slowK
      const held = e.rootT > 0 || e.stunT > 0 || e.stagger > 0
      if (e.kind === 'clone') {
        const o = cloneAi(e, dt)
        if (o) { tx = o.x; ty = o.y; spd = e.spd * o.k * slowK }
      } else if (e.boss) {
        if (!e.phase2 && e.hp < e.maxHp * 0.5 && !e.shielded) {
          e.phase2 = true
          e.spd *= 1.35
          banner = { t1: (P0.bossName || '心魔') + '狂躁了', t2: '出招更快更狠，大招变多', life: 2 }
          music('bgm_boss2')
        }
        if (e.stunT <= 0) { if (MJ) mjBossAi(e, dt); else bossAi(e, dt) }
        // 走位、普攻、技能：首领 AI（护体站桩时不动）
        if (e.stunT <= 0 && !(MJ && e.shielded)) {
          const o = bossBrain(e, dt)
          if (o) { tx = o.x; ty = o.y; spd = e.spd * o.k * slowK }
          // 馋鬼：闲着的时候去抢灵果
          if (P0.boss === 'changgui' && FRUIT.length && e.ai && e.ai.mode === 'move') { tx = FRUIT[0].x; ty = FRUIT[0].y; spd = e.spd * 1.3 }
        }
      }
      if (MJ && e.elite) {
        const o = eliteAi(e, dt)
        if (o) { tx = o.x; ty = o.y; spd = e.spd * o.k * slowK }
      } else if (MJ && e.kind !== 'clone' && e.stunT <= 0 && !(e.frozenT > 0) && (!e.boss || !e.shielded)) {
        // 冻住 / 眩晕时不出新招（冰蚣不吐冰、山猪妖不冲），解冻后接着按冷却出手
        const o = mjAim(e, dt)
        if (o) { tx = o.x; ty = o.y; spd = e.spd * o.k * slowK }
      }
      if (e.kind === 'node') continue
      // 秘境首领护体时站桩维持护体，不追人
      if (MJ && e.boss && e.shielded) { tx = e.x; ty = e.y }
      if (ZH.length) spd *= zhenSlowOf(e)
      const d = Math.hypot(tx - e.x, ty - e.y)
      const ex0 = e.x
      const ey0 = e.y
      if (!held && d > e.r * 0.5 && spd > 0) { e.x += (tx - e.x) / d * spd * dt; e.y += (ty - e.y) / d * spd * dt * 0.85 }
      clampToArena(e, e.r)
      e.moving = Math.hypot(e.x - ex0, e.y - ey0) > 8 * S * dt
      if (e.rig) {
        // 分身的动作：出手时朝你，走动时朝走的方向
        const mvx = e.x - ex0
        const mvy = e.y - ey0
        const moving = Math.hypot(mvx, mvy) > 10 * S * dt
        if (e.act > 0) { e.act -= dt; e.dir = dirOf(P.x - e.x, P.y - e.y) } else {
          e.dir = moving ? dirOf(mvx, mvy) : dirOf(P.x - e.x, P.y - e.y)
          e.rig.play(moving ? 'run' : 'idle')
        }
        e.rig.dir = e.dir
        e.rig.update(dt)
      }
      // 接触伤害（被眩晕时不出手）
      // 跳在半空的（猪王撼山跺、精英猛扑）不算撞到
      if (e.kind !== 'clone' && e.stunT <= 0 && !((e.hop || 0) > 12 * S) && dist(e, P) < e.r + P.r && e.hitCd <= 0) {
        if (e.kind === 'node') continue
        const mul = MJ ? (e.dmgK || 0.04 * DMGK) : (e.boss ? (P0.bossDmg || 0.08) * (1 + 0.1 * (e.stacks || 0)) : 0.04)
        hurtPlayer(P.maxHp * mul, e.boss ? 'boss' : (e.elite ? 'elite' : 'touch:' + e.kind))
        e.hitCd = e.boss ? 1.1 : (MJ ? 1.2 : 0.9)
        monAct(e, 'attack')
        // 首领撞到人：把人狠狠弹开、僵直一下，冲撞到此为止
        if (e.boss) {
          if (e.quad && e.lunge) e.quad.ram = 0.2   // 猪王冲撞撞中：肩往前一顶，和人被撞开同一帧
          knockPlayer(e.x, e.y, e.lunge ? 90 : 70, 0.18)
          e.lunge = null
        } else if (MJ && e.elite) {
          knockPlayer(e.x, e.y, 50, 0.1)
          e.lunge = null
        }
        if (e.kind === 'fox') e.retreat = 1.0
      }
    }
  }

  // 渡劫首领的被动：懒魔的「懒惰」—— 你站着不动，它就攒层数（每层 +10% 伤害，最多 10 层）；你一动就散。
  // 走位、普攻、技能都在 bossBrain 里
  function bossAi (e, dt) {
    if (P0.boss === 'zuowang') {
      // 坐忘：2.5 秒没挨打就「坐着养神」，每秒回 1.2% 生命——一直压着它打
      if (total - (e.lastHit || 0) > 2.5 && e.hp < e.maxHp) {
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.012 * dt)
        e.restTip = (e.restTip || 0) - dt
        if (e.restTip <= 0) { e.restTip = 1.4; text(e.x, e.y - e.size * 0.7, '坐着养神 +', '#b9a6e0', 12) }
      }
    }
    if (P0.boss === 'lanmo') {
      e.stackT += dt
      if (P.stillT > 0.8 && e.stackT > 0.8) { e.stacks = Math.min(10, e.stacks + 1); e.stackT = 0; text(e.x, e.y - e.size * 0.7, '懒惰 ×' + e.stacks, '#c9b8ff', 13) }
      if (P.stillT === 0 && e.stacks > 0 && e.stackT > 0.5) { e.stacks--; e.stackT = 0 }
    }
  }

  function updateBullets (dt) {
    for (const e of E) if (e.spray) updateFrostSpray(e, dt)
    updateMist(dt)
    for (let i = B.length - 1; i >= 0; i--) {
      const b = B[i]
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.life -= dt
      let gone = b.life <= 0
      if (!gone && ZH.length && zhenBullet(b)) { B.splice(i, 1); continue }
      if (b.mine) {
        for (const e of E) {
          // 护体中的首领：法球 / 拳劲直接穿过去（好打它身后的阵眼）
          if (e.dead || (b.pierce && b.hit.indexOf(e) >= 0) || e.shielded || (b.flysword && !swordTargetInView(e))) continue
          if (Math.hypot(e.x - b.x, (e.y - e.size * 0.35) - b.y) < e.r + b.r + 6 * S) {
            deferPoof = !!b.fire
            hurtEnemy(e, b.dmg, b.fire ? '#ff9a4d' : (b.ice ? '#7ec8ff' : '#ffe08a'), b.elem, !!b.wave, b.crit, b.light)
            deferPoof = false
            if (b.wave) { const l = Math.hypot(b.vx, b.vy) || 1; impact(e, b.vx / l, b.vy / l, b.kb || 0, b.big); sfx(b.qi ? 'slice' : 'punch') }
            else if (b.fire) sfx('boom')
            else if (b.ice) sfx('shatter')
            if (!b.wave) { const l = Math.hypot(b.vx, b.vy) || 1; spray(b.x, b.y, b.vx / l, b.vy / l, b.fire ? 12 : 8, !!b.fire, b.fire ? '火' : (b.ice ? '水' : e.elem), e.y + 2 * S) }
            if (b.pierce) { b.hit.push(e); continue }
            if (b.ice) {
              const tier = b.iceTier || 1
              e.slowT = Math.max(e.slowT || 0, C_ICE_SLOW_T)
              playFx('ice_hit', b.x, b.y, { scale: 0.8 * (b.scale || 1) })
              if (tier >= 2) {
                // 满级蓄力二档及以上：100% 冻住命中目标
                freezeEnemy(e, C_ICE_T2_FRZ)
              } else if (rnd() < C_ICE_FRZ) {
                freezeEnemy(e)
              }
              if (tier >= 3) {
                // 满级蓄力三档：以命中目标为中心释放冰环
                const ringR = C_ICE_RING_R * S
                FX.push({ k: 'ring', x: e.x, y: e.y, r: ringR, c: 'rgba(150,225,255,', t: 0, life: 0.55 })
                FX.push({ k: 'ring', x: e.x, y: e.y, r: ringR * 0.65, c: 'rgba(230,248,255,', t: 0, life: 0.4 })
                sfx('freeze')
                for (const o of E) {
                  if (o.dead || o.kind === 'node') continue
                  if (Math.hypot(o.x - e.x, (o.y - e.y) / 0.78) > ringR + o.r) continue
                  o.slowT = Math.max(o.slowT || 0, C_ICE_RING_SLOW_T)
                  o.slowMul = C_ICE_RING_SLOW_MUL
                  if (o !== e && rnd() < C_ICE_RING_FRZ) freezeEnemy(o, C_ICE_RING_FRZ_T)
                }
              }
            }
            const fScale = b.scale || 1
            if (b.fire && !playFx('fire_hit', b.x, b.y, { scale: 0.7 * fScale })) FX.push({ k: 'ring', x: b.x, y: b.y, r: 26 * S * fScale, c: 'rgba(255,150,70,', t: 0, life: 0.4 })
            if (b.fire) {
              const l = Math.hypot(b.vx, b.vy) || 1
              const near = E.filter(o => o !== e && !o.dead && dist(o, b) < 26 * S * fScale)
              deferPoof = true
              for (const o of near) hurtEnemy(o, b.dmg * C_FB_SPLASH, '#ff9a4d', b.elem, false, b.crit)
              deferPoof = false
              launch(e, b.vx / l, b.vy / l, Math.max(56 * S, e.size * 1.6), 30 * S, 0.45, 'direct')
              for (const o of near) {
                const dx = o.x - b.x
                const dy = o.y - b.y
                const dl = Math.hypot(dx, dy)
                const a = dl > 1 ? null : rnd() * Math.PI * 2
                launch(o, a === null ? dx / dl : Math.cos(a), a === null ? dy / dl : Math.sin(a), o.size, 20 * S, 0.35, 'splash')
              }
            }
            gone = true
            break
          }
        }
      } else if (Math.hypot(P.x - b.x, (P.y - 18 * S) - b.y) < P.r + b.r + 4 * S) {
        const canFreeze = b.freeze && P.frozenT <= 0 && P.invul <= 0
        hurtPlayer(b.dmg, b.spell ? 'spell' : (b.basic ? 'basic' : 'bullet'), b.elem, b.crit)
        if (canFreeze && rnd() < ICE_FREEZE) { P.frozenT = 1; text(P.x, P.y - 50 * S, '冻住了！', '#bfe8ff', 14); sfx('freeze') }
        if (b.drowsy) { P.slowT = Math.max(P.slowT, 1.4); P.drowsyT = 1.4 }
        if (b.puddle) PATCH.push({ kind: 'water', x: b.x, y: b.y + 8 * S, r: 26 * S, t: 0, life: 4, tick: 0 })
        if (b.lavaPuddle) FIRE.push({ x: b.x, y: b.y + 8 * S, r: 18 * S, t: 0, life: 4 })
        if (b.c2 === 'fire') playFx('fire_hit', b.x, b.y, { scale: 0.6 })
        else if (b.c2 === 'ice' || b.slow) playFx('ice_hit', b.x, b.y, { scale: 0.6 })
        else if (b.basic) playFx('hit', b.x, b.y)
        if (b.slow) P.slowT = Math.max(P.slowT, 2)
        gone = true
      }
      // 涎水弹没打中：落在地上留一滩
      if (gone && b.puddle && b.life <= 0) PATCH.push({ kind: 'water', x: b.x, y: b.y + 8 * S, r: 26 * S, t: 0, life: 4, tick: 0 })
      if (gone && b.lavaPuddle && b.life <= 0) FIRE.push({ x: b.x, y: b.y + 8 * S, r: 18 * S, t: 0, life: 4 })
      if (gone) B.splice(i, 1)
    }
  }

  // 炎狱火山：打架的时候，你附近隔 5~8 秒有一处裂缝冒红圈，1.1 秒后喷岩浆
  function updateLava (dt) {
    if ((!LAVA && !BLADE) || (phase !== 'fight' && phase !== 'boss')) return
    lavaT -= dt
    if (lavaT > 0) return
    lavaT = BLADE ? (4.5 + rnd() * 2.5) : (5 + rnd() * 3)
    const a = rnd() * Math.PI * 2
    const r = (20 + rnd() * 70) * S
    const q = { x: P.x + Math.cos(a) * r, y: P.y + Math.sin(a) * r * 0.75 }
    clampToArena(q, 20 * S)
    STK.push({ x: q.x, y: q.y, r: 26 * S, warn: BLADE ? 0.95 : 1.1, t: 0, hit: false, slam: true, kind: BLADE ? 'blade' : 'lava', dmg: P.maxHp * 0.06 * DMGK })
  }

  // 馋鬼：场上隔一会儿长出一颗灵果，你拿到回血，它吃到也回血
  function updateFruit (dt) {
    if (P0.boss !== 'changgui' || phase !== 'boss' || !boss || boss.dead) return
    boss.eat -= dt
    if (boss.eat <= 0 && FRUIT.length < 2) {
      boss.eat = boss.phase2 ? 5 : 7
      const p = randInArena(20 * S)
      FRUIT.push({ x: p.x, y: p.y, t: 0 })
    }
    for (let i = FRUIT.length - 1; i >= 0; i--) {
      const f = FRUIT[i]
      f.t += dt
      if (Math.hypot(P.x - f.x, P.y - f.y) < P.r + 12 * S) {
        P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.18)
        text(P.x, P.y - 44 * S, '灵果 +18%', '#8fd48a', 13)
        FRUIT.splice(i, 1)
      } else if (Math.hypot(boss.x - f.x, boss.y - f.y) < boss.r + 10 * S) {
        boss.hp = Math.min(boss.maxHp, boss.hp + boss.maxHp * 0.08)
        text(boss.x, boss.y - boss.size * 0.7, '馋鬼吃掉了灵果！', '#ff8a8a', 13)
        FRUIT.splice(i, 1)
      }
    }
  }

  function updateFx (dt) {
    for (let i = FX.length - 1; i >= 0; i--) {
      const f = FX[i]
      f.t += dt
      if (f.k === 'text') f.y -= 26 * S * dt
      if (f.k === 'corpse') {
        const p = Math.min(1, f.t / f.life)
        const q = 1 - (1 - p) * (1 - p)
        const g = f.g
        g.x = f.x0 + (f.x1 - f.x0) * q
        g.y = f.y0 + (f.y1 - f.y0) * q
        clampToArena(g, g.r)
        g.hop = Math.sin(Math.PI * Math.min(1, p * 1.15)) * f.top
        g.lean = f.dir * p * 1.6
        g.fade = p < 0.5 ? 1 : Math.max(0, 1 - (p - 0.5) / 0.5)
        if (g.flash > 0) g.flash -= dt
        if (g.white > 0) g.white -= dt
        if (f.poof && p >= 0.8) {
          f.poof = false
          if (!playFx('poof', g.x, g.y - (g.hop || 0) - f.size * 0.35, { scale: Math.max(0.7, f.size / (40 * S)) })) FX.push({ k: 'ring', x: g.x, y: g.y, r: f.size * 0.6, c: 'rgba(180,160,255,', t: 0, life: 0.5 })
        }
      }
      if (f.t >= f.life) FX.splice(i, 1)
    }
  }

  // ---------- 秘境 ----------
  function spawnKind (kind, opt2) {
    const o = opt2 || {}
    const p = o.at || edgePoint()
    const base = P0.minionHp || 60
    const spec = {
      fox: { hp: 0.7, spd: 54, size: 30, dmg: 0.022 },
      boar: { hp: 1.3, spd: 32, size: 32, dmg: 0.03 },
      lazy: { hp: 1.0, spd: 28, size: 30, dmg: 0.025 },
      centipede: { hp: 1.0, spd: 34, size: 32, dmg: 0.022 },
      glutton: { hp: 1.1, spd: 40, size: 32, dmg: 0.022 },
      firerat: { hp: 0.8, spd: 50, size: 30, dmg: 0.024 }
    }[kind] || { hp: 1, spd: 32, size: 30, dmg: 0.025 }
    const e = {
      kind, elem: ENEMY_ELEM, x: p.x, y: p.y, r: 9 * S, size: spec.size * S * (o.elite ? 1.5 : 1),
      hp: base * spec.hp, maxHp: base * spec.hp, spd: (spec.spd + rnd() * 8) * S,
      hitCd: 0, flash: 0, bob: rnd() * 6, slowT: 0, rootT: 0, stunT: 0,
      dmgK: spec.dmg * DMGK, skT: 1 + rnd() * 2, lunge: null, retreat: 0
    }
    if (o.elite) {
      const hp = P0.eliteHp || base * 5
      e.elite = true
      e.hp = e.maxHp = hp
      e.r = 13 * S
      e.dmgK = spec.dmg * 1.6 * DMGK
      e.affix = o.affix
      e.affixName = { frenzy: '狂暴', split: '分裂', shield: '护盾', elem: '五行护体' }[o.affix] || '精英'
      if (o.affix === 'frenzy') { e.spd *= 1.5; e.dmgK *= 1.4 }
      if (o.affix === 'shield') e.eshield = hp * 0.5
      // 两招：一招重的（猛扑 / 妖气爆）+ 一招轻的（裂爪 / 妖弹）
      const heavy = ELITE_SK.filter(k => k.dmg >= 0.1)
      const light = ELITE_SK.filter(k => k.dmg < 0.1)
      e.skills = [heavy[Math.floor(rnd() * heavy.length)], light[Math.floor(rnd() * light.length)]]
    }
    E.push(e)
    return e
  }
  function kindsPick () {
    const ks = P0.minionKinds || ['lazy']
    return ks[Math.floor(rnd() * ks.length)]
  }
  function spawnBatch (n) { for (let i = 0; i < n; i++) spawnKind(kindsPick()) }

  function startFloor (n) {
    floor = n
    floorType = ['', 'fight', 'fight', 'event', 'elite', 'boss'][n]
    phaseT = 0
    // 地上剩的灵石自动收走；敌方弹道清空
    loot += ORBS.length
    ORBS.length = 0
    B.length = 0
    STK.length = 0
    if (ICE) {
      FROST.length = 0
      for (let i = 0; i < 3; i++) { const q = randInArena(30 * S); FROST.push({ x: q.x, y: q.y, r: 28 * S, t: 0, life: 9999 }) }
    }
    const extra = ICE ? 1 : 0
    if (floorType === 'fight') {
      phase = 'fight'
      queue = n === 1 ? [3 + extra, 3 + extra] : [4 + extra, 4 + extra]
      spawnBatch(queue.shift())
      banner = { t1: '第 ' + ['一', '二', '三', '四', '五'][n - 1] + ' 层', t2: '清掉所有心魔', life: 2 }
    } else if (floorType === 'event') {
      triggerFloorEvent()
    } else if (floorType === 'elite') {
      phase = 'fight'
      queue = []
      const affixes = ['frenzy', 'split', 'shield', 'elem'].sort(() => rnd() - 0.5)
      spawnKind(kindsPick(), { elite: true, affix: affixes[0] })
      spawnKind(kindsPick(), { elite: true, affix: affixes[1] })
      spawnBatch(2 + extra)
      banner = { t1: '第四层 · 精英', t2: '两只精英心魔：注意它们的词缀', life: 2.4 }
    } else {
      phase = 'boss'
      queue = []
      spawnMjBoss()
      banner = { t1: P0.bossName || '首领', t2: P0.name || '', life: 2.6 }
    }
  }
  function spawnMjBoss () {
    const hp = P0.bossHp || 2000
    boss = {
      kind: 'boss', boss: true, elem: ENEMY_ELEM, slowT: 0, rootT: 0, stunT: 0,
      x: A.cx, y: A.cy - A.ry * 0.5, r: 24 * S, size: 84 * S,
      hp, maxHp: hp, spd: 30 * S, hitCd: 0, flash: 0, bob: 0, dmgK: BOSS_DMG,
      skillT: 3, slamT: 6, lungeT: 3.5, lunge: null, phase2: false, shieldIdx: 0, addT: 10
    }
    E.push(boss)
  }
  function floorClear () {
    if (floor < 5) startFloor(floor + 1)
  }
  function triggerFloorEvent () {
    const event = ['spring', 'chest', 'trial'][Math.floor(rnd() * 3)]
    if (event === 'spring') {
      P.hp = P.maxHp
      text(P.x, P.y - 50 * S, '灵泉：生命回满', '#8fd48a', 15)
      floorClear()
    } else if (event === 'chest') {
      chest = true
      loot += 10
      text(P.x, P.y - 50 * S, '古修遗府：灵石 +10', '#9ff0ff', 15)
      floorClear()
    } else {
      phase = 'trial'
      trialT = 20
      queue = [4]
      spawnBatch(4)
      banner = { t1: '心魔考验', t2: '20 秒内清掉全部心魔', life: 2 }
    }
  }
  function mjTick (dt) {
    const alive = E.filter(e => !e.dead && !e.boss && e.kind !== 'node')
    if (phase === 'fight') {
      if (queue.length && alive.length <= 1) spawnBatch(queue.shift())
      else if (!queue.length && !alive.length) floorClear()
    } else if (phase === 'trial') {
      trialT -= dt
      if (!queue.length && !alive.length) {
        doubled = true
        floorClear()
        banner.t2 = '考验通过，本次秘境奖励翻倍'
      } else if (trialT <= 0) {
        for (const e of alive) { e.dead = true; FX.push({ k: 'ring', x: e.x, y: e.y, r: e.size * 0.5, c: 'rgba(160,140,220,', t: 0, life: 0.4 }) }
        queue = []
        P.hp = Math.max(1, Math.round(P.hp * 0.5))
        floorClear()
        banner.t2 = '考验失败，心魔反噬，气血减半'
      } else if (queue.length && alive.length <= 1) {
        spawnBatch(queue.shift())
      }
    }
    // 灵石：自己捡；馋鬼会抢
    for (let i = ORBS.length - 1; i >= 0; i--) {
      const o = ORBS[i]
      o.t += dt
      if (Math.hypot(P.x - o.x, P.y - o.y) < P.r + 14 * S) { loot++; sfx('coin'); text(o.x, o.y - 14 * S, '灵石 +1', '#9ff0ff', 12); ORBS.splice(i, 1); continue }
      for (const e of E) {
        if (e.kind === 'glutton' && !e.dead && Math.hypot(e.x - o.x, e.y - o.y) < e.r + 10 * S) {
          e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.25)
          text(e.x, e.y - e.size * 0.8, '馋鬼抢走了灵石！', '#ff8a8a', 12)
          ORBS.splice(i, 1)
          break
        }
      }
    }
    // 寒气池：站在里面 1.5 秒会被冻住 1 秒
    if (ICE) {
      let inPool = false
      for (let i = FROST.length - 1; i >= 0; i--) {
        const f = FROST[i]
        f.t += dt
        if (f.t >= f.life) { FROST.splice(i, 1); continue }
        if (Math.hypot(P.x - f.x, (P.y - f.y) / 0.7) < f.r) inPool = true
      }
      if (inPool && P.frozenT <= 0) {
        P.chill += dt
        if (P.chill >= 2) { P.chill = 0; P.frozenT = 1; text(P.x, P.y - 50 * S, '冻住了！', '#bfe8ff', 14) }
      } else P.chill = Math.max(0, P.chill - dt * 2)
    }
  }

  function mjOnKill (e) {
    if (e.kind === 'node') {
      if (boss && boss.shielded && !E.some(o => o.kind === 'node' && !o.dead)) {
        boss.shielded = false
        banner = { t1: '护体已破', t2: '趁现在！', life: 1.6 }
      }
      return
    }
    if (e.boss) return
    const n = e.elite ? 3 : (rnd() < 0.35 ? 1 : 0)
    for (let i = 0; i < n; i++) ORBS.push({ x: e.x + (rnd() - 0.5) * 24 * S, y: e.y + (rnd() - 0.5) * 16 * S, t: 0 })
    if (e.affix === 'split') {
      for (let i = 0; i < 2; i++) {
        const m = spawnKind(e.kind, { at: { x: e.x + (i ? 14 : -14) * S, y: e.y } })
        m.hp = m.maxHp = m.maxHp * 0.6
        m.size *= 0.8
      }
      text(e.x, e.y - e.size * 0.6, '分裂！', '#c9b8ff', 13)
    }
  }

  // 小怪行为：灵狐打了就跑；山猪妖蓄力冲撞；冰蚣吐冰（减速）；馋鬼去抢地上的灵石
  function mjAim (e, dt) {
    if (e.boss) return null   // 首领走位在 bossBrain 里
    if (e.kind === 'fox' && e.retreat > 0) {
      e.retreat -= dt
      return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 1.1 }
    }
    if (e.kind === 'boar') {
      e.skT -= dt
      if (!e.lunge && e.skT <= 0 && dist(e, P) < 220 * S) { e.lunge = { x: P.x, y: P.y, wind: 0.55, t: 0 }; e.skT = 3.5 + rnd() }
      if (e.lunge) {
        e.lunge.t += dt
        if (e.lunge.t < e.lunge.wind) { e.lunge.x = P.x; e.lunge.y = P.y; return { x: e.x, y: e.y, k: 0 } }
        if (e.lunge.t > e.lunge.wind + 0.5) e.lunge = null
        else return { x: e.lunge.x, y: e.lunge.y, k: 3.6 }
      }
    }
    if (e.kind === 'centipede') {
      e.skT -= dt
      if (e.skT <= 0 && dist(e, P) < 240 * S) {
        e.skT = 3 + rnd()
        const l = dist(e, P) || 1
        B.push({ x: e.x, y: e.y - e.size * 0.3, vx: (P.x - e.x) / l * 120 * S, vy: (P.y - e.y) / l * 120 * S, r: 5 * S, dmg: P.maxHp * 0.03 * DMGK, mine: false, life: 3, slow: true })
        // 统计：冻着吐的（应为 0）/ 被冻过、解冻后吐的
        if (e.frozenT > 0) stats2.spitFrozen = (stats2.spitFrozen || 0) + 1
        else if (e.wasFrozen) stats2.spitThawed = (stats2.spitThawed || 0) + 1
        monAct(e, 'attack')
      }
    }
    if (e.kind === 'glutton' && ORBS.length) {
      let best = ORBS[0]
      let bd = 1e9
      for (const o of ORBS) { const d = Math.hypot(o.x - e.x, o.y - e.y); if (d < bd) { bd = d; best = o } }
      return { x: best.x, y: best.y, k: 1.2 }
    }
    return null
  }

  // 精英：不再一头撞过来 —— 保持一段距离绕着你转，看到你出招 / 法术飞来会闪开，
  // 有自己的招：伤害越高，蓄力越久（蓄力时不闪避、可以打断：眩晕 / 定身就取消）
  function eliteAi (e, dt) {
    const ai = e.ai || (e.ai = { mode: 'move', t: 0, skCd: 1.5 + rnd() * 1.5, dodgeCd: 1, strafe: rnd() < 0.5 ? 1 : -1, strafeT: 1.5 })
    ai.t += dt
    ai.skCd -= dt
    ai.dodgeCd -= dt
    const d = dist(e, P)
    const ux = (P.x - e.x) / (d || 1)
    const uy = (P.y - e.y) / (d || 1)
    const stay = { x: e.x, y: e.y, k: 0 }
    if (e.stunT > 0 || e.rootT > 0) {
      if (ai.mode === 'wind') { ai.mode = 'recover'; ai.t = 0; text(e.x, e.y - e.size, '打断！', '#ffe08a', 13) }
      return stay
    }
    if (ai.dash) {
      ai.dash.t -= dt
      e.x += ai.dash.vx * dt
      e.y += ai.dash.vy * dt
      clampToArena(e, e.r)
      if (Math.floor(ai.dash.t * 30) % 2 === 0) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.2, mon: e })
      if (ai.dash.t <= 0) ai.dash = null
      return stay
    }
    if (ai.mode === 'move') {
      // 闪避：法术飞过来，或者你的拳 / 剑正要落到它身上
      if (ai.dodgeCd <= 0) {
        let dd = bossDodgeDir(e)
        if (!dd && P.act && P.act.kind === 'atk' && !P.act.hit && d < 70 * S) dd = { x: -uy * (rnd() < 0.5 ? 1 : -1) - ux * 0.6, y: ux * (rnd() < 0.5 ? 1 : -1) - uy * 0.6 }
        if (dd && rnd() < 0.7) {
          const l = Math.hypot(dd.x, dd.y) || 1
          const t = 0.24
          ai.dash = { vx: dd.x / l * 70 * S / t, vy: dd.y / l * 70 * S * 0.85 / t, t }
          ai.dodgeCd = e.affix === 'frenzy' ? 1.4 : 2.2
          playFx('dash', e.x, e.y + 2 * S, { flip: dd.x < 0 })
          return stay
        } else if (dd) ai.dodgeCd = 0.6
      }
      // 出招：近的用近的招，远的用远的招
      if (ai.skCd <= 0 && ai.t > 0.6) {
        const near = d < 80 * S
        const opts = e.skills.filter(k => (k.near ? near : true) && d < k.range * S)
        if (opts.length) {
          const sk = opts[Math.floor(rnd() * opts.length)]
          ai.sk = sk
          ai.mode = 'wind'
          ai.t = 0
          ai.dur = eliteWind(sk)
          ai.aim = { x: P.x, y: P.y }
          text(e.x, e.y - e.size - 14 * S, sk.name, '#ffd66b', 13)
          sfx('cast')
          monAct(e, 'attack')
          return stay
        }
      }
      // 走位：保持 60~120 的距离，绕着你转
      ai.strafeT -= dt
      if (ai.strafeT <= 0) { ai.strafeT = 1.2 + rnd() * 1.4; ai.strafe *= -1 }
      if (d > 120 * S) return { x: P.x, y: P.y, k: 1 }
      if (d < 60 * S) return { x: e.x - ux * 60 * S, y: e.y - uy * 60 * S, k: 1.1 }
      return { x: e.x - uy * 60 * S * ai.strafe, y: e.y + ux * 60 * S * ai.strafe, k: 0.8 }
    }
    if (ai.mode === 'wind') {
      // 蓄力：前 70% 还跟着你瞄，之后锁定（看准了躲）
      if (ai.t < ai.dur * 0.7) ai.aim = { x: P.x, y: P.y }
      e.jx = (rnd() - 0.5) * 3 * S * (ai.t / ai.dur)
      if (ai.t >= ai.dur) { e.jx = 0; eliteRelease(e, ai.sk, ai.aim); ai.mode = ai.sk.key === 'pounce' ? 'leap' : 'recover'; ai.t = 0 }
      return stay
    }
    if (ai.mode === 'leap') {
      // 猛扑：0.32 秒跃到锁定点，落地一砸
      const L = ai.leap
      const p = Math.min(1, ai.t / 0.32)
      e.x = L.x0 + (L.x1 - L.x0) * p
      e.y = L.y0 + (L.y1 - L.y0) * p
      e.hop = Math.sin(Math.PI * p) * 40 * S
      if (p >= 1) {
        e.hop = 0
        shake = Math.max(shake, 0.18)
        playFx('spike', e.x, e.y + 4 * S, { scale: 0.7 })
        FX.push({ k: 'dust', x: e.x - 10 * S, y: e.y, vx: -40 * S, vy: -20 * S, t: 0, life: 0.5, r: 5 * S })
        FX.push({ k: 'dust', x: e.x + 10 * S, y: e.y, vx: 40 * S, vy: -20 * S, t: 0, life: 0.5, r: 5 * S })
        if (Math.hypot((P.x - e.x) / 1, (P.y - e.y) / 0.75) < ai.sk.r * S + P.r) { hurtPlayer(P.maxHp * ai.sk.dmg * DMGK, 'elite'); knockPlayer(e.x, e.y, 70, 0.25) }
        ai.mode = 'recover'; ai.t = 0
      }
      return stay
    }
    if (ai.mode === 'recover') {
      // 出完招喘口气：这是打它的好时机
      if (ai.t > 0.7) { ai.mode = 'move'; ai.t = 0; ai.skCd = 2.6 + rnd() * 1.6 }
      return stay
    }
    ai.mode = 'move'
    return stay
  }
  function eliteWind (sk) { return 0.35 + sk.dmg * 6.5 }   // 伤害越高蓄力越久：0.05→0.68 秒，0.17→1.46 秒
  function eliteRelease (e, sk, aim) {
    const base = P.maxHp * sk.dmg * DMGK
    const l = Math.hypot(aim.x - e.x, aim.y - e.y) || 1
    const ax = (aim.x - e.x) / l
    const ay = (aim.y - e.y) / l
    if (sk.key === 'rend') {
      // 裂爪：往前一窜，扇形三道爪
      e.x += ax * 26 * S; e.y += ay * 26 * S * 0.85; clampToArena(e, e.r)
      FX.push({ k: 'claw', x: e.x + ax * 20 * S, y: e.y - 14 * S + ay * 14 * S, ang: Math.atan2(ay, ax), r: 40 * S, t: 0, life: 0.22 })
      sfx('swing')
      const dx = P.x - e.x
      const dy = (P.y - e.y) / 0.85
      let da = Math.abs(Math.atan2(dy, dx) - Math.atan2(ay, ax))
      if (da > Math.PI) da = Math.PI * 2 - da
      if (Math.hypot(dx, dy) < sk.r * S + P.r && da < 1.2) { hurtPlayer(base, 'elite'); knockPlayer(e.x, e.y, 45, 0.12); playFx('hit_big', P.x, P.y - 24 * S) }
    } else if (sk.key === 'volley') {
      // 妖弹：五发扇形
      for (let i = -2; i <= 2; i++) {
        const a = Math.atan2(ay, ax) + i * 0.2
        B.push({ x: e.x, y: e.y - e.size * 0.35, vx: Math.cos(a) * 150 * S, vy: Math.sin(a) * 150 * S * 0.85, r: 6 * S, dmg: base, mine: false, life: 2.4, c: 'volley' })
      }
    } else if (sk.key === 'pounce') {
      e.ai.leap = { x0: e.x, y0: e.y, x1: aim.x, y1: aim.y }
      sfx('whoosh')
    } else if (sk.key === 'blast') {
      // 妖气爆：以自己为中心炸开一圈
      shake = Math.max(shake, 0.25)
      FX.push({ k: 'ring', x: e.x, y: e.y, r: sk.r * S * 1.1, c: 'rgba(' + sk.color + ',', t: 0, life: 0.45 })
      FX.push({ k: 'ring', x: e.x, y: e.y, r: sk.r * S * 0.7, c: 'rgba(255,255,255,', t: 0, life: 0.3 })
      playFx('hit_big', e.x, e.y - e.size * 0.4, { scale: 1.4 })
      sfx('boom')
      if (Math.hypot(P.x - e.x, (P.y - e.y) / 0.7) < sk.r * S + P.r) { hurtPlayer(base, 'elite'); knockPlayer(e.x, e.y, 90, 0.3) }
    }
  }

  // 首领：赤鬃猪王（冲撞 + 震地圈，狂躁后召山猪妖）；玄冰蛟（冰息扇形 + 寒气池，狂躁后更密）
  function mjBossAi (e, dt) {
    // 护体：70% / 35% 各一次，场上出现 3 个阵眼
    const marks = [0.7, 0.35]
    if (!e.shielded && e.shieldIdx < marks.length && e.hp <= e.maxHp * marks[e.shieldIdx]) {
      e.shieldIdx++
      e.shielded = true
      e.lunge = null
      for (let i = 0; i < 3; i++) {
        // 阵眼不贴着首领生（离它至少 60），免得被首领身子挡住打不到
        let q = randInArena(26 * S)
        for (let k = 0; k < 12 && Math.hypot(q.x - e.x, q.y - e.y) < 60 * S; k++) q = randInArena(26 * S)
        E.push({ kind: 'node', x: q.x, y: q.y, r: 10 * S, size: 34 * S, hp: (P0.minionHp || 60) * 1.6, maxHp: (P0.minionHp || 60) * 1.6, spd: 0, hitCd: 9, flash: 0, bob: 0, slowT: 0, rootT: 0, stunT: 0, elem: '' })
      }
      banner = { t1: (P0.bossName || '首领') + '护体！', t2: P0.boss === 'zhuwang' ? '猪叫震得你每秒掉血：快击碎三个阵眼' : '击碎场上三个阵眼', life: 2.4 }
    }
    if (!e.phase2 && e.hp < e.maxHp * 0.5) {
      e.phase2 = true
      e.spd *= 1.3
      banner = { t1: (P0.bossName || '首领') + '狂躁了', t2: '出招更快更狠', life: 2 }
      music('bgm_boss2')
      const roar = { zhuwang: 'pig', jiao: 'boss_jiao', chanwang: 'boss_chan', zhanjiang: 'boss_zhanjiang' }[P0.boss] || 'boss_mo'
      sfx(roar)
    }
    // 猪王护体：一直猪叫，声浪震全场，每秒掉血，直到你把阵眼全打碎
    if (e.shielded && P0.boss === 'zhuwang') {
      e.roarT = (e.roarT === undefined ? 0.6 : e.roarT) - dt
      e.squealT = (e.squealT || 0) - dt
      if (e.squealT <= 0) { e.squealT = 2.4; sfx('pig') }
      if (e.roarT <= 0) {
        e.roarT = 1
        FX.push({ k: 'roar', x: e.x, y: e.y - e.size * 0.45, t: 0, life: 0.9 })
        roarFlash = 0.35
        shake = Math.max(shake, 0.1)
        hurtPlayer(P.maxHp * BOSS_DMG * 0.28, 'roar')
      }
    } else if (!e.shielded) { e.roarT = undefined; e.squealT = 0 }
    // 护体期间：出手变慢、不叫小弟，给玩家去打阵眼的空间
    if (e.shielded) dt *= 0.6
    // 定期叫小弟
    if (!e.shielded) e.addT -= dt
    if (e.addT <= 0) {
      e.addT = e.phase2 ? 9 : 12
      if (E.filter(o => !o.dead && !o.boss && o.kind !== 'node').length < 4) spawnBatch(2)
    }
    // 普攻、冲撞、震地、冰息、寒气池等都在 bossBrain 里
  }


  // ---------- 首领 AI ----------
  // 首领基础伤害（占你生命上限的比例）
  function bossBase (e) {
    const b = (MJ ? BOSS_DMG : (P0.bossDmg || 0.08)) * 1.35 * C_BOSS_SK_MUL
    return b * (1 + 0.1 * (e.stacks || 0))
  }
  // 把你弹开：dist 背景像素，stun 僵直秒数（大招会把你掀飞得更远）
  // 后坐：出法术时人往反方向退一小步（不硬直）
  function recoil (ax, ay, d) {
    if (P.dash) return
    const l = Math.hypot(ax, ay) || 1
    const t = 0.12
    P.kb = { vx: -ax / l * d * S / t, vy: -ay / l * d * S * 0.85 / t, t }
  }
  function knockPlayer (fx, fy, d, stun) {
    if (P.dash) return
    const l = Math.hypot(P.x - fx, P.y - fy) || 1
    const ux = (P.x - fx) / l
    const uy = (P.y - fy) / l
    const t = 0.24
    P.kb = { vx: ux * d * S / t, vy: uy * d * S * 0.85 / t, t }
    P.ivx = ux * P.spd * 0.6
    P.ivy = uy * P.spd * 0.5
    if (stun) P.stunT = Math.max(P.stunT, stun)
    shake = Math.max(shake, 0.12)
    playFx('dash', P.x, P.y + 2 * S, { flip: ux > 0 })
    // 被击退：上身往后仰（离开打来的方向），落地慢慢回正；头上冒一滴冷汗
    const big = d >= 60
    P.lean = { dir: ux >= 0 ? 1 : -1, amp: big ? 0.42 : 0.26, t: 0, dur: big ? 0.6 : 0.42 }
    emote(big ? 'dizzy' : 'sweat')
  }
  // 头顶表情：pain 怒筋（挨打）、sweat 冷汗（被击退）、dizzy 冒金星（被重重击飞 / 眩晕）
  function emote (k) {
    if (P.emote && P.emote.t < 0.15 && P.emote.k !== 'pain') return
    P.emote = { k, t: 0, life: k === 'dizzy' ? 0.9 : 0.6 }
  }
  function drawEmote () {
    const m = P.emote
    if (!m) return
    if (m.t >= m.life) { P.emote = null; return }
    const p = m.t / m.life
    const pop = p < 0.15 ? 0.6 + p / 0.15 * 0.5 : (p < 0.25 ? 1.1 - (p - 0.15) * 1 : 1)
    const a = p < 0.75 ? 1 : (1 - p) / 0.25
    // 画在头的侧上方，避开正上方飘的伤害数字；冒金星绕着头顶转
    const px = Math.max(2, Math.round(2.3 * S))
    const hx = m.k === 'dizzy' ? P.x : P.x + (P.face || 1) * 17 * S
    const hy = m.k === 'dizzy' ? P.y - 60 * S : P.y - 56 * S
    ctx.save(); ctx.globalAlpha = Math.max(0, a)
    ctx.translate(hx, hy); ctx.scale(pop, pop)
    const dot = (x, y, c) => { ctx.fillStyle = c; ctx.fillRect(x * px - px / 2, y * px - px / 2, px, px) }
    if (m.k === 'pain') {
      // 怒筋：四个角朝外的小弧（像素画）
      const R = '#ff4a4a'
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        dot(sx * 1, sy * 3, R); dot(sx * 2, sy * 2, R); dot(sx * 3, sy * 1, R)
      }
    } else if (m.k === 'sweat') {
      // 冷汗：一滴往下滑的水珠
      const y0 = p * 4
      const B = '#9fd8ff'
      const W = '#e8f7ff'
      dot(0, y0 - 2, B); dot(-1, y0 - 1, B); dot(0, y0 - 1, W); dot(1, y0 - 1, B)
      dot(-1, y0, B); dot(0, y0, B); dot(1, y0, B); dot(0, y0 + 1, B)
    } else {
      // 冒金星：三颗星绕着头转
      for (let i = 0; i < 3; i++) {
        const ang = m.t * 7 + i * Math.PI * 2 / 3
        const x = Math.cos(ang) * 6
        const y = Math.sin(ang) * 2.2 + 2
        const Y = '#ffe08a'
        dot(x, y, Y); dot(x - 1, y, Y); dot(x + 1, y, Y); dot(x, y - 1, Y); dot(x, y + 1, Y)
      }
    }
    ctx.restore()
  }
  // 首领出招名：头顶显示一会儿
  function bossShout (e, name) {
    e.shout = { s: name, t: 0 }
    sfx('cast')
  }
  // 要不要闪：你的法球 / 飞剑朝它飞来，或者你的第三段重击就在眼前
  function bossDodgeDir (e) {
    for (const b of B) {
      if (!b.mine || !(b.fire || b.ice || b.flysword || b.qi)) continue
      const bd = Math.hypot(b.x - e.x, b.y - e.y)
      if (bd < 100 * S && (b.vx * (e.x - b.x) + b.vy * (e.y - b.y)) > 0) {
        const l = Math.hypot(b.vx, b.vy) || 1
        let sx = -b.vy / l
        let sy = b.vx / l
        // 往场地里面那一侧闪
        if ((e.x + sx * 40 * S - A.cx) * (e.x - A.cx) > 0 && Math.abs(e.x - A.cx) > A.rx * 0.6) { sx = -sx; sy = -sy }
        return { x: sx, y: sy }
      }
    }
    if (P.act && P.act.kind === 'atk' && P.act.i === 2 && dist(e, P) < 75 * S) {
      const l = dist(e, P) || 1
      return { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
    }
    return null
  }
  function bossStart (e, ai, sk) {
    ai.sk = sk
    ai.t = 0
    ai.cds[sk.key] = sk.cd * (e.phase2 ? 0.75 : 1)
    ai.mode = sk.big ? 'retreat' : 'cast'
    if (!sk.big) { ai.aim = { x: P.x, y: P.y }; if (!sk.silent) bossShout(e, sk.name) }
    if (sk.silent) bossCastStart(e, sk)
  }
  /** 首领每帧的决策：返回移动目标 { x, y, k }（k = 速度倍数）；站着不动返回自己的位置 */
  function bossBrain (e, dt) {
    const K = BOSS_KIT[P0.boss]
    if (!K) return null
    const ai = e.ai || (e.ai = { mode: 'move', t: 0, cds: {}, basicCd: 1.6, dodgeCd: 1.5, strafe: rnd() < 0.5 ? 1 : -1, strafeT: 2 })
    if (!e.ai.init) { e.ai.init = true; K.skills.forEach(k => { ai.cds[k.key] = 2 + rnd() * 3 }) }
    ai.t += dt
    ai.basicCd -= dt
    ai.dodgeCd -= dt
    for (const k in ai.cds) ai.cds[k] -= dt
    if (e.shout) { e.shout.t += dt; if (e.shout.t > 1.6) e.shout = null }
    const stay = { x: e.x, y: e.y, k: 0 }
    const d = dist(e, P)
    const ux = (P.x - e.x) / (d || 1)
    const uy = (P.y - e.y) / (d || 1)
    // 闪避 / 后撤步：一小段冲刺
    if (ai.dash) {
      ai.dash.t -= dt
      e.x += ai.dash.vx * dt
      e.y += ai.dash.vy * dt
      clampToArena(e, e.r)
      if (ai.dash.t <= 0) ai.dash = null
      return stay
    }
    const walk = e.spd * K.walk
    if (ai.mode === 'move') {
      if (ai.dodgeCd <= 0) {
        const dd = bossDodgeDir(e)
        if (dd) {
          const t = 0.22
          ai.dash = { vx: dd.x * 60 * S / t, vy: dd.y * 60 * S * 0.85 / t, t }
          ai.dodgeCd = e.phase2 ? 2.2 : 3.2
          playFx('dash', e.x, e.y + 2 * S, { flip: dd.x < 0 })
          return stay
        }
      }
      // 技能好了就放（狂躁后才有的技能，狂躁前跳过）
      const ready = K.skills.filter(k => (!k.p2 || e.phase2) && ai.cds[k.key] <= 0)
      if (ready.length && ai.t > 0.5) { bossStart(e, ai, ready[Math.floor(rnd() * ready.length)]); return stay }
      // 普攻：近战够得着 / 远程在射程内
      const B0 = K.basic
      const inReach = B0.type === 'melee' ? d < (B0.reach + 6) * S + P.r : d < 260 * S
      if (ai.basicCd <= 0 && inReach) {
        ai.mode = 'wind'
        ai.t = 0
        ai.aim = { x: P.x, y: P.y }
        // 猪王獠牙挑：起手压低、低头亮牙，到点猛地仰头（tusk 动作由 zwPose 按起手进度放）
        if (ZW && monOf(e) && monOf(e).anims.tusk) { e.tusk = { rel: -1 }; e.ma = null } else monAct(e, 'attack')
        return stay
      }
      // 走位：太远靠近，太近拉开，合适就绕着你转
      ai.strafeT -= dt
      if (ai.strafeT <= 0) { ai.strafeT = 1.4 + rnd() * 1.4; ai.strafe *= -1 }
      const lo = K.range[0] * S
      const hi = K.range[1] * S
      if (d > hi) return { x: P.x, y: P.y, k: K.walk }
      if (d < lo) return { x: e.x - ux * 60 * S, y: e.y - uy * 60 * S, k: K.walk }
      return { x: e.x - uy * 60 * S * ai.strafe, y: e.y + ux * 60 * S * ai.strafe, k: K.walk * 0.7 }
    }
    if (ai.mode === 'wind') {
      // 普攻起手：前 60% 时间还会跟着你转，之后锁定方向（看准了可以躲）
      if (ai.t < K.basic.wind * 0.6) ai.aim = { x: P.x, y: P.y }
      if (ai.t >= K.basic.wind) { bossBasic(e, K.basic, ai.aim); ai.mode = 'recover'; ai.t = 0; ai.basicCd = K.basic.cd * (e.phase2 ? 0.8 : 1) }
      return stay
    }
    if (ai.mode === 'retreat') {
      // 放大招前：迅速拉开距离（最多 0.9 秒），然后站定吟唱
      if (d >= 150 * S || ai.t > 0.9) { ai.mode = 'cast'; ai.t = 0; ai.aim = { x: P.x, y: P.y }; if (!ai.sk.silent) { bossShout(e, ai.sk.name); bossCastStart(e, ai.sk) } return stay }
      return { x: e.x - ux * 80 * S, y: e.y - uy * 80 * S, k: 2.6 * K.walk }
    }
    if (ai.mode === 'cast') {
      if (ai.t >= ai.sk.wind) { ai.mode = 'act'; ai.t = 0; bossRelease(e, ai.sk, ai.aim) }
      return stay
    }
    if (ai.mode === 'act') return bossActing(e, ai, dt) || stay
    // 霜息扫射中原地不动，喷完才收势
    if (ai.mode === 'recover') { if (ai.t > 0.45 && !e.spray) { ai.mode = 'move'; ai.t = 0 } return stay }
    return stay
  }
  // 吟唱开始时的预警（地上的圈 / 线）
  function bossCastStart (e, sk) {
    if (sk.key === 'quake') {
      // 撼山跺：蹲（wind）→ 起跳翻滚上升 → 在高处滑到你刚才的位置 → 极快砸下。落点在滑行开始时锁定，跑起来就躲得开
      e.ai.jump = { ph: 'crouch', t: 0, x0: e.x, y0: e.y }
    } else if (sk.key === 'charge') {
      e.lunge = { x: P.x, y: P.y, wind: sk.wind, t: 0, far: true }
      // 猪王蛮牛冲：双拳砸地趴成四蹄着地，原地依次跺脚，然后狂奔（画面见 zwQuadUpdate / zwPose）
      if (ZW && QM()) { e.quad = { ph: 'stomp', t: 0, n: 0, sn: 0, dir: P.x < e.x ? -1 : 1, jolt: 0, ram: 0, ag: -1, lf: -1 }; e.ma = null; puffAt(e.x, e.y, 6, 0.9) }
    }
  }
  // 普攻落下
  function bossBasic (e, B0, aim) {
    const base = P.maxHp * bossBase(e) * B0.dmg
    const l = Math.hypot(aim.x - e.x, aim.y - e.y) || 1
    const ax = (aim.x - e.x) / l
    const ay = (aim.y - e.y) / l
    if (B0.type === 'melee') {
      const dx = P.x - e.x
      const dy = (P.y - e.y) / 0.85
      const d = Math.hypot(dx, dy)
      let da = Math.abs(Math.atan2(dy, dx) - Math.atan2(ay, ax))
      if (da > Math.PI) da = Math.PI * 2 - da
      if (ZW && e.tusk) {
        // 獠牙挑到最高点：两道象牙白弧光，和伤害判定同一帧
        e.tusk.rel = 0
        FX.push({ k: 'tusk', x: e.x, y: e.y, sz: e.size, ax, t: 0, life: 0.2 })
      } else FX.push({ k: 'claw', x: e.x + ax * B0.reach * 0.6 * S, y: e.y - 20 * S + ay * B0.reach * 0.4 * S, ang: Math.atan2(ay, ax), r: B0.reach * S, t: 0, life: 0.22 })
      sfx('swing')
      if (d < B0.reach * S + P.r && da < B0.arc) {
        hurtPlayer(base, 'boss')
        knockPlayer(e.x, e.y, 55, 0.12)
        playFx('hit_big', P.x, P.y - 24 * S)
      }
    } else if (B0.type === 'orb') {
      // 懒魔：一团慢悠悠的瞌睡雾球，打中了犯困（减速）
      B.push({ x: e.x + ax * (e.r + 6 * S), y: e.y - e.size * 0.35, vx: ax * 105 * S, vy: ay * 105 * S * 0.85, r: 9 * S, dmg: base, mine: false, life: 3.2, c: 'lazy', drowsy: true })
      sfx('cast')
    } else if (B0.type === 'frostSpray') {
      startFrostSpray(e, aim, base, false)
    }
  }
  // ---- 玄冰蛟的冰雾 ----
  // 嘴的位置：蛟的序列帧里嘴大约在格子的 (59%, 39%)，朝右；图翻转（你在它左边）时嘴在左边
  function jiaoMouth (e, flip) {
    const sz = e.size
    return { x: e.x + (flip ? -1 : 1) * sz * 0.09, y: e.y - sz * 0.63 }
  }
  // wide = 寒潮吐息（一道宽锥形冰雾，朝你喷）；否则是普攻「霜息」：
  //   嘴里喷出一股冰雾，从场地一侧慢慢扫到另一侧（左→右或右→左，随机），扫的那条横线对着你所在的高度
  function startFrostSpray (e, aim, dmg, wide) {
    const flip = P.x < e.x
    const m = jiaoMouth(e, flip)
    const angle = Math.atan2(aim.y - 18 * S - m.y, aim.x - m.x)
    const f = { wide, flip, dmg, t: 0, hit: false, x: m.x, y: m.y }
    if (wide) {
      Object.assign(f, { ux: Math.cos(angle), uy: Math.sin(angle), angle, reach: 320 * S, width: (e.phase2 ? 60 : 43) * S, duration: 0.95, length: 0 })
    } else {
      // 扫的那条横线：在你脚下这一高度；离嘴太近（和蛟差不多高）时往下挪，免得冰雾原地打转
      let ly = aim.y - 18 * S
      if (Math.abs(ly - m.y) < 70 * S) ly = m.y + 70 * S * (ly >= m.y ? 1 : -1)
      const half = A.rx * shrink * 1.1
      const dir = rnd() < 0.5 ? 1 : -1
      Object.assign(f, { ly, x0: A.cx - dir * half, x1: A.cx + dir * half, dir, duration: FROST_SWEEP_T, emit: 0, angle })
    }
    e.spray = f
    monAct(e, 'attack')
    sfx('ice_cast')
    if (wide) sfx('boss_jiao')
    const C = stats2.spray || (stats2.spray = { basic: 0, breath: 0, hits: 0 })
    C[wide ? 'breath' : 'basic']++
  }
  // 扫射进度：两头慢、中间快一点（缓起缓收）
  function sweepX (f) {
    const p = Math.min(1, f.t / f.duration)
    const q = p * p * (3 - 2 * p)
    return f.x0 + (f.x1 - f.x0) * q
  }
  function frostHitPlayer (f) {
    if (f.hit) return
    f.hit = true
    stats2.spray.hits++
    hurtPlayer(f.dmg, 'frost')
    P.slowT = Math.max(P.slowT, 2)
    playFx('ice_hit', P.x, P.y - 18 * S, { scale: 0.6 })
  }
  function updateFrostSpray (e, dt) {
    const f = e.spray
    f.t += dt
    if (e.dead || e.hp <= 0 || e.shielded || e.sleepT > 0 || e.stunT > 0 || e.frozenT > 0 || f.t >= f.duration) {
      e.spray = null
      return
    }
    const m = jiaoMouth(e, f.flip)
    f.x = m.x; f.y = m.y
    if (f.wide) {
      f.length = f.reach * Math.min(1, f.t / 0.32)
      const dx = P.x - f.x
      const dy = P.y - 18 * S - f.y
      const along = dx * f.ux + dy * f.uy
      const across = Math.abs(dy * f.ux - dx * f.uy)
      if (along >= -P.r && along <= f.length + P.r && across <= P.r + 3 * S + f.width * Math.max(0, Math.min(1, along / f.reach))) frostHitPlayer(f)
      return
    }
    // 霜息：嘴朝扫射点喷，一团团冰雾按当时的方向飞出去（嘴一转，后面的冰雾还沿老方向飞，整股雾像水管甩出来一样弯）
    const tx = sweepX(f)
    f.angle = Math.atan2(f.ly - f.y, tx - f.x)
    const ramp = Math.min(1, f.t / 0.2) * Math.min(1, (f.duration - f.t) / 0.15)
    f.emit += dt * 90 * Math.max(0.3, ramp)
    while (f.emit >= 1) {
      f.emit -= 1
      const a = f.angle + (rnd() - 0.5) * 0.12
      const sp = MIST_SPEED * S * (0.9 + rnd() * 0.2)
      MIST.push({ x: f.x, y: f.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.9 + rnd() * 0.15, r0: 3 * S, r1: (13 + rnd() * 6) * S, s: f, seed: rnd() * 6.28 })
      if (rnd() < 0.5) MIST.push({ spark: true, x: f.x, y: f.y, vx: Math.cos(a + (rnd() - 0.5) * 0.4) * sp * 1.05, vy: Math.sin(a + (rnd() - 0.5) * 0.4) * sp * 1.05, t: 0, life: 0.6 + rnd() * 0.3, s: f, seed: rnd() * 6.28 })
    }
  }
  // 冰雾团：往前飞、越飞越慢、越飞越大，最后淡掉；碰到你就算霜息打中（一次喷射只算一次）
  function updateMist (dt) {
    const drag = Math.exp(-MIST_DRAG * dt)
    const py = P.y - 18 * S
    for (let i = MIST.length - 1; i >= 0; i--) {
      const m = MIST[i]
      m.t += dt
      if (m.t >= m.life) { MIST.splice(i, 1); continue }
      m.vx *= drag; m.vy *= drag
      m.vy -= 14 * S * dt
      m.x += m.vx * dt; m.y += m.vy * dt
      if (m.spark || m.s.hit || m.t > m.life * 0.8 || P.invul > 0 || ended) continue
      const r = m.r0 + (m.r1 - m.r0) * Math.min(1, m.t / m.life * 1.4)
      if (Math.hypot(P.x - m.x, py - m.y) < r * 0.8 + P.r * 0.6) frostHitPlayer(m.s)
    }
  }
  // 软边雾团贴图（离屏画一次）；没有离屏画布就画实心圆
  let PUFF = null
  function puffImg () {
    if (PUFF !== null) return PUFF
    PUFF = false
    try {
      const c = opt.offscreen && opt.offscreen(64, 64)
      if (c) {
        const g = c.getContext('2d')
        const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
        gr.addColorStop(0, 'rgba(244,254,255,1)')
        gr.addColorStop(0.4, 'rgba(196,238,255,0.75)')
        gr.addColorStop(1, 'rgba(150,215,250,0)')
        g.fillStyle = gr
        g.fillRect(0, 0, 64, 64)
        PUFF = c
      }
    } catch (er) { PUFF = false }
    return PUFF
  }
  function drawMist () {
    if (!MIST.length) return
    ctx.save()
    // 冰雾的芯：同一股里挨着的两团连成一条带子（越新越亮越细），看着是一股连续的气流
    ctx.lineCap = 'round'
    let prev = null
    for (const m of MIST) {
      if (m.spark) continue
      const p = m.t / m.life
      if (prev && prev.s === m.s && p < 0.55 && Math.hypot(prev.x - m.x, prev.y - m.y) < 30 * S) {
        const r = m.r0 + (m.r1 - m.r0) * Math.min(1, p * 1.4)
        ctx.globalAlpha = 0.4 * (1 - p / 0.55)
        ctx.strokeStyle = 'rgb(225,250,255)'
        ctx.lineWidth = r * 0.8
        ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(m.x, m.y); ctx.stroke()
      }
      prev = m
    }
    // 一团团翻滚的雾（软边雾团贴图，比判定圈画大一圈），边上随时间鼓一鼓；刚喷出时几乎立刻显出来，看着是从嘴里出来的
    const PF = puffImg()
    for (const m of MIST) {
      if (m.spark) continue
      const p = m.t / m.life
      const r = (m.r0 + (m.r1 - m.r0) * Math.min(1, p * 1.4)) * 1.5 * (1 + 0.12 * Math.sin(m.seed + m.t * 14))
      const a = p < 0.04 ? p / 0.04 : (1 - p) / 0.96
      if (PF) {
        ctx.globalAlpha = 0.5 * a
        ctx.drawImage(PF, m.x - r, m.y - r, r * 2, r * 2)
      } else {
        ctx.globalAlpha = 0.3 * a
        ctx.fillStyle = 'rgb(190,236,255)'
        ctx.beginPath(); ctx.arc(m.x, m.y, r * 0.7, 0, Math.PI * 2); ctx.fill()
      }
    }
    // 冰晶碎光：小方块一闪一闪
    for (const m of MIST) {
      if (!m.spark) continue
      const p = m.t / m.life
      ctx.globalAlpha = (1 - p) * (0.6 + 0.4 * Math.sin(m.seed + m.t * 30))
      ctx.fillStyle = '#ffffff'
      const z = (p < 0.5 ? 2 : 1.4) * S
      ctx.fillRect(m.x - z / 2, m.y - z / 2, z, z)
    }
    ctx.restore()
  }
  // 嘴边：蓄力时一团冷光越聚越亮，喷的时候嘴前一团亮雾
  function drawMouthGlow (e) {
    const f = e.spray
    const winding = !f && e.ai && e.ai.mode === 'wind'
    if (!f && !winding) return
    const m = f ? { x: f.x, y: f.y } : jiaoMouth(e, P.x < e.x)
    const k = f ? 1 : Math.min(1, e.ai.t / 0.5)
    glow(m.x, m.y, (8 + 10 * k) * S, '200,240,255', 0.25 + 0.35 * k)
    if (winding) {
      // 往嘴里吸的冷气：几颗小光点往嘴收
      ctx.save(); ctx.fillStyle = '#e8fbff'
      for (let i = 0; i < 6; i++) {
        const a = i * 1.047 + total * 2
        const d = (1 - ((total * 2.2 + i * 0.17) % 1)) * 26 * S
        ctx.globalAlpha = 0.8 * k
        ctx.fillRect(m.x + Math.cos(a) * d - S, m.y + Math.sin(a) * d * 0.7 - S, 2 * S, 2 * S)
      }
      ctx.restore()
    }
  }

  function drawFrostSpray (f) {
    if (!f.wide || !f.length) return
    ctx.save()
    ctx.translate(f.x, f.y)
    ctx.rotate(f.angle)
    ctx.globalAlpha = Math.min(1, (f.duration - f.t) / 0.14)
    const mist = ctx.createLinearGradient(0, 0, f.length, 0)
    mist.addColorStop(0, 'rgba(225,253,255,0.85)')
    mist.addColorStop(0.45, 'rgba(131,221,251,0.52)')
    mist.addColorStop(1, 'rgba(160,223,255,0)')
    ctx.fillStyle = mist
    ctx.beginPath()
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 12; i++) {
        const x = f.length * (side < 0 ? i : 12 - i) / 12
        const w = 3 * S + f.width * x / f.reach
        const y = side * w * (0.90 + 0.10 * Math.sin(x / (12 * S) - f.t * 16 + side))
        if (side < 0 && !i) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    }
    ctx.closePath(); ctx.fill()
    for (let i = 0; i < 64; i++) {
      const u = (i * 0.618034 + f.t * (1.4 + (i % 4) * 0.14)) % 1
      const x = u * f.reach
      if (x > f.length) continue
      const y = Math.sin(i * 37.7 + u * 3) * (2 * S + f.width * u)
      ctx.fillStyle = i % 3 ? 'rgba(212,249,255,0.65)' : '#fff'
      ctx.fillRect(x, y, Math.min(f.length - x, (i % 3 ? 5 : 2) * S), 1.4 * S)
    }
    ctx.restore()
  }
  // 技能放出
  function bossRelease (e, sk, aim) {
    const base = P.maxHp * bossBase(e)
    const ai = e.ai
    ai.actT = 0
    if (sk.key === 'doze') {
      // 倦怠瘴：一圈慢弹，碰到犯困
      const n = e.phase2 ? 14 : 10
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2 + rnd() * 0.2
        B.push({ x: e.x + Math.cos(a) * (e.r + 6 * S), y: e.y - e.size * 0.3 + Math.sin(a) * (e.r + 6 * S) * 0.8, vx: Math.cos(a) * 85 * S, vy: Math.sin(a) * 85 * S * 0.8, r: 7 * S, dmg: base * 1.1, mine: false, life: 3.2, c: 'lazy', drowsy: true })
      }
      monAct(e, 'attack')
    } else if (sk.key === 'vinebind') {
      // 枯藤缚：你脚下（和周围两处）冒出枯藤，0.8 秒后缠住，留下一片藤蔓
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 3 : 2); i++) { const a = rnd() * Math.PI * 2; pts.push({ x: aim.x + Math.cos(a) * 55 * S, y: aim.y + Math.sin(a) * 40 * S }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 34 * S, warn: 0.8 + i * 0.12, t: 0, hit: false, slam: true, kind: 'vine', dmg: base * 0.9 }))
    } else if (sk.key === 'dream') {
      // 大梦千秋：三道瞌睡波往外扩，被扫到时站着没动就睡着（眩晕），一直跑就没事
      for (let i = 0; i < 3; i++) WAVES.push({ x: e.x, y: e.y, r: e.r, spd: 95 * S, delay: i * 0.55, t: 0, dmg: base, hit: false })
      monAct(e, 'attack')
    } else if (sk.key === 'pounce') {
      e.lunge = { x: P.x, y: P.y, wind: 0.6, t: 0 }
      ai.mode = 'act'
    } else if (sk.key === 'devour') {
      // 吞天口：张嘴吸 1.6 秒（把你往它嘴边拽），然后一口咬下
      ai.pullT = 1.6
    } else if (sk.key === 'spit') {
      // 涎水弹：吐三团口水，落地留一滩（踩上去减速）
      for (let i = -1; i <= 1; i++) {
        const a = Math.atan2(aim.y - e.y, aim.x - e.x) + i * 0.35
        B.push({ x: e.x, y: e.y - e.size * 0.35, vx: Math.cos(a) * 140 * S, vy: Math.sin(a) * 140 * S * 0.85, r: 7 * S, dmg: base * 0.6, mine: false, life: 1.3, c2: 'water', puddle: true })
      }
      monAct(e, 'attack')
    } else if (sk.key === 'charge') {
      ai.mode = 'act'   // 冲撞在 lunge 里跑完
    } else if (sk.key === 'quake') {
      ai.mode = 'act'   // 跳砸在 jump 里跑完
    } else if (sk.key === 'breath') {
      startFrostSpray(e, aim, base * 0.6, true)
      monAct(e, 'attack')
    } else if (sk.key === 'pool') {
      FROST.push({ x: aim.x, y: aim.y, r: 30 * S, t: 0, life: 10 })
    } else if (sk.key === 'firespit') {
      // 火涎弹：吐三团火涎，落地留一小片火
      for (let i = -1; i <= 1; i++) {
        const a = Math.atan2(aim.y - e.y, aim.x - e.x) + i * 0.32
        B.push({ x: e.x, y: e.y - e.size * 0.35, vx: Math.cos(a) * 150 * S, vy: Math.sin(a) * 150 * S * 0.85, r: 7 * S, dmg: base * 0.65, mine: false, life: 1.3, c2: 'fire', lavaPuddle: true })
      }
      monAct(e, 'attack')
    } else if (sk.key === 'firerain') {
      // 火雨：你身边一片火球依次砸下（先冒红圈），落点留火
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 6 : 4); i++) { const a = rnd() * Math.PI * 2; const r = (25 + rnd() * 50) * S; pts.push({ x: aim.x + Math.cos(a) * r, y: aim.y + Math.sin(a) * r * 0.8 }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 24 * S, warn: 0.75 + i * 0.14, t: 0, hit: false, slam: true, kind: 'fire', dmg: base * 0.9 }))
      monAct(e, 'attack')
    } else if (sk.key === 'seat') {
      // 坐忘蒲团：几块石蒲团砸在你身边（先冒圈），砸中按住你；落地后留 6 秒，踩上去也会被按住一下
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 3 : 2); i++) { const a = rnd() * Math.PI * 2; pts.push({ x: aim.x + Math.cos(a) * 60 * S, y: aim.y + Math.sin(a) * 44 * S }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 26 * S, warn: 0.9 + i * 0.12, t: 0, hit: false, slam: true, kind: 'seat', dmg: base * 0.5 }))
      monAct(e, 'attack')
    } else if (sk.key === 'icerain') {
      // 冰锥雨：你身边一片冰锥依次砸下，砸中减速，落点留一小片寒气
      const pts = [{ x: aim.x, y: aim.y }]
      for (let i = 0; i < (e.phase2 ? 6 : 4); i++) { const a = rnd() * Math.PI * 2; const r = (25 + rnd() * 45) * S; pts.push({ x: aim.x + Math.cos(a) * r, y: aim.y + Math.sin(a) * r * 0.8 }) }
      pts.forEach((q, i) => STK.push({ x: q.x, y: q.y, r: 22 * S, warn: 0.7 + i * 0.14, t: 0, hit: false, slam: true, kind: 'ice', dmg: base * 0.9 }))
    }
  }
  // 技能持续中的动作（扑咬 / 冲撞 / 跳砸 / 吞吸）
  function bossActing (e, ai, dt) {
    ai.actT = (ai.actT || 0) + dt
    const sk = ai.sk
    if (sk.key === 'pounce' || sk.key === 'charge') {
      if (!e.lunge) { ai.mode = 'recover'; ai.t = 0; return null }
      e.lunge.t += dt
      if (e.lunge.t < e.lunge.wind) { e.lunge.x = P.x; e.lunge.y = P.y; return { x: e.x, y: e.y, k: 0 } }
      if (e.lunge.t > e.lunge.wind + (e.lunge.far ? 0.75 : 0.5)) { e.lunge = null; ai.mode = 'recover'; ai.t = 0; return null }
      if (ZW && e.quad) {
        // 猪王：残影稀一点、淡一点（每 0.1 秒一个，画当时那一帧），看得清它在跑
        const k = Math.floor(e.lunge.t * 10)
        if (k !== e.quad.ag) { e.quad.ag = k; const z = zwPose(e); if (z) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.18, mon: e, snap: z }) }
      } else if (Math.floor(e.lunge.t * 20) % 2 === 0) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.2, mon: e })
      return { x: e.lunge.x, y: e.lunge.y, k: e.lunge.far ? 5.4 : 4.2 }
    }
    if (sk.key === 'quake') {
      const J = ai.jump
      if (!J) { ai.mode = 'recover'; ai.t = 0; return null }
      J.t += dt
      const UP = 0.42
      const SLIDE = 0.34
      const DROP = 0.1
      const TOP = 120 * S
      if (J.ph === 'crouch') {
        // 起跳前蹲一下：压扁
        e.squash = Math.min(1, J.t / 0.12)
        if (J.t >= 0.12) { J.ph = 'up'; J.t = 0; e.squash = 0; sfx('whoosh'); playFx('dash', e.x, e.y + 2 * S, {}) }
      } else if (J.ph === 'up') {
        // 腾空翻滚：一圈半前空翻，边升边往你那边飘一点
        const p = Math.min(1, J.t / UP)
        e.hop = TOP * (1 - Math.pow(1 - p, 2))
        e.spin = p * Math.PI * 3
        e.x += (P.x - e.x) * Math.min(1, dt * 1.5)
        e.y += (P.y - e.y) * Math.min(1, dt * 1.5)
        if (p >= 1) { J.ph = 'slide'; J.t = 0; J.sx = e.x; J.sy = e.y; J.tx = P.x; J.ty = P.y }
      } else if (J.ph === 'slide') {
        // 在高处滑到锁定的落点（地上的影子跟着走），身子继续慢慢转
        const p = Math.min(1, J.t / SLIDE)
        const k = p * p * (3 - 2 * p)
        e.x = J.sx + (J.tx - J.sx) * k
        e.y = J.sy + (J.ty - J.sy) * k
        e.hop = TOP + Math.sin(p * Math.PI) * 8 * S
        e.spin = Math.PI * 3 + p * Math.PI * 0.9
        if (p >= 1) { J.ph = 'drop'; J.t = 0 }
      } else if (J.ph === 'drop') {
        // 猛砸：0.1 秒落地，头朝下摆正
        const p = Math.min(1, J.t / DROP)
        e.hop = TOP * (1 - p * p)
        e.spin = Math.PI * 3.9 + p * Math.PI * 0.1
        if (p >= 1) {
          e.hop = 0; e.spin = 0
          bossHazardLand({ kind: 'quake', x: e.x, y: e.y, r: 46 * S })
          J.ph = 'land'; J.t = 0
        }
      } else if (J.ph === 'land') {
        // 落地后压扁回弹
        e.squash = Math.max(0, 1 - J.t / 0.25)
        if (J.t >= 0.3) { ai.jump = null; e.squash = 0; ai.mode = 'recover'; ai.t = 0 }
      }
      return { x: e.x, y: e.y, k: 0 }
    }
    if (sk.key === 'devour') {
      if (ai.pullT > 0) {
        ai.pullT -= dt
        // 往嘴边拽：越近拽得越猛；冲刺可以挣脱
        if (!P.dash) {
          const d = dist(e, P) || 1
          const f = (70 + 60 * (1 - Math.min(1, d / (200 * S)))) * S
          P.x += (e.x - P.x) / d * f * dt
          P.y += (e.y - P.y) / d * f * dt * 0.85
          clampToArena(P, P.r)
        }
        if (rnd() < 0.3) FX.push({ k: 'ring', x: e.x, y: e.y - e.size * 0.35, r: 70 * S, c: 'rgba(120,190,255,', t: 0, life: 0.5 })
        if (ai.pullT <= 0) {
          monAct(e, 'attack')
          playFx('fire_hit', e.x, e.y - e.size * 0.3, { scale: 0.6 })
          if (dist(e, P) < 70 * S) { hurtPlayer(P.maxHp * bossBase(e) * 1.6, 'boss'); knockPlayer(e.x, e.y, 95, 0.25) }
          ai.mode = 'recover'
          ai.t = 0
        }
      }
      return { x: e.x, y: e.y, k: 0 }
    }
    ai.mode = 'recover'
    ai.t = 0
    return null
  }
  // 首领技能的落点（预警圈到时）
  function bossHazardLand (s) {
    if (s.kind === 'quake' && ZW) {
      // 猪王撼山跺：伤害、击退、震屏、地裂残留（大小、扎脚）都和原来一样，只换画面 ——
      // 不放地刺和光圈，落点先压碎一块岩面，裂缝随后从落点往外折线延伸（见 quakeCracks / drawEarthCrack）
      shake = 0.35
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) { hurtPlayer(P.maxHp * bossBase(boss || {}) * 1.4, 'slam'); knockPlayer(s.x, s.y, 95, 0.3) }
      PATCH.push(quakeCracks(s.x, s.y, s.r))
      sfx('spike')
    } else if (s.kind === 'quake') {
      shake = 0.35
      playFx('spike', s.x, s.y + 4 * S, { scale: 1.1 })
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.4, c: 'rgba(255,170,120,', t: 0, life: 0.5 })
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) { hurtPlayer(P.maxHp * bossBase(boss || {}) * 1.4, 'slam'); knockPlayer(s.x, s.y, 95, 0.3) }
      // 地裂：几道裂缝往外延伸，残留 2.5 秒，踩上去扎脚（减速 + 少量伤害）
      const cracks = []
      for (let i = 0; i < 5; i++) {
        const a = rnd() * Math.PI * 2
        const pts = [[0, 0]]
        let x = 0; let y = 0
        for (let j = 0; j < 4; j++) { x += Math.cos(a + (rnd() - 0.5) * 0.9) * 14 * S; y += Math.sin(a + (rnd() - 0.5) * 0.9) * 10 * S; pts.push([x, y]) }
        cracks.push(pts)
      }
      PATCH.push({ kind: 'crack', x: s.x, y: s.y, r: 62 * S, t: 0, life: 2.6, cracks, tick: 0 })
      sfx('spike')
    } else if (s.kind === 'vine') {
      playFx('vine', s.x, s.y + 2 * S, { scale: 1.2 })
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) {
        hurtPlayer(s.dmg, 'boss')
        P.rootT = Math.max(P.rootT, 1.2)
        text(P.x, P.y - 52 * S, '被枯藤缠住！', '#8fd48a', 13)
      }
      PATCH.push({ kind: 'vine', x: s.x, y: s.y, r: s.r, t: 0, life: 3.5, tick: 0 })
      sfx('vine')
    } else if (s.kind === 'blade') {
      // 金戈古战场：金色剑雨劈落
      if (!playFx('slash', s.x, s.y - 10 * S, { scale: 1.3 })) FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.2, c: 'rgba(255,214,107,', t: 0, life: 0.45 })
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.15, c: 'rgba(255,214,107,', t: 0, life: 0.4 })
      shake = Math.max(shake, 0.16)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) hurtPlayer(s.dmg, 'boss', '金')
      sfx('slice_big')
    } else if (s.kind === 'fire' || s.kind === 'lava') {
      // 火雨 / 岩浆喷发：砸中烧一下，落点留火
      const big = s.kind === 'lava'
      if (!playFx('fire_hit', s.x, s.y - 6 * S, { scale: big ? 1.2 : 0.9 })) FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.2, c: 'rgba(255,140,60,', t: 0, life: 0.45 })
      if (big) shake = Math.max(shake, 0.15)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) hurtPlayer(s.dmg, 'boss', '火')
      FIRE.push({ x: s.x, y: s.y, r: (big ? 24 : 18) * S, t: 0, life: big ? 6 : 4 })
      sfx('boom')
    } else if (s.kind === 'seat') {
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.3, c: 'rgba(185,166,224,', t: 0, life: 0.45 })
      shake = Math.max(shake, 0.12)
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) {
        hurtPlayer(s.dmg, 'boss')
        P.rootT = Math.max(P.rootT, 1.0)
        text(P.x, P.y - 52 * S, '被按在蒲团上！', '#c9b8ff', 13)
      }
      PATCH.push({ kind: 'seat', x: s.x, y: s.y, r: s.r, t: 0, life: 6, tick: 0 })
      sfx('spike')
    } else if (s.kind === 'ice') {
      playFx('ice_hit', s.x, s.y - 6 * S, { scale: 0.9 })
      if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.1) { hurtPlayer(s.dmg, 'boss'); P.slowT = Math.max(P.slowT, 2) }
      FROST.push({ x: s.x, y: s.y, r: 20 * S, t: 0, life: 4 })
      sfx('shatter')
    }
  }
  // 地上残留物：残雷、藤蔓、地裂、涎水；还有扩散的瞌睡波
  function updatePatches (dt) {
    for (let i = PATCH.length - 1; i >= 0; i--) {
      const p = PATCH[i]
      p.t += dt
      if (p.t >= p.life) { PATCH.splice(i, 1); continue }
      p.tick -= dt
      const inside = Math.hypot((P.x - p.x) / p.r, (P.y - p.y) / (p.r * 0.7)) < 1
      if (!inside || P.dash) continue
      if (p.kind === 'zap') {
        P.slowT = Math.max(P.slowT, 0.5)
        if (p.tick <= 0) { p.tick = 0.45; hurtPlayer(P.maxHp * 0.015 * (1 - red), 'fire'); sfx('zap') }
      } else if (p.kind === 'vine') {
        P.slowT = Math.max(P.slowT, 0.4)
      } else if (p.kind === 'crack') {
        P.slowT = Math.max(P.slowT, 0.4)
        if (p.tick <= 0) { p.tick = 0.6; hurtPlayer(P.maxHp * 0.012, 'fire') }
      } else if (p.kind === 'water') {
        P.slowT = Math.max(P.slowT, 0.5)
      } else if (p.kind === 'seat') {
        if (p.tick <= 0) { p.tick = 2.5; P.rootT = Math.max(P.rootT, 0.8); text(P.x, P.y - 52 * S, '坐下了……起不来', '#c9b8ff', 12) }
      }
    }
    for (let i = WAVES.length - 1; i >= 0; i--) {
      const w = WAVES[i]
      w.t += dt
      if (w.t < w.delay) continue
      w.r += w.spd * dt
      if (w.r > Math.max(A.rx, A.ry) * 2.2) { WAVES.splice(i, 1); continue }
      const d = Math.hypot(P.x - w.x, (P.y - w.y) / 0.75)
      if (!w.hit && Math.abs(d - w.r) < 10 * S) {
        w.hit = true
        if (P.dash) continue
        // 站着不动（或几乎没动）就睡着；一直在跑就只是擦过
        if (P.stillT > 0.2) {
          hurtPlayer(w.dmg * 1.2, 'boss')
          P.stunT = Math.max(P.stunT, 1.0)
          text(P.x, P.y - 52 * S, '睡着了…', '#c9b8ff', 14)
        } else hurtPlayer(w.dmg * 0.3, 'boss')
      }
    }
  }

  // ---------- 斗法：同门分身 ----------
  function startDuel () {
    phase = 'duel'
    phaseT = 0
    const sp = []
    for (const it of OPP.spells || []) {
      const k = typeof it === 'string' ? it : it && it.key
      if (k && SPELL_DEF[k]) sp.push({ key: k, lv: Math.max(1, Math.min(5, Number(it && it.lv) || 1)) })
    }
    clone = {
      kind: 'clone', boss: true, name: OPP.name || '分身', elem: OPP.elem || '',
      x: A.cx, y: A.cy - A.ry * 0.45, r: 10 * S, size: 54 * S,
      hp: OPP.maxHp || 300, maxHp: OPP.maxHp || 300, atk: OPP.atk || 20, spd: P.spd * 0.95,
      hitCd: 0, flash: 0, bob: 0, slowT: 0, rootT: 0, stunT: 0,
      spells: sp, cd: { dash: 1.5 }, atkCd: 1, healT: 0, healPer: 0, guardT: 0, eshield: 0, shieldT: 0,
      swordsT: 0, swordCd: 0, strafe: 1, strafeT: 2, face: -1, think: 0
    }
    sp.forEach(s2 => { clone.cd[s2.key] = 1 + rnd() * 2 })
    if (RIGS.opp) { clone.rig = createRig(RIGS.opp); clone.dir = 0; clone.act = 0 }
    // 分身的流派：剑修拿剑时有剑意；阵修守擂，一开场阵眼就布在它身边
    clone.jian = OPP.school === 'jian' && !!(OPP.weapon && OPP.weapon.type === 'sword')
    clone.jy = clone.jian && OPP.jianyi ? 1 : 0
    const zm = OPP.school === 'zhen' ? Math.max(0, Math.min(3, Math.floor(Number(OPP.zhenMax) || 0))) : 0
    const at = [[0, 0], [-72, 20], [72, 20]]
    for (let i = 0; i < zm; i++) addZhen('c', clone.x + at[i][0] * S, clone.y + (at[i][1] + 2) * S, clone.maxHp)
    if (zm) text(clone.x, clone.y - 70 * S, '守擂阵法', '#ff9ab0', 13)
    // 丹修 / 符修 / 功法 / 自创道统分身特性
    clone.danLeft = OPP.school === 'dan' ? Math.max(0, Math.min(5, Math.floor(Number(OPP.danMax) || 0))) : 0
    clone.danCd = 2
    clone.danEquip = OPP.danEquip || 'huichun'
    clone.danEnh = OPP.danEnhanced ? 1.25 : 1
    clone.danMastery = 1 + (Number(OPP.danMasteryPct) || 0) / 100
    clone.danAtkT = 0; clone.danDrT = 0; clone.danAtkMul = C_DAN_ATK_MUL; clone.fatianT = 0
    clone.fuLeft = OPP.school === 'fu' ? Math.max(0, Math.min(6, Math.floor(Number(OPP.fuMax) || 0))) : 0
    clone.fuCd = 2.5
    clone.fuEquip = OPP.fuEquip || 'leihuo'
    clone.fuEnh = OPP.fuEnhanced ? 1.25 : 1
    clone.gfDrMul = Math.max(0.45, 1 - ((OPP.gongfa && Number(OPP.gongfa.drPct)) || 0) / 100)
    clone.gfRegen = ((OPP.gongfa && Number(OPP.gongfa.regenPct)) || 0) / 100
    clone.gfSpellMul = 1 + ((OPP.gongfa && Number(OPP.gongfa.spellPct)) || 0) / 100
    clone.customArt = OPP.customArt || null
    clone.customCd = 4.5
    boss = clone
    E.push(clone)
    P.x = A.cx; P.y = A.cy + A.ry * 0.45
  }
  // 分身：闪避把握、各招起手时间（秒）、缚灵藤预警圈半径
  const CLONE_DODGE = 0.4
  const CLONE_WIND = { fireball: 0.45, ice: 0.4, vine: 0.6, sword: 0.4, heal: 0.5, guard: 0.2, shield: 0.3, spike: 0.45, palm: 0.5, zhenhuo: 0.55, yishan: 0.65, yinlei: 0.5, fatian: 0.35, custom: 0.55 }
  const CLONE_VINE_R = 26
  function cpw (e, k) {
    const s2 = e.spells.find(x => x.key === k)
    return (1 + C_SPELL_STEP * (((s2 && s2.lv) || 1) - 1)) * (e.gfSpellMul || 1) * (k === 'heal' ? (e.danMastery || 1) : 1)
  }
  function cloneAtk (e) {
    return e.atk * (e.fatianT > 0 ? C_FATIAN_ATK : 1) * (e.danAtkT > 0 ? (e.danAtkMul || C_DAN_ATK_MUL) : 1)
  }

  // 分身 AI：保持距离风筝、普攻、按情况放法术、看到你的法球飞来会闪
  function cloneAi (e, dt) {
    for (const k in e.cd) if (e.cd[k] > 0) e.cd[k] -= dt
    if (e.invul > 0) e.invul -= dt
    if (e.fatianT > 0) e.fatianT -= dt
    if (e.danAtkT > 0) e.danAtkT -= dt
    if (e.danDrT > 0) e.danDrT -= dt
    if (e.customCd > 0) e.customCd -= dt
    if (e.healT > 0) {
      e.healT -= dt; e.hp = Math.min(e.maxHp, e.hp + e.healPer * dt)
      e.moteT = (e.moteT || 0) - dt
      if (e.moteT <= 0) { e.moteT = 0.06; healMote(e.x, e.y, 54 * S) }
    }
    if (e.guardT > 0) e.guardT -= dt
    if (e.shieldT > 0) { e.shieldT -= dt; if (e.shieldT <= 0) e.eshield = 0 }
    if (e.gfRegen > 0 && e.hp > 0 && e.hp < e.maxHp) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * e.gfRegen * dt)
    if (e.danCd > 0) e.danCd -= dt
    if (e.fuCd > 0) e.fuCd -= dt
    const hpkNow = e.hp / e.maxHp
    if (e.danLeft > 0 && e.danCd <= 0 && !e.cast) {
      const wantDan = (e.danEquip === 'kuangti' && e.danAtkT <= 0 && dist(e, P) < 220 * S) ||
        (e.danEquip === 'huxin' && hpkNow < 0.72) ||
        (e.danEquip !== 'kuangti' && e.danEquip !== 'huxin' && hpkNow < 0.58)
      if (wantDan) {
        e.danLeft--
        e.danCd = spellCdOf('dan') * 1.1
        if (e.danEquip === 'kuangti') {
          e.danAtkT = C_DAN_DUR
          e.danAtkMul = 1 + (C_DAN_ATK_MUL - 1) * e.danEnh * e.danMastery
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 46 * S, c: 'rgba(255,120,60,', t: 0, life: 0.55 })
          text(e.x, e.y - 68 * S, '赤焰狂体丹！', '#ff9a4d', 13)
          sfx('fire_cast')
        } else if (e.danEquip === 'huxin') {
          const sh = Math.round(e.maxHp * C_DAN_SHIELD * e.danEnh * e.danMastery)
          e.eshield = Math.max(e.eshield || 0, sh); e.shieldT = Math.max(e.shieldT || 0, C_DAN_DUR); e.danDrT = C_DAN_DUR
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 46 * S, c: 'rgba(126,200,255,', t: 0, life: 0.55 })
          text(e.x, e.y - 68 * S, '玄甲护心丹 +' + sh, '#7ec8ff', 13)
          sfx('shield')
        } else {
          const add = Math.round(e.maxHp * C_DAN_HEAL * C_HEAL_DUEL * e.danEnh * e.danMastery)
          e.hp = Math.min(e.maxHp, e.hp + add)
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 44 * S, c: 'rgba(143,212,138,', t: 0, life: 0.5 })
          text(e.x, e.y - 68 * S, '丹火回元 +' + add, '#8fd48a', 13)
          sfx('heal')
        }
      }
    }
    if (e.fuLeft > 0 && e.fuCd <= 0 && !e.cast) {
      const dFu = dist(e, P)
      const wantFu = (e.fuEquip === 'jindun' && hpkNow < 0.72) || (e.fuEquip !== 'jindun' && dFu < 280 * S)
      if (wantFu) {
        e.fuLeft--
        e.fuCd = spellCdOf('fu') * 1.2
        if (e.fuEquip === 'jindun') {
          const sh = Math.round(e.maxHp * C_FU_SHIELD * e.fuEnh)
          e.eshield = Math.max(e.eshield || 0, sh); e.shieldT = Math.max(e.shieldT || 0, 6)
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 46 * S, c: 'rgba(255,214,107,', t: 0, life: 0.5 })
          text(e.x, e.y - 68 * S, '金刚护身符 +' + sh, '#ffe08a', 13)
          sfx('shield')
        } else if (e.fuEquip === 'zhenyao') {
          FX.push({ k: 'ring', x: P.x, y: P.y, r: 72 * S, c: 'rgba(245,200,91,', t: 0, life: 0.55 })
          FX.push({ k: 'sigil', x: P.x, y: P.y, c: '#f5c85b', t: 0, life: 0.55 })
          if (dFu < 180 * S) {
            hurtPlayer(cloneAtk(e) * C_FU_DMG * 0.55 * e.fuEnh, 'spell', '金')
            P.stunT = Math.max(P.stunT, C_FU_STUN * 0.55)
            P.slowT = Math.max(P.slowT, 3.0)
          }
          text(e.x, e.y - 68 * S, '镇妖定身符！', '#f5c85b', 13)
          sfx('vine')
        } else {
          const ang = Math.atan2((P.y - 18 * S) - (e.y - 24 * S), P.x - e.x)
          B.push({ x: e.x, y: e.y - 24 * S, vx: Math.cos(ang) * 260 * S, vy: Math.sin(ang) * 260 * S, r: 8 * S, dmg: cloneAtk(e) * C_FU_DMG * 0.72 * e.fuEnh, life: 1.6, fire: true, elem: '火' })
          FX.push({ k: 'sigil', x: e.x, y: e.y, c: '#ffd66b', t: 0, life: 0.45 })
          text(e.x, e.y - 68 * S, '天雷火符！', '#ffd66b', 13)
          sfx('zap')
        }
      }
    }
    const d = dist(e, P)
    e.face = P.x < e.x ? -1 : 1
    if (e.stunT > 0) { e.cast = null; return { x: e.x, y: e.y, k: 0 } }
    // ---- 节奏：游斗（拉开距离放法术）→ 突进（扑上来连击）→ 收势（往后撤、喘口气，这时追上去打最划算）----
    if (!e.mode) setMode(e, 'kite')
    e.modeT -= dt
    const st = e.st || (e.st = { kite: 0, press: 0, recover: 0, seen: 0, dodged: 0, casts: {}, swings: 0 })
    st[e.mode] += dt
    const chaining = e.pend || e.swingT > 0 || (e.combo > 0 && e.comboT > 0)
    if (e.modeT <= 0 && !chaining) setMode(e, e.mode === 'kite' ? 'press' : (e.mode === 'press' ? 'recover' : 'kite'))
    // ---- 闪避：看到你的法球飞来，反应 0.3 秒、四成把握，冲刺过去；吟唱 / 出拳 / 收势时躲不了 ----
    if (e.cd.dash <= 0 && !e.cast && !e.pend && e.mode !== 'recover' && !(e.dodgeIn > 0) && !(e.dodgeT > 0)) {
      for (const b of B) {
        if (!b.mine || !(b.fire || b.ice) || b.cloneSeen) continue
        const bd = Math.hypot(b.x - e.x, b.y - e.y)
        if (bd < 150 * S && (b.vx * (e.x - b.x) + b.vy * (e.y - b.y)) > 0) {
          b.cloneSeen = true
          st.seen++
          if (rnd() < CLONE_DODGE) {
            st.dodged++
            const l = Math.hypot(b.vx, b.vy) || 1
            e.dodgeV = { x: -b.vy / l * e.strafe, y: b.vx / l * e.strafe }
            e.dodgeIn = 0.3
          }
          break
        }
      }
    }
    if (e.mode === 'kite' && d < 60 * S && e.cd.dash <= 0 && !e.cast && !e.pend && !(e.dodgeIn > 0) && !(e.dodgeT > 0)) {
      e.backT = (e.backT || 0) - dt
      if (e.backT <= 0) {
        e.backT = 0.5
        if (rnd() < 0.5) {
          const l = d || 1
          e.dodgeV = { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
          e.dodgeIn = 0.12
          st.back = (st.back || 0) + 1
        }
      }
    }
    if (e.dodgeIn > 0) {
      e.dodgeIn -= dt
      if (e.dodgeIn <= 0) {
        e.dodgeT = 0.17
        e.cd.dash = 5
        FX.push({ k: 'ring', x: e.x, y: e.y, r: 16 * S, c: 'rgba(95,211,192,', t: 0, life: 0.3 })
        if (e.rig) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.3, snap: Object.assign(e.rig.snap(), { dir: e.dir }), opp: true })
      }
    }
    if (e.dodgeT > 0) {
      e.dodgeT -= dt
      return { x: e.x + e.dodgeV.x * 300 * S, y: e.y + e.dodgeV.y * 300 * S, k: 4.2 }
    }
    // 普攻：和你一样的三段连击 —— 贴身拳拳到肉，够不着打拳劲
    // 出拳和你一样有起手：挥到位（约 45%）才算伤害，那时还在够得着的距离里才打中
    if (e.pend) {
      e.pend.t -= dt
      if (e.pend.t <= 0) {
        const H1 = e.pend.H
        const C = stats2.clone || (stats2.clone = { swings: 0, hits: 0, chain: 0, best: 0, n3: 0, n6: 0 })
        C.swings++
        const n = e.pend.n
        if (dist(P, e) < H1.reach * S + P.r + 4 * S) {
          // 和你一样：第 3 / 6 下伤害加成，再炸一圈（第 6 下震晕）
          hurtPlayer(cloneAtk(e) * H1.dmg * (C_COMBO_BONUS[n] || 1), 'basic', e.elem)
          if (e.jian && e.jy < C_JIAN_MAX) e.jy++
          C.hits++; C.chain++; C.best = Math.max(C.best, C.chain)
          e.shownN = n; e.shownT = 1.0; e.shownAt = total
          if (C_COMBO_BONUS[n]) { cloneBurst(e, n); if (n === 3) C.n3++; else C.n6++ }
        } else {
          // 打空：连击断了，从第 1 下数（突进中就收势后撤）
          if (e.jian) e.jy = 0
          C.chain = 0
          e.combo = 0; e.comboT = 0; e.shownN = 0
          if (e.mode === 'press') setMode(e, 'recover')
        }
        e.pend = null
      }
    }
    // 和你一样：出拳途中挨打不会被打断
    e.atkCd -= dt
    if (e.comboT > 0) { e.comboT -= dt; if (e.comboT <= 0) { e.combo = 0; e.shownN = 0; if (e.jian) e.jy = 0 } }
    if (e.shownT > 0) e.shownT -= dt
    if (e.shout) { e.shout.t += dt; if (e.shout.t > 1.0) e.shout = null }
    // 普攻只打身前：扑上来以后才出拳（够得着的距离里）
    const H0 = (OPP.weapon && WEAPONS[OPP.weapon.type] ? WEAPONS[OPP.weapon.type] : HITS)[(e.combo || 0) % 3]
    const reachNow = H0.reach * S + P.r + (e.mode === 'press' ? 14 * S : 0)
    if (e.atkCd <= 0 && !e.pend && !e.cast && e.mode !== 'recover' && d < reachNow) {
      const i = (e.combo || 0) % 3
      const H = (OPP.weapon && WEAPONS[OPP.weapon.type] ? WEAPONS[OPP.weapon.type] : HITS)[i]
      const ux = (P.x - e.x) / (d || 1)
      const uy = (P.y - e.y) / (d || 1)
      e.pend = { t: H.dur * 0.45, H, n: (e.combo || 0) + 1 }
      if (e.st) e.st.swings++
      // 和你一样：差一点够不着就往前垫一步
      const want2 = H.reach * S + P.r
      if (d > want2) {
        const st = Math.min(24 * S, d - want2 + 4 * S)
        e.x += ux * st; e.y += uy * st * 0.85
        clampToArena(e, e.r)
      }
      FX.push({ k: 'swoosh', x: e.x + ux * 16 * S, y: e.y - 24 * S + uy * 10 * S, ang: Math.atan2(uy, ux), big: i === 2, t: 0, life: 0.16 })
      // 分身是剑修、剑意满了：第三段分出 3 柄飞剑朝你飞来（看到就闪）
      if (i === 2 && e.jian && e.jy >= C_JIAN_MAX) {
        const a0 = Math.atan2((P.y - 18 * S) - (e.y - 24 * S), P.x - e.x)
        for (let k = -1; k <= 1; k++) {
          const a = a0 + k * 0.22
          B.push({ x: e.x, y: e.y - 24 * S, vx: Math.cos(a) * 360 * S, vy: Math.sin(a) * 360 * S, r: 7 * S, dmg: cloneAtk(e) * C_JIAN_SPLIT_DMG, life: 0.9, basic: true, flysword: true, wave: true, qi: true, big: true, ang: a, elem: e.elem })
        }
        e.jy = 0
        text(e.x, e.y - 70 * S, '剑分三光！', '#bfe8ff', 13)
        sfx('sword_fly')
      }
      // 和你一样：连到第 6 下从头来；每下打完留一个连击窗口（从这一下收招算起）
      e.combo = (e.combo || 0) + 1
      e.atkCd = H.dur
      if (e.combo >= COMBO_MAX) { e.combo = 0; e.comboT = 0; if (e.mode === 'press') setMode(e, 'recover') } else e.comboT = H.dur + COMBO_WIN
      if (e.rig) { e.act = H.dur; e.rig.play(H.anim, { dur: H.dur, restart: true }) }
      e.swingT = H.dur
    }
    // 和你一样：出拳时站定不动（身法闪避在上面，照样能闪）
    if (e.swingT > 0) { e.swingT -= dt; return { x: e.x, y: e.y, k: 0 } }
    // ---- 法术：每一招都有起手（站住吟唱、身上起光；落地的招式先出预警圈），看准了走位就躲得开 ----
    if (e.cast) {
      e.cast.t += dt
      if (e.cast.t >= e.cast.wind) { cloneRelease(e, e.cast); e.cast = null }
      else return { x: e.x, y: e.y, k: 0 }
    }
    e.think -= dt
    if (e.think <= 0 && !e.pend && !e.cast) {
      e.think = 0.25
      const hpk = e.hp / e.maxHp
      const pressed = (e.hitAt || []).filter(t => total - t < 1.2).length >= 2
      for (const s2 of e.spells) {
        const k = s2.key
        if ((e.cd[k] || 0) > 0) continue
        let ok = false
        if (k === 'fireball' || k === 'ice') ok = e.mode !== 'recover' && d < 360 * S
        else if (k === 'vine') ok = e.mode === 'kite' && d > 80 * S && d < 260 * S
        else if (k === 'sword') ok = e.mode === 'kite' && d < 240 * S
        else if (k === 'heal') ok = hpk < 0.45 && e.mode !== 'press'
        else if (k === 'guard') ok = pressed && d < 110 * S          // 被你连着打中才开金刚护体
        else if (k === 'shield') ok = hpk < 0.5                     // 血量过半才开玄水罩
        else if (k === 'spike') ok = e.mode === 'press' && d < 95 * S
        else if (k === 'palm') ok = e.mode === 'press' && d < 60 * S
        else if (k === 'zhenhuo') ok = e.mode !== 'recover' && d < 280 * S
        else if (k === 'yishan') ok = e.mode !== 'recover' && d < 240 * S
        else if (k === 'yinlei') ok = e.mode !== 'recover' && d < 320 * S
        else if (k === 'fatian') ok = e.fatianT <= 0 && (hpk < 0.78 || e.mode === 'press')
        if (!ok) continue
        const wind = CLONE_WIND[k] || 0.4
        e.cast = { k, t: 0, wind, x: P.x, y: P.y, ang: Math.atan2(P.y - e.y, P.x - e.x) }
        st.casts[k] = (st.casts[k] || 0) + 1
        e.cd[k] = spellCdOf(k) * 1.15
        if (e.rig) { e.act = wind + 0.15; e.rig.play('cast', { dur: wind + 0.15, restart: true }) }
        return { x: e.x, y: e.y, k: 0 }
      }
      // 自创道统仙术
      if (e.customArt && e.customCd <= 0) {
        const cf = e.customArt.form || 'slash'
        const okC = cf === 'ward' ? (hpk < 0.65) : (e.mode !== 'recover' && d < 240 * S)
        if (okC) {
          const wind = CLONE_WIND.custom || 0.55
          e.cast = { k: 'custom', t: 0, wind, x: P.x, y: P.y, ang: Math.atan2(P.y - e.y, P.x - e.x) }
          st.casts.custom = (st.casts.custom || 0) + 1
          e.customCd = C_CUSTOM_CD * 1.15
          if (e.rig) { e.act = wind + 0.15; e.rig.play('cast', { dur: wind + 0.15, restart: true }) }
          return { x: e.x, y: e.y, k: 0 }
        }
      }
    }
    if (e.swordsT > 0) {
      e.swordsT -= dt
      e.swordCd -= dt
      if (e.swordCd <= 0 && d < 170 * S) {
        e.swordCd = C_SWORD_TICK
        hurtPlayer(cloneAtk(e) * C_SWORD_DMG * 0.72 * cpw(e, 'sword'), 'spell', '金')
        if (!playFx('slash', P.x - 6 * S, P.y - 30 * S, { flip: rnd() < 0.5 })) FX.push({ k: 'slash', x: P.x, y: P.y - 30 * S, t: 0, life: 0.25 })
      }
    }
    if (e.rootT > 0) return { x: e.x, y: e.y, k: 0 }
    e.strafeT -= dt
    if (e.strafeT <= 0) { e.strafeT = 1.5 + rnd() * 1.5; e.strafe *= -1 }
    if (e.mode === 'press') return { x: P.x, y: P.y, k: d > 26 * S ? 1.08 : 0 }
    if (e.mode === 'recover') return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 0.45 }
    // 游斗：保持约 150 的距离左右横移
    const want = Math.min(150 * S, A.ry * 1.1)
    if (d > want * 1.3) return { x: P.x, y: P.y, k: 0.85 }
    if (d < want * 0.7) return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 0.95 }
    return { x: e.x - (P.y - e.y) * e.strafe, y: e.y + (P.x - e.x) * e.strafe, k: 0.6 }
  }
  // 切换节奏；进入突进前头顶冒个「!」
  // 分身连击第 3 / 6 下：和你的 comboBurst 一样，在你身上炸一圈，喊招式名
  function cloneBurst (e, n) {
    const big = n === 6
    const wt = (OPP.weapon && OPP.weapon.type) || 'fist'
    const rgb = wt === 'sword' ? '190,230,255' : (wt === 'blade' ? '255,170,95' : '255,214,120')
    FX.push({ k: 'ring', x: P.x, y: P.y, r: (big ? 56 : 40) * S, c: 'rgba(' + rgb + ',', t: 0, life: big ? 0.45 : 0.3 })
    hurtPlayer(cloneAtk(e) * (big ? C_BURST6 * 0.55 : C_BURST3 * 0.45), 'basic', e.elem)
    knockPlayer(e.x, e.y, big ? 60 : 36, big ? 0.16 : 0.1)
    if (big) {
      P.stunT = Math.max(P.stunT, 0.6)
      shake = Math.max(shake, 0.3)
      sfx('thump'); sfx('boom')
    }
    const label3 = wt === 'sword' ? '剑旋！' : (wt === 'blade' ? '断浪！' : (wt === 'staff' ? '横扫！' : '重拳！'))
    const label6 = wt === 'sword' ? '天剑坠！' : (wt === 'blade' ? '裂空斩！' : (wt === 'staff' ? '镇岳击！' : '崩山！'))
    e.shout = { s: big ? label6 : label3, t: 0, big, c: big ? '#ffb347' : '#ffe08a' }
  }
  function setMode (e, m) {
    const ranged = e.spells.some(x => ['fireball', 'ice', 'vine', 'sword', 'zhenhuo', 'yishan', 'yinlei'].indexOf(x.key) >= 0)
    e.mode = m
    if (m === 'kite') e.modeT = ranged ? 3.2 + rnd() * 1.6 : 1.6 + rnd() * 0.8
    else if (m === 'press') { e.modeT = 1.6 + rnd() * 0.8; text(e.x, e.y - 62 * S, '!', '#ff8a6a', 18) }
    else e.modeT = 0.9 + rnd() * 0.3
  }
  // 吟唱完，招式落下（落地的按起手时锁定的位置 / 方向判定，走开了就打空）
  function cloneRelease (e, c) {
    const k = c.k
    const atk = cloneAtk(e)
    const d = dist(e, P)
    if (k === 'custom' && e.customArt) {
      const ca = e.customArt
      const elem = ca.elem || '金'
      const col = ELEM_COLOR[elem] || '#ffd66b'
      const form = ca.form || 'slash'
      const bonus = ca.bonus || 'crit'
      const mustCrit = bonus === 'crit'
      const sm = e.gfSpellMul || 1
      e.shout = { s: (ca.name || '道统') + '！', t: 0, big: true, c: col }
      if (form === 'ward') {
        const sh = Math.round(e.maxHp * 0.24)
        e.eshield = Math.max(e.eshield || 0, sh); e.shieldT = Math.max(e.shieldT || 0, 7)
        const add = Math.round(e.maxHp * 0.14 * C_HEAL_DUEL)
        e.hp = Math.min(e.maxHp, e.hp + add)
        FX.push({ k: 'ring', x: e.x, y: e.y, r: 58 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
        sfx('shield')
      } else {
        const rad = (form === 'blast' ? 88 : (form === 'seal' ? 82 : 68)) * S
        if (form === 'blast') FX.push({ k: 'bolt', x: c.x, y: c.y, t: 0, life: 0.42, seed: (rnd() * 9999) | 0 })
        if (form === 'seal') FX.push({ k: 'sigil', x: c.x, y: c.y, c: col, t: 0, life: 0.6 })
        FX.push({ k: 'ring', x: c.x, y: c.y, r: rad, c: 'rgba(255,190,110,', t: 0, life: 0.6 })
        if (Math.hypot(P.x - c.x, (P.y - c.y) / 0.8) <= rad + P.r) {
          const mul = form === 'seal' ? 2.8 : (form === 'blast' ? 3.5 : 3.7)
          hurtPlayer(atk * mul * sm, 'spell', elem, mustCrit)
          if (form === 'seal' || bonus === 'stun') P.stunT = Math.max(P.stunT, form === 'seal' ? 1.0 : 0.8)
          if (form === 'seal') P.slowT = Math.max(P.slowT, 3.0)
        }
        sfx(form === 'seal' ? 'vine' : 'boom')
      }
      if (bonus === 'heal') e.hp = Math.min(e.maxHp, e.hp + Math.round(e.maxHp * 0.12 * C_HEAL_DUEL))
      else if (bonus === 'shield') { e.eshield = Math.max(e.eshield || 0, Math.round(e.maxHp * 0.16)); e.shieldT = Math.max(e.shieldT || 0, 6) }
      return
    }
    const pwk = cpw(e, k)
    const elem = (SPELL_DEF[k] && SPELL_DEF[k].elem) || '金'
    if (k === 'fireball' || k === 'ice') {
      const ice = k === 'ice'
      const l = d || 1
      B.push({ x: e.x, y: e.y - 22 * S, vx: (P.x - e.x) / l * (ice ? 240 : 200) * S, vy: (P.y - e.y) / l * (ice ? 240 : 200) * S, r: (ice ? 6 : 8) * S, dmg: atk * (ice ? C_ICE_DMG * 0.74 : C_FB_DMG * 0.74) * pwk, mine: false, spell: true, elem, slow: ice, life: 2.4, c2: ice ? 'ice' : 'fire', crit: !ice && rnd() < C_FB_CRIT1, freeze: ice })
    } else if (k === 'heal') {
      e.healT = C_HEAL_DUR; e.healPer = e.maxHp * C_HEAL_BASE * C_HEAL_DUEL * pwk / Math.max(1, C_HEAL_DUR)
      for (let i = 0; i < 10; i++) healMote(e.x, e.y, 54 * S)
    } else if (k === 'guard') {
      e.guardT = C_GUARD_DUR * pwk
      FX.push({ k: 'ring', x: e.x, y: e.y, r: 26 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
    } else if (k === 'shield') {
      e.eshield = e.maxHp * C_SHIELD_PCT * pwk; e.shieldT = C_SHIELD_DUR
    } else if (k === 'spike') {
      const sa = c.ang
      if (hasFx('spike')) for (let i = 1; i <= 3; i++) playFx('spike', e.x + Math.cos(sa) * 30 * i * S, e.y + Math.sin(sa) * 30 * i * S * 0.85 + 4 * S, { scale: 0.45 + 0.1 * i })
      else FX.push({ k: 'spike', x: e.x, y: e.y, ang: sa, t: 0, life: 0.45 })
      let da = Math.abs(Math.atan2(P.y - e.y, P.x - e.x) - sa)
      if (da > Math.PI) da = Math.PI * 2 - da
      if (d < 105 * S && da < 0.36) {
        hurtPlayer(atk * C_SPIKE_DMG * 0.74 * pwk, 'spell', '土')
        const l = d || 1
        P.x += (P.x - e.x) / l * 30 * S; P.y += (P.y - e.y) / l * 25 * S; clampToArena(P, P.r)
      }
    } else if (k === 'vine') {
      FX.push({ k: 'vine', x: e.x, y: e.y - 20 * S, tx: c.x, ty: c.y - 20 * S, t: 0, life: 0.5 })
      playFx('vine', c.x, c.y + 2 * S)
      if (Math.hypot(P.x - c.x, (P.y - c.y) / 0.7) < CLONE_VINE_R * S + P.r) {
        P.rootT = Math.max(P.rootT, C_VINE_ROOT * 0.7 * pwk)
        hurtPlayer(atk * C_VINE_DMG * 0.65 * pwk, 'spell', '木')
      }
    } else if (k === 'palm') {
      if (!playFx('zap', e.x, e.y - 20 * S, { scale: 1.1 })) FX.push({ k: 'ring', x: e.x, y: e.y, r: 60 * S, c: 'rgba(255,230,120,', t: 0, life: 0.45 })
      if (d < 64 * S) { hurtPlayer(atk * C_PALM_DMG * 0.73 * pwk, 'spell', '木'); P.stunT = Math.max(P.stunT, C_PALM_STUN * 0.6) }
    } else if (k === 'sword') {
      e.swordsT = C_SWORD_DUR; e.swordCd = 0
    } else if (k === 'zhenhuo') {
      const rad = 72 * S
      ZHENHUO_ZONES.push({ x: c.x, y: c.y, r: rad, t: C_ZHENHUO_DUR, tick: 0, dmg: atk * C_ZHENHUO_DMG * 0.55 * pwk, own: 'c' })
      FX.push({ k: 'ring', x: c.x, y: c.y, r: rad, c: 'rgba(255,70,120,', t: 0, life: 0.6 })
      e.shout = { s: '三昧真火！', t: 0, big: true, c: '#ff9a4d' }
      sfx('fire_cast')
    } else if (k === 'yishan') {
      const rad = 84 * S
      FX.push({ k: 'ring', x: c.x, y: c.y, r: rad, c: 'rgba(217,168,106,', t: 0, life: 0.65 })
      shake = Math.max(shake, 0.32)
      if (Math.hypot(P.x - c.x, (P.y - c.y) / 0.8) <= rad + P.r) {
        hurtPlayer(atk * C_YISHAN_DMG * 0.68 * pwk, 'spell', '土')
        P.stunT = Math.max(P.stunT, C_YISHAN_STUN * 0.5)
      }
      e.shout = { s: '移山印！', t: 0, big: true, c: '#d9a86a' }
      sfx('boom')
    } else if (k === 'yinlei') {
      for (let i = 0; i < 3; i++) {
        const tx = c.x + (i === 0 ? 0 : (rnd() - 0.5) * 90 * S)
        const ty = c.y + (i === 0 ? 0 : (rnd() - 0.5) * 70 * S)
        FX.push({ k: 'bolt', x: tx, y: ty, t: 0, life: 0.42, seed: (rnd() * 9999) | 0 })
        FX.push({ k: 'ring', x: tx, y: ty, r: 44 * S, c: 'rgba(175,140,255,', t: 0, life: 0.45 })
        if (Math.hypot(P.x - tx, (P.y - ty) / 0.8) <= 44 * S + P.r) {
          hurtPlayer(atk * C_YINLEI_DMG * 0.65 * pwk, 'spell', '木')
          P.slowT = Math.max(P.slowT, 2.0)
        }
      }
      e.shout = { s: '引雷诀！', t: 0, big: true, c: '#c9b8ff' }
      sfx('thunder')
    } else if (k === 'fatian') {
      e.fatianT = C_FATIAN_DUR
      FX.push({ k: 'ring', x: e.x, y: e.y, r: 66 * S, c: 'rgba(255,214,107,', t: 0, life: 0.7 })
      e.shout = { s: '法天象地！', t: 0, big: true, c: '#ffd66b' }
      sfx('levelup')
    }
  }
  // 分身吟唱的预警：身上起光；落地/范围技能先画预警圈
  function drawCloneCast (e) {
    const c = e.cast
    if (!c) return
    const p = Math.min(1, c.t / c.wind)
    const elem = c.k === 'custom' ? (e.customArt && e.customArt.elem) : (SPELL_DEF[c.k] && SPELL_DEF[c.k].elem)
    const col = ELEM_COLOR[elem] || '#c9b8ff'
    const rgb = col.length === 7 ? [1, 3, 5].map(i => parseInt(col.slice(i, i + 2), 16)).join(',') : '201,184,255'
    if (c.k === 'vine') {
      const r = CLONE_VINE_R * S
      ellipse(c.x, c.y, r, r * 0.7, 'rgba(' + rgb + ',' + (0.12 + 0.2 * p).toFixed(3) + ')', 'rgba(' + rgb + ',0.9)', 1.6)
      ellipse(c.x, c.y, r * p, r * 0.7 * p, 'rgba(' + rgb + ',0.3)')
    } else if (c.k === 'zhenhuo' || c.k === 'yishan' || c.k === 'yinlei' || (c.k === 'custom' && (!e.customArt || e.customArt.form !== 'ward'))) {
      const r = (c.k === 'yishan' ? 84 : (c.k === 'zhenhuo' ? 72 : (c.k === 'yinlei' ? 50 : 76))) * S
      ellipse(c.x, c.y, r, r * 0.75, 'rgba(' + rgb + ',' + (0.10 + 0.22 * p).toFixed(3) + ')', 'rgba(' + rgb + ',0.9)', 1.6)
      ellipse(c.x, c.y, r * p, r * 0.75 * p, 'rgba(' + rgb + ',0.25)')
    } else if (c.k === 'palm') {
      ellipse(e.x, e.y, 64 * S, 64 * S * 0.7, 'rgba(' + rgb + ',' + (0.08 + 0.16 * p).toFixed(3) + ')', 'rgba(' + rgb + ',0.85)', 1.6)
    } else if (c.k === 'spike') {
      ctx.save()
      ctx.translate(e.x, e.y)
      ctx.scale(1, 0.85)
      ctx.rotate(c.ang)
      ctx.fillStyle = 'rgba(' + rgb + ',' + (0.12 + 0.22 * p).toFixed(3) + ')'
      ctx.strokeStyle = 'rgba(' + rgb + ',0.85)'
      ctx.lineWidth = 1.4
      ctx.fillRect(0, -14 * S, 105 * S, 28 * S)
      ctx.strokeRect(0, -14 * S, 105 * S, 28 * S)
      ctx.restore()
    }
    // 身上的起手光（所有法术都有）
    ellipse(e.x, e.y - 28 * S, (14 + 10 * p) * S, (18 + 12 * p) * S, 'rgba(' + rgb + ',' + (0.10 + 0.25 * p).toFixed(3) + ')', 'rgba(' + rgb + ',' + (0.5 + 0.4 * p).toFixed(3) + ')', 1.4)
  }

  function drawClone (e) {
    drawCloneCast(e)
    const w = 36 * S
    const h = 54 * S
    const bob = Math.sin(total * 4 + 1) * 1.2 * S
    if (e.rig) e.rig.drawShadow(ctx, e.x, e.y + 2 * S, rigK(RIGS.opp))
    else ellipse(e.x, e.y + 2 * S, 14 * S, 4.5 * S, 'rgba(0,0,0,0.35)')
    // 分身：外圈一层淡紫色灵光，和真人区分；心魔（OPP.shadow）是一团翻涌的黑气
    if (OPP.shadow) {
      const pulse = 0.5 + 0.5 * Math.sin(total * 3)
      ellipse(e.x, e.y - h * 0.45, w * (0.85 + 0.08 * pulse), h * (0.64 + 0.05 * pulse), 'rgba(40,12,60,' + (0.32 + 0.12 * pulse).toFixed(3) + ')', 'rgba(150,80,200,0.55)', 1.4)
    } else ellipse(e.x, e.y - h * 0.45, w * 0.8, h * 0.6, 'rgba(201,184,255,0.12)', 'rgba(201,184,255,0.5)', 1.2)
    if (e.eshield > 0 && !drawFx('shield', e.x, e.y + 2 * S, total, { alpha: 0.85 })) ellipse(e.x, e.y - h * 0.45, w * 0.95, h * 0.7, 'rgba(126,200,255,0.14)', 'rgba(126,200,255,0.8)', 1.5)
    if (e.guardT > 0 && !drawFx('guard', e.x, e.y + 2 * S, total, { scale: 0.85 })) ellipse(e.x, e.y - h * 0.45, w * 0.85, h * 0.62, 'rgba(255,214,107,0.16)', 'rgba(255,214,107,0.85)', 2)
    if (e.healT > 0) healGlow(e.x, e.y, h)
    const sqc = sqScale(e)
    if (sqc) { ctx.save(); ctx.translate(e.x, e.y); ctx.scale(sqc[0], sqc[1]); ctx.translate(-e.x, -e.y) }
    if (e.rig) e.rig.draw(ctx, e.x, e.y + 2 * S, rigK(RIGS.opp), { alpha: OPP.shadow ? 0.7 : 0.92, white: e.white > 0 ? 0.6 : (e.flash > 0 ? 0.3 : 0) })
    else if (!drawImg(IMG.opp, e.x - w / 2, e.y - h + bob, w, h, e.face < 0, e.flash > 0 ? 0.55 : 0.95)) {
      ellipse(e.x, e.y - h * 0.5, w * 0.35, h * 0.45, '#b9a6e0', '#2a1c38', 2)
    }
    if (sqc) ctx.restore()
    if (e.swordsT > 0) {
      for (let i = 0; i < 3; i++) {
        const a = total * 3 + i * Math.PI * 2 / 3
        ctx.save(); ctx.translate(e.x + Math.cos(a) * 30 * S, e.y - h * 0.5 + Math.sin(a) * 16 * S); ctx.rotate(a + Math.PI / 2)
        ctx.fillStyle = '#d9ccff'; ctx.fillRect(-1.5 * S, -9 * S, 3 * S, 14 * S); ctx.restore()
      }
    }
    if (e.slowT > 0) ellipse(e.x, e.y + 1 * S, 13 * S, 4 * S, null, 'rgba(126,200,255,0.8)', 1.5)
    if (e.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; ctx.beginPath(); ctx.ellipse(e.x, e.y - h * 0.1, w * 0.45, h * 0.06, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore() }
    if (e.frozenT > 0) drawIce(e, h)
    else if (e.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', e.x, e.y - h - 4 * S); ctx.restore() }
    ctx.save(); ctx.font = 'bold ' + Math.round(11 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(e.name, e.x, e.y - h - 14 * S)
    ctx.fillStyle = '#d9ccff'; ctx.fillText(e.name, e.x, e.y - h - 14 * S); ctx.restore()
  }

  // ---------- 渲染 ----------
  function drawImg (img, x, y, w, h, flip, alpha) {
    if (!img) return false
    ctx.save()
    if (alpha !== undefined) ctx.globalAlpha = alpha
    if (flip) { ctx.translate(x + w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(x + w / 2), 0) }
    try { ctx.drawImage(img, x, y, w, h) } catch (e) { ctx.restore(); return false }
    ctx.restore()
    return true
  }
  function ellipse (x, y, rx, ry, fill, stroke, lw) {
    ctx.beginPath()
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2)
    if (fill) { ctx.fillStyle = fill; ctx.fill() }
    if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke() }
  }
  function drawBolt (x, y, p, seed) {
    // 从天顶劈下的折线闪电
    let s = (typeof seed === 'number' && !isNaN(seed)) ? seed : 137
    const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
    const segs = 9
    const top = -10
    ctx.save()
    ctx.globalAlpha = Math.max(0, 1 - p)
    for (const [w, c] of [[9 * S, 'rgba(140,180,255,0.35)'], [3.2 * S, 'rgba(220,235,255,0.95)']]) {
      ctx.beginPath()
      ctx.moveTo(x + (r() - 0.5) * 40 * S, top)
      for (let i = 1; i <= segs; i++) {
        const k = i / segs
        ctx.lineTo(x + (r() - 0.5) * 34 * S * (1 - k), top + (y - top) * k)
      }
      ctx.lineWidth = w
      ctx.strokeStyle = c
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
    ctx.restore()
  }

  function render () {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#120e1c'
    ctx.fillRect(0, 0, W, H)
    ctx.save()
    // VIEW：这一帧世界坐标 → 屏幕的换算（震屏 + 镜头冲击 + 镜头位置），贴边的字按它往里挪
    VIEW.sx = 0; VIEW.sy = 0; VIEW.z = 1; VIEW.kx = 0; VIEW.ky = 0
    if (shake > 0) {
      VIEW.sx = (rnd() - 0.5) * 6 * S * shake * 4
      VIEW.sy = (rnd() - 0.5) * 6 * S * shake * 4
      ctx.translate(VIEW.sx, VIEW.sy)
    }
    // 镜头冲击：以屏幕中间为轴推近一点 + 顺着打击方向顶一下
    if (cam.scale !== 1 || camKick.zoom > 0.001 || Math.abs(camKick.kx) + Math.abs(camKick.ky) > 0.3) {
      const z = cam.scale * (1 + camKick.zoom)
      VIEW.z = z; VIEW.kx = camKick.kx; VIEW.ky = camKick.ky
      ctx.translate(W / 2 + camKick.kx, H * 0.55 + camKick.ky); ctx.scale(z, z); ctx.translate(-W / 2, -H * 0.55)
    }
    // 镜头：以下都在世界坐标里画
    VIEW.cx = Math.round(cam.x); VIEW.cy = Math.round(cam.y)
    ctx.translate(-Math.round(cam.x), -Math.round(cam.y))
    drawLayers(false)
    // 有分层图：画抠好的地面层（远景 / 中景从天空和浮岛下面透出来）；没有就整张背景
    const floorImg = (CAM.floor && IMG[CAM.floor] && IMG[CAM.layers[0].key]) ? IMG[CAM.floor] : IMG.bg
    if (!drawImg(floorImg, OX, OY, ART_W * AS, ART_H * AS)) {
      ellipse(A.cx, A.cy, A.rx, A.ry, '#2a3346', 'rgba(120,200,255,0.4)', 2)
    }
    // 场地收缩：外圈压暗（崩塌）
    if (shrink < 0.999) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(cam.x - W * 0.25 - 20, cam.y - H * 0.25 - 20, W * 1.5 + 40, H * 1.5 + 40)
      ctx.ellipse(A.cx, A.cy, A.rx * shrink, A.ry * shrink, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(8,4,14,0.62)'
      ctx.fill('evenodd')
      ctx.restore()
      ellipse(A.cx, A.cy, A.rx * shrink, A.ry * shrink, null, 'rgba(255,120,80,0.55)', 2)
    }
    drawSceneLights()
    // 火圈 + 三昧真火持续火海
    for (const f of FIRE) drawGroundFire(f)
    for (const z of ZHENHUO_ZONES) {
      const a = Math.min(1, z.t / 0.8)
      const rgb = z.own === 'c' ? '255,70,120' : '255,115,40'
      ellipse(z.x, z.y, z.r, z.r * 0.72, 'rgba(' + rgb + ',' + (0.20 * a).toFixed(3) + ')', 'rgba(' + rgb + ',' + (0.75 * a).toFixed(3) + ')', 2)
      drawGroundFire({ x: z.x, y: z.y, r: z.r * 0.9, t: C_ZHENHUO_DUR - z.t, life: C_ZHENHUO_DUR, seed: z.seed || (z.seed = 1 + Math.floor(rnd() * 9973)) })
    }
    // 预警圈（古战剑意金色落点、岩浆/拍击红色、天雷蓝白）
    for (const s of STK) {
      if (s.hit) continue
      const p = Math.min(1, s.t / s.warn)
      const col = s.kind === 'blade' ? '255,214,107' : (s.slam ? '255,70,70' : '150,190,255')
      ellipse(s.x, s.y, s.r, s.r * 0.7, 'rgba(' + col + ',' + (0.10 + 0.22 * p).toFixed(3) + ')', 'rgba(' + col + ',0.85)', 1.6)
      ellipse(s.x, s.y, s.r * p, s.r * 0.7 * p, 'rgba(' + col + ',0.28)')
    }
    // 寒气池
    for (const f of FROST) {
      const a = Math.min(1, (f.life - f.t) / 1.5, f.t / 0.5)
      ellipse(f.x, f.y, f.r, f.r * 0.7, 'rgba(160,220,255,' + (0.22 * a).toFixed(3) + ')', 'rgba(200,240,255,' + (0.7 * a).toFixed(3) + ')', 1.5)
    }
    drawPatches()
    drawZhenGround()
    // 地上的灵石
    for (const o of ORBS) {
      const by = Math.sin(o.t * 4) * 1.5 * S
      ellipse(o.x, o.y + 4 * S, 5 * S, 1.8 * S, 'rgba(0,0,0,0.3)')
      ellipse(o.x, o.y - 3 * S + by, 6 * S, 6 * S, 'rgba(126,230,255,0.28)')
      ctx.save(); ctx.translate(o.x, o.y - 3 * S + by); ctx.rotate(Math.PI / 4)
      ctx.fillStyle = '#9ff0ff'; ctx.fillRect(-3 * S, -3 * S, 6 * S, 6 * S); ctx.restore()
    }
    // 灵果
    for (const f of FRUIT) {
      const by = Math.sin(f.t * 3) * 2 * S
      ellipse(f.x, f.y + 6 * S, 7 * S, 2.5 * S, 'rgba(0,0,0,0.3)')
      ellipse(f.x, f.y - 4 * S + by, 7 * S, 7 * S, '#ffb07a', '#7a3d1a', 1.5)
      ellipse(f.x + 2 * S, f.y - 12 * S + by, 3 * S, 1.6 * S, '#6fcf6a')
    }
    // 实体按 y 排序
    const list = E.filter(e => !e.dead || e.boss).concat([P], ZH, FX.filter(f => f.k === 'corpse').map(f => f.g)).sort((a, b) => a.y - b.y)
    for (const o of list) {
      if (o === P) drawPlayer()
      else if (o.own) drawZhenStone(o)
      else if (o.ghost) { ctx.save(); ctx.globalAlpha = o.fade; drawEnemy(o); ctx.restore() }
      else if (!o.dead) drawEnemy(o)
    }
    drawSword()
    drawSplitSwords()
    // 满级蓄力指向短箭头与头顶档位提示（短小精悍不拖长线）
    if (P.chg) {
      const ch = P.chg
      const ice = ch.k === 'ice'
      const tier = ch.t >= 3 ? 3 : (ch.t >= 2 ? 2 : 1)
      const col = ice
        ? (tier === 3 ? '#e8fbff' : (tier === 2 ? '#7ce8ff' : '#4db8ff'))
        : (tier === 3 ? '#ff4d2e' : (tier === 2 ? '#ffae33' : '#ff8c42'))
      const ax = ch.dx, ay = ch.dy
      const tipD = (34 + tier * 4) * S
      const tx = P.x + ax * tipD
      const ty = P.y - 18 * S + ay * tipD * 0.78
      const angA = Math.atan2(ty - (P.y - 18 * S), tx - P.x)
      ctx.save()
      ctx.translate(tx, ty)
      ctx.rotate(angA)
      // 紧凑双层尖锥指针
      ctx.globalAlpha = 0.9
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.moveTo(8 * S, 0)
      ctx.lineTo(-4 * S, -5.5 * S)
      ctx.lineTo(-1.5 * S, 0)
      ctx.lineTo(-4 * S, 5.5 * S)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'
      ctx.lineWidth = 1 * S
      ctx.stroke()
      ctx.restore()
      ctx.save()
      ctx.globalAlpha = 0.95
      ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'
      ctx.textAlign = 'center'; ctx.fillStyle = col
      const lbl = tier === 3 ? (ice ? '满蓄·冰环！' : '满蓄×3！') : (tier === 2 ? (ice ? '二档·必冻3s' : '二档×2') : ('蓄力 ' + ch.t.toFixed(1) + 's'))
      ctx.fillText(lbl, P.x, P.y - 68 * S)
      ctx.restore()
    }
    drawJian()
    drawCombo()
    drawShout()
    // 斗法分身：头顶连击数、喊招（和你同一套画法）
    if (clone && !clone.dead) { drawCombo(clone); if (clone.shout) drawShout(clone) }
    drawEmote()
    for (const e of E) if (e.spray) drawFrostSpray(e.spray)
    drawMist()
    if (boss && !boss.dead && FROST_KIT) drawMouthGlow(boss)
    // 弹道
    for (const b of B) {
      const FW = b.flysword && RIGS.player && RIGS.player.weapon
      if (FW && FW.img) {
        // 飞剑：剑尖朝飞行方向，后面拖三道残影，剑身一圈淡蓝灵光
        const wk = rigK(RIGS.player) * (FW.scale || 1) * 1.15
        const ang2 = Math.atan2(b.vy, b.vx)
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(ang2)
        ctx.globalAlpha = Math.min(1, b.life * 4)
        // 天剑坠的三柄剑：身后拖一串该颜色的剑影；普通分剑拖三道加亮残影
        const SH = swordShadow(b.light)
        if (SH) {
          for (let g = 4; g >= 1; g--) {
            ctx.globalAlpha = Math.min(1, b.life * 4) * (0.95 - g * 0.17)
            try { ctx.drawImage(SH, -FW.w * wk / 2 - g * 12 * S, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
          }
        } else {
          ctx.globalCompositeOperation = 'lighter'
          for (let g = 3; g >= 1; g--) {
            ctx.globalAlpha = Math.min(1, b.life * 4) * (0.34 - g * 0.08)
            try { ctx.drawImage(FW.img, -FW.w * wk / 2 - g * 9 * S, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
          }
          ctx.globalCompositeOperation = 'source-over'
          if (b.light) { ctx.shadowColor = b.light; ctx.shadowBlur = 7 * S }
        }
        ctx.globalAlpha = Math.min(1, b.life * 4)
        try { ctx.drawImage(FW.img, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
        ctx.restore()
      } else if (b.wave) {
        // 拳劲：一道月牙形的气浪
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang)
        ctx.globalAlpha = Math.min(1, b.life * 3)
        ctx.beginPath(); ctx.ellipse(0, 0, b.r * 1.1, b.r * 2.4, 0, -Math.PI / 2, Math.PI / 2)
        ctx.lineWidth = (b.big ? 3.2 : 2.4) * S; ctx.strokeStyle = b.light || (b.qi ? 'rgba(190,230,255,0.95)' : (b.big ? 'rgba(255,200,110,0.95)' : 'rgba(255,240,190,0.9)')); ctx.stroke()
        ctx.beginPath(); ctx.ellipse(-b.r * 0.9, 0, b.r * 0.8, b.r * 1.9, 0, -Math.PI / 2, Math.PI / 2)
        ctx.lineWidth = 1.4 * S; ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.stroke()
        ctx.restore()
      } else if ((b.fire || b.c2 === 'fire') && hasFx('fire_fly')) {
        drawFx('fire_fly', b.x, b.y, total + (b.seed || 0), { ang: Math.atan2(b.vy, b.vx), scale: 0.8 * (b.scale || 1) })
      } else if ((b.ice || b.c2 === 'ice') && hasFx('ice_fly')) {
        drawFx('ice_fly', b.x, b.y, total + (b.seed || 0), { ang: Math.atan2(b.vy, b.vx), scale: 0.8 * (b.scale || 1) })
      } else if (b.c === 'volley' || b.c === 'lazy') {
        drawOrb(b, total)
      } else if (b.mine) {
        const c = b.fire ? '255,140,60' : (b.ice ? '126,200,255' : '255,230,150')
        ellipse(b.x, b.y, b.r * 1.8, b.r * 1.8, 'rgba(' + c + ',0.25)')
        ellipse(b.x, b.y, b.r, b.r, 'rgba(' + c + ',0.95)')
      } else {
        const c2 = b.c2 === 'fire' ? '255,140,60' : (b.c2 === 'water' ? '110,170,255' : (b.slow ? '150,210,255' : (b.drowsy ? '200,170,255' : '190,170,255')))
        ellipse(b.x, b.y, b.r * 1.6, b.r * 1.6, 'rgba(' + c2 + ',0.25)')
        ellipse(b.x, b.y, b.r, b.r, 'rgba(' + c2 + ',0.9)')
      }
    }
    // 特效
    for (const f of FX) {
      const p = f.t / f.life
      if (f.k === 'bolt') drawBolt(f.x, f.y, p, f.seed)
      else if (f.k === 'roar') {
        // 声浪：三道往外扩到全场的弧环
        ctx.save()
        for (let i = 0; i < 3; i++) {
          const q = p - i * 0.12
          if (q <= 0) continue
          const r = q * 420 * S
          ctx.beginPath(); ctx.ellipse(f.x, f.y, r, r * 0.72, 0, 0, Math.PI * 2)
          ctx.lineWidth = (6 - i * 1.5) * S * (1 - q); ctx.strokeStyle = 'rgba(255,150,90,' + (0.55 * (1 - q)).toFixed(3) + ')'; ctx.stroke()
        }
        ctx.restore()
      } else if (f.k === 'shard') {
        // 碎冰：冰片往外崩、往下掉、边飞边转
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p * p)
        for (const q of f.ps) {
          const x = f.x + q.dx + q.vx * f.t
          const y = f.y + q.dy + q.vy * f.t + 420 * S * f.t * f.t
          ctx.save(); ctx.translate(x, y); ctx.rotate(q.r + q.vr * f.t)
          ctx.beginPath(); ctx.moveTo(0, -q.s); ctx.lineTo(q.s * 0.6, 0); ctx.lineTo(0, q.s); ctx.lineTo(-q.s * 0.6, 0); ctx.closePath()
          ctx.fillStyle = '#d6f2ff'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = '#ffffff'; ctx.stroke()
          ctx.restore()
        }
        ctx.restore()
      } else if (f.k === 'rocks') {
        // 撼山跺弹起的碎石：裂缝长到拐点才弹，落回地面停住、慢慢淡
        const dtp = f.lt === undefined ? 0 : Math.max(0, f.t - f.lt)
        f.lt = f.t
        ctx.save()
        for (const q of f.ps) {
          if (f.t < q.delay) continue
          if (!q.land) {
            q.vy += 520 * S * dtp
            q.x += q.vx * dtp; q.y += q.vy * dtp
            if (q.y > q.gy && q.vy > 0) { q.y = q.gy; q.land = true }
          }
          ctx.globalAlpha = Math.max(0, Math.min(1, (1 - p) * 2.5))
          ctx.fillStyle = 'rgb(' + q.c + ')'
          ctx.fillRect(Math.round(q.x - q.s / 2), Math.round(q.y - q.s / 2), Math.ceil(q.s), Math.ceil(q.s * 0.8))
        }
        ctx.restore()
      } else if (f.k === 'qdust') {
        // 撼山跺落地的烟：贴地往外推，几乎不往上冒
        const e1 = 1 - (1 - p) * (1 - p)
        ctx.save(); ctx.globalAlpha = 0.42 * Math.pow(1 - p, 1.3)
        for (const q of f.ps) {
          const rr = q.r0 + q.v * e1
          const s = q.s * (1 + p * 0.8)
          ellipse(f.x + Math.cos(q.a) * rr, f.y + Math.sin(q.a) * rr * QY - 3 * S * p, s, s * 0.5, '#c4ac8c')
        }
        ctx.restore()
      } else if (f.k === 'snort') {
        // 猪王鼻孔喷的白气：短促两小团，往前下方喷出就散
        const x = f.x + f.vx * f.t
        const y = f.y + f.vy * f.t
        const s = f.s * (0.6 + p * 1.4)
        ctx.save(); ctx.globalAlpha = 0.7 * (1 - p)
        ellipse(x, y, s, s * 0.7, '#f4f1ea')
        ctx.restore()
      } else if (f.k === 'tusk') {
        // 獠牙挑：两根獠牙各一道短促的象牙白弧光，从下往上挑（f.dir：往哪边挑）
        drawTuskArc(f, p)
      } else if (f.k === 'dust') {
        ctx.save(); ctx.globalAlpha = 0.55 * (1 - p)
        ellipse(f.x + f.vx * f.t, f.y + f.vy * f.t + 40 * S * f.t * f.t, f.r * (1 + p), f.r * 0.8 * (1 + p), '#b89a74')
        ctx.restore()
      } else if (f.k === 'mote') {
        // 回春：从身上往上冒的绿光点
        const x = f.x + Math.sin(f.t * 6 + f.ph) * 2.5 * S
        const y = f.y - f.vy * f.t
        const a = Math.min(1, p * 6) * (1 - p)
        ctx.save(); ctx.globalCompositeOperation = 'lighter'
        ctx.fillStyle = 'rgba(120,255,150,' + (0.35 * a).toFixed(3) + ')'; ctx.fillRect(x - f.s * 1.5, y - f.s * 1.5, f.s * 3, f.s * 3)
        ctx.fillStyle = 'rgba(210,255,200,' + a.toFixed(3) + ')'; ctx.fillRect(x - f.s / 2, y - f.s / 2, f.s, f.s)
        ctx.restore()
      }
      else if (f.k === 'ring') ellipse(f.x, f.y, f.r * (0.4 + p), f.r * 0.7 * (0.4 + p), null, f.c + (0.8 * (1 - p)).toFixed(3) + ')', 3 * (1 - p) + 0.5)
      else if (f.k === 'spike') {
        ctx.save()
        ctx.globalAlpha = Math.max(0, 1 - p)
        for (let i = -2; i <= 2; i++) {
          const a = f.ang + i * 0.28
          for (let j = 1; j <= 3; j++) {
            const r0 = (22 + j * 26) * S * Math.min(1, p * 3)
            const x = f.x + Math.cos(a) * r0
            const y = f.y + Math.sin(a) * r0 * 0.85
            ctx.beginPath()
            ctx.moveTo(x - 6 * S, y); ctx.lineTo(x, y - 18 * S); ctx.lineTo(x + 6 * S, y); ctx.closePath()
            ctx.fillStyle = '#d9a86a'; ctx.fill()
            ctx.lineWidth = 1.2; ctx.strokeStyle = '#5a3a1a'; ctx.stroke()
          }
        }
        ctx.restore()
      } else if (f.k === 'vine') {
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 3 * S
        ctx.beginPath(); ctx.moveTo(f.x, f.y)
        ctx.quadraticCurveTo((f.x + f.tx) / 2 + 20 * S, (f.y + f.ty) / 2 - 30 * S, f.tx, f.ty); ctx.stroke(); ctx.restore()
      } else if (f.k === 'phsword') {
        // 剑影：从上方 70 处直落，落地后淡出
        const FW = RIGS.player && RIGS.player.weapon
        if (FW && FW.img) {
          const wk = rigK(RIGS.player) * (FW.scale || 1) * 1.05
          const fall = Math.min(1, p / 0.35)
          ctx.save(); ctx.translate(f.x, f.y - 70 * S * (1 - fall * fall) - 12 * S); ctx.rotate(Math.PI / 2)
          ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.75 * (p < 0.35 ? 1 : 1 - (p - 0.35) / 0.65)
          try { ctx.drawImage(FW.img, -FW.w * wk / 2, -FW.h * wk / 2, FW.w * wk, FW.h * wk) } catch (er) {}
          ctx.restore()
        }
      } else if (f.k === 'slash') {
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p); ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 2.5 * S
        ctx.beginPath(); ctx.moveTo(f.x - 14 * S, f.y - 10 * S); ctx.lineTo(f.x + 14 * S, f.y + 10 * S); ctx.stroke(); ctx.restore()
      } else if (f.k === 'after' && f.opp) {
        // 分身闪避的残影
        if (f.snap && clone && clone.rig) clone.rig.draw(ctx, f.x, f.y + 2 * S, rigK(RIGS.opp), { snap: f.snap, alpha: 0.35 * (1 - p) })
      } else if (f.k === 'after' && !f.mon) {
        if (f.snap && P.rig) P.rig.draw(ctx, f.x, f.y + 2 * S, rigK(RIGS.player), { snap: f.snap, alpha: 0.4 * (1 - p), noWeapon: flyNow() })
        else drawImg(IMG.player, f.x - 18 * S, f.y - 54 * S, 36 * S, 54 * S, P.face < 0, 0.35 * (1 - p))
      } else if (f.k === 'claw') {
        // 首领近战：三道爪痕 / 獠牙弧光
        ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.ang); ctx.globalAlpha = Math.max(0, 1 - p)
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath(); ctx.arc(-f.r * 0.3, k * 6 * S, f.r * 0.7, -0.8, 0.8)
          ctx.lineWidth = 2.4 * S * (1 - p * 0.5); ctx.strokeStyle = 'rgba(255,110,90,0.9)'; ctx.stroke()
        }
        ctx.restore()
      } else if (f.k === 'after' && f.mon && f.snap) {
        // 猪王狂奔的残影：画当时那一帧，淡淡一层
        const m = f.mon
        const z = f.snap
        const SM = z.sheet
        const A = SM.anims[z.an]
        const dw = m.size * SM.w / SM.h
        ctx.save(); ctx.globalAlpha = 0.16 * (1 - p)
        ctx.translate(f.x + z.dx, f.y + z.dy); if (z.flip) ctx.scale(-1, 1); if (z.rot) ctx.rotate(z.rot)
        try { ctx.drawImage(SM.img, z.f * SM.w, A.row * SM.h, SM.w, SM.h, -dw / 2, -m.size, dw, m.size) } catch (er) {}
        ctx.restore()
      } else if (f.k === 'after' && f.mon) {
        const m = f.mon
        const img = IMG.boss
        if (img) drawImg(img, f.x - m.size / 2, f.y - m.size, m.size, m.size, P.x < f.x, 0.25 * (1 - p))
      } else if (f.k === 'vfx') {
        drawFx(f.key, f.x, f.y, f.t, { ang: f.ang, flip: f.flip, scale: f.scale })
      } else if (f.k === 'swoosh') {
        // 挥拳的弧光
        ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.ang); ctx.globalAlpha = Math.max(0, 1 - p)
        const r0 = (f.big ? 20 : 14) * S * (0.7 + p * 0.6)
        ctx.beginPath(); ctx.arc(-r0 * 0.4, 0, r0, -0.9, 0.9)
        ctx.lineWidth = (f.big ? 5 : 3) * S * (1 - p * 0.6); ctx.strokeStyle = f.big ? 'rgba(255,210,120,0.95)' : 'rgba(255,248,220,0.85)'; ctx.stroke()
        ctx.restore()
      } else if (f.k === 'spray') {
        // 飞溅碎屑：每帧按速度走 + 重力，落到地面线就停住
        const dtp = f.lt === undefined ? 0 : Math.max(0, f.t - f.lt)
        f.lt = f.t
        ctx.save(); ctx.globalCompositeOperation = 'lighter'
        for (const q of f.ps) {
          if (!q.land) {
            q.vy += 520 * S * dtp
            q.x += q.vx * dtp; q.y += q.vy * dtp
            if (q.y > f.gy && q.vy > 0) { q.y = f.gy; q.land = true }
          }
          ctx.globalAlpha = Math.max(0, 1 - p * p)
          ctx.fillStyle = 'rgb(' + q.c + ')'
          ctx.fillRect(Math.round(q.x - q.s / 2), Math.round(q.y - q.s / 2), Math.ceil(q.s), Math.ceil(q.s))
        }
        ctx.restore()
      } else if (f.k === 'spark') {
        // 火花：从打中的点往外迸
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p); ctx.strokeStyle = f.c; ctx.lineWidth = 1.6 * S
        for (const q of f.ps) {
          const r1 = (6 + 26 * q.v * p) * S
          const r2 = r1 + 6 * S * (1 - p)
          ctx.beginPath()
          ctx.moveTo(f.x + Math.cos(q.a) * r1, f.y + Math.sin(q.a) * r1)
          ctx.lineTo(f.x + Math.cos(q.a) * r2, f.y + Math.sin(q.a) * r2)
          ctx.stroke()
        }
        ellipse(f.x, f.y, 6 * S * (1 - p), 6 * S * (1 - p), 'rgba(255,255,240,' + (0.9 * (1 - p)).toFixed(3) + ')')
        ctx.restore()
      } else if (f.k === 'sigil') {
        // 施法：脚下一圈五行颜色的法阵，转着散开
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p); ctx.translate(f.x, f.y); ctx.scale(1, 0.38); ctx.rotate(p * 2)
        ctx.strokeStyle = f.c; ctx.lineWidth = 2 * S
        const r0 = (16 + 10 * p) * S
        ctx.beginPath(); ctx.arc(0, 0, r0, 0, Math.PI * 2); ctx.stroke()
        ctx.beginPath()
        for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r0, Math.sin(a) * r0) }
        ctx.lineWidth = 1 * S; ctx.stroke()
        ctx.restore()
      } else if (f.k === 'text') {
        ctx.save()
        ctx.globalAlpha = Math.max(0, 1 - p)
        ctx.font = 'bold ' + Math.round(f.size * Math.min(1.3, S)) + 'px sans-serif'
        ctx.textAlign = 'center'
        ctx.lineWidth = 3
        ctx.strokeStyle = 'rgba(0,0,0,0.7)'
        ctx.strokeText(f.s, f.x, f.y)
        ctx.fillStyle = f.c
        ctx.fillText(f.s, f.x, f.y)
        ctx.restore()
      }
    }
    drawLayers(true)
    drawDynLights()
    ctx.restore()
    drawOffscreen()
    // 雷闪全屏
    if (flash > 0) { ctx.fillStyle = 'rgba(210,225,255,' + (flash * 1.6).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H) }
    if (P.hurtFlash > 0) { ctx.fillStyle = 'rgba(255,40,40,' + (P.hurtFlash * 0.5).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H) }
    // 猪叫声浪：屏幕四周一圈暗红，随每一下声浪跳一下
    if (boss && boss.shielded && P0.boss === 'zhuwang') {
      const a = 0.3 + roarFlash * 1.2
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.72)
      g.addColorStop(0, 'rgba(160,30,20,0)')
      g.addColorStop(1, 'rgba(160,30,20,' + a.toFixed(3) + ')')
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
    }
  }

  // 地上的残留：残雷（跳动的电弧）、枯藤、地裂（发红的裂缝）、涎水；瞌睡波
  // 獠牙挑的弧光：左右獠牙各一道，从牙下方往外、往上扫（猪王正面朝镜头，两道往两边翻），头粗尾细，0.2 秒就没
  function drawTuskArc (f, p) {
    const sz = f.sz
    const R = 0.17 * sz
    const A0 = 1.2
    const A1 = -1.25
    const head = A0 + (A1 - A0) * Math.min(1, p / 0.4)
    const tail = A0 + (A1 - A0) * Math.max(0, (p - 0.2) / 0.8)
    const n = 8
    ctx.save(); ctx.lineCap = 'round'
    for (const side of [-1, 1]) {
      const tx = f.x + side * 0.15 * sz + (f.ax || 0) * 0.05 * sz
      const ty = f.y - 0.68 * sz - 4 * S
      const cx = tx - side * R * 0.3
      const cy = ty - R * 0.15
      const pt = a => [cx + side * Math.cos(a) * R, cy + Math.sin(a) * R]
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < n; i++) {
          const u0 = i / n
          const u1 = (i + 1) / n
          const q0 = pt(tail + (head - tail) * u0)
          const q1 = pt(tail + (head - tail) * u1)
          const w = (0.7 + 2.4 * u1) * S * (1 - p * 0.4)
          ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1])
          if (pass === 0) { ctx.lineWidth = w * 2.2; ctx.strokeStyle = 'rgba(255,214,150,' + (0.28 * (1 - p)).toFixed(3) + ')' } else { ctx.lineWidth = w; ctx.strokeStyle = 'rgba(255,248,230,' + (0.95 * Math.sqrt(1 - p)).toFixed(3) + ')' }
          ctx.stroke()
        }
      }
    }
    ctx.restore()
  }
  // ---- 撼山跺的地裂（只有猪王用）----
  // 地面透视：竖直方向压成 0.7（和伤害判定的椭圆一致）。主裂缝最粗的一段落在伤害椭圆里，越往外越细，最远到地裂残留的范围
  const QY = 0.7
  function quakeCracks (x, y, r) {
    const V = 330 * S        // 裂缝往外长的速度
    const D0 = 0.06          // 落地后先压碎岩面，隔一拍裂缝才开始长
    const cracks = []
    const rocks = []
    const N = 7
    const a0 = rnd() * Math.PI * 2
    const grow = (gx0, gy0, head, len, segs, w0, delay, main) => {
      const pts = [[gx0, gy0 * QY]]
      let gx = gx0; let gy = gy0; let h = head; let L = 0
      const acc = [0]
      let zz = rnd() < 0.5 ? -1 : 1
      for (let j = 0; j < segs; j++) {
        zz = -zz
        h = head + zz * (0.25 + rnd() * 0.45)   // 折线：左右交替硬拐，大方向不跑偏
        const sl = len / segs * (0.8 + rnd() * 0.4)
        gx += Math.cos(h) * sl; gy += Math.sin(h) * sl
        L += sl
        pts.push([gx, gy * QY]); acc.push(L)
      }
      const c = { pts, acc, L, w0, delay, main }
      cracks.push(c)
      return c
    }
    for (let i = 0; i < N; i++) {
      const head = a0 + i * Math.PI * 2 / N + (rnd() - 0.5) * 0.5
      const len = r * (0.75 + rnd() * 0.6)                 // 34~62：长短不一
      const segs = 5 + Math.floor(rnd() * 3)
      const st = 0.22 * r                                    // 从压碎的那块边上裂出去
      const c = grow(Math.cos(head) * st, Math.sin(head) * st, head, len, segs, (3.4 + rnd() * 1.2) * S, D0 + rnd() * 0.04, true)
      // 拐点弹起碎石（裂缝长到那里的时候）；有几条分出短支裂纹
      const k = 1 + Math.floor(rnd() * (segs - 2))
      if (i % 2 === 0) {
        const q = c.pts[k]
        rocks.push({ x: x + q[0], y: y + q[1], delay: c.delay + c.acc[k] / V })
      }
      if (i % 3 !== 2) {
        const q = c.pts[k + 1] || c.pts[k]
        const side = rnd() < 0.5 ? -1 : 1
        const hd = Math.atan2(q[1] / QY - c.pts[k][1] / QY, q[0] - c.pts[k][0]) + side * (0.55 + rnd() * 0.4)
        const w = c.w0 * (1 - 0.75 * c.acc[k + 1 < c.pts.length ? k + 1 : k] / c.L) * 0.75
        grow(q[0], q[1] / QY, hd, (9 + rnd() * 9) * S, 2, Math.max(1.1 * S, w), c.delay + c.acc[Math.min(k + 1, c.acc.length - 1)] / V, false)
      }
    }
    // 压碎的那块：一圈不规则的深色碎岩
    const crush = []
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2
      const rr = r * (0.26 + rnd() * 0.12)
      crush.push([Math.cos(a) * rr, Math.sin(a) * rr * QY])
    }
    // 压碎那块里面的碎纹：从中心往外几道短缝
    const seams = []
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + rnd() * 0.5; seams.push([a, r * (0.2 + rnd() * 0.12)]) }
    const chips = []
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2
      const rr = r * (0.06 + rnd() * 0.2)
      chips.push([Math.cos(a) * rr, Math.sin(a) * rr * QY, (1.5 + rnd() * 1.6) * S])
    }
    // 碎石：中心几块 + 主裂缝拐点几块；跳得不高（不挡人）
    const ps = []
    for (let i = 0; i < 4; i++) rocks.push({ x: x + (rnd() - 0.5) * r * 0.4, y: y + (rnd() - 0.5) * r * 0.25, delay: rnd() * 0.03 })
    for (const q of rocks) {
      const n = 1 + Math.floor(rnd() * 2)
      for (let j = 0; j < n; j++) {
        ps.push({ x: q.x, y: q.y, gy: q.y + (rnd() - 0.3) * 3 * S, vx: (rnd() - 0.5) * 50 * S, vy: -(85 + rnd() * 60) * S, s: (1.8 + rnd() * 1.8) * S, delay: q.delay, c: ['104,88,74', '150,128,104', '78,64,54'][Math.floor(rnd() * 3)] })
      }
    }
    FX.push({ k: 'rocks', ps, t: 0, life: 0.9 })
    // 落地烟尘：贴着地面往外推的一圈，矮、淡、散得快
    const dps = []
    for (let i = 0; i < 16; i++) dps.push({ a: i / 16 * Math.PI * 2 + rnd() * 0.3, r0: r * 0.25, v: r * (0.75 + rnd() * 0.45), s: (5 + rnd() * 4) * S })
    FX.push({ k: 'qdust', x, y, ps: dps, t: 0, life: 0.55 })
    return { kind: 'crack', earth: true, x, y, r: 62 * S, t: 0, life: 2.6, tick: 0, cracks, crush, seams, chips, V, dmgR: r }
  }
  function drawEarthCrack (p) {
    // 尘土 0.55 秒散完；裂纹留到最后 0.9 秒才慢慢淡
    const a = Math.max(0, Math.min(1, (p.life - p.t) / 0.9))
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.lineCap = 'square'; ctx.lineJoin = 'miter'
    // 压碎的岩面（落地那一拍就有）
    ctx.beginPath()
    p.crush.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])))
    ctx.closePath()
    ctx.fillStyle = 'rgba(38,28,22,' + (0.7 * a).toFixed(3) + ')'; ctx.fill()
    ctx.lineWidth = 1.2 * S; ctx.strokeStyle = 'rgba(228,206,170,' + (0.35 * a).toFixed(3) + ')'
    ctx.save(); ctx.translate(0, 1.2 * S); ctx.stroke(); ctx.restore()
    ctx.fillStyle = 'rgba(20,14,10,' + (0.55 * a).toFixed(3) + ')'
    ctx.beginPath(); ctx.ellipse(0, 0, p.dmgR * 0.1, p.dmgR * 0.1 * QY, 0, 0, Math.PI * 2); ctx.fill()
    for (const q of p.seams) {
      const x0 = Math.cos(q[0]) * p.dmgR * 0.08
      const y0 = Math.sin(q[0]) * p.dmgR * 0.08 * QY
      const x1 = Math.cos(q[0] + 0.2) * q[1]
      const y1 = Math.sin(q[0] + 0.2) * q[1] * QY
      ctx.beginPath(); ctx.moveTo(x0, y0 + 1.2 * S); ctx.lineTo(x1, y1 + 1.2 * S)
      ctx.lineWidth = 0.9 * S; ctx.strokeStyle = 'rgba(232,212,178,' + (0.45 * a).toFixed(3) + ')'; ctx.stroke()
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1)
      ctx.lineWidth = 1.5 * S; ctx.strokeStyle = 'rgba(14,10,8,' + (0.85 * a).toFixed(3) + ')'; ctx.stroke()
    }
    for (const c of p.chips) {
      ctx.fillStyle = 'rgba(160,138,112,' + (0.8 * a).toFixed(3) + ')'
      ctx.fillRect(Math.round(c[0] - c[2] / 2), Math.round(c[1] - c[2] / 2), Math.ceil(c[2]), Math.ceil(c[2] * 0.7))
    }
    // 裂缝：深色内缝 + 下沿一道亮边（高低差），越往外越细
    for (const c of p.cracks) {
      const len = Math.min(c.L, Math.max(0, (p.t - c.delay) * p.V))
      if (len <= 0) continue
      for (let j = 1; j < c.pts.length; j++) {
        if (c.acc[j - 1] >= len) break
        const q0 = c.pts[j - 1]
        let q1 = c.pts[j]
        const segL = c.acc[j] - c.acc[j - 1]
        if (c.acc[j] > len) { const k = (len - c.acc[j - 1]) / segL; q1 = [q0[0] + (q1[0] - q0[0]) * k, q0[1] + (q1[1] - q0[1]) * k] }
        const w = Math.max(0.7 * S, c.w0 * Math.pow(1 - 0.85 * c.acc[j - 1] / c.L, 1.3))
        ctx.beginPath(); ctx.moveTo(q0[0], q0[1] + w * 0.6 + 0.6 * S); ctx.lineTo(q1[0], q1[1] + w * 0.6 + 0.6 * S)
        ctx.lineWidth = Math.max(0.8 * S, w * 0.4); ctx.strokeStyle = 'rgba(240,226,196,' + (0.62 * a).toFixed(3) + ')'; ctx.stroke()
        ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1])
        ctx.lineWidth = w; ctx.strokeStyle = 'rgba(24,16,12,' + (0.9 * a).toFixed(3) + ')'; ctx.stroke()
      }
    }
    ctx.restore()
  }
  function drawPatches () {
    for (const p of PATCH) {
      const fade = Math.min(1, (p.life - p.t) / 0.6, p.t / 0.15)
      if (p.earth) { drawEarthCrack(p); continue }
      if (p.kind === 'zap') {
        ellipse(p.x, p.y, p.r, p.r * 0.7, 'rgba(120,180,255,' + (0.10 * fade).toFixed(3) + ')')
        // 每 0.07 秒换一组电弧，噼啪闪
        let sd = Math.floor(total / 0.07) * 13 + p.seed
        const r = () => { sd = (sd * 9301 + 49297) % 233280; return sd / 233280 }
        ctx.save()
        ctx.lineJoin = 'round'
        for (let k = 0; k < 4; k++) {
          const a0 = r() * Math.PI * 2
          const len = (0.5 + r() * 0.5) * p.r
          ctx.beginPath()
          let x = p.x + Math.cos(a0) * p.r * 0.2 * r()
          let y = p.y + Math.sin(a0) * p.r * 0.14 * r()
          ctx.moveTo(x, y)
          for (let j = 1; j <= 4; j++) {
            x = p.x + Math.cos(a0) * len * j / 4 + (r() - 0.5) * 8 * S
            y = p.y + Math.sin(a0) * len * 0.7 * j / 4 + (r() - 0.5) * 6 * S
            ctx.lineTo(x, y)
          }
          ctx.globalAlpha = fade * (0.55 + 0.45 * r())
          ctx.lineWidth = 2.6 * S; ctx.strokeStyle = 'rgba(120,180,255,0.55)'; ctx.stroke()
          ctx.lineWidth = 1 * S; ctx.strokeStyle = '#eaf4ff'; ctx.stroke()
        }
        ctx.restore()
      } else if (p.kind === 'seat') {
        // 石蒲团：灰紫色的一圈，中间一块圆垫
        ellipse(p.x, p.y, p.r, p.r * 0.7, 'rgba(90,72,110,' + (0.35 * fade).toFixed(3) + ')', 'rgba(185,166,224,' + (0.7 * fade).toFixed(3) + ')', 1.4)
        ellipse(p.x, p.y - 2 * S, p.r * 0.6, p.r * 0.38, 'rgba(150,130,170,' + (0.6 * fade).toFixed(3) + ')', 'rgba(60,46,80,' + (0.8 * fade).toFixed(3) + ')', 1.2)
      } else if (p.kind === 'vine') {
        ellipse(p.x, p.y, p.r, p.r * 0.7, 'rgba(70,120,50,' + (0.28 * fade).toFixed(3) + ')', 'rgba(140,210,110,' + (0.6 * fade).toFixed(3) + ')', 1.2)
        ctx.save(); ctx.globalAlpha = fade; ctx.strokeStyle = '#4e8a3a'; ctx.lineWidth = 2 * S
        for (let k = 0; k < 6; k++) {
          const a = k * 1.05 + 0.3
          const x0 = p.x + Math.cos(a) * p.r * 0.7
          const y0 = p.y + Math.sin(a) * p.r * 0.45
          const sway = Math.sin(total * 3 + k) * 2 * S
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(x0 + 4 * S + sway, y0 - 8 * S, x0 + sway, y0 - 14 * S); ctx.stroke()
        }
        ctx.restore()
      } else if (p.kind === 'crack') {
        ctx.save(); ctx.globalAlpha = fade; ctx.lineCap = 'round'
        for (const c of p.cracks) {
          ctx.beginPath(); ctx.moveTo(p.x + c[0][0], p.y + c[0][1])
          for (const q of c) ctx.lineTo(p.x + q[0], p.y + q[1])
          ctx.lineWidth = 4 * S; ctx.strokeStyle = 'rgba(40,20,10,0.75)'; ctx.stroke()
          ctx.lineWidth = 1.6 * S; ctx.strokeStyle = 'rgba(255,150,70,' + (0.5 + 0.4 * Math.sin(total * 9)).toFixed(3) + ')'; ctx.stroke()
        }
        ctx.restore()
      } else if (p.kind === 'water') {
        ellipse(p.x, p.y, p.r, p.r * 0.6, 'rgba(90,150,230,' + (0.3 * fade).toFixed(3) + ')', 'rgba(190,225,255,' + (0.6 * fade).toFixed(3) + ')', 1)
        const rr = (total * 0.8) % 1
        ellipse(p.x, p.y, p.r * rr, p.r * 0.6 * rr, null, 'rgba(220,240,255,' + (0.5 * (1 - rr) * fade).toFixed(3) + ')', 1)
      }
    }
    for (const w of WAVES) {
      if (w.t < w.delay) continue
      ctx.save()
      ctx.setLineDash && ctx.setLineDash([6 * S, 5 * S])
      ellipse(w.x, w.y, w.r, w.r * 0.75, 'rgba(170,140,255,0.06)', 'rgba(200,170,255,0.75)', 3 * S)
      ctx.restore()
      ctx.save(); ctx.fillStyle = 'rgba(220,200,255,0.8)'; ctx.font = 'bold ' + Math.round(10 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
      for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + w.t; ctx.fillText('z', w.x + Math.cos(a) * w.r, w.y + Math.sin(a) * w.r * 0.75) }
      ctx.restore()
    }
  }

  // ---------- 光影 ----------
  // 一团加色的径向光：近处亮、往外渐暗（'lighter' 叠加，压在地面和人物上都像被照亮）
  function glow (x, y, r, rgb, a) {
    if (a <= 0.003 || r <= 1) return
    const g = ctx.createRadialGradient && ctx.createRadialGradient(x, y, 0, x, y, r)
    if (!g || !g.addColorStop) return
    g.addColorStop(0, 'rgba(' + rgb + ',' + a.toFixed(3) + ')')
    g.addColorStop(0.45, 'rgba(' + rgb + ',' + (a * 0.45).toFixed(3) + ')')
    g.addColorStop(1, 'rgba(' + rgb + ',0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // 场景灯：石灯、法阵，按各自节奏明暗闪动
  function drawSceneLights () {
    const L = SCENE_LIGHTS[SCENE]
    if (!L) return
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    L.forEach((l, i) => {
      const fl = 0.82 + 0.12 * Math.sin(total * (2.3 + i * 0.7) + i * 1.9) + 0.06 * Math.sin(total * 11 + i)
      glow(OX + l[0] * AS, OY + l[1] * AS, l[2] * AS, l[3], l[4] * fl)
    })
    ctx.restore()
  }
  // 动态光：火弹、冰锥、飞剑、火圈、爆炸、天雷、护体都会照亮周围
  function drawDynLights () {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const b of B) {
      if (b.fire || b.c2 === 'fire') glow(b.x, b.y, 46 * S, '255,150,60', 0.3)
      else if (b.ice || b.c2 === 'ice') glow(b.x, b.y, 36 * S, '140,220,255', 0.24)
      else if (b.flysword) glow(b.x, b.y, 40 * S, '150,215,255', 0.26)
      else if (b.wave) glow(b.x, b.y, 18 * S, '255,230,170', 0.14)
    }
    for (const f of FIRE) glow(f.x, f.y, f.r * 1.5, '255,130,50', 0.16 * (1 - f.t / f.life))
    for (const z of ZHENHUO_ZONES) glow(z.x, z.y, z.r * 1.4, z.own === 'c' ? '255,80,140' : '255,120,45', 0.22 * Math.min(1, z.t / 0.8))
    for (const p of PATCH) {
      const k = Math.min(1, (p.life - p.t) / 0.6)
      if (p.kind === 'zap') glow(p.x, p.y, p.r * 1.6, '140,190,255', (0.16 + 0.1 * Math.sin(total * 40 + p.seed)) * k)
      else if (p.kind === 'crack' && !p.earth) glow(p.x, p.y, p.r * 1.2, '255,140,70', 0.12 * k)
    }
    for (const f of FX) {
      if (f.k !== 'vfx' && f.k !== 'bolt') continue
      const p = 1 - f.t / f.life
      if (f.k === 'bolt' || f.key === 'thunder') glow(f.x, f.y - 10 * S, 90 * S, '190,215,255', 0.4 * p)
      else if (f.key === 'fire_hit') glow(f.x, f.y, 70 * S, '255,140,50', 0.42 * p)
      else if (f.key === 'ice_hit') glow(f.x, f.y, 48 * S, '160,230,255', 0.3 * p)
      else if (f.key === 'zap') glow(f.x, f.y, 70 * S, '255,240,140', 0.36 * p)
      else if (f.key === 'hit_big') glow(f.x, f.y, 40 * S, '255,220,150', 0.3 * p)
    }
    const hy = P.y - 26 * S
    if (P.guardT > 0) glow(P.x, hy, 50 * S, '255,210,110', 0.18)
    if (P.healT > 0) glow(P.x, P.y, 44 * S, '130,240,160', 0.14)
    if (P.shield > 0) glow(P.x, hy, 46 * S, '130,200,255', 0.14)
    if (P.swordsT > 0) glow(P.x, hy, 50 * S, '200,225,255', 0.12)
    if (P.fatianT > 0) glow(P.x, hy, 72 * S, '255,214,107', 0.26 + 0.08 * Math.sin(total * 8))
    if (P.danAtkT > 0) glow(P.x, hy, 54 * S, '255,110,55', 0.22 + 0.06 * Math.sin(total * 10))
    if (P.danDrT > 0) glow(P.x, hy, 54 * S, '110,200,255', 0.2 + 0.06 * Math.sin(total * 6))
    if (clone && !clone.dead) {
      if (clone.fatianT > 0) glow(clone.x, clone.y - 26 * S, 68 * S, '255,214,107', 0.22)
      if (clone.danAtkT > 0) glow(clone.x, clone.y - 26 * S, 50 * S, '255,110,55', 0.18)
      if (clone.danDrT > 0) glow(clone.x, clone.y - 26 * S, 50 * S, '110,200,255', 0.18)
    }
    if (stats.glow && P.rig) glow(P.x, P.y, 30 * S, hexRgb(stats.glow), 0.1 + 0.05 * Math.sin(total * 3))
    ctx.restore()
    // 四周压暗：中间亮、边缘暗，画面更有景深
    const vg = ctx.createRadialGradient && ctx.createRadialGradient(W / 2, H * 0.52, Math.min(W, H) * 0.32, W / 2, H * 0.52, Math.max(W, H) * 0.72)
    if (!vg || !vg.addColorStop) return
    vg.addColorStop(0, 'rgba(0,0,0,0)')
    vg.addColorStop(1, 'rgba(6,4,14,0.42)')
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, W, H)
  }
  // 镜头放大后首领 / 精英可能在屏幕外：屏幕边上画个箭头指过去
  function drawOffscreen () {
    for (const e of E) {
      if (e.dead || !(e.boss || e.elite || e.kind === 'node')) continue
      const sx = screenX(e.x)
      const sy = VIEW.sy + VIEW.ky + H * 0.55 + VIEW.z * (e.y - e.size * 0.4 - VIEW.cy - H * 0.55)
      const m = 22
      if (sx > m && sx < W - m && sy > m + 60 && sy < H - m) continue
      const cx = Math.max(m, Math.min(W - m, sx))
      const cy = Math.max(m + 60, Math.min(H - m, sy))
      const a = Math.atan2(sy - H / 2, sx - W / 2)
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(a)
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(total * 8)
      ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath()
      ctx.fillStyle = e.boss ? '#ff6b6b' : (e.kind === 'node' ? '#9fd4ff' : '#ffd66b'); ctx.fill()
      ctx.restore()
    }
  }
  // 地上的火：火圈范围里散着几簇火苗（外红内黄、各自跳动），上面飘火星；不画圈
  function drawGroundFire (f) {
    const a = Math.min(1, (f.life - f.t) / 1.5) * Math.min(1, f.t / 0.3)
    if (a <= 0) return
    const seed = (f.seed || (f.seed = 1 + Math.floor(rnd() * 9973)))
    const n = Math.max(4, Math.round(f.r / (5 * S)))
    ctx.save()
    for (let i = 0; i < n; i++) {
      // 位置：按种子撒在椭圆里（中间密、边上疏）
      const ra = ((seed * (i + 3) * 37) % 360) * Math.PI / 180
      const rr = Math.sqrt(((seed * (i + 7) * 53) % 100) / 100) * 0.85
      const x = f.x + Math.cos(ra) * f.r * rr
      const y = f.y + Math.sin(ra) * f.r * 0.62 * rr
      const ph = total * (9 + (i % 3) * 2) + i * 1.7 + seed
      const h = (7 + (i % 3) * 3) * S * (0.75 + 0.25 * Math.sin(ph)) * (1 - rr * 0.35)
      const w = h * 0.42
      const sway = Math.sin(ph * 0.7) * w * 0.35
      const tongue = (hh, ww, c) => {
        ctx.beginPath()
        ctx.moveTo(x - ww, y)
        ctx.quadraticCurveTo(x - ww * 0.9, y - hh * 0.55, x + sway, y - hh)
        ctx.quadraticCurveTo(x + ww * 0.9, y - hh * 0.55, x + ww, y)
        ctx.closePath()
        ctx.fillStyle = c
        ctx.fill()
      }
      ctx.globalAlpha = a * 0.9
      tongue(h, w, '#d9461f')
      tongue(h * 0.68, w * 0.62, '#ff9a2e')
      tongue(h * 0.36, w * 0.34, '#ffe27a')
    }
    // 火星：往上飘、渐隐
    ctx.fillStyle = '#ffcf6a'
    for (let i = 0; i < Math.ceil(n * 0.6); i++) {
      const life = ((total * 0.9 + i * 0.37 + seed * 0.01) % 1)
      const ra = ((seed * (i + 11) * 29) % 360) * Math.PI / 180
      const x = f.x + Math.cos(ra) * f.r * 0.6 + Math.sin(total * 3 + i) * 2 * S
      const y = f.y + Math.sin(ra) * f.r * 0.4 - life * 22 * S
      ctx.globalAlpha = a * (1 - life)
      ctx.fillRect(x, y, 1.6 * S, 1.6 * S)
    }
    ctx.restore()
  }
  function hexRgb (h) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(h || ''))
    return m ? parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) : '255,255,255'
  }

  // 蓄力粒子/火球/冰雾（支持背身时画在人物身后，被人物身体自然遮挡）
  function drawChargeAura (behind) {
    if (!P.chg) return
    const ch = P.chg
    const ice = ch.k === 'ice'
    const tier = ch.t >= 3 ? 3 : (ch.t >= 2 ? 2 : 1)
    const backFacing = DIR_VEC[P.dir][1] < -0.3
    // 火弹术在胸前：背身时画在人物身后（被身体挡住），正面/侧面画在身前；玄冰锥在双拳两侧始终可见
    const wantBehind = !ice && backFacing
    if (behind !== wantBehind) return
    ctx.save()
    if (ice) {
      const drawIceMist = (mx2, my2, seed) => {
        const baseR = (5.5 + ch.t * 2.2) * S
        const mistRgb = tier === 3 ? '170,242,255' : (tier === 2 ? '110,220,255' : '90,185,255')
        glow(mx2, my2, baseR * 2.2, mistRgb, tier === 3 ? 0.45 : (tier === 2 ? 0.34 : 0.24))
        ctx.globalCompositeOperation = 'lighter'
        const puffs = tier === 3 ? 6 : (tier === 2 ? 5 : 4)
        for (let k2 = 0; k2 < puffs; k2++) {
          const ang = total * (1.8 + k2 * 0.35) * (k2 % 2 ? -1 : 1) + seed + k2 * 1.3
          const distR = baseR * (0.32 + 0.24 * Math.sin(total * 3.5 + k2 + seed))
          const px2 = mx2 + Math.cos(ang) * distR
          const py2 = my2 + Math.sin(ang) * distR * 0.72
          const pr = baseR * (0.58 + 0.16 * Math.cos(total * 4 + k2 * 1.7))
          ctx.globalAlpha = tier === 3 ? 0.42 : (tier === 2 ? 0.34 : 0.26)
          ctx.fillStyle = k2 % 2 === 0 ? (tier === 3 ? '#eafaff' : '#9eeeff') : '#5fc8ff'
          ctx.beginPath(); ctx.arc(px2, py2, pr, 0, Math.PI * 2); ctx.fill()
        }
        ctx.globalAlpha = tier === 3 ? 0.85 : (tier === 2 ? 0.65 : 0.45)
        ctx.fillStyle = '#e8fbff'
        ctx.beginPath(); ctx.arc(mx2, my2, baseR * 0.36, 0, Math.PI * 2); ctx.fill()
        if (tier >= 2) {
          const flakes = tier === 3 ? 5 : 3
          for (let f2 = 0; f2 < flakes; f2++) {
            const age = (total * (1.2 + f2 * 0.22) + seed + f2 * 0.31) % 1
            const fx2 = mx2 + Math.cos(age * 5 + f2 * 2.1 + seed) * baseR * (0.8 + age * 0.9)
            const fy2 = my2 + Math.sin(age * 4 + f2 * 1.7) * baseR * 0.6 - age * baseR * 0.8
            ctx.globalAlpha = (1 - age) * 0.9
            ctx.fillStyle = '#ffffff'
            const sz2 = (tier === 3 ? 2.2 : 1.6) * S
            ctx.fillRect(fx2 - sz2 / 2, fy2 - sz2 / 2, sz2, sz2)
          }
        }
        ctx.globalCompositeOperation = 'source-over'
      }
      drawIceMist(P.x - 13 * S, P.y - 25 * S, 0.5)
      drawIceMist(P.x + 13 * S, P.y - 25 * S, 2.9)
    } else {
      const cx2 = P.x + ch.dx * 7 * S
      const cy2 = P.y - 26 * S + ch.dy * 3 * S
      const pulse = 1 + (tier === 3 ? 0.1 : 0.06) * Math.sin(total * (14 + tier * 5))
      const ballR = (4.5 + ch.t * 2.6) * S * pulse
      const outerRgb = tier === 3 ? '255,60,25' : (tier === 2 ? '255,155,35' : '255,120,45')
      const rimCol = tier === 3 ? '#ff3d1f' : (tier === 2 ? '#ff8c1a' : '#ff7b29')
      const midCol = tier === 3 ? '#ff9d2e' : (tier === 2 ? '#ffc44d' : '#ffad54')
      const coreCol = tier === 3 ? '#ffffff' : (tier === 2 ? '#fff4c2' : '#ffe3a3')
      glow(cx2, cy2, ballR * (tier === 3 ? 2.8 : (tier === 2 ? 2.2 : 1.7)), outerRgb, tier === 3 ? 0.6 : (tier === 2 ? 0.42 : 0.28))
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = 0.88
      ctx.fillStyle = rimCol
      ctx.beginPath(); ctx.arc(cx2, cy2, ballR, 0, Math.PI * 2); ctx.fill()
      const buds = tier === 3 ? 6 : 4
      for (let b2 = 0; b2 < buds; b2++) {
        const ba = total * (5 + tier * 2) + b2 * Math.PI * 2 / buds
        const br = ballR * (0.34 + 0.1 * Math.sin(total * 18 + b2 * 2))
        ctx.globalAlpha = 0.72
        ctx.fillStyle = midCol
        ctx.beginPath()
        ctx.arc(cx2 + Math.cos(ba) * ballR * 0.72, cy2 + Math.sin(ba) * ballR * 0.72, br, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 0.92
      ctx.fillStyle = midCol
      ctx.beginPath(); ctx.arc(cx2, cy2, ballR * 0.76, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = 0.98
      ctx.fillStyle = coreCol
      ctx.beginPath(); ctx.arc(cx2, cy2, ballR * (tier === 3 ? 0.5 : 0.42), 0, Math.PI * 2); ctx.fill()
      if (tier >= 2) {
        const sparks = tier === 3 ? 7 : 4
        for (let sp = 0; sp < sparks; sp++) {
          const age = (total * (1.7 + sp * 0.23) + sp * 0.41) % 1
          const sa = sp * 1.9 + age * 2.5
          const sd = ballR * (1.05 + age * (tier === 3 ? 1.5 : 1.0))
          ctx.globalAlpha = (1 - age) * 0.92
          ctx.fillStyle = sp % 2 === 0 ? coreCol : rimCol
          const sz2 = (tier === 3 ? 2.4 : 1.8) * S * (1 - age * 0.5)
          ctx.fillRect(cx2 + Math.cos(sa) * sd - sz2 / 2, cy2 + Math.sin(sa) * sd - sz2 / 2, sz2, sz2)
        }
      }
      ctx.globalCompositeOperation = 'source-over'
    }
    ctx.restore()
  }

  function drawPlayer () {
    const w = 36 * S
    const h = 54 * S
    const bob = Math.sin(total * 4) * 1.2 * S
    // 影子：纸娃娃用剪影（跟着姿势走），老立绘用椭圆
    if (P.rig) P.rig.drawShadow(ctx, P.x, P.y + 2 * S, rigK(RIGS.player))
    else ellipse(P.x, P.y + 2 * S, 14 * S, 4.5 * S, 'rgba(0,0,0,0.35)')
    // 法宝灵光：穿了玄品以上法宝，脚下一圈对应品质颜色的光
    // 护体光环画在身后：金刚（金光）、回春（绿环）、玄水罩（水泡）
    if (P.shield > 0 && !drawFx('shield', P.x, P.y + 2 * S, total, { alpha: 0.85 })) ellipse(P.x, P.y - h * 0.45, w * 0.95, h * 0.7, 'rgba(126,200,255,0.14)', 'rgba(126,200,255,0.8)', 1.5)
    if (P.guardT > 0 && !drawFx('guard', P.x, P.y + 2 * S, total, { scale: 0.85 })) ellipse(P.x, P.y - h * 0.45, w * 0.85, h * 0.62, 'rgba(255,214,107,0.16)', 'rgba(255,214,107,0.85)', 2)
    if (P.healT > 0) healGlow(P.x, P.y, h)
    if (P.swordsT > 0) {
      for (let i = 0; i < 3; i++) {
        const a = total * 3 + i * Math.PI * 2 / 3
        const sx = P.x + Math.cos(a) * 30 * S
        const sy = P.y - h * 0.5 + Math.sin(a) * 16 * S
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(a + Math.PI / 2)
        ctx.fillStyle = '#e8eef8'; ctx.fillRect(-1.5 * S, -9 * S, 3 * S, 14 * S)
        ctx.fillStyle = '#ffd66b'; ctx.fillRect(-4 * S, 4 * S, 8 * S, 2 * S)
        ctx.restore()
      }
    }
    if (P.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(P.x, P.y - h * (0.08 + i * 0.12), w * 0.45, h * 0.06, 0, 0, Math.PI * 2); ctx.stroke() } ctx.restore() }
    if (P.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', P.x, P.y - h - 4 * S); ctx.restore() }
    if (P.drowsyT > 0) { ctx.save(); ctx.fillStyle = '#c9b8ff'; ctx.font = 'bold ' + Math.round(11 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('z Z', P.x + 10 * S, P.y - h - 4 * S - (total * 8 % 6) * S); ctx.restore() }
    if (P.frozenT > 0) ellipse(P.x, P.y - h * 0.45, w * 0.7, h * 0.55, 'rgba(170,230,255,0.45)', 'rgba(220,245,255,0.9)', 2)
    else if (P.slowT > 0) ellipse(P.x, P.y + 1 * S, 13 * S, 4 * S, null, 'rgba(126,200,255,0.8)', 1.5)
    const blink = P.invul > 0 && !P.dash && Math.floor(total * 20) % 2 === 0
    drawChargeAura(true)
    if (P.rig) {
      // 纸娃娃：受击时闪一下白（不再整个人隐身闪烁）
      // 被击退时以脚底为轴往后仰，先快后慢回正（去掉压扁缩放，由 PixelLab charge 序列帧表现蓄力姿势）
      const L = P.lean
      const lean = L ? L.dir * L.amp * Math.sin(Math.min(1, L.t / L.dur) * Math.PI) * Math.pow(1 - Math.min(1, L.t / L.dur), 0.5) : 0
      if (lean) { ctx.save(); ctx.translate(P.x, P.y + 2 * S); ctx.rotate(lean); ctx.translate(-P.x, -(P.y + 2 * S)) }
      P.rig.draw(ctx, P.x, P.y + 2 * S, rigK(RIGS.player), { white: P.hurtFlash > 0.12 ? 0.6 : (blink ? 0.25 : 0), noWeapon: flyNow(), weaponShadow: swordShadow(P.act && P.act.light), weaponLight: P.act && P.act.light && !swordShadow(P.act.light) ? P.act.light : null })
      if (lean) ctx.restore()
    } else if (!blink && !drawImg(IMG.player, P.x - w / 2, P.y - h + bob, w, h, P.face < 0)) {
      ellipse(P.x, P.y - h * 0.5, w * 0.35, h * 0.45, '#d9c7a3', '#2a1c08', 2)
    }
    drawChargeAura(false)
  }
  function drawNode (e) {
    // 阵眼：发光的符文石柱
    const glow = 0.5 + 0.4 * Math.sin(total * 5 + e.x)
    ellipse(e.x, e.y + 2 * S, 12 * S, 4 * S, 'rgba(0,0,0,0.35)')
    ellipse(e.x, e.y - 18 * S, 16 * S, 22 * S, 'rgba(126,200,255,' + (0.18 * glow).toFixed(3) + ')')
    ctx.fillStyle = '#4a5a72'; ctx.fillRect(e.x - 7 * S, e.y - 34 * S, 14 * S, 34 * S)
    ctx.fillStyle = 'rgba(160,230,255,' + (0.6 + 0.4 * glow).toFixed(3) + ')'; ctx.fillRect(e.x - 2 * S, e.y - 30 * S, 4 * S, 24 * S)
    const w = 24 * S
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(e.x - w / 2, e.y - 40 * S, w, 3 * S)
    ctx.fillStyle = '#9fd4ff'; ctx.fillRect(e.x - w / 2, e.y - 40 * S, w * e.hp / e.maxHp, 3 * S)
  }
  // 回春术：身体范围里随机冒一个绿光点往上飘；身上一层淡淡的绿光
  function healMote (x, y, h) {
    FX.push({ k: 'mote', x: x + (rnd() - 0.5) * 22 * S, y: y - rnd() * h * 0.85, vy: (26 + rnd() * 26) * S, s: (1.6 + rnd() * 1.6) * S, ph: rnd() * 6, t: 0, life: 0.8 + rnd() * 0.5 })
  }
  function healGlow (x, y, h) {
    const a = 0.16 + 0.06 * Math.sin(total * 5)
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createRadialGradient(x, y - h * 0.45, 0, x, y - h * 0.45, h * 0.6)
    g.addColorStop(0, 'rgba(110,255,140,' + a.toFixed(3) + ')')
    g.addColorStop(1, 'rgba(110,255,140,0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.ellipse(x, y - h * 0.45, h * 0.42, h * 0.62, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
  // 首领护体盾：地上一圈转动的符文阵（身后），身前一个半透明的六边形光罩，被打中时泛起涟漪
  function wardColor () { return P0.boss === 'zhuwang' ? '255,186,90' : '150,210,255' }
  function drawWardBase (e, sz) {
    const c = wardColor()
    const rx = sz * 0.72
    const ry = sz * 0.24
    ctx.save()
    ellipse(e.x, e.y + 2 * S, rx, ry, 'rgba(' + c + ',0.10)', 'rgba(' + c + ',0.75)', 2)
    ellipse(e.x, e.y + 2 * S, rx * 0.8, ry * 0.8, null, 'rgba(' + c + ',0.45)', 1.2)
    // 符文：一圈小方块绕着转
    ctx.fillStyle = 'rgba(' + c + ',0.9)'
    for (let i = 0; i < 12; i++) {
      const a = total * 0.8 + i * Math.PI / 6
      const x = e.x + Math.cos(a) * rx * 0.9
      const y = e.y + 2 * S + Math.sin(a) * ry * 0.9
      ctx.fillRect(x - 1.5 * S, y - 1.5 * S, 3 * S, 3 * S)
    }
    ctx.restore()
  }
  function drawWardDome (e, sz) {
    const c = wardColor()
    const cx = e.x
    const cy = e.y - sz * 0.42
    const rx = sz * 0.66
    const ry = sz * 0.66
    const hit = Math.max(0, e.wardHit || 0) / 0.3
    const pulse = 0.5 + 0.5 * Math.sin(total * 3)
    ctx.save()
    // 罩子本体：中间透明、边缘发亮
    const g = ctx.createRadialGradient(cx, cy, rx * 0.2, cx, cy, rx)
    g.addColorStop(0, 'rgba(' + c + ',0)')
    g.addColorStop(0.75, 'rgba(' + c + ',' + (0.08 + 0.05 * pulse + 0.2 * hit).toFixed(3) + ')')
    g.addColorStop(1, 'rgba(' + c + ',' + (0.35 + 0.15 * pulse + 0.4 * hit).toFixed(3) + ')')
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    ctx.fillStyle = g; ctx.fill()
    // 六边形网格：裁在罩子里，一道亮光从上往下扫过
    ctx.clip()
    const hs = 8 * S
    const sweep = cy - ry + ((total * 0.6) % 1) * ry * 2.4
    ctx.lineWidth = 1 * S
    for (let row = -6; row <= 6; row++) {
      for (let col = -6; col <= 6; col++) {
        const hx = cx + col * hs * 1.5
        const hy = cy + row * hs * 1.732 + (col % 2 ? hs * 0.866 : 0)
        const near = Math.max(0, 1 - Math.abs(hy - sweep) / (hs * 3))
        const a = 0.12 + 0.45 * near + 0.4 * hit
        ctx.strokeStyle = 'rgba(' + c + ',' + a.toFixed(3) + ')'
        ctx.beginPath()
        for (let k = 0; k < 6; k++) {
          const t = k * Math.PI / 3
          const x = hx + Math.cos(t) * hs * 0.92
          const y = hy + Math.sin(t) * hs * 0.92
          if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
        }
        ctx.closePath(); ctx.stroke()
      }
    }
    ctx.restore()
    // 外沿和左上的高光
    ellipse(cx, cy, rx, ry, null, 'rgba(' + c + ',' + (0.7 + 0.3 * pulse).toFixed(3) + ')', 2.2 + hit * 2)
    ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.82, ry * 0.82, 0, Math.PI * 1.1, Math.PI * 1.45)
    ctx.lineWidth = 2.5 * S; ctx.strokeStyle = 'rgba(255,255,240,0.55)'; ctx.stroke(); ctx.restore()
  }
  // 精英蓄力：身上一圈越来越亮的妖气；大招（妖气爆）还有一圈往外涨的气浪边，示意范围；越接近出手抖得越厉害
  function drawEliteWind (e, sz) {
    const ai = e.ai
    const p = Math.min(1, ai.t / ai.dur)
    const c = ai.sk.color
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createRadialGradient(e.x, e.y - sz * 0.45, 0, e.x, e.y - sz * 0.45, sz * (0.5 + 0.3 * p))
    g.addColorStop(0, 'rgba(' + c + ',' + (0.15 + 0.4 * p).toFixed(3) + ')')
    g.addColorStop(1, 'rgba(' + c + ',0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.ellipse(e.x, e.y - sz * 0.45, sz * (0.5 + 0.3 * p), sz * (0.55 + 0.3 * p), 0, 0, Math.PI * 2); ctx.fill()
    // 往身上聚的光点
    for (let i = 0; i < 6; i++) {
      const a = i * 1.047 + total * 2
      const r = sz * (0.9 - 0.6 * ((total * 1.5 + i * 0.17) % 1))
      ctx.fillStyle = 'rgba(' + c + ',0.9)'
      ctx.fillRect(e.x + Math.cos(a) * r - 1.5 * S, e.y - sz * 0.45 + Math.sin(a) * r * 0.8 - 1.5 * S, 3 * S, 3 * S)
    }
    ctx.restore()
    if (ai.sk.key === 'blast') {
      const R = ai.sk.r * S
      ctx.save(); ctx.setLineDash && ctx.setLineDash([4 * S, 5 * S]); ctx.lineDashOffset = -total * 30
      ellipse(e.x, e.y, R * (0.35 + 0.65 * p), R * 0.7 * (0.35 + 0.65 * p), null, 'rgba(' + c + ',' + (0.35 + 0.5 * p).toFixed(3) + ')', 2)
      ctx.restore()
    }
  }
  // 木人桩：代码画的像素风木桩（底座、桩身、三根桩手一根桩脚、草绳、一张红符），以底座为轴晃
  function drawDummy (e) {
    const u = e.size / 48
    const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x * u, y * u, w * u, h * u) }
    const W0 = e.wobT > 0 ? e.wobDir * 0.16 * Math.sin((0.5 - e.wobT) * 26) * (e.wobT / 0.5) : 0
    const lean = (e.lean || 0) * 1.4
    ctx.save()
    ctx.translate(e.x, e.y)
    ctx.globalAlpha = e.flash > 0 ? 0.85 : 1
    // 底座：一块圆石墩（不跟着晃）
    R(-11, -5, 22, 5, '#2a2622'); R(-10, -6, 20, 5, '#6d665c'); R(-10, -6, 20, 1, '#8e877b'); R(-8, -2, 3, 1, '#4f4943'); R(4, -3, 4, 1, '#4f4943')
    ctx.rotate(W0 + lean)
    const OL = '#2b1a0e'
    const WD = '#9a6a3a'
    const DK = '#6e4522'
    const LT = '#c48d55'
    // 桩手、桩脚（先画，桩身压在上面）
    const peg = (x, y, w, dir) => { R(x, y - 1, w, 4, OL); R(x + (dir > 0 ? 0 : 1), y, w - 1, 2, WD); R(x + (dir > 0 ? 0 : 1), y, w - 1, 1, LT) }
    peg(-16, -36, 12, -1); peg(4, -36, 12, 1); peg(4, -25, 10, 1); peg(-13, -13, 9, -1)
    // 桩身
    R(-6, -46, 12, 41, OL)
    R(-5, -45, 10, 40, WD)
    R(-5, -45, 3, 40, LT)
    R(3, -45, 2, 40, DK)
    R(-1, -40, 1, 6, DK); R(1, -18, 1, 7, DK); R(-2, -10, 1, 4, DK)
    // 顶：削圆的桩头
    R(-4, -48, 8, 2, OL); R(-3, -47, 6, 1, LT)
    // 草绳两道
    for (const y of [-31, -29]) { R(-6, y, 12, 1, '#7d6a2e'); R(-5, y, 10, 1, '#d8c27a') }
    R(4, -31, 3, 4, '#d8c27a'); R(6, -28, 1, 3, '#b39b4c')
    // 红符：贴在桩身正面，挨打时抖一下
    const fl = e.flash > 0 ? 0.6 : 0
    R(-3, -25, 6, 10, '#7a1c16'); R(-3, -25, 6, 9, '#d9473a')
    R(-2, -23 + fl, 4, 1, '#ffd25e'); R(-1, -21 + fl, 2, 4, '#ffd25e'); R(-2, -18 + fl, 4, 1, '#ffd25e')
    // 挨打：白一下
    if (e.flash > 0) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(0.5, e.flash * 4); R(-6, -48, 12, 43, '#ffffff') }
    ctx.restore()
  }
  function drawEnemy (e) {
    const sz = e.size
    const bob = Math.sin(e.bob * 2.4) * 2 * S
    const M0 = (e.kind === 'node' || e.kind === 'clone') ? null : monOf(e)
    const air = Math.min(1, (e.hop || 0) / (140 * S))
    if (!(M0 && M0.sil) || air > 0) ellipse(e.x, e.y + 2 * S, sz * 0.32 * (1 - air * 0.45), sz * 0.1 * (1 - air * 0.45), 'rgba(0,0,0,' + (0.35 + air * 0.15).toFixed(3) + ')')
    if (e.kind === 'node') { drawNode(e); return }
    if (e.kind === 'clone') { drawClone(e); return }
    const img = e.boss ? IMG.boss : (IMG['m_' + e.kind] || IMG.minion)
    const flip = e.spray ? e.spray.flip : P.x < e.x   // 冰雾喷着时不转身（嘴不跳）
    if (e.boss && e.lunge && e.lunge.t < e.lunge.wind && ZW && e.quad) {
      // 蛮牛冲蓄力：四蹄依次跺地扬土、鼻孔喷气都在 zwQuadUpdate 里出，这里不画线
    } else if (e.boss && e.lunge && e.lunge.t < e.lunge.wind && P0.boss === 'zhuwang') {
      // 蛮牛冲蓄力：后蹄刨地扬起尘土，鼻孔喷气（不画线，看它朝哪边刨）
      if (rnd() < 0.5) {
        const back = P.x < e.x ? 1 : -1
        FX.push({ k: 'dust', x: e.x + back * sz * 0.25, y: e.y, vx: back * (30 + rnd() * 40) * S, vy: -(20 + rnd() * 30) * S, t: 0, life: 0.5, r: (3 + rnd() * 3) * S })
      }
    } else if (e.boss && e.lunge && e.lunge.t < e.lunge.wind) {
      // 扑咬蓄力：一条红线指向你
      ctx.save(); ctx.strokeStyle = 'rgba(255,80,80,0.7)'; ctx.lineWidth = 3; ctx.setLineDash([6, 5])
      ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.lunge.x, e.lunge.y); ctx.stroke(); ctx.restore()
    }
    // 首领普攻起手：近战是地上一片红色扇面（越来越实），远程是一条瞄准线
    const K = e.boss && BOSS_KIT[P0.boss]
    if (K && e.ai && e.ai.mode === 'wind') {
      const p = Math.min(1, e.ai.t / K.basic.wind)
      const ang = Math.atan2(e.ai.aim.y - e.y, e.ai.aim.x - e.x)
      ctx.save()
      if (K.basic.type === 'melee' && ZW) {
        // 獠牙挑：只在地上描一道淡色弧边（够得着的边界）和两头的短边线，不铺红扇面，免得盖住猪王的动作
        const R = (K.basic.reach + 6) * S
        const a1 = ang - K.basic.arc
        const a2 = ang + K.basic.arc
        ctx.translate(e.x, e.y); ctx.scale(1, 0.85)
        ctx.lineCap = 'round'
        ctx.strokeStyle = 'rgba(255,238,210,' + (0.22 + 0.4 * p).toFixed(3) + ')'
        ctx.lineWidth = 2 * S
        ctx.beginPath(); ctx.arc(0, 0, R, a1, a2); ctx.stroke()
        ctx.lineWidth = 1.4 * S
        ctx.beginPath()
        ctx.moveTo(Math.cos(a1) * R * 0.78, Math.sin(a1) * R * 0.78); ctx.lineTo(Math.cos(a1) * R, Math.sin(a1) * R)
        ctx.moveTo(Math.cos(a2) * R * 0.78, Math.sin(a2) * R * 0.78); ctx.lineTo(Math.cos(a2) * R, Math.sin(a2) * R)
        ctx.stroke()
      } else if (K.basic.type === 'melee') {
        ctx.translate(e.x, e.y); ctx.scale(1, 0.85)
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, (K.basic.reach + 6) * S, ang - K.basic.arc, ang + K.basic.arc); ctx.closePath()
        ctx.fillStyle = 'rgba(255,70,60,' + (0.08 + 0.22 * p).toFixed(3) + ')'; ctx.fill()
        ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,90,80,0.8)'; ctx.stroke()
      } else {
        ctx.strokeStyle = 'rgba(255,120,120,' + (0.3 + 0.5 * p).toFixed(3) + ')'; ctx.lineWidth = 2; ctx.setLineDash && ctx.setLineDash([5, 4])
        ctx.beginPath(); ctx.moveTo(e.x, e.y - e.size * 0.35); ctx.lineTo(e.ai.aim.x, e.ai.aim.y - 18 * S); ctx.stroke()
      }
      ctx.restore()
    }
    // 吞天口吸人：嘴边一圈水涡
    if (K && e.ai && e.ai.mode === 'act' && e.ai.sk && e.ai.sk.key === 'devour' && e.ai.pullT > 0) {
      ellipse(e.x, e.y, 70 * S, 52 * S, 'rgba(90,150,230,0.10)', 'rgba(150,200,255,0.7)', 2)
    }
    // 吟唱时脚下一圈本属性颜色的法阵
    if (K && e.ai && e.ai.mode === 'cast' && !(e.ai.sk && e.ai.sk.silent)) {
      const c = ELEM_COLOR[e.elem] || '#c9b8ff'
      ctx.save(); ctx.globalAlpha = 0.6 + 0.3 * Math.sin(total * 12)
      ellipse(e.x, e.y + 2 * S, e.r * 2.2, e.r * 0.8, null, c, 2.5)
      ctx.restore()
    }
    if (e.elite) ellipse(e.x, e.y - sz * 0.45, sz * 0.55, sz * 0.55, e.affix === 'frenzy' ? 'rgba(255,90,90,0.18)' : e.affix === 'elem' ? 'rgba(255,214,107,0.16)' : 'rgba(200,160,255,0.14)')
    if (e.eshield > 0) ellipse(e.x, e.y - sz * 0.45, sz * 0.5, sz * 0.55, null, 'rgba(126,200,255,0.85)', 2)
    if (e.shielded) drawWardBase(e, sz)
    if (e.boss && e.charge) ellipse(e.x, e.y - sz * 0.45, sz * 0.62, sz * 0.55, 'rgba(170,140,255,' + (0.25 + 0.2 * Math.sin(total * 30)).toFixed(3) + ')')
    const M = monOf(e)
    if (e.kind === 'dummy') drawDummy(e)
    else if (M) {
      // 序列帧：出招 / 受击播完回到待机（待机按各自的时间错开，不会整齐划一）
      let an = 'idle'
      let t = total + (e.bob0 || (e.bob0 = rnd() * 3))
      // 吟唱 / 拉开距离时用施法动作，走动时用行走动作（素材没有就退回待机）
      const casting = e.ai && (e.ai.mode === 'cast' || (e.ai.mode === 'act' && e.ai.sk && e.ai.sk.key === 'devour'))
      if (casting && M.anims.cast) an = 'cast'
      else if (e.moving && M.anims.walk) an = 'walk'
      if (e.ma) {
        const A0 = M.anims[e.ma.name]
        if (A0 && e.ma.t < A0.n * A0.ms / 1000) { an = e.ma.name; t = e.ma.t } else e.ma = null
      }
      let A = M.anims[an] || M.anims.idle
      let f = Math.floor(t * 1000 / A.ms)
      f = A.loop ? f % A.n : Math.min(A.n - 1, f)
      // 猪王的专属动作（獠牙挑、四蹄蓄力 / 狂奔）：换图、换帧、加位移和缩放
      const zp = ZW && e.boss && !e.ghost ? zwPose(e) : null
      let SM = M
      let fl = flip
      if (zp) { SM = zp.sheet; A = SM.anims[zp.an]; f = zp.f; fl = zp.flip }
      const dw = sz * SM.w / SM.h
      // 走路：代码叠一层上下颠和左右晃（单方向的怪物图原地走动幅度小，这样步子看得出来）
      const walking = e.moving && !e.ma && an !== 'cast' && !zp
      const wb = walking ? -Math.abs(Math.sin((total + (e.bob0 || 0)) * 9)) * 3 * S : 0
      const wt = walking ? Math.sin((total + (e.bob0 || 0)) * 9) * 0.05 : 0
      const paint = alpha => {
        ctx.save(); ctx.globalAlpha = alpha * (e.ghost ? e.fade : 1)
        ctx.translate(e.x + (e.jx || 0) + (zp ? zp.dx : 0), e.y - (e.hop || 0) + wb + (zp ? zp.dy : 0)); if (e.lean) ctx.rotate(e.lean); if (fl) ctx.scale(-1, 1)
        if (zp && zp.rot) ctx.rotate(zp.rot)
        if (wt) ctx.rotate(wt)
        if (e.spin) { ctx.translate(0, -sz * 0.5); ctx.rotate(-e.spin); ctx.translate(0, sz * 0.5) }
        if (e.squash) ctx.scale(1 + 0.18 * e.squash, 1 - 0.22 * e.squash)
        const sq = sqScale(e)
        if (sq) ctx.scale(sq[0], sq[1])
        if (zp) ctx.scale(zp.sx, zp.sy)
        try { ctx.drawImage(SM.img, f * SM.w, A.row * SM.h, SM.w, SM.h, -dw / 2, -sz, dw, sz) } catch (er) {}
        ctx.restore()
      }
      if (SM.sil) {
        // 剪影影子：脚底为轴压扁、往右上斜，和人物的影子同一个光向
        ctx.save(); ctx.globalAlpha = 0.32 * (e.ghost ? e.fade : 1)
        ctx.translate(e.x + (zp ? zp.dx : 0), e.y + (zp ? zp.dy : 0)); if (fl) ctx.scale(-1, 1)
        ctx.transform(1, 0, -0.55 * (fl ? -1 : 1), 0.32, 0, 0)
        try { ctx.drawImage(SM.sil, f * SM.w, A.row * SM.h, SM.w, SM.h, -dw / 2, -sz, dw, sz) } catch (er) {}
        ctx.restore()
      }
      paint(e.flash > 0 && !(e.white > 0) ? 0.7 : 1)
      if (e.white > 0) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; paint(Math.min(1, e.white * 7)); ctx.restore() }
    } else {
      const sq = sqScale(e)
      ctx.save()
      if (e.lean) { ctx.translate(e.x, e.y - (e.hop || 0)); ctx.rotate(e.lean); ctx.translate(-e.x, -e.y + (e.hop || 0)) }
      if (sq) { ctx.translate(e.x, e.y); ctx.scale(sq[0], sq[1]); ctx.translate(-e.x, -e.y) }
      if (!drawImg(img, e.x - sz / 2, e.y - sz + bob - (e.hop || 0), sz, sz, flip, (e.flash > 0 && !(e.white > 0) ? 0.55 : 1) * (e.ghost ? e.fade : 1))) {
        ellipse(e.x, e.y - sz * 0.5, sz * 0.4, sz * 0.45, e.boss ? '#6b5a8a' : '#5a5070', '#1a1424', 2)
      } else if (e.white > 0) {
        // 拳头打中：闪白
        ctx.globalCompositeOperation = 'lighter'
        drawImg(img, e.x - sz / 2, e.y - sz + bob, sz, sz, flip, Math.min(1, e.white * 7))
      }
      ctx.restore()
    }
    if (e.shielded) drawWardDome(e, sz)
    if (e.elite && e.ai && e.ai.mode === 'wind') drawEliteWind(e, sz)
    if (e.slowT > 0) ellipse(e.x, e.y - sz * 0.45, sz * 0.42, sz * 0.48, 'rgba(126,200,255,0.18)')
    if (e.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(e.x, e.y - sz * (0.1 + i * 0.12), sz * 0.3, sz * 0.08, 0, 0, Math.PI * 2); ctx.stroke() } ctx.restore() }
    if (e.frozenT > 0) drawIce(e, sz)
    else if (e.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', e.x, e.y - sz - 2 * S); ctx.restore() }
    if (e.elite) { ctx.save(); ctx.font = 'bold ' + Math.round(11 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd66b'; ctx.fillText(e.affixName || '精英', e.x, e.y - sz - 9 * S); ctx.restore() }
    if (!e.boss && !e.ghost && e.kind !== 'dummy') {
      const w = (e.elite ? 32 : 24) * S
      const h = (e.elite ? 4 : 3) * S
      const bx = e.x - w / 2 + (e.hpHitT > 0 ? (rnd() - 0.5) * 2.2 * S : 0)
      const by = e.y - sz - 5 * S
      ctx.fillStyle = 'rgba(0,0,0,0.62)'; ctx.fillRect(bx - 1, by - 1, w + 2, h + 2)
      const trailR = Math.max(0, Math.min(1, (e.hpTrail === undefined ? e.hp : e.hpTrail) / e.maxHp))
      const hpR = Math.max(0, Math.min(1, e.hp / e.maxHp))
      if (trailR > hpR) { ctx.fillStyle = '#ffe29a'; ctx.fillRect(bx, by, w * trailR, h) }
      ctx.fillStyle = e.hpHitT > 0.08 ? '#ffffff' : (e.elite ? '#f2a65a' : '#c9b8ff')
      ctx.fillRect(bx, by, w * hpR, h)
      if (e.elite) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)'
        for (let t = 1; t <= 3; t++) ctx.fillRect(bx + w * t / 4, by, 1, h)
      }
    }
    // 首领出招：头顶喊出招式名（本属性颜色）
    if (e.shout) {
      const a = Math.min(1, (1.6 - e.shout.t) / 0.4)
      const sc = 1 + Math.max(0, 0.25 - e.shout.t) * 2
      ctx.save(); ctx.globalAlpha = Math.max(0, a)
      ctx.font = 'bold ' + Math.round(15 * Math.min(1.3, S) * sc) + 'px sans-serif'; ctx.textAlign = 'center'
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(e.shout.s, e.x, e.y - sz - 20 * S - (e.hop || 0))
      ctx.fillStyle = ELEM_COLOR[e.elem] || '#ffe08a'; ctx.fillText(e.shout.s, e.x, e.y - sz - 20 * S - (e.hop || 0))
      ctx.restore()
    }
    if (e.boss && e.stacks > 0) {
      ctx.save(); ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
      ctx.fillStyle = '#c9b8ff'; ctx.fillText('懒惰 ×' + e.stacks, e.x, e.y - sz - 6 * S); ctx.restore()
    }
  }

  // ---------- HUD（推给页面 WXML） ----------
  function pushHud (force) {
    if (!opt.onHud) return
    const cds = {}
    for (const k of spells) cds[k] = k === 'dash' ? (P.dashChg > 0 ? 0 : Math.ceil(CD.dash * 10) / 10) : Math.ceil(CD[k] * 10) / 10
    let waveText = ''
    if (phase === 'wave') waveText = '第 ' + wave + ' / 3 波 · ' + Math.max(0, Math.ceil(WAVE_SEC - phaseT)) + ' 秒'
    else if (phase === 'break') waveText = '天雷暂歇'
    else if (phase === 'boss') waveText = '心魔战'
    else if (phase === 'intro') waveText = '准备'
    if (DUMMY) waveText = '木人桩 · ' + DUMMY_N + ' 个'
    if (DUEL) waveText = phase === 'duel' ? '斗法 · 剩 ' + Math.max(0, Math.ceil(DUEL_T - phaseT)) + ' 秒' : (phase === 'intro' ? '准备' : '')
    if (MJ) {
      const left = E.filter(e => !e.dead && !e.boss && e.kind !== 'node').length + queue.reduce((a, b) => a + b, 0)
      if (phase === 'fight') waveText = '第 ' + floor + ' / 5 层 · ' + (floorType === 'elite' ? '精英' : '剩 ' + left + ' 只')
      else if (phase === 'trial') waveText = '心魔考验 · ' + Math.max(0, Math.ceil(trialT)) + ' 秒 · 剩 ' + left + ' 只'
      else if (phase === 'boss') waveText = '第 5 / 5 层 · 首领' + (boss && boss.shielded ? ' · 护体中：击碎阵眼' : '')
    }
    try {
      const hpPct = Math.max(0, Math.min(100, Math.round(P.hp * 100 / P.maxHp)))
      const hpTrailPct = Math.max(hpPct, Math.min(100, Math.round((P.hpTrail || P.hp) * 100 / P.maxHp)))
      const shieldPct = P.shield > 0 ? Math.min(100, Math.round(P.shield * 100 / P.maxHp)) : 0
      const bossPct = boss ? Math.max(0, Math.min(100, Math.round(boss.hp * 100 / boss.maxHp))) : 0
      const bossTrailPct = boss ? Math.max(bossPct, Math.min(100, Math.round((boss.hpTrail === undefined ? boss.hp : boss.hpTrail) * 100 / boss.maxHp))) : 0
      opt.onHud({
        hp: Math.ceil(P.hp), maxHp: P.maxHp, hpPct, hpTrailPct, shieldPct,
        hpHit: P.hpHitT > 0 ? (P.hpHitHeavy ? 2 : 1) : 0,
        hpLow: P.hp > 0 && P.hp / P.maxHp <= 0.28,
        dashChg: P.dashChg,
        phase, wave, waveText,
        boss: boss ? { name: P0.bossName, pct: bossPct, trailPct: bossTrailPct, hit: boss.hpHitT > 0, phase2: !!boss.phase2, stacks: boss.stacks || 0 } : null,
        cds, spells,
        banner: banner && banner.life > 0 ? { t1: banner.t1, t2: banner.t2 } : null,
        guard: P.guardT > 0, heal: P.healT > 0, shield: P.shield > 0, swords: P.swordsT > 0,
        fatian: P.fatianT > 0, danAtk: P.danAtkT > 0, danDr: P.danDrT > 0,
        bossElem: ENEMY_ELEM,
        floor, loot, doubled, chest, shielded: !!(boss && boss.shielded),
        rooted: P.rootT > 0, stunned: P.stunT > 0, myElem: P.elem, oppElem: clone ? clone.elem : '',
        dummy: DUMMY ? dummyView() : null,
        jy: JIAN_ON ? P.jy : -1, zhenLeft: ZHEN_MAX ? ZHEN_MAX - ZH.filter(z => z.own === 'p').length : -1,
        danLeft: DAN_MAX ? P.danLeft : -1,
        fuLeft: FU_MAX ? P.fuLeft : -1,
        danBuff: P.danAtkT > 0 || P.danDrT > 0
      }, !!force)
    } catch (e) {}
  }

  // ---------- 主循环 ----------
  function frame (ts) {
    if (!running) return
    const dt0 = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016
    lastTs = ts
    if (slowMo > 0) { slowMo -= dt0; if (slowMo <= 0) slowK = 1 }
    if (buzzT > 0) buzzT -= dt0
    { const k = Math.exp(-dt0 * 14); camKick.zoom *= k; camKick.kx *= k; camKick.ky *= k }
    const dt = dt0 * speedMul * (slowMo > 0 ? slowK : 1)
    try {
      update(dt)
      render()
    } catch (e) {
      try { console.error('arena frame', e) } catch (_) {}
    }
    hudT -= dt0
    if (hudT <= 0) { hudT = 0.12; pushHud(false) }
    raf = cv.requestAnimationFrame(frame)
  }

  return {
    start () { running = true; lastTs = 0; raf = cv.requestAnimationFrame(frame) },
    pause () { running = false },
    resume () { if (!running && !ended) { running = true; lastTs = 0; raf = cv.requestAnimationFrame(frame) } },
    destroy () { running = false; try { cv.cancelAnimationFrame(raf) } catch (e) {} },
    setMove (dx, dy) { moveX = dx; moveY = dy },
    // 普攻键：按下出一拳（预输入 0.25 秒），按住一直连
    attack (down) {
      if (down) { atkHeld = true; P.atkBuf = 0.25 } else atkHeld = false
    },
    cast,
    canCharge,
    startCharge,
    aimCharge,
    releaseCharge,
    // 木人桩：伤害统计清零
    dummyReset () { DS = { total: 0, basic: 0, hits: 0, max: 0, maxCrit: false, t0: -1, log: [] }; pushHud(true) },
    setBot (on) { bot = !!on; if (!bot) { atkHeld = false; moveX = 0; moveY = 0 } },
    // 自测用：跳到某层 / 让首领护体 / 放撼山跺 / 精英出某招 / 放法术
    dev (cmd, arg) {
      if (cmd === 'floor' && MJ) { for (const e of E) e.dead = true; E.length = 0; boss = null; startFloor(arg) }
      if (cmd === 'shield' && boss) boss.hp = boss.maxHp * 0.69
      if (cmd === 'quake' && boss && boss.ai) { const k = BOSS_KIT[P0.boss].skills.find(x => x.key === 'quake'); if (k) bossStart(boss, boss.ai, k) }
      // 首领出某一招（开发版看招式）：arg = 'basic' 普攻 / 技能 key；others: true 先让其它技能、普攻都进冷却，免得接着放别的
      if (cmd === 'boss' && boss && boss.ai) {
        const K = BOSS_KIT[P0.boss]
        const ai = boss.ai
        if (arg.others) { K.skills.forEach(k => { ai.cds[k.key] = 99 }); ai.basicCd = 99; ai.dodgeCd = 99 }
        if (arg.k === 'basic') { ai.mode = 'wind'; ai.t = 0; ai.aim = { x: P.x, y: P.y }; if (ZW && monOf(boss) && monOf(boss).anims.tusk) { boss.tusk = { rel: -1 }; boss.ma = null } else monAct(boss, 'attack') } else { const k = K.skills.find(x => x.key === arg.k); if (k) bossStart(boss, ai, k) }
        return { mode: ai.mode }
      }
      if (cmd === 'bossAt' && boss) { boss.x = P.x + arg.dx * S; boss.y = P.y + arg.dy * S; boss.lunge = null; boss.quad = null; boss.tusk = null; boss.hop = 0; boss.spin = 0; boss.squash = 0; boss.ma = null; if (boss.ai) { boss.ai.mode = 'move'; boss.ai.t = 0; boss.ai.jump = null } return { x: boss.x, y: boss.y } }
      if (cmd === 'nudge') { P.x += arg.dx * S; P.y += (arg.dy || 0) * S; return null }
      if (cmd === 'bossInfo' && boss) return { x: boss.x, y: boss.y, mode: boss.ai && boss.ai.mode, quad: boss.quad && boss.quad.ph, tusk: boss.tusk ? boss.tusk.rel : null, lunge: boss.lunge ? +boss.lunge.t.toFixed(2) : null, hop: Math.round(boss.hop || 0), px: P.x, py: P.y, hp: Math.round(P.hp), cam: { x: cam.x, y: cam.y, s: cam.scale } }
      if (cmd === 'elite') {
        const e = E.find(o => o.elite && !o.dead)
        const sk = ELITE_SK.find(k => k.key === arg)
        if (e && sk) { eliteAi(e, 0); Object.assign(e.ai, { mode: 'wind', t: 0, sk, dur: eliteWind(sk), aim: { x: P.x, y: P.y } }) }
      }
      if (cmd === 'cast') { CD[arg] = 0; cast(arg) }
      if (cmd === 'place') { P.x = arg.x * WW; if (arg.y != null) P.y = arg.y * WH; if (!arg.raw) clampToArena(P, P.r); updateCam(0, true); if (arg.raw) { cam.x = arg.camx != null ? arg.camx : cam.x } return { x: P.x, W, WW, S, camx: cam.x } }
      if (cmd === 'shout') { shout(arg.s, '#bfe8ff', true); P.shout.t = arg.t || 0; if (arg.shake != null) shake = arg.shake; if (arg.zoom != null) { camKick.zoom = arg.zoom; camKick.kx = arg.kx || 0 } render()
        return Object.assign({}, SHOUT_BOX, { W, sx: VIEW.sx }) }
      // ink：不重算这一帧，清空画布后用上一帧同样的换算只重画喊招字（验证字实际落到哪些像素）
      if (cmd === 'ink') {
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H); ctx.save()
        ctx.translate(VIEW.sx, VIEW.sy)
        if (VIEW.z !== 1 || VIEW.kx || VIEW.ky) { ctx.translate(W / 2 + VIEW.kx, H * 0.55 + VIEW.ky); ctx.scale(VIEW.z, VIEW.z); ctx.translate(-W / 2, -H * 0.55) }
        ctx.translate(-VIEW.cx, -VIEW.cy); drawShout(); ctx.restore()
        return Object.assign({}, SHOUT_BOX, { W, sx: VIEW.sx })
      }
      if (cmd === 'cut') return SW.mode === 'strike' && SW.cut ? { k: SW.cut.k, n: SW.cut.n, p: SW.cut.t / SW.cut.dur, combo: P.combo } : null
      if (cmd === 'clone') return clone ? Object.assign({ shownN: clone.shownN || 0, shownT: clone.shownT || 0, shout: clone.shout ? clone.shout.s : '', mode: clone.mode, hp: Math.round(clone.hp * 100 / clone.maxHp), php: Math.round(P.hp * 100 / P.maxHp) }, clone.st, clone.st ? { kite: +clone.st.kite.toFixed(1), press: +clone.st.press.toFixed(1), recover: +clone.st.recover.toFixed(1) } : {}) : null
      if (cmd === 'frozen') return E.filter(o => !o.dead && o.frozenT > 0).length
      if (cmd === 'clear') { for (const o of E) o.dead = true; E.length = 0 }
      if (cmd === 'push') { for (const o of E) { if (o.dead) continue; const l = dist(P, o) || 1; o.x = P.x + (o.x - P.x) / l * arg * S; o.y = P.y + (o.y - P.y) / l * arg * S; o.spd = 0; o.stunT = 99 } }
      if (cmd === 'p') return { x: P.x, y: P.y, act: P.act && P.act.kind, combo: P.combo, shown: P.shownCombo || 0, near: (() => { const e = nearestEnemy(); return e ? Math.round(dist(P, e) / S) : -1 })(), emote: P.emote && P.emote.k, lean: !!P.lean }
      if (cmd === 'hurt') { P.invul = 0; hurtPlayer(P.maxHp * 0.03, 'bullet'); if (arg) knockPlayer(P.x + 20 * S, P.y, arg, arg >= 60 ? 0.3 : 0) }
      if (cmd === 'jy') { P.jy = JIAN_MAX; P.jyT = 1e9; return P.jy }
      if (cmd === 'sw') return SW.mode + (SW.tgt ? ':' + Math.round(dist(P, SW.tgt) / S) : '')
      return { floor, phase, boss: boss && { hp: boss.hp, shielded: !!boss.shielded, ai: boss.ai && boss.ai.mode, jump: boss.ai && boss.ai.jump && boss.ai.jump.ph }, elites: E.filter(o => o.elite && !o.dead).map(o => o.ai && o.ai.mode) }
    },
    // 自测用：同步推进 sec 秒游戏时间并画一帧（开发者工具窗口在后台时 rAF 会被节流）
    step (sec) {
      const n = Math.max(1, Math.round((sec || 0) * 60))
      for (let i = 0; i < n && !ended; i++) update(1 / 60)
      render()
      pushHud(true)
      return this.debug()
    },
    isEnded () { return ended },
    // 自测：卡住时看场上状态
    _dbg () { return { phase, floor, boss: boss && { hp: Math.round(boss.hp), shielded: boss.shielded, mode: boss.ai && boss.ai.mode, x: Math.round(boss.x), y: Math.round(boss.y), dead: boss.dead }, nodes: E.filter(e => e.kind === 'node' && !e.dead).map(e => [Math.round(e.x), Math.round(e.y), Math.round(e.hp)]), enemies: E.filter(e => !e.dead).length, P: [Math.round(P.x), Math.round(P.y)] } },
    debug () { return { mon: Object.keys(MON), fx: Object.keys(VFX).length, rig: !!P.rig, anim: P.rig ? P.rig.name : '', dir: P.dir, combo: P.combo, phase, wave, phaseT, total, hp: P.hp, maxHp: P.maxHp, boss: boss && { hp: boss.hp, maxHp: boss.maxHp, stacks: boss.stacks }, enemies: E.length, strikes: STK.length, fire: FIRE.length, fly: E.filter(e => e.fly).length, lean: boss ? (boss.lean || 0) : 0, icy: E.filter(e => e.frozenT > 0 && !e.boss).length, shards: FX.filter(f => f.k === 'shard').length, corpses: FX.filter(f => f.k === 'corpse').length, px: P.x, py: P.y, act: P.act ? P.act.kind : '', actHand: !!(P.act && P.act.hand), hand: !!P.hand, sw: SW.mode, spray: boss && boss.spray ? { t: boss.spray.t, wide: !!boss.spray.wide, len: boss.spray.length || 0, ang: boss.spray.angle, flip: boss.spray.flip } : null, mist: MIST.length, cam: { x: Math.round(cam.x), y: Math.round(cam.y), s: +cam.scale.toFixed(3) }, lightB: B.filter(b => b.light).length, cutLight: SW.mode === 'strike' && SW.cut ? SW.cut.light || '' : '', handLight: P.act && P.act.light || '', stats: stats2 } }
  }
}

module.exports = { createArena, SPELL_DEF, sceneImages }
