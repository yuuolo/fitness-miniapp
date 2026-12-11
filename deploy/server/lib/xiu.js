// 炼体宗 · 修为与境界（修仙版第一步）
//
// 设计：修为账本「由业务数据推导」，不在各个写接口里埋点。
//   - 每次同步时，从友圈 / 力量 / 体测 / 运动 / 挑战 / 竞赛 / 点赞这些业务表，按规则算出「应有的」账本条目，
//     每条有确定的主键（会员:来源:日期或记录 id），再与 xiu_ledger 做差异写入：
//       新出现的插入、数值变了的更新、原记录已删除的删掉（= 修为扣回）。
//   - 好处：历史记录自动补算；删动态、删记录、改规则后重新同步即可，不会重复记也不会漏扣；
//     业务表一律只读，这个模块出问题也不影响原有功能。
//   - 规模：门店量级（几十到几百名会员），整店同步约 10 条 SQL，按需触发并做了节流。
//
// 对外 action（功能开关 xiuxian）：
//   xiuMe      我的修为、境界、「再练 N 次突破」、本周修为与名次、最近明细、待播放的突破动画
//   xiuSeen    看完突破动画后回报，下次不再播
//   xiuLedger  修为明细分页
//   xiuBoard   宗门周榜（本周新增修为）+ 上周前三 + 境界墙
//   xiuVoid    教练 / 管理员把某条动态的打卡标为无效（或撤销），修为自动扣回
//   xiuFigure  自选修士形象（男修 / 女修 / 跟随资料性别）
//   xiuIdleClaim 收取洞府闭关所得（修为 + 灵石 + 灵草，最多攒 12 小时）
//   xiuTribStart / xiuTribFinish  渡劫：开始领票（检查修为、机缘、重渡条件），结束凭票结算
//   xiuSpells / xiuSpellEquip / xiuSpellUpgrade  法术：法术库、携带（法术槽随境界开放）、花灵石（或残卷）升级
//   xiuMijing / xiuMijingStart / xiuMijingFinish  秘境：章节列表与今日次数、领票、结算（三星、首通剧情与残卷）
//   xiuDuel / xiuDuelStart / xiuDuelFinish / xiuDaohao  斗法台：排名梯子、挑战同门的 AI 分身、换位、防守记录、道号
//   xiuBag / xiuItemEquip / xiuItemUnequip / xiuItemSalvage  法宝与储物袋：穿戴、卸下、分解（秘境掉落；旧肉鸽装备熔炼过来）
//     已实现的天劫（TRIBS）才设门槛：修为够了也停在上一境界后期，渡劫成功才突破；
//     未实现天劫的境界照旧自动突破。上线时按当时修为给每人定好 realm_cap，老会员不降级。
// 第二步起 xiuMe 还带：洞府闭关进度、灵石 / 灵草余额、破境机缘（根骨精进 / 肉身破限 / 恒心不辍）
const crypto = require('crypto')
const { query, tx } = require('./db')
const { need, fail, cnDate, memberLabel, configGet, ROLE_LEVEL, DAY, HOUR, newId } = require('./common')
const { combatGet, combatSet, combatDescribe, DEFAULT_COMBAT } = require('./xiu-combat-cfg')
const testAccounts = require('./test-accounts')

const RULES_KEY = 'xiu_rules'
const SPONSOR_KEY = 'xiu_sponsor'
const DEFAULT_SPONSOR = {
  enabled: false,
  title: '宗门香火 · 随喜添油',
  desc: '炼体宗服务器与像素美术由馆内自费维护，全凭自愿随喜，不换取任何游戏属性或道具。',
  qrUrl: '',
  updatedAt: 0
}
let sponsorCache = { at: 0, value: null }

function normalizeSponsor(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const qr = String(r.qrUrl || '').trim()
  const safeQr = (qr && (/^https?:\/\//.test(qr) || qr.startsWith('/uploads/') || qr.startsWith('/files/') || qr.startsWith('/xiu/'))) ? qr.slice(0, 500) : ''
  return {
    enabled: !!r.enabled,
    title: String(r.title || DEFAULT_SPONSOR.title).trim().slice(0, 24) || DEFAULT_SPONSOR.title,
    desc: String(r.desc || DEFAULT_SPONSOR.desc).trim().slice(0, 160) || DEFAULT_SPONSOR.desc,
    qrUrl: safeQr,
    updatedAt: Number(r.updatedAt) || 0
  }
}

async function sponsorGet() {
  if (sponsorCache.value && Date.now() - sponsorCache.at < CACHE_MS) return sponsorCache.value
  const value = normalizeSponsor(await configGet(SPONSOR_KEY))
  sponsorCache = { at: Date.now(), value }
  return value
}

async function sponsorSet(input) {
  const cur = await sponsorGet()
  const src = input && typeof input === 'object' ? input : {}
  const next = normalizeSponsor({
    enabled: src.enabled !== undefined ? !!src.enabled : cur.enabled,
    title: src.title !== undefined ? src.title : cur.title,
    desc: src.desc !== undefined ? src.desc : cur.desc,
    qrUrl: src.qrUrl !== undefined ? src.qrUrl : cur.qrUrl,
    updatedAt: Date.now()
  })
  await query(
    'insert into config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value',
    [SPONSOR_KEY, JSON.stringify(next)]
  )
  sponsorCache = { at: Date.now(), value: next }
  return next
}
const CACHE_MS = 5000
const ALL_SYNC_MS = 60e3        // 整店同步最短间隔（周榜 / 境界墙用）
const LEDGER_PAGE = 30

const REALMS = ['淬体', '练气', '筑基', '金丹', '元婴', '化神', '合体', '大乘', '飞升']
const LAYERS = ['初期', '中期', '后期']
const MAX_LEVEL = (REALMS.length - 1) * 3   // 飞升只有一层：level 24

// 每个来源在明细里显示的名字
const SOURCE_NAMES = {
  checkin: '打卡',
  coach: '师父确认',
  week3: '小周天',
  week5: '大周天',
  newbie: '新手礼',
  strength: '力量记录',
  body: '体测',
  activity: '运动记录',
  challenge: '完成挑战',
  competition: '参加竞赛',
  like_give: '给同门点赞',
  like_get: '打卡被点赞',
  idle: '洞府闭关',
  mijing_first: '秘境首通',
  pill: '服用凝元丹',
  enlighten: '顿悟机缘',
  side_quest: '支线终章',
  qiyu: '奇遇'
}

// 数值草案（2026-12 设定与数值草案「修为来源与换算」「境界划分」），全部可在管理页调整
const DEFAULT_RULES = {
  checkinImage: 100,     // 友圈发图片：每天 1 次
  checkinVideo: 120,     // 友圈发视频（≥ videoMinSec 秒）：与图片二选一取高
  videoMinSec: 3,
  albumPct: 50,          // 从相册选的图 / 视频按这个百分比计（现拍的、教练代发的全额）
  coachBonus: 50,        // 当天打卡由教练代发，或被教练点赞确认
  week3: 150,            // 小周天：一周打卡满 3 天
  week5: 100,            // 大周天：满 5 天再加
  newbie: 200,           // 第一次打卡
  strength: 50,          // 录入力量记录：每天 1 次
  body: 150,             // 录入体测：每 bodyGapDays 天 1 次
  bodyGapDays: 14,
  activity: 30,          // 有氧 / 步数等运动记录：每天 1 次
  challenge: 200,        // 完成一场会员挑战（已判定）
  competition: 200,      // 参加一场竞赛（有成绩）
  likeGive: 2,           // 给同门的打卡点赞：每个
  likeGiveCap: 20,       //   每天上限
  likeGet: 5,            // 自己的打卡被点赞：每个
  likeGetCap: 50,        //   每天上限
  // 洞府闭关（挂机）：离线慢慢涨，最多攒 idleCapHours 小时，上线点一下收取
  idleXpPerHour: 3,      // 每小时修为（每升一个大境界 +idleRealmBonus%）
  idleRealmBonus: 10,
  idleCapHours: 12,
  idleStonesPerHour: 2,  // 每小时灵石
  idleHerbHours: 4,      // 每闭关几小时得 1 株灵草
  tribRetryCheckin: 1,   // 渡劫失败后要再打卡一次才能重渡（1 是 / 0 否）
  mijingFree: 1,         // 秘境每天免费次数
  mijingPerCheckin: 1,   // 当天打过卡再加几次
  duelFree: 5,           // 斗法台每天免费次数
  duelPerCheckin: 1,     // 当天打过卡再加几次
  duelWin: 20,           // 挑战胜利灵石（越阶 ×2）
  duelDefend: 5,         // 分身守住一次给主人的灵石（每天最多 5 次）
  // 一次性与阶段修为收益（按面额直接入账，不受闭关心法与护山大阵倍率影响）
  mijingFirstXp: 120,    // 秘境每章首领首次击败直接加修为
  milestoneTrainDays: 7, // 主线里程碑：累计有效训练日满 N 天赠凝元丹 ×1
  pillXp: 100,           // 凝元丹单颗服用修为
  enlightenXp: 40,       // 训练日收取闭关触发顿悟机缘额外修为
  enlightenChance: 20,   // 顿悟机缘触发概率（%）
  enlightenPity: 5,      // 连续未触发保底次数（第 N 次必得）
  // 进入各大境界所需累计修为（淬体 … 飞升），每个境界内平均分成初 / 中 / 后三层
  thresholds: [0, 300, 3000, 10000, 20000, 40000, 70000, 110000, 160000]
}

// 管理页可调的数值项：[键, 名称, 最小, 最大]
const RULE_FIELDS = [
  ['checkinImage', '打卡：发图片', 0, 10000],
  ['checkinVideo', '打卡：发视频', 0, 10000],
  ['videoMinSec', '视频最短秒数', 0, 600],
  ['albumPct', '打卡：相册选的按 %', 0, 100],
  ['coachBonus', '师父确认加成', 0, 10000],
  ['week3', '小周天（满 3 天）', 0, 10000],
  ['week5', '大周天（满 5 天，再加）', 0, 10000],
  ['newbie', '新手礼（第一次打卡）', 0, 10000],
  ['strength', '力量记录（每天）', 0, 10000],
  ['body', '体测（每次）', 0, 10000],
  ['bodyGapDays', '体测计分间隔天数', 1, 365],
  ['activity', '运动记录（每天）', 0, 10000],
  ['challenge', '完成挑战（每场）', 0, 10000],
  ['competition', '参加竞赛（每场）', 0, 10000],
  ['likeGive', '给同门点赞（每个）', 0, 1000],
  ['likeGiveCap', '给同门点赞（每天上限）', 0, 10000],
  ['likeGet', '打卡被点赞（每个）', 0, 1000],
  ['likeGetCap', '打卡被点赞（每天上限）', 0, 10000],
  ['idleXpPerHour', '闭关：每小时修为', 0, 1000],
  ['idleRealmBonus', '闭关：每个大境界加成 %', 0, 100],
  ['idleCapHours', '闭关：最多攒几小时', 1, 72],
  ['idleStonesPerHour', '闭关：每小时灵石', 0, 1000],
  ['idleHerbHours', '闭关：每几小时 1 株灵草', 1, 72],
  ['tribRetryCheckin', '渡劫失败后需再打卡才能重渡（1 是 / 0 否）', 0, 1],
  ['mijingFree', '秘境：每天免费次数', 0, 20],
  ['mijingPerCheckin', '秘境：当天打过卡再加次数', 0, 20],
  ['duelFree', '斗法台：每天免费次数', 0, 50],
  ['duelPerCheckin', '斗法台：当天打过卡再加次数', 0, 20],
  ['duelWin', '斗法台：挑战胜利灵石', 0, 1000],
  ['duelDefend', '斗法台：分身守住给主人灵石', 0, 1000],
  ['mijingFirstXp', '首通：秘境每章首领首通修为', 0, 2000],
  ['milestoneTrainDays', '里程碑：累计有效训练日赠凝元丹', 1, 60],
  ['pillXp', '丹药：凝元丹单颗服用修为', 10, 2000],
  ['enlightenXp', '顿悟：训练日闭关顿悟额外修为', 0, 1000],
  ['enlightenChance', '顿悟：单次触发概率 %', 0, 100],
  ['enlightenPity', '顿悟：保底必出次数（第 N 次）', 1, 20]
]

// 秘境章节（第二步先做前两章）。怪物 / 首领的战斗行为在 arena.js（mode = 'mijing'）里
//   terrain：'' 无地形机制；'ice' 冰面打滑 + 寒气池（站久了冻住）
const MIJING = {
  1: {
    key: 'lingu', name: '后山灵谷', elem: '木', realm: 1, terrain: '',
    minions: ['fox', 'boar', 'lazy'], boss: 'zhuwang', bossName: '赤鬃猪王',
    hpMul: 1, dmgMul: 1,
    intro: ['师父：后山灵谷的灵兽，这几天全没了精神，趴在地上一动不动。', '师父：去看看。若是懒魔作祟——体修的拳头，专治犯懒。'],
    clear: ['赤鬃猪王轰然倒地，鬃毛里钻出一缕灰雾，飘向山外。', '懒魔不是天生的……是有人把它们放进了灵谷。']
  },
  2: {
    key: 'hantan', name: '寒潭水府', elem: '水', realm: 2, terrain: 'ice',
    minions: ['centipede', 'glutton', 'lazy'], boss: 'jiao', bossName: '玄冰蛟',
    hpMul: 1.25, dmgMul: 1.15,
    intro: ['师姐：宗门的灵果一夜之间被偷吃了大半，脚印一路通到后山寒潭。', '师姐：潭底结了冰，走路会打滑。别在寒气池里站太久，会被冻住。'],
    clear: ['玄冰蛟吐出一颗被啃了一半的灵果，潭水重新流动起来。', '馋鬼、懒魔……它们背后，似乎是同一个主人。']
  },
  3: {
    key: 'yanyu', name: '炎狱火山', elem: '火', realm: 3, terrain: 'lava',
    minions: ['firerat', 'glutton', 'lazy'], boss: 'chanwang', bossName: '赤焰蟾王',
    hpMul: 1.5, dmgMul: 1.3,
    intro: ['丹鼎阁药姑：丹鼎阁的丹炉，三天没生起火了。炎狱火山的火脉，被什么东西压住了。', '药姑：山腹里热得很，地上的裂缝随时会喷岩浆——看见冒红圈，赶紧挪开。'],
    clear: ['赤焰蟾王翻倒在岩浆边，肚皮底下压着一块刻满符文的石蒲团。它在这儿，一坐就是三百年。', '懒魔、馋鬼，都是从它身上的火毒里生出来的。可石蒲团上的符文，指向问天峰。', '有人在元婴天劫里，等你。']
  },
  4: {
    key: 'jinge', name: '金戈古战场', elem: '金', realm: 4, terrain: 'blade',
    minions: ['firerat', 'boar', 'lazy'], boss: 'zhanjiang', bossName: '战魂将军',
    hpMul: 1.8, dmgMul: 1.45,
    bgArt: '/xiu/mj/jinge_bg.png', bossArt: '/xiu/mj/zhanjiang.png',
    intro: ['万剑山长老：元婴既成，便有资格踏入上古金戈战场。', '长老：战场里残剑未歇，地上不时降下金戈剑雨——看见金色落点，即刻闪开！'],
    clear: ['战魂将军单膝跪地，甲胄化作漫天金砂消散。', '古战场深处露出一块无字道碑：凡元婴真君，皆可在此留下一门自创仙术，传于后世。']
  }
}

// 已实现的天劫：目标大境界 → 配置（其余境界照旧自动突破）
//   strikes 总落雷数（分 3 波），dmg 每道雷伤害占生命上限比例，fire 落雷留火圈，shrink 场地逐波收缩
//   数值按自动驾驶模拟调过（scratch arenasim）：完美躲雷时约剩一半血，三九约 2 分钟、雷火约 2.5 分钟
const TRIBS = {
  2: { key: 'sanjiu', name: '三九小天劫', strikes: 27, dmg: 0.08, fire: false, shrink: false,
       boss: 'lanmo', bossName: '懒魔', bossElem: '木', bossHp: 90, bossDmg: 0.06, minions: [3, 4, 5],
       bossLine: '（打了个哈欠）练什么练，躺下多舒服……你越不动，我越有劲。' },
  3: { key: 'leihuo', name: '雷火劫', strikes: 27, dmg: 0.09, fire: true, shrink: true,
       boss: 'changgui', bossName: '馋鬼', bossElem: '水', bossHp: 105, bossDmg: 0.07, minions: [4, 5, 6],
       bossLine: '灵果都是我的！你也饿了吧？来一口嘛——' },
  4: { key: 'tianmo', name: '天魔劫', strikes: 30, dmg: 0.1, fire: true, shrink: true,
       boss: 'zuowang', bossName: '坐忘魔君', bossElem: '土', bossHp: 120, bossDmg: 0.08, minions: [5, 6, 7],
       bossLine: '坐下吧。懒一点、馋一点、再多坐一会儿……你们这些人，迟早都会坐回来的。' }
}
// ---------- 法术与五行 ----------
// 五行相克：金克木、木克土、土克水、水克火、火克金。
//   攻方克守方 → 伤害 +30%；守方克攻方 → 伤害 -15%（效果在战斗引擎里算，这里只给前端展示用）
const ELEMS = ['金', '木', '水', '火', '土']
const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }
// 法术库（效果在 miniprogram/pages/trib/arena.js 的 SPELL_DEF 里实现，两边 key / cd 要一致）
//   realm 解锁境界（1 练气 2 筑基 3 金丹）。元婴起的三昧真火 / 移山术 / 引雷诀 / 法天象地 等之后再加
const SPELLS = [
  // 法术名按修仙惯例：入门叫「术」、成体系叫「诀」，五行用天干八卦修饰（戊土、玄水……），不用西幻游戏的说法
  { key: 'fireball', name: '火弹术', elem: '火', realm: 0, cd: 4, desc: '凝一团火弹直射（瞬放 30% 暴击），命中爆炸并溅射 50% 伤害；满级可蓄力至 3 秒，伤害最高 3 倍、暴击 90%' },
  { key: 'heal', name: '回春术', elem: '木', realm: 1, cd: 14, desc: '5 秒内回复 20% 最大生命，每升一级多 15%（满级 32%）；斗法中七折，受击会中止回复' },
  { key: 'ice', name: '玄冰锥', elem: '水', realm: 1, cd: 5, desc: '玄冰锥直射，命中减速 2.5 秒、30% 几率冻住；满级蓄力 2 秒必冻 3 秒，蓄力 3 秒命中绽放冰环' },
  { key: 'guard', name: '金刚护体', elem: '金', realm: 2, cd: 15, desc: '3 秒内受到的伤害减半，体修招牌' },
  { key: 'spike', name: '戊土锥', elem: '土', realm: 2, cd: 6, desc: '前方扇形冒出石锥，击退敌人' },
  { key: 'vine', name: '缚灵藤', elem: '木', realm: 2, cd: 9, desc: '灵藤缚住最近的敌人，定身 1.5 秒' },
  // 掌心雷属木：八卦五行里雷为震卦，震属木
  { key: 'palm', name: '掌心雷', elem: '木', realm: 3, cd: 8, desc: '身边炸开一道雷，眩晕 1 秒' },
  { key: 'shield', name: '玄水罩', elem: '水', realm: 3, cd: 16, desc: '玄水罩护身，吸收 25% 生命的伤害（6 秒）' },
  { key: 'sword', name: '御剑术', elem: '金', realm: 3, cd: 14, desc: '三柄飞剑环绕 8 秒，自动追击' },
  // 元婴期上乘仙术（四门）
  { key: 'zhenhuo', name: '三昧真火', elem: '火', realm: 4, cd: 12, desc: '在目标处燃起 5 秒三昧真火海，持续灼烧范围内全部敌人并引爆高伤' },
  { key: 'yishan', name: '移山术', elem: '土', realm: 4, cd: 14, desc: '唤来巨岳轰然砸落，大范围高额土系重击并眩晕敌人 1.8 秒' },
  { key: 'yinlei', name: '引雷诀', elem: '木', realm: 4, cd: 11, desc: '连引三道紫霄神雷劈向附近敌人，造成高额雷伤并麻痹减速' },
  { key: 'fatian', name: '法天象地', elem: '金', realm: 4, cd: 22, desc: '8 秒内法相显化：攻击 +35%、承伤 -30%，周身金光震慑敌群' }
]
const SPELL_BY_KEY = new Map(SPELLS.map(s => [s.key, s]))

// ---------- 流派：二期剑修/阵修 + 三期丹修/符修 ----------
// 筑基起自选主修一门，同时只修一门。
//   剑修（万剑山《青莲剑歌》）：残剑客奇遇拜师（沈青崖 master）免费入门；坟前静坐（jianyi）开局 1 层剑意。
//   阵修（藏经阁《八门金锁阵图》）：战斗多「布阵」键；洞府护山大阵提升闭关产出。
//   丹修（丹鼎阁《神农百草丹经》）：假丹案向药姑学炼丹（yaogu student）免费入门；战斗多「丹」键，可炼制战丹与每周 1 颗凝元丹。
//   符修（紫霄峰《太乙灵符真解》）：云海心魔拜玄微为师（xuanwei disciple）免费入门；战斗多「符」键，可画制真符并缩减法术冷却。
const SCHOOLS = {
  jian: { key: 'jian', name: '剑修', art: '《青莲剑歌》', where: '万剑山', role: '近身爆发',
    desc: '装备剑时，普攻每打中一下叠 1 层剑意（最多 5 层），连招断了清零。剑意满后「天剑坠」接普攻触发「剑分三光」，分出 3 柄飞剑回旋突刺。兵器升为本命剑，随境界温养提升暴击率。' },
  zhen: { key: 'zhen', name: '阵修', art: '《八门金锁阵图》', where: '藏经阁', role: '守擂、控场',
    desc: '战斗里多一个「布阵」键，在脚下落阵眼，持续整场（筑基 1 个、金丹 2 个、元婴 3 个）。阵内每秒回 1% 生命、敌人减速 30%；斗法守擂时分身自动布阵。洞府护山大阵让闭关产出更多。' },
  dan: { key: 'dan', name: '丹修', art: '《神农百草丹经》', where: '丹鼎阁', role: '续航、增幅、炼丹',
    desc: '战斗里多一个「丹」键（筑基 2 次、金丹 3 次、元婴 4 次），施展丹火回元或服用所炼战丹（回春丹 / 赤焰狂体丹 / 玄甲护心丹）。回春与丹药疗效随境界提升，更可开炉自炼战丹与每周 1 颗凝元丹。' },
  fu: { key: 'fu', name: '符修', art: '《太乙灵符真解》', where: '紫霄峰', role: '爆发、控场、减冷',
    desc: '战斗里多一个「符」键（筑基 3 张、金丹 4 张、元婴 5 张本命灵符），祭出天雷火符、金刚护身符或镇妖定身符；行囊备有手绘真符时整场增幅 35%。全法术冷却随境界缩减。' }
}
const DAN_RECIPES = [
  { key: 'huichun', name: '回春丹', kind: 'battle', herbs: 1, stones: 15, yield: 2,
    desc: '战斗「丹」键改为回春丹：瞬间回复大量气血并驱散减速与定身（带战丹进场整场增效 35%）。' },
  { key: 'kuangbao', name: '赤焰狂体丹', kind: 'battle', herbs: 1, stones: 20, yield: 2,
    desc: '战斗「丹」键改为狂体丹：10 秒内大幅提升攻击力并提高 15% 移速，适合爆发抢伤。' },
  { key: 'huxin', name: '玄甲护心丹', kind: 'battle', herbs: 1, stones: 20, yield: 2,
    desc: '战斗「丹」键改为护心丹：立即获得高额气血护盾并在 10 秒内减伤 30%，硬抗首领大招。' },
  { key: 'ningyuan', name: '凝元丹', kind: 'xp', herbs: 3, stones: 60, yield: 1, weeklyCap: 1,
    desc: '丹鼎阁秘方：消耗灵草与灵石炼成 1 颗凝元丹（每周限炼 1 颗），回洞府服用直接 +100 修为。' }
]
const FU_RECIPES = [
  { key: 'leihuo', name: '天雷火符', stones: 20, herbs: 0, yield: 3,
    desc: '战斗「符」键祭出天雷火符：锁定附近敌人轰落雷火，范围爆发并震退敌群。' },
  { key: 'jindun', name: '金刚护身符', stones: 20, herbs: 0, yield: 3,
    desc: '战斗「符」键祭出金刚护身符：瞬生金光护盾并短暂无敌 0.5 秒、解除减速与定身。' },
  { key: 'zhenyao', name: '镇妖定身符', stones: 15, herbs: 1, yield: 3,
    desc: '战斗「符」键祭出镇妖定身符：在目标处展开金色镇妖印，造成伤害并范围眩晕定身。' }
]
const SCHOOL_REALM = 2      // 筑基
const SCHOOL_JOIN = 100
const SCHOOL_SWITCH = 200
const BENMING_CRIT = 3      // 本命剑：剑修装备剑，筑基 +3% 暴击率，之后每个大境界再 +3%
function schoolOf(st, realm) {
  const k = st && st.school
  return realm >= SCHOOL_REALM && SCHOOLS[k] ? k : ''
}
function zhenMaxOf(realm) { return realm >= 4 ? 3 : (realm === 3 ? 2 : (realm === 2 ? 1 : 0)) }
function danMaxOf(realm)  { return realm >= 4 ? 4 : (realm === 3 ? 3 : (realm === 2 ? 2 : 0)) }
function fuMaxOf(realm)   { return realm >= 4 ? 5 : (realm === 3 ? 4 : (realm === 2 ? 3 : 0)) }
function danMasteryOf(realm, combat) {
  if (realm < SCHOOL_REALM) return 0
  const base = combat && combat.danMasteryPct !== undefined ? combat.danMasteryPct : 20
  return Math.round(base + (realm - SCHOOL_REALM) * 15)
}
function fuCdRedOf(realm, combat) {
  if (realm < SCHOOL_REALM) return 0
  const base = combat && combat.fuCdRedPct !== undefined ? combat.fuCdRedPct : 8
  return Math.min(35, Math.round(base + (realm - SCHOOL_REALM) * 4))
}
// 阵修洞府护山大阵：闭关产出 +10% / +20% / +30%（筑基 / 金丹 / 元婴及以上）+ 当日同门「替人布阵」互助加成
function idleBonusOf(st, realm) {
  let bonus = schoolOf(st, realm) === 'zhen' ? zhenMaxOf(realm) * 10 : 0
  const ab = st && st.aid_buff && typeof st.aid_buff === 'object' ? st.aid_buff : null
  if (ab && ab.date === cnDate(Date.now()) && Number(ab.idlePct) > 0) bonus += Number(ab.idlePct)
  return bonus
}
// 流派奇遇旧缘：
//   沈青崖（shen）：master → 剑修免费入门；jianyi → 剑修开局 1 层剑意
//   药姑（yaogu）：student → 丹修免费入门；student 或 rel>=20 → 丹修开局 +1 丹火充能
//   玄微道人（xuanwei）：disciple → 符修免费入门；accepted/conquered → 符修开局 +1 本命灵符
async function schoolMarks(openid) {
  const rows = (await query("select npc, rel, marks from xiu_npc where openid = $1 and npc in ('shen', 'yaogu', 'xuanwei')", [openid])).rows
  const map = {}
  rows.forEach(r => { map[r.npc] = { rel: Number(r.rel) || 0, marks: Array.isArray(r.marks) ? r.marks : [] } })
  const s = map.shen || { rel: 0, marks: [] }
  const y = map.yaogu || { rel: 0, marks: [] }
  const x = map.xuanwei || { rel: 0, marks: [] }
  return {
    master: s.marks.includes('master'),
    jianyi: s.marks.includes('jianyi'),
    yaoguStudent: y.marks.includes('student'),
    yaoguGrace: y.marks.includes('student') || y.rel >= 20,
    xuanweiDisciple: x.marks.includes('disciple'),
    xuanweiCalm: x.marks.includes('accepted') || x.marks.includes('conquered')
  }
}
async function jianMarks(openid) {
  const m = await schoolMarks(openid)
  return { master: m.master, jianyi: m.jianyi }
}
const SPELL_MAX_LV = 5
// 法术槽：淬体 1、练气 2、筑基 3、金丹起 4（身法「缩地成寸」不占槽，人人都有）
function slotsOf(realm) { return realm <= 0 ? 1 : Math.min(4, realm + 1) }
// 升级花费：从 n 级升到 n+1 级要 30×n 灵石（2 级 30、3 级 60、4 级 90、5 级 120）
function upgradeCost(level) { return 30 * level }
function spellPower(level) { return 1 + 0.15 * (Math.max(1, level) - 1) }

// ---------- 法宝 ----------
// 每个部位一个主属性（百分比），玄品起多一条副属性。品质越高数值越高
const ITEM_SLOTS = [
  { id: 'head', name: '头冠', stat: 'cd', vals: [3, 5, 8, 11, 15], names: ['青布束发', '玄铁发冠', '紫金冠', '九霄冠', '太乙仙冠'] },
  { id: 'body', name: '法袍', stat: 'hp', vals: [4, 7, 11, 16, 22], names: ['粗布道袍', '云纹法袍', '玄蚕法衣', '星罗法袍', '天蚕仙衣'] },
  { id: 'arms', name: '护臂', stat: 'atk', vals: [4, 7, 11, 16, 22], names: ['牛皮护腕', '精铁护臂', '玄武臂甲', '蛟龙护臂', '麒麟臂铠'] },
  { id: 'waist', name: '腰坠', stat: 'elem', vals: [3, 5, 8, 12, 16], names: ['木牌腰坠', '青玉佩', '玲珑玉坠', '聚灵宝坠', '混元玉佩'] },
  { id: 'legs', name: '战靴', stat: 'spd', vals: [3, 5, 7, 10, 13], names: ['草履', '追风靴', '踏云靴', '流星战靴', '凌霄仙履'] },
  // 第六件：兵器 —— 决定普攻手感（目前只有剑：横斩、直刺、上撩出剑气；以后加刀、棍、拳套），主属性暴击率
  { id: 'weapon', name: '兵器', stat: 'crit', vals: [3, 5, 8, 11, 15], names: ['铁剑', '青锋剑', '青霜剑', '紫电剑', '太乙仙剑'] }   // 紫电、青霜：出自《滕王阁序》「紫电青霜，王将军之武库」
]
const SLOT_BY_ID = new Map(ITEM_SLOTS.map(s => [s.id, s]))
const QUALITY = ['凡品', '灵品', '玄品', '地品', '天品']
const QUALITY_COLOR = ['#B8C0CC', '#58C878', '#58A8F0', '#B078F0', '#F0B840']
const STAT_NAME = { atk: '攻击', hp: '生命', cd: '法术冷却', elem: '克制伤害', spd: '移速', crit: '暴击率' }
const SALVAGE = [5, 10, 20, 40, 80]   // 分解得灵石
const BAG_CAP = 30

const WEAPON_KINDS = [
  { type: 'sword',  label: '剑',   names: ['铁剑', '青锋剑', '青霜剑', '紫电剑', '太乙仙剑'] },
  { type: 'blade',  label: '刀',   names: ['朴刀', '雁翎刀', '断水刀', '裂空刀', '轩辕宝刀'] },
  { type: 'staff',  label: '长棍', names: ['齐眉棍', '玄铁棍', '盘龙棍', '混元棍', '定海神棍'] },
  { type: 'fist_w', label: '拳套', names: ['缠布拳套', '精铁指虎', '虎贲拳套', '裂石臂拳', '混元金拳'] }
]
const WEAPON_BY_TYPE = new Map(WEAPON_KINDS.map(w => [w.type, w]))

function statText(stats) {
  return Object.keys(stats || {}).filter(k => STAT_NAME[k] && stats[k]).map(k => STAT_NAME[k] + (k === 'cd' ? ' -' : ' +') + stats[k] + '%').join('，')
}

function rollItem(slotId, quality, rnd, forcedWtype) {
  const r = rnd || Math.random
  const S = SLOT_BY_ID.get(slotId) || ITEM_SLOTS[Math.floor(r() * ITEM_SLOTS.length)]
  const q = Math.max(0, Math.min(4, quality))
  const jitter = v => Math.max(1, Math.round(v * (0.9 + r() * 0.2)))
  const stats = { [S.stat]: jitter(S.vals[q]) }
  if (q >= 2) {
    // 副属性：从其它部位的主属性里抽一个，数值减半
    const others = ITEM_SLOTS.filter(x => x.stat !== S.stat)
    const o = others[Math.floor(r() * others.length)]
    stats[o.stat] = Math.max(1, Math.round(jitter(o.vals[q]) / 2))
  }
  let name = S.names[q]
  if (S.id === 'weapon') {
    const wk = (forcedWtype && WEAPON_BY_TYPE.get(forcedWtype)) || WEAPON_KINDS[Math.floor(r() * WEAPON_KINDS.length)]
    stats.wtype = wk.type
    name = wk.names[q]
  }
  return { slot: S.id, quality: q, name, stats }
}

// 秘境掉落品质：章节越深、星数越高，越容易出好东西
function rollQuality(chapter, stars, rnd) {
  const r = (rnd || Math.random)()
  const table = chapter >= 4 ? [5, 25, 38, 23, 9]
    : (chapter >= 3 ? [15, 38, 32, 12, 3] : (chapter >= 2 ? [30, 40, 23, 6, 1] : [50, 35, 13, 2, 0]))
  const shift = Math.max(0, (stars || 0) - 1) * 4   // 每多一星，把 4% 从凡品挪到玄品以上
  const t = table.slice()
  t[0] = Math.max(0, t[0] - shift * 2)
  t[2] += shift
  t[3] += shift
  const sum = t.reduce((a, b) => a + b, 0)
  let acc = 0
  for (let i = 0; i < t.length; i++) { acc += t[i] / sum; if (r < acc) return i }
  return 0
}

function inferWeaponType(it) {
  if (!it || it.slot !== 'weapon') return ''
  const st = it.stats && it.stats.wtype
  if (st && WEAPON_BY_TYPE.has(st)) return st
  const nm = String(it.name || '')
  if (/拳|指虎/.test(nm)) return 'fist_w'
  if (/棍/.test(nm)) return 'staff'
  if (/刀/.test(nm)) return 'blade'
  return 'sword'
}

function itemView(it) {
  const S = SLOT_BY_ID.get(it.slot) || {}
  const wt = inferWeaponType(it)
  const wLabel = wt && WEAPON_BY_TYPE.has(wt) ? WEAPON_BY_TYPE.get(wt).label : ''
  const iconFile = it.slot === 'weapon' && wt && wt !== 'sword'
    ? ('weapon_' + wt + '_' + it.quality + '.png')
    : (it.slot + '_' + it.quality + '.png')
  return {
    id: it.id, slot: it.slot, slotName: wLabel ? ('兵器·' + wLabel) : (S.name || it.slot), quality: it.quality,
    qualityName: QUALITY[it.quality], color: QUALITY_COLOR[it.quality],
    name: it.name, stats: it.stats || {}, text: statText(it.stats), wtype: wt,
    equipped: !!it.equipped, salvage: SALVAGE[it.quality] || 5,
    // 每个部位 5 张图，品质越高越华丽（兵器按剑/刀/棍/拳套分别对应 PixelLab 独立图标）
    icon: '/xiu/items/' + iconFile + '?v=' + ART_VERSION
  }
}

// 放进储物袋（满了就直接分解成灵石），在事务 c 里调用
async function grantItem(c, openid, item, source, now) {
  const n = (await c.query('select count(*)::int as n from xiu_items where openid = $1', [openid])).rows[0].n
  if (n >= BAG_CAP) {
    const stones = SALVAGE[item.quality] || 5
    await c.query(
      `insert into xiu_claims (id, openid, kind, stones, note, created_at) values ($1, $2, 'salvage', $3, $4, $5)`,
      [newId(), openid, stones, '储物袋满，' + item.name + ' 自动分解', now]
    )
    return Object.assign(itemView(Object.assign({ id: '' }, item)), { salvaged: true, stones })
  }
  const id = newId()
  await c.query(
    `insert into xiu_items (id, openid, slot, quality, name, stats, source, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, openid, item.slot, item.quality, item.name, JSON.stringify(item.stats), source, now]
  )
  return itemView(Object.assign({ id, equipped: false }, item))
}

// 已穿法宝的属性合计
async function gearTotals(openid) {
  const rows = (await query('select slot, quality, name, stats from xiu_items where openid = $1 and equipped', [openid])).rows
  const t = { atk: 0, hp: 0, cd: 0, elem: 0, spd: 0, crit: 0, best: -1, bodyQ: -1, weaponQ: -1, weaponType: 'sword' }
  for (const r of rows) {
    for (const k of ['atk', 'hp', 'cd', 'elem', 'spd', 'crit']) if (r.stats && r.stats[k]) t[k] += Number(r.stats[k]) || 0
    t.best = Math.max(t.best, r.quality)
    if (r.slot === 'body') t.bodyQ = r.quality
    if (r.slot === 'weapon') {
      t.weaponQ = r.quality
      t.weaponType = inferWeaponType(r) || 'sword'
    }
  }
  t.crit = Math.min(40, t.crit)
  t.cd = Math.min(40, t.cd)
  return t
}

// 旧肉鸽（无尽试炼，已下线）身上穿的装备：一次性熔炼成同部位、同稀有度的法宝
const LEGACY_COLOR_Q = { '#B8C0CC': 0, '#58C878': 1, '#58A8F0': 2, '#B078F0': 3, '#F0B840': 4 }
const LEGACY_SLOT_OF = { luck: 'head', regen: 'head', critd: 'body', dr: 'body', 'spd%': 'arms', range: 'arms', 'hp%': 'arms', 'aspd%': 'waist', 'atk%': 'waist', leech: 'legs', crit: 'legs', cry: 'legs' }
async function migrateLegacy(openid) {
  const st = (await query('select legacy_done from xiu_state where openid = $1', [openid])).rows[0]
  if (!st || st.legacy_done) return 0
  const w = (await query('select eq from member_wardrobe where openid = $1', [openid])).rows[0]
  const eq = (w && Array.isArray(w.eq)) ? w.eq : []
  const now = Date.now()
  return tx(async c => {
    const lock = (await c.query('update xiu_state set legacy_done = true where openid = $1 and not legacy_done returning openid', [openid])).rows
    if (!lock.length) return 0
    const used = new Set()
    let n = 0
    for (const g of eq.slice(0, 12)) {
      const slot = g.slot || LEGACY_SLOT_OF[g.k] || 'body'
      if (used.has(slot)) continue      // 每个部位只熔一件
      used.add(slot)
      const q = LEGACY_COLOR_Q[String(g.c || '').toUpperCase()] !== undefined ? LEGACY_COLOR_Q[String(g.c || '').toUpperCase()] : 0
      await grantItem(c, openid, rollItem(slot, q), 'legacy', now)
      n++
    }
    return n
  })
}

// 境界立绘与光效：图片放在服务器 public/xiu/ 下，小程序用「接口根地址 + 路径」加载（不进小程序包）
const ART_VERSION = '3'
const AURA = ['', '#7fd8e6', '#f2c14e', '#ffb347', '#8fb8ff', '#ffd46b', '#b48cff', '#ffe08a', '#ffffff']

// ---------- 规则 ----------

let rulesCache = { at: 0, value: null }

function normalizeRules(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const [key, , min, max] of RULE_FIELDS) {
    const n = Number(r[key])
    out[key] = Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : DEFAULT_RULES[key]
  }
  const t = Array.isArray(r.thresholds) ? r.thresholds.map(Number) : null
  out.thresholds = validThresholds(t) ? t.map(Math.round) : DEFAULT_RULES.thresholds.slice()
  out.updatedAt = Number(r.updatedAt) || 0
  return out
}

function validThresholds(t) {
  if (!t || t.length !== REALMS.length || t[0] !== 0) return false
  for (let i = 1; i < t.length; i++) {
    // 每个境界至少 3 修为（分三层），且严格递增
    if (!Number.isFinite(t[i]) || t[i] - t[i - 1] < 3 || t[i] > 1e8) return false
  }
  return true
}

async function rulesGet() {
  if (rulesCache.value && Date.now() - rulesCache.at < CACHE_MS) return rulesCache.value
  const value = normalizeRules(await configGet(RULES_KEY))
  rulesCache = { at: Date.now(), value }
  return value
}

// 管理页保存：逐项校验，不合法直接报错（不静默改成默认值，避免管理员以为保存成功）
async function rulesSet(input) {
  const src = input && typeof input === 'object' ? input : {}
  const next = {}
  for (const [key, name, min, max] of RULE_FIELDS) {
    const n = Number(src[key])
    if (!Number.isFinite(n) || n < min || n > max) fail(name + ' 须在 ' + min + '~' + max + ' 之间')
    next[key] = Math.round(n)
  }
  const t = Array.isArray(src.thresholds) ? src.thresholds.map(Number) : []
  if (!validThresholds(t)) fail('境界门槛须为 9 个数字：第一个是 0，之后逐个增大，相邻至少差 3')
  next.thresholds = t.map(Math.round)
  next.updatedAt = Date.now()
  await tx(async c => {
    const row = (await c.query('select value from config where key=$1 for update', [RULES_KEY])).rows[0]
    const previous = normalizeRules(row && row.value)
    const idleKeys = ['idleXpPerHour', 'idleRealmBonus', 'idleStonesPerHour', 'idleHerbHours', 'idleCapHours']
    if (idleKeys.some(key => next[key] !== previous[key]) || String(next.thresholds) !== String(previous.thresholds)) {
      const states = await c.query('select * from xiu_state where idle_from > 0 order by openid for update')
      for (const st of states.rows) await saveIdleSegment(c, st, previous)
    }
    await c.query('insert into config (key,value) values ($1,$2) on conflict (key) do update set value=excluded.value',
      [RULES_KEY, JSON.stringify(next)])
  })
  rulesCache = { at: 0, value: null }
  lastAllSync = 0            // 规则变了：下次看周榜时整店重算
  return normalizeRules(next)
}

// 管理页按玩法模块分组展示规则；没列进任何组的字段落到「其他」，新增字段不会被漏掉
const RULE_GROUPS = [
  { name: '修为 · 友圈打卡', hint: '带照片或视频的打卡每天取最好的一条；现拍全额、相册选的按比例；以前发过的图不计；周天按自然周统计',
    keys: ['checkinImage', 'checkinVideo', 'videoMinSec', 'albumPct', 'coachBonus', 'week3', 'week5', 'newbie'] },
  { name: '修为 · 训练与赛事', hint: '力量 / 运动记录每天算一次，体测按间隔天数算',
    keys: ['strength', 'body', 'bodyGapDays', 'activity', 'challenge', 'competition'] },
  { name: '修为 · 同门互动', hint: '点赞双方都有修为，各有每日上限',
    keys: ['likeGive', 'likeGiveCap', 'likeGet', 'likeGetCap'] },
  { name: '洞府闭关', hint: '离线挂机产出修为、灵石、灵草；不打卡也有，但有封顶小时数',
    keys: ['idleXpPerHour', 'idleRealmBonus', 'idleCapHours', 'idleStonesPerHour', 'idleHerbHours'] },
  { name: '渡劫', hint: '筑基（三九）、金丹（雷火）、元婴（天魔）三重天劫皆为战斗关；化神起自动突破',
    keys: ['tribRetryCheckin'] },
  { name: '秘境', hint: '每天的挑战次数；首通与星级奖励在章节配置里',
    keys: ['mijingFree', 'mijingPerCheckin'] },
  { name: '斗法台', hint: '异步挑战同门分身；胜利与守擂都给灵石',
    keys: ['duelFree', 'duelPerCheckin', 'duelWin', 'duelDefend'] },
  { name: '一次性与阶段修为收益', hint: '秘境首通、训练里程碑凝元丹与训练日闭关顿悟；均按面额直接入账，不受闭关心法和护山大阵倍率影响',
    keys: ['mijingFirstXp', 'milestoneTrainDays', 'pillXp', 'enlightenXp', 'enlightenChance', 'enlightenPity'] }
]

function rulesDescribe() {
  const fields = RULE_FIELDS.map(([key, name, min, max]) => ({ key, name, min, max, def: DEFAULT_RULES[key] }))
  const grouped = new Set(RULE_GROUPS.flatMap(g => g.keys))
  const groups = RULE_GROUPS.map(g => Object.assign({}, g))
  const rest = fields.filter(f => !grouped.has(f.key)).map(f => f.key)
  if (rest.length) groups.push({ name: '其他', hint: '', keys: rest })
  return {
    fields,
    groups,
    realms: REALMS,
    defaults: DEFAULT_RULES,
    // 写在代码里、随版本发布的内容（改要发版），管理页只读展示，方便核对现在线上有什么
    catalog: {
      tribs: Object.keys(TRIBS).map(r => {
        const t = TRIBS[r]
        return { realm: REALMS[Number(r)], name: t.name, boss: t.bossName, elem: t.bossElem, strikes: t.strikes }
      }),
      spells: SPELLS.map(x => ({ name: x.name, elem: x.elem, realm: REALMS[x.realm], cd: x.cd, desc: x.desc })),
      spellRule: '法术槽：淬体 1、练气 2、筑基 3、金丹起 4；升级花费 30×当前等级 灵石，最高 ' + SPELL_MAX_LV + ' 级',
      mijing: Object.keys(MIJING).map(n => {
        const m = MIJING[n]
        return { chapter: Number(n), name: m.name, elem: m.elem, realm: REALMS[m.realm], boss: m.bossName, terrain: m.terrain === 'ice' ? '冰面' : (m.terrain === 'lava' ? '岩浆' : (m.terrain === 'blade' ? '古战剑意' : '')) }
      }),
      items: {
        slots: ITEM_SLOTS.map(x => ({ name: x.name, stat: STAT_NAME[x.stat], vals: x.vals })),
        quality: QUALITY,
        salvage: SALVAGE,
        bagCap: BAG_CAP
      }
    }
  }
}

// ---------- 境界换算 ----------

function realmOf(total, thresholds) {
  const t = thresholds || DEFAULT_RULES.thresholds
  const xp = Math.max(0, Math.floor(Number(total) || 0))
  let realm = 0
  for (let i = t.length - 1; i >= 0; i--) {
    if (xp >= t[i]) { realm = i; break }
  }
  if (realm === t.length - 1) {
    return {
      total: xp, realm, layer: 0, level: MAX_LEVEL,
      name: REALMS[realm], fullName: REALMS[realm],
      nextName: '', nextAt: 0, need: 0, pct: 100, layerFrom: t[realm]
    }
  }
  const size = (t[realm + 1] - t[realm]) / 3
  const layer = Math.min(2, Math.floor((xp - t[realm]) / size))
  const from = Math.round(t[realm] + layer * size)
  const nextAt = layer < 2 ? Math.round(t[realm] + (layer + 1) * size) : t[realm + 1]
  const nextName = layer < 2 ? REALMS[realm] + LAYERS[layer + 1] : REALMS[realm + 1] + (realm + 1 === REALMS.length - 1 ? '' : LAYERS[0])
  return {
    total: xp,
    realm,
    layer,
    level: realm * 3 + layer,
    name: REALMS[realm],
    fullName: REALMS[realm] + LAYERS[layer],
    nextName,
    nextAt,
    need: nextAt - xp,
    pct: Math.max(0, Math.min(100, Math.floor((xp - from) * 100 / Math.max(1, nextAt - from)))),
    layerFrom: from,
    bigNext: layer === 2      // 下一次是大境界突破
  }
}

// 有效上限：从 realm_cap 起，下一境界没有实现天劫的就一路放行
function effCap(cap) {
  if (cap === null || cap === undefined || cap < 0) return REALMS.length - 1
  let c = cap
  while (c < REALMS.length - 1 && !TRIBS[c + 1]) c++
  return c
}

// 带渡劫门槛的境界：修为够了下一个大境界、但还没渡劫的，停在当前境界后期、进度满
function realmCapped(total, capRaw, thresholds) {
  const t = thresholds || DEFAULT_RULES.thresholds
  const r = realmOf(total, t)
  const cap = effCap(capRaw)
  if (r.realm <= cap) return Object.assign(r, { blocked: false, cap })
  const at = realmOf(t[cap + 1] - 1, t)
  return Object.assign(at, {
    total: r.total, blocked: true, cap,
    need: 0, pct: 100, overflow: r.total - t[cap + 1],
    nextName: REALMS[cap + 1] + LAYERS[0],
    trib: TRIBS[cap + 1] ? { tier: cap + 1, name: TRIBS[cap + 1].name } : null
  })
}

// 一次性/阶段修为变化快照：用于结算页/洞府直接呈现「获得多少修为、境界进度从多少涨到多少、是否达到渡劫门槛」
function xpProgressOf(beforeTotal, afterTotal, capRaw, thresholds, gained, reason) {
  const t = thresholds || DEFAULT_RULES.thresholds
  const snap = (xp) => {
    const r = realmCapped(xp, capRaw, t)
    const target = r.blocked
      ? (t[r.cap + 1] || r.total)
      : (r.realm + 1 < t.length ? t[r.realm + 1] : r.total)
    const pct = target > 0 ? Math.min(100, Math.round(r.total * 100 / target)) : 100
    return {
      total: r.total,
      target,
      pct,
      realm: r.realm,
      level: r.level,
      fullName: r.fullName,
      nextName: r.nextName || '',
      need: r.need || 0,
      blocked: !!r.blocked,
      tribName: r.trib ? r.trib.name : ''
    }
  }
  const before = snap(beforeTotal)
  const after = snap(afterTotal)
  const nextText = after.blocked
    ? '修为已圆满，可前往问天峰'
    : (after.need > 0 ? '距' + after.nextName + '还差 ' + after.need + ' 修为' : '已飞升，功德圆满')
  return {
    gained: Math.max(0, Math.round(Number(gained) || 0)),
    reason: String(reason || ''),
    before,
    after,
    breakthroughReady: after.blocked,
    justReady: !before.blocked && after.blocked,
    realmUp: after.level > before.level,
    nextText
  }
}

function levelName(level) {
  const lv = Math.max(0, Math.min(MAX_LEVEL, Number(level) || 0))
  const realm = Math.floor(lv / 3)
  if (realm === REALMS.length - 1) return REALMS[realm]
  return REALMS[realm] + LAYERS[lv % 3]
}

// 形象：会员自选优先，其次资料里的性别
// 战斗里的纸娃娃外观（pages/trib/fighter.js）：体型、衣着档、法袍品质（换色）、发型（还没开放自选，空 = 该体型默认发型）
function lookOf(figure, stats, st) {
  return { body: figure === 'f' ? 'f' : 'm', outfit: (stats && stats.outfit) || 0, q: (stats && stats.outfitQ) || 0, hair: (st && st.hair) || '', weapon: (stats && stats.weapon) || null }
}

function figureOf(st, gender) {
  const f = st && st.figure
  if (f === 'f' || f === 'm') return f
  return gender === 'female' ? 'f' : 'm'
}

function artOf(realm, gender) {
  // 男修 /xiu/realms/1~9.png，女修 /xiu/realms/f/1~9.png（资料里性别为女的会员用女修；未填性别按男修）
  const dir = gender === 'female' && FEMALE_ART ? 'realms/f' : 'realms'
  return {
    portrait: '/xiu/' + dir + '/' + (realm + 1) + '.png?v=' + ART_VERSION,
    faxiang: realm >= 5 ? '/xiu/fx/faxiang.png?v=' + ART_VERSION : '',
    aura: AURA[realm] || '',
    bg: '/xiu/bg/dongfu.png?v=' + ART_VERSION
  }
}
const FEMALE_ART = true

// ---------- 日期 ----------

function mondayOf(dateStr) {
  const d = Date.parse(dateStr + 'T00:00:00Z')
  if (!Number.isFinite(d)) return dateStr
  const dow = (new Date(d).getUTCDay() + 6) % 7
  return new Date(d - dow * DAY).toISOString().slice(0, 10)
}

function addDays(dateStr, n) {
  return new Date(Date.parse(dateStr + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
}

function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY)
}

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

// ---------- 推导账本 ----------

// 一条动态当天能算多少打卡修为：有合格视频取视频分，有图片（或过短的视频）取图片分，纯文字 0。
// 防刷：以前发过的图（dup）不计；相册选的（src = album）按 albumPct% 计，教练代发的不打折。
// 返回 { value, video, album }，多个文件取分最高的那个。
function checkinScore(media, rules, byCoach) {
  let best = { value: 0, video: false, album: false }
  for (const m of Array.isArray(media) ? media : []) {
    if (!m || !m.fileID || m.dup) continue
    const video = m.type === 'video' && (Number(m.duration) || 0) >= rules.videoMinSec
    const album = m.src === 'album' && !byCoach
    let value = video ? rules.checkinVideo : rules.checkinImage
    if (album) value = Math.round(value * rules.albumPct / 100)
    if (value > best.value) best = { value, video, album }
  }
  return best
}
function checkinValue(media, rules, byCoach) {
  return checkinScore(media, rules, byCoach).value
}

// 发帖后给会员的一句说明：为什么这条打卡没给满修为（没有要说的返回 ''）
function checkinNote(media, rules, byCoach) {
  const list = (Array.isArray(media) ? media : []).filter(m => m && m.fileID)
  if (!list.length) return ''
  if (list.every(m => m.dup)) return '这张图以前发过，这次不计打卡修为。现拍一张就能算。'
  const s = checkinScore(list, rules, byCoach)
  if (s.album && rules.albumPct < 100) {
    return '相册选的图打卡修为按 ' + rules.albumPct + '% 计。用「拍摄打卡」现拍可得全额。'
  }
  return ''
}

/**
 * 按规则算出这些会员「应有的」全部账本条目（纯读业务表）
 * 返回 [{ id, openid, source, ref, amount, date, week, note }]
 */
async function computeEntries(openids, rules) {
  const ids = Array.from(new Set(openids)).filter(Boolean)
  if (!ids.length) return []
  const [moments, likes, coaches, strength, body, activity, challenges, comps, claims] = await Promise.all([
    query(
      `select id, openid, media, coach_id, liked_by, date, created_at from moments
        where status = 'normal' and openid = any($1::text[])
          and id not in (select moment_id from xiu_void)
        order by created_at asc`, [ids]),
    // 我给别人的打卡点赞（只算带图 / 视频的动态，自己给自己点赞不算）
    query(
      `select m.date, l.v as liker from moments m
        cross join lateral jsonb_array_elements_text(m.liked_by) l(v)
        where m.status = 'normal' and exists (select 1 from jsonb_array_elements(m.media) e where coalesce(e->>'dup', '') <> 'true')
          and l.v = any($1::text[]) and l.v <> m.openid
          and m.id not in (select moment_id from xiu_void)`, [ids]),
    query("select openid from members where role in ('coach', 'admin')"),
    query('select openid, date from strength_records where openid = any($1::text[]) group by openid, date', [ids]),
    query('select id, openid, date, measured_at, created_at from body_records where openid = any($1::text[]) order by openid, date, measured_at', [ids]),
    query('select openid, date from activity_records where openid = any($1::text[]) group by openid, date', [ids]),
    query(
      `select id, challenger, opponent, judged_at, finished_at from challenges
        where status = 'judged' and (challenger = any($1::text[]) or opponent = any($1::text[]))`, [ids]),
    query(
      `select competition_id, openid, min(coalesce(nullif(recorded_at, 0), created_at)) as at
         from competition_entries where openid = any($1::text[]) group by competition_id, openid`, [ids]),
    // 洞府闭关等「领取」类收获里的修为
    query('select id, openid, kind, xp, note, created_at from xiu_claims where openid = any($1::text[]) and xp > 0', [ids])
  ])
  const coachSet = new Set(coaches.rows.map(r => r.openid))
  const out = []
  const push = (openid, source, key, amount, date, ref, note) => {
    if (!(amount > 0) || !isDate(date)) return
    out.push({
      id: openid + ':' + source + ':' + key,
      openid, source, ref: String(ref || ''), amount: Math.round(amount),
      date, week: mondayOf(date), note: String(note || '')
    })
  }

  // ---- 打卡（每天取最好的一条动态） / 师父确认 / 周天 / 新手礼 / 被点赞 ----
  const byMemberDay = new Map()      // openid -> Map(date -> {value, ref, coach, likesGot})
  for (const m of moments.rows) {
    // 旧代发沿用当时的奖励；修炼页新记录按会员自发计分。
    const legacyCoachPost = !!m.coach_id && !(m.media || []).some(item => item && item.training)
    const score = checkinScore(m.media, rules, legacyCoachPost)
    const value = score.value
    if (!value) continue
    if (!byMemberDay.has(m.openid)) byMemberDay.set(m.openid, new Map())
    const days = byMemberDay.get(m.openid)
    const day = days.get(m.date) || { value: 0, ref: '', video: false, album: false, coach: false, likesGot: 0 }
    if (value > day.value) {
      day.value = value
      day.ref = m.id
      day.video = score.video && rules.checkinVideo > rules.checkinImage
      day.album = score.album
    }
    const likedBy = Array.isArray(m.liked_by) ? m.liked_by : []
    if (legacyCoachPost || likedBy.some(x => x !== m.openid && coachSet.has(x))) day.coach = true
    day.likesGot += likedBy.filter(x => x !== m.openid).length
    days.set(m.date, day)
  }
  for (const [openid, days] of byMemberDay) {
    const dates = Array.from(days.keys()).sort()
    const weeks = new Map()
    dates.forEach((date, i) => {
      const d = days.get(date)
      push(openid, 'checkin', date, d.value, date, d.ref,
        (d.video ? '发视频打卡' : '发图片打卡') + (d.album ? '（相册 ' + rules.albumPct + '%）' : ''))
      if (d.coach) push(openid, 'coach', date, rules.coachBonus, date, d.ref, '教练代发或点赞确认')
      if (d.likesGot) {
        push(openid, 'like_get', date, Math.min(d.likesGot * rules.likeGet, rules.likeGetCap), date, '',
          '当天打卡获赞 ' + d.likesGot + ' 个')
      }
      if (i === 0) push(openid, 'newbie', 'first', rules.newbie, date, d.ref, '第一次打卡')
      const wk = mondayOf(date)
      if (!weeks.has(wk)) weeks.set(wk, [])
      weeks.get(wk).push(date)
    })
    for (const [wk, list] of weeks) {
      // 第 3 / 第 5 个打卡日当天入账
      if (list.length >= 3) push(openid, 'week3', wk, rules.week3, list[2], '', '本周打卡满 3 天')
      if (list.length >= 5) push(openid, 'week5', wk, rules.week5, list[4], '', '本周打卡满 5 天')
    }
  }

  // ---- 给同门点赞（按被点赞动态的日期计，每天封顶） ----
  const giveByDay = new Map()
  for (const r of likes.rows) {
    const key = r.liker + '|' + r.date
    giveByDay.set(key, (giveByDay.get(key) || 0) + 1)
  }
  for (const [key, n] of giveByDay) {
    const [openid, date] = key.split('|')
    push(openid, 'like_give', date, Math.min(n * rules.likeGive, rules.likeGiveCap), date, '', '点赞 ' + n + ' 个')
  }

  // ---- 力量 / 运动：每天 1 次 ----
  for (const r of strength.rows) push(r.openid, 'strength', r.date, rules.strength, r.date, '', '录入力量成绩')
  for (const r of activity.rows) push(r.openid, 'activity', r.date, rules.activity, r.date, '', '记录运动')

  // ---- 体测：距上一次计分的体测满 bodyGapDays 天才再计 ----
  let lastBody = { openid: '', date: '' }
  for (const r of body.rows) {
    const date = isDate(r.date) ? r.date : cnDate(Number(r.measured_at) || Number(r.created_at) || 0)
    if (lastBody.openid === r.openid && lastBody.date && daysBetween(lastBody.date, date) < rules.bodyGapDays) continue
    push(r.openid, 'body', r.id, rules.body, date, r.id, '录入体测')
    lastBody = { openid: r.openid, date }
  }

  // ---- 完成挑战 / 参加竞赛：每场 1 次 ----
  const idSet = new Set(ids)
  for (const c of challenges.rows) {
    const date = cnDate(Number(c.judged_at) || Number(c.finished_at) || Date.now())
    for (const who of [c.challenger, c.opponent]) {
      if (idSet.has(who)) push(who, 'challenge', c.id, rules.challenge, date, c.id, '完成一场会员挑战')
    }
  }
  for (const r of comps.rows) {
    push(r.openid, 'competition', r.competition_id, rules.competition, cnDate(Number(r.at) || Date.now()), r.competition_id, '参加竞赛')
  }
  for (const c of claims.rows) {
    push(c.openid, c.kind, c.id, c.xp, cnDate(Number(c.created_at) || Date.now()), c.id, c.note)
  }
  return out
}

/**
 * 同步这些会员的账本：差异写入 xiu_ledger，并刷新 xiu_state.total
 * 全局 advisory 锁串行化，避免两次同步交错时互相删掉对方刚写的条目
 */
async function syncMembers(openids, now) {
  const testSet = await testAccounts.getTestSet()
  const ids = Array.from(new Set(openids)).filter(id => id && !testSet.has(id))
  if (!ids.length) return 0
  const t = now || Date.now()
  const rules = await rulesGet()
  const entries = await computeEntries(ids, rules)
  await tx(async c => {
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ledger_sync'))")
    await c.query(
      'delete from xiu_ledger where openid = any($1::text[]) and not (id = any($2::text[]))',
      [ids, entries.map(e => e.id)]
    )
    if (entries.length) {
      await c.query(
        `insert into xiu_ledger (id, openid, source, ref, amount, date, week, note, created_at)
         select x.id, x.openid, x.source, x.ref, x.amount, x.date, x.week, x.note, $2
           from jsonb_to_recordset($1::jsonb) as x(id text, openid text, source text, ref text,
                                                   amount int, date text, week text, note text)
         on conflict (id) do update set
           amount = excluded.amount, date = excluded.date, week = excluded.week,
           ref = excluded.ref, note = excluded.note
         where (xiu_ledger.amount, xiu_ledger.date, xiu_ledger.ref, xiu_ledger.note)
               is distinct from (excluded.amount, excluded.date, excluded.ref, excluded.note)`,
        [JSON.stringify(entries), t]
      )
    }
    const totals = new Map()
    for (const e of entries) totals.set(e.openid, (totals.get(e.openid) || 0) + e.amount)
    const active = await c.query('select * from xiu_state where openid = any($1::text[]) and idle_from > 0 order by openid for update', [ids])
    for (const st of active.rows) {
      const next = totals.get(st.openid) || 0
      if (next !== st.total && realmCapped(next, st.realm_cap, rules.thresholds).realm !== realmCapped(st.total, st.realm_cap, rules.thresholds).realm) {
        await saveIdleSegment(c, st, rules)
      }
    }
    await c.query(
      `insert into xiu_state (openid, total, synced_at)
       select o, coalesce((select sum(amount) from xiu_ledger l where l.openid = o), 0), $2
         from unnest($1::text[]) as o
       on conflict (openid) do update set total = excluded.total, synced_at = excluded.synced_at`,
      [ids, t]
    )
    // 渡劫门槛上线前就有的修为：按当时达到的境界定好上限（至少练气），老会员不会被降级
    await c.query(
      `update xiu_state s set realm_cap = greatest(1, (select count(*) from unnest($2::int[]) th where th <= s.total)::int - 1)
        where s.openid = any($1::text[]) and s.realm_cap < 0`,
      [ids, rules.thresholds]
    )
  })
  return entries.length
}

let lastAllSync = 0
// 某会员某一天入账的修为合计（发动态后提示「修为 +N」用）
async function dayTotal(openid, date) {
  const r = (await query('select coalesce(sum(amount), 0)::int as n from xiu_ledger where openid = $1 and date = $2', [openid, date])).rows[0]
  return r ? r.n : 0
}

async function syncAll(force) {
  const now = Date.now()
  if (!force && now - lastAllSync < ALL_SYNC_MS) return false
  lastAllSync = now
  const ids = (await query('select openid from members where not is_test')).rows.map(r => r.openid)
  await syncMembers(ids, now)
  return true
}

// ---------- 查询 ----------

async function stateOf(openid) {
  const r = (await query('select * from xiu_state where openid = $1', [openid])).rows[0]
  return r || { openid, total: 0, seen_level: 0, welcomed: false }
}

// 「再练 N 次」：一次训练大约能涨多少修为。
// 只算每次训练都会有的来源（打卡、师父确认、周天、力量、运动、点赞），按最近 28 天每个打卡日平均；
// 体测、挑战、竞赛、新手礼这些一次性的大额不摊进去，否则会把「再练几次」估得太少。
// 结果夹在 [一次打卡基础分, 2 倍] 之间：宁可多说一两次，也不让会员练完发现还差很多。
const PER_SESSION_SOURCES = ['checkin', 'coach', 'week3', 'week5', 'strength', 'activity', 'like_give', 'like_get']
async function perSession(openid, today, rules) {
  const since = addDays(today, -27)
  const r = (await query(
    `select coalesce(sum(amount) filter (where source = any($4::text[])), 0)::int as xp,
            count(distinct date) filter (where source = 'checkin')::int as days
       from xiu_ledger where openid = $1 and date >= $2 and date <= $3`, [openid, since, today, PER_SESSION_SOURCES]
  )).rows[0]
  const base = Math.max(1, rules.checkinImage || 100)
  if (!r || !r.days) return base
  return Math.max(base, Math.min(base * 2, Math.round(r.xp / r.days)))
}

async function weekGainAndRank(openid, week) {
  const rows = (await query(
    `select l.openid, sum(l.amount)::int as gain
       from xiu_ledger l join members m on m.openid = l.openid
      where l.week = $1 and not m.is_test group by l.openid having sum(l.amount) > 0 order by gain desc`, [week]
  )).rows
  const idx = rows.findIndex(r => r.openid === openid)
  return { gain: idx >= 0 ? rows[idx].gain : 0, rank: idx >= 0 ? idx + 1 : 0, players: rows.length }
}

function entryView(e) {
  return {
    id: e.id,
    source: e.source,
    sourceName: SOURCE_NAMES[e.source] || e.source,
    amount: e.amount,
    date: e.date,
    note: e.note || ''
  }
}

function statusView(st, rules, gender, sessionXp) {
  const r = realmCapped(st.total, st.realm_cap, rules.thresholds)
  const sessions = r.need > 0 ? Math.max(1, Math.ceil(r.need / Math.max(1, sessionXp))) : 0
  let hint = r.need > 0 ? '再练 ' + sessions + ' 次，突破' + r.nextName : '已飞升，功德圆满'
  if (r.blocked) hint = '修为已满，渡过' + (r.trib ? r.trib.name : '天劫') + '即可突破' + r.nextName
  return Object.assign(r, {
    sessions,
    // 一句话提示：再练 4 次，突破筑基中期
    hint,
    art: artOf(r.realm, gender)
  })
}

// ---------- 洞府闭关 / 钱包 ----------

const IDLE_METHODS = [
  { key: 'tuna', name: '吐纳诀', grade: '凡品', base: 5, cost: 0 },
  { key: 'ningxi', name: '凝息诀', grade: '玄品', base: 10, cost: 30 },
  { key: 'guiyuan', name: '归元经', grade: '地品', base: 15, cost: 90 },
  { key: 'taixu', name: '太虚心经', grade: '天品', base: 20, cost: 180 }
]

function methodPct(book, level) { return book.base + (level - 1) * 2.5 }

function idleAmounts(idleFrom, now, rules, saved, rates) {
  const end = Math.min(now, idleFrom + rules.idleCapHours * HOUR)
  const hours = idleFrom ? Math.max(0, end - Math.max(idleFrom, saved.at || 0)) / HOUR : 0
  return {
    xp: (saved.xp || 0) + hours * rates.xp,
    stones: (saved.stones || 0) + hours * rates.stones,
    herbs: (saved.herbs || 0) + hours * rates.herbs
  }
}

function idleRates(realm, rules, bonus, pct) {
  const ward = 1 + bonus / 100
  return {
    xp: rules.idleXpPerHour * (1 + rules.idleRealmBonus * realm / 100) * (1 + pct / 100) * ward,
    stones: rules.idleStonesPerHour * ward,
    herbs: ward / rules.idleHerbHours
  }
}

function activePct(st) {
  const book = IDLE_METHODS.find(b => b.key === st.idle_method)
  return book ? methodPct(book, st.idle_books[book.key]) : 0
}

// 持有状态行锁时结存旧倍率的未取整收益。idle_from 始终保留原始封顶起点。
async function saveIdleSegment(c, st, rules) {
  if (!st.idle_from) return
  const realm = realmCapped(st.total, st.realm_cap, rules.thresholds).realm
  const rates = idleRates(realm, rules, idleBonusOf(st, realm), activePct(st))
  const saved = st.idle_saved || {}
  const at = Math.max(Date.now(), saved.at || 0)
  const amounts = idleAmounts(st.idle_from, at, rules, saved, rates)
  await c.query('update xiu_state set idle_saved = $2 where openid = $1', [st.openid, JSON.stringify({ at, ...amounts })])
}

function idleView(idleFrom, realm, rules, now, bonus = 0, st = {}) {
  const k = 1 + (Number(bonus) || 0) / 100
  const hours = idleFrom ? Math.max(0, Math.min(rules.idleCapHours, (now - idleFrom) / HOUR)) : 0
  const pct = activePct(st)
  const rates = idleRates(realm, rules, bonus, pct)
  const amounts = idleAmounts(idleFrom, now, rules, st.idle_saved || {}, rates)
  const books = IDLE_METHODS.map(book => {
    const level = (st.idle_books || {})[book.key] || 0
    const nextPct = methodPct(book, level ? Math.min(9, level + 1) : 1)
    const nextRate = idleRates(realm, rules, bonus, nextPct).xp
    return { ...book, level, active: book.key === st.idle_method, pct: methodPct(book, level || 1),
      upgradeCost: level * 2, nextRate: nextRate.toFixed(2),
      capExtra: ((nextRate - rates.xp) * rules.idleCapHours).toFixed(2) }
  })
  return {
    books, active: st.idle_method || '', base: rules.idleXpPerHour, rate: rates.xp.toFixed(2),
    realmFactor: 1 + rules.idleRealmBonus * realm / 100, methodFactor: 1 + pct / 100, wardFactor: k,
    hours: Math.floor(hours * 10) / 10,
    xp: Math.floor(amounts.xp),
    stones: Math.floor(amounts.stones),
    herbs: Math.floor(amounts.herbs),
    bonus: bonus || 0,
    full: hours >= rules.idleCapHours,
    cap: rules.idleCapHours,
    since: idleFrom,
    // 还要多久攒满（分钟），给前端倒计时用
    fullInMin: Math.max(0, Math.ceil((rules.idleCapHours - hours) * 60))
  }
}

async function walletOf(openid) {
  const r = (await query(
    `select coalesce(sum(stones), 0)::int as stones, coalesce(sum(herbs), 0)::int as herbs,
            coalesce(sum(scrolls), 0)::int as scrolls, coalesce(sum(pills), 0)::int as pills
       from xiu_claims where openid = $1`,
    [openid]
  )).rows[0]
  return { stones: r ? r.stones : 0, herbs: r ? r.herbs : 0, scrolls: r ? r.scrolls : 0, pills: r ? r.pills : 0 }
}

const TRAIN_DAY_SOURCES = ['checkin', 'strength', 'activity']

// 累计有效训练日（打卡 / 力量 / 运动，按日去重；漏练一天也保留历史累计进度）
async function trainDaysOf(openid) {
  const r = (await query(
    `select count(distinct date)::int as n from xiu_ledger where openid = $1 and source = any($2::text[])`,
    [openid, TRAIN_DAY_SOURCES]
  )).rows[0]
  return r ? r.n : 0
}

async function hasTrainedOn(openid, dateStr) {
  const r = (await query(
    `select 1 from xiu_ledger where openid = $1 and source = any($2::text[]) and date = $3 limit 1`,
    [openid, TRAIN_DAY_SOURCES, dateStr]
  )).rows
  return r.length > 0
}

// 洞府一次性收益概览：7日训练里程碑 + 老会员秘境首通补领 + 活跃活动礼包
async function milestonesOf(openid, rules, isTestMember) {
  const targetDays = rules.milestoneTrainDays || 7
  const pillXp = rules.pillXp || 100
  const firstXp = rules.mijingFirstXp || 0
  const [trainDays, claims, cleared, gifts] = await Promise.all([
    trainDaysOf(openid),
    query(
      `select ref from xiu_claims where openid = $1 and (ref like 'milestone:%' or ref like 'mijing_first:%' or ref like 'gift:%')`,
      [openid]
    ),
    query(`select distinct chapter from xiu_mijing where openid = $1 and status = 'win' order by chapter asc`, [openid]),
    query(`select code, title, pills, note from xiu_gifts where active = true order by created_at desc limit 20`)
  ])
  const refs = new Set(claims.rows.map(r => r.ref))
  const trainClaimed = refs.has('milestone:train7:' + openid)
  const unclaimedMijingFirst = firstXp > 0
    ? cleared.rows
      .map(r => Number(r.chapter))
      .filter(ch => MIJING[ch] && !refs.has('mijing_first:' + openid + ':' + ch))
      .map(ch => ({ chapter: ch, name: MIJING[ch].name, bossName: MIJING[ch].bossName, xp: firstXp }))
    : []
  const unclaimedGifts = gifts.rows
    .filter(g => !refs.has('gift:' + openid + ':' + g.code))
    .map(g => ({ code: g.code, title: g.title, pills: Number(g.pills) || 1, note: g.note || '' }))
  return {
    trainDays,
    targetDays,
    pillXp,
    reached: trainDays >= targetDays,
    claimed: trainClaimed,
    canClaim: !isTestMember && trainDays >= targetDays && !trainClaimed,
    unclaimedMijingFirst: isTestMember ? [] : unclaimedMijingFirst,
    unclaimedGifts: isTestMember ? [] : unclaimedGifts
  }
}

// 第一次打开修炼页时开始闭关计时（之前的离线时间不补，避免一上来就白送 12 小时）
async function ensureIdleStart(openid, now) {
  await query(
    `insert into xiu_state (openid, idle_from) values ($1, $2)
     on conflict (openid) do update set idle_from = $2 where xiu_state.idle_from = 0`, [openid, now]
  )
}

async function xiuIdleClaim({ me }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  if (me.isTest) {
    const rules = await rulesGet()
    const st = await stateOf(me._id)
    const realm = realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    const v = idleView(Number(st.idle_from) || 0, realm, rules, now, idleBonusOf(st, realm), st)
    return { xp: 0, stones: 0, herbs: 0, hours: v.hours, wallet: await walletOf(me._id), testAccount: true, note: '测试账号不发放真实收益' }
  }
  await syncMembers([me._id], now)
  await ensureIdleStart(me._id, now)
  const rules = await rulesGet()
  const today = cnDate(now)
  const trainedToday = await hasTrainedOn(me._id, today)
  const got = await tx(async c => {
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const beforeTotal = Number(st.total) || 0
    const realmCap = st.realm_cap
    const realm = realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    const claimAt = Math.max(Date.now(), st.idle_from, st.idle_saved.at || 0)
    const v = idleView(st.idle_from, realm, rules, claimAt, idleBonusOf(st, realm), st)
    if (v.xp < 1 && v.stones < 1 && v.herbs < 1) fail('刚收过，再闭关一会儿')
    const note = '闭关 ' + v.hours + ' 小时' + (v.full ? '（已攒满）' : '') + (v.bonus ? '，护山大阵 +' + v.bonus + '%' : '')
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, note, ref, created_at)
       values ($1, $2, 'idle', $3, $4, $5, $6, $7, $8)`,
      [newId(), me._id, v.xp, v.stones, v.herbs, note, 'idle:' + me._id + ':' + st.idle_from, now]
    )
    // 顿悟机缘：完成当日首次有效训练后，收取闭关时自动判定（每天最多判 1 次；20% 概率 +40 修为，连续 4 天未触发第 5 次必得）
    let enlighten = null
    let nextMiss = Number(st.enlighten_miss) || 0
    let nextLastDate = st.enlighten_last_date || ''
    if (trainedToday && nextLastDate !== today && rules.enlightenXp > 0) {
      const pityNeed = Math.max(1, Number(rules.enlightenPity) || 5)
      const pityHit = (nextMiss + 1) >= pityNeed
      const chance = Math.max(0, Math.min(100, Number(rules.enlightenChance) || 0))
      const triggered = pityHit || (Math.random() * 100 < chance)
      nextLastDate = today
      nextMiss = triggered ? 0 : (nextMiss + 1)
      if (triggered) {
        const eNote = pityHit ? '久练积淀，闭关顿悟' : '今日勤修有感，闭关顿悟'
        const ins = await c.query(
          `insert into xiu_claims (id, openid, kind, xp, stones, herbs, note, ref, created_at)
           values ($1, $2, 'enlighten', $3, 0, 0, $4, $5, $6) on conflict do nothing returning id`,
          [newId(), me._id, rules.enlightenXp, eNote, 'enlighten:' + me._id + ':' + today, now]
        )
        if (ins.rowCount) {
          enlighten = { triggered: true, xp: rules.enlightenXp, pity: pityHit, reason: eNote }
        }
      } else {
        enlighten = { triggered: false, xp: 0, miss: nextMiss, pityNeed }
      }
    }
    await c.query(
      "update xiu_state set idle_from = $2, idle_saved = '{}', enlighten_miss = $3, enlighten_last_date = $4 where openid = $1",
      [me._id, claimAt, nextMiss, nextLastDate]
    )
    return Object.assign({}, v, { beforeTotal, realmCap, enlighten })
  })
  await syncMembers([me._id])
  const afterSt = await stateOf(me._id)
  const xpProgress = got.enlighten && got.enlighten.triggered
    ? xpProgressOf(got.beforeTotal, afterSt.total, got.realmCap, rules.thresholds, got.xp + got.enlighten.xp, got.enlighten.reason + '（含闭关所得）')
    : null
  return {
    xp: got.xp, stones: got.stones, herbs: got.herbs, hours: got.hours,
    enlighten: got.enlighten,
    xpProgress,
    wallet: await walletOf(me._id)
  }
}

// 主线训练里程碑：累计完成 N 个有效训练日，宗门赠凝元丹 ×1（老会员自动可补领；修为在服丹时入账）
async function xiuMilestoneClaim({ me }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  if (me.isTest) {
    return { testAccount: true, pills: 0, note: '测试账号不发放里程碑奖励', wallet: await walletOf(me._id) }
  }
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const target = rules.milestoneTrainDays || 7
  const days = await trainDaysOf(me._id)
  if (days < target) fail('还差 ' + (target - days) + ' 个有效训练日才能领取凝元丹（当前 ' + days + ' / ' + target + ' 天）')
  const ref = 'milestone:train7:' + me._id
  await tx(async c => {
    const ins = await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, pills, note, ref, created_at)
       values ($1, $2, 'milestone', 0, 0, 0, 1, $3, $4, $5) on conflict do nothing returning id`,
      [newId(), me._id, '累计完成 ' + target + ' 个有效训练日，宗门赠凝元丹', ref, now]
    )
    if (!ins.rowCount) fail('这份训练里程碑奖励已经领过了')
  })
  return {
    pills: 1,
    pillXp: rules.pillXp || 100,
    trainDays: days,
    targetDays: target,
    wallet: await walletOf(me._id)
  }
}

// 服用凝元丹：修为按面额直接入账（+pillXp），不受闭关心法与护山大阵倍率影响
async function xiuPillUse({ me }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  if (me.isTest) {
    return { testAccount: true, xp: 0, note: '测试账号服丹不入真实修为', wallet: await walletOf(me._id) }
  }
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const pillXp = rules.pillXp || 100
  const meta = await tx(async c => {
    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const st = (await c.query('select total, realm_cap from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const bal = (await c.query('select coalesce(sum(pills), 0)::int as pills from xiu_claims where openid = $1', [me._id])).rows[0]
    if (bal.pills < 1) fail('没有凝元丹了：累计完成 ' + (rules.milestoneTrainDays || 7) + ' 个有效训练日可获赠')
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, pills, note, ref, created_at)
       values ($1, $2, 'pill', $3, -1, '服用凝元丹', '', $4)`,
      [newId(), me._id, pillXp, now]
    )
    return { beforeTotal: Number(st.total) || 0, realmCap: st.realm_cap }
  })
  await syncMembers([me._id], now)
  const afterSt = await stateOf(me._id)
  return {
    xp: pillXp,
    wallet: await walletOf(me._id),
    xpProgress: xpProgressOf(meta.beforeTotal, afterSt.total, meta.realmCap, rules.thresholds, pillXp, '服用凝元丹')
  }
}

// 秘境首通修为补领（已有首通记录的老会员可一键补领一次，每章首领限一次）
async function xiuMijingFirstClaim({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  if (me.isTest) {
    return { testAccount: true, xp: 0, claimed: [], note: '测试账号不参与补领' }
  }
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const firstXp = rules.mijingFirstXp || 0
  if (!(firstXp > 0)) fail('当前未开启秘境首通修为奖励')
  const wantChapter = data && data.chapter ? Math.floor(Number(data.chapter)) : 0
  const res = await tx(async c => {
    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const st = (await c.query('select total, realm_cap from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const cleared = (await c.query(
      `select distinct chapter from xiu_mijing where openid = $1 and status = 'win' order by chapter asc`,
      [me._id]
    )).rows.map(r => Number(r.chapter)).filter(ch => MIJING[ch] && (!wantChapter || ch === wantChapter))
    const claimed = []
    let totalXp = 0
    for (const ch of cleared) {
      const ref = 'mijing_first:' + me._id + ':' + ch
      const ins = await c.query(
        `insert into xiu_claims (id, openid, kind, xp, note, ref, created_at)
         values ($1, $2, 'mijing_first', $3, $4, $5, $6) on conflict do nothing returning id`,
        [newId(), me._id, firstXp, '首次击败' + MIJING[ch].bossName + '（首通补领）', ref, now]
      )
      if (ins.rowCount) {
        claimed.push({ chapter: ch, name: MIJING[ch].name, bossName: MIJING[ch].bossName, xp: firstXp })
        totalXp += firstXp
      }
    }
    if (!claimed.length) fail('没有可补领的秘境首通修为')
    return { beforeTotal: Number(st.total) || 0, realmCap: st.realm_cap, claimed, totalXp }
  })
  await syncMembers([me._id], now)
  const afterSt = await stateOf(me._id)
  const reason = res.claimed.length === 1
    ? '首次击败' + res.claimed[0].bossName
    : '秘境首通补领（' + res.claimed.map(x => x.bossName).join('、') + '）'
  return {
    xp: res.totalXp,
    claimed: res.claimed,
    xpProgress: xpProgressOf(res.beforeTotal, afterSt.total, res.realmCap, rules.thresholds, res.totalXp, reason)
  }
}

// 活动礼包领取：每个账号每期一次，赠送凝元丹（修为统一在服丹时入账）
async function xiuGiftClaim({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  if (me.isTest) return { testAccount: true, pills: 0, note: '测试账号不参与活动礼包', wallet: await walletOf(me._id) }
  const code = String((data && data.code) || '').trim()
  if (!code) fail('请选择活动礼包')
  const gift = (await query('select * from xiu_gifts where code = $1 and active = true', [code])).rows[0]
  if (!gift) fail('该活动礼包已结束或不存在')
  const pills = Math.max(1, Number(gift.pills) || 1)
  const ref = 'gift:' + me._id + ':' + gift.code
  await tx(async c => {
    const ins = await c.query(
      `insert into xiu_claims (id, openid, kind, xp, pills, note, ref, created_at)
       values ($1, $2, 'gift', 0, $3, $4, $5, $6) on conflict do nothing returning id`,
      [newId(), me._id, pills, '活动礼包：' + gift.title + '（赠凝元丹 ×' + pills + '）', ref, now]
    )
    if (!ins.rowCount) fail('本期活动礼包已经领过了')
  })
  return { code: gift.code, title: gift.title, pills, wallet: await walletOf(me._id) }
}

// 管理页活动礼包管理
async function giftsList() {
  const rows = (await query(
    `select g.*,
            (select count(*)::int from xiu_claims c where c.kind = 'gift' and c.ref like 'gift:%:' || g.code) as claimed_count
       from xiu_gifts g order by g.created_at desc limit 50`
  )).rows
  return rows.map(r => ({
    code: r.code, title: r.title, pills: Number(r.pills) || 1,
    note: r.note || '', active: !!r.active,
    claimedCount: Number(r.claimed_count) || 0, createdAt: Number(r.created_at) || 0
  }))
}

async function giftSave(input) {
  const src = input && typeof input === 'object' ? input : {}
  const code = String(src.code || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
  const title = String(src.title || '').trim().slice(0, 30)
  const pills = Math.round(Number(src.pills) || 1)
  const note = String(src.note || '').trim().slice(0, 80)
  if (!code) fail('礼包编码只能包含字母、数字、下划线或短横线')
  if (!title) fail('请填写礼包名称')
  if (pills < 1 || pills > 20) fail('凝元丹数量须在 1~20 之间')
  await query(
    `insert into xiu_gifts (code, title, pills, note, active, created_at)
     values ($1, $2, $3, $4, true, $5)
     on conflict (code) do update set title = excluded.title, pills = excluded.pills, note = excluded.note, active = true`,
    [code, title, pills, note, Date.now()]
  )
  return giftsList()
}

async function giftToggle(code, active) {
  const c = String(code || '').trim()
  if (!c) fail('缺少礼包编码')
  await query('update xiu_gifts set active = $2 where code = $1', [c, !!active])
  return giftsList()
}

async function xiuMethodChange({ me, data = {} }) {
  need(me, 'member')
  await needBody(me)
  const book = IDLE_METHODS.find(b => b.key === data.key)
  if (!book) fail('请选择心法')
  const rules = await rulesGet()
  await ensureIdleStart(me._id, Date.now())
  return tx(async c => {
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const level = st.idle_books[book.key] || 0
    if (data.level !== level || data.active !== st.idle_method) fail('心法状态已变化，请刷新')
    let cost = 0
    let nextLevel = level
    if (data.op === 'learn' && !level) { cost = book.cost; nextLevel = 1 }
    else if (data.op === 'upgrade' && st.idle_method === book.key && level > 0 && level < 9) { cost = level * 2; nextLevel++ }
    else if (!(data.op === 'equip' && level > 0 && st.idle_method !== book.key)) fail('当前无法执行这项心法操作')
    if (cost) {
      const bal = await c.query('select coalesce(sum(stones),0) as stones from xiu_claims where openid=$1', [me._id])
      if (bal.rows[0].stones < cost) fail('灵石不足，需要 ' + cost + ' 灵石')
      await c.query('insert into xiu_claims (id,openid,kind,stones,note,created_at) values ($1,$2,$3,$4,$5,$6)',
        [newId(), me._id, 'method', -cost, book.name + ' · ' + nextLevel + '级', Date.now()])
    }
    await saveIdleSegment(c, st, rules)
    await c.query('update xiu_state set idle_method=$2, idle_books=$3 where openid=$1',
      [me._id, book.key, JSON.stringify({ ...st.idle_books, [book.key]: nextLevel })])
    return { charged: cost }
  })
}

// ---------- 破境机缘（渡劫开放后，突破大境界需要一份） ----------
// 三条路任选其一，保证体质一般的人也能靠坚持突破：
//   根骨精进：体测比自己上一次有进步（体脂率降 ≥ 0.5 / 骨骼肌增 ≥ 0.3 kg / 内脏脂肪降 ≥ 1）
//   肉身破限：任一动作打破自己的纪录（第一次录的不算）
//   恒心不辍：连续 4 周，每周打卡 ≥ 2 天
async function chancesOf(openid, now, capAt) {
  const [body, lifts, names, weeks] = await Promise.all([
    query(
      `select date, measured_at, body_fat, skeletal_muscle, muscle, visceral from body_records
        where openid = $1 order by measured_at asc, date asc`, [openid]),
    query('select lift, one_rm, date, created_at from strength_records where openid = $1 order by date asc, created_at asc', [openid]),
    query('select key, name from lift_items'),
    query(
      `select week, count(distinct date)::int as days from xiu_ledger
        where openid = $1 and source = 'checkin' group by week order by week asc`, [openid])
  ])
  const events = []
  const num = v => (v === null || v === undefined ? null : Number(v))
  // 根骨精进
  let prev = null
  for (const b of body.rows) {
    if (prev) {
      const why = []
      const bf0 = num(prev.body_fat), bf1 = num(b.body_fat)
      if (bf0 !== null && bf1 !== null && bf0 - bf1 >= 0.5) why.push('体脂率 -' + (Math.round((bf0 - bf1) * 10) / 10) + '%')
      const sm0 = num(prev.skeletal_muscle) !== null ? num(prev.skeletal_muscle) : num(prev.muscle)
      const sm1 = num(b.skeletal_muscle) !== null ? num(b.skeletal_muscle) : num(b.muscle)
      if (sm0 !== null && sm1 !== null && sm1 - sm0 >= 0.3) why.push('肌肉 +' + (Math.round((sm1 - sm0) * 10) / 10) + 'kg')
      const v0 = num(prev.visceral), v1 = num(b.visceral)
      if (v0 !== null && v1 !== null && v0 - v1 >= 1) why.push('内脏脂肪 -' + (Math.round((v0 - v1) * 10) / 10))
      if (why.length) events.push({ path: 'body', name: '根骨精进', date: b.date, text: why.join('，') })
    }
    prev = b
  }
  // 肉身破限
  const liftName = new Map(names.rows.map(r => [r.key, r.name]))
  const best = new Map()
  for (const r of lifts.rows) {
    const v = num(r.one_rm) || 0
    if (best.has(r.lift) && v > best.get(r.lift)) {
      events.push({ path: 'pr', name: '肉身破限', date: r.date, text: (liftName.get(r.lift) || r.lift) + ' 破纪录 ' + v + 'kg' })
    }
    if (!best.has(r.lift) || v > best.get(r.lift)) best.set(r.lift, v)
  }
  // 恒心不辍：按自然周数连续达标周数
  const ok = new Set(weeks.rows.filter(w => w.days >= 2).map(w => w.week))
  const thisWeek = mondayOf(cnDate(now))
  let streak = 0
  let wk = ok.has(thisWeek) ? thisWeek : addDays(thisWeek, -7)   // 本周还没满 2 天不算断
  while (ok.has(wk)) { streak++; wk = addDays(wk, -7) }
  // 历史上每一段连续 4 周都算一次机缘
  let run = 0
  let last = ''
  for (const w of Array.from(ok).sort()) {
    run = last && addDays(last, 7) === w ? run + 1 : 1
    last = w
    if (run > 0 && run % 4 === 0) events.push({ path: 'streak', name: '恒心不辍', date: addDays(w, 6), text: '连续 4 周每周打卡 ≥ 2 天' })
  }
  events.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  // 上次突破大境界之后拿到的机缘才可用（每次突破用掉一份）
  const after = String(capAt || '')
  events.forEach(e => { e.used = !!after && e.date <= after })
  const latest = path => events.find(e => e.path === path) || null
  return {
    count: events.length,
    available: events.filter(e => !e.used).length,
    firstAvailable: events.filter(e => !e.used).slice(-1)[0] || null,
    latest: events.slice(0, 5),
    paths: [
      { path: 'body', name: '根骨精进', got: latest('body'), how: '下次体测比上一次有进步：体脂率降 0.5%，或肌肉增 0.3kg，或内脏脂肪降 1' },
      { path: 'pr', name: '肉身破限', got: latest('pr'), how: '任一动作打破自己的纪录' },
      { path: 'streak', name: '恒心不辍', got: latest('streak'), how: '连续 4 周，每周打卡至少 2 天（当前 ' + Math.min(streak, 4) + ' / 4 周）', streak }
    ]
  }
}

// ---------- 渡劫 ----------

const MIN_WIN_MS = 60e3        // 三波天雷 + 心魔战，正常打完不会少于 1 分钟
const TRIB_EXPIRE_MS = 2 * HOUR

// 渡劫失败后要再打一次卡才能重渡（「回去练一次再来」）
async function retryBlocked(openid, st, rules) {
  if (!rules.tribRetryCheckin || !(Number(st.last_fail_at) > 0)) return false
  const r = (await query(
    `select 1 from moments m where m.openid = $1 and m.status = 'normal' and exists (select 1 from jsonb_array_elements(m.media) e where coalesce(e->>'dup', '') <> 'true')
        and m.created_at > $2 and m.id not in (select moment_id from xiu_void) limit 1`,
    [openid, Number(st.last_fail_at)]
  )).rows
  return !r.length
}

// 天雷减伤：过去 4 个完整自然周平均每周打卡天数 × 5%（最多 30%）+ 护体雷符 30%
async function reductionOf(openid, st, now) {
  const week = mondayOf(cnDate(now))
  const r = (await query(
    `select count(distinct date)::int as days from xiu_ledger
      where openid = $1 and source = 'checkin' and week >= $2 and week < $3`,
    [openid, addDays(week, -28), week]
  )).rows[0]
  const avg = (r ? r.days : 0) / 4
  const steady = Math.min(30, Math.round(avg * 5))
  const talisman = (Number(st.talisman) || 0) > 0
  const total = Math.min(60, steady + (talisman ? 30 : 0))
  const parts = []
  if (steady) parts.push('近 4 周平均每周练 ' + (Math.round(avg * 10) / 10) + ' 天，天雷 -' + steady + '%')
  if (talisman) parts.push('护体雷符 -30%')
  return { total, steady, talisman, note: parts.join('；') || '近 4 周练得越勤，天雷越弱（每周多练 1 天 -5%，最多 -30%）' }
}

// ---------- 体魄：最新一次体测的数值 → 战斗属性 ----------
// 攻击看骨骼肌率（骨骼肌 / 体重），气血看体脂率，根骨看体测仪的评分（报告上的那个分）。
// 只看最新一次体测：再测一次属性就跟着变，练好了涨，练退了也会掉。
// 区间按本店体测仪的读数定（男女的骨骼肌率读数差不多）；体脂率的理想区间和「我的身体数据」一致（男 15–20、女 22–27）
const BODY_STD = {
  male: { smr: [34, 42], mr: [65, 77], bf: [15, 25] },
  female: { smr: [32, 40], mr: [62, 74], bf: [22, 32] }
}
const BODY_ATK_MAX = 15
const BODY_HP_MAX = 10
const GRADES = [
  { name: '下品', min: 0, pct: 0 }, { name: '中品', min: 60, pct: 3 },
  { name: '上品', min: 75, pct: 6 }, { name: '天品', min: 85, pct: 10 }
]
async function bodyLatest(openid) {
  return (await query(
    `select b.id, b.date, b.measured_at, b.gender, m.gender as member_gender, b.weight, b.skeletal_muscle, b.muscle_rate, b.body_fat, b.device_score
       from body_records b join members m on m.openid = b.openid
      where b.openid = $1 order by b.date desc, b.measured_at desc, b.created_at desc limit 1`, [openid]
  )).rows[0] || null
}
async function hasBody(openid) {
  return !!(await query('select 1 from body_records where openid = $1 limit 1', [openid])).rows.length
}
// 没体测过的会员进不了宗门（教练 / 管理员 / 测试账号不拦，方便试玩）
async function needBody(me) {
  if (isStaff(me) || (me && me.isTest)) return
  if (!(await hasBody(me._id))) fail('无缘仙门：先去做一次体测，再来拜入炼体宗')
}
function bodyStatsOf(rec) {
  if (!rec) return { atkPct: 0, hpPct: 0, grade: 0, gradeName: GRADES[0].name, gradePct: 0, has: false }
  const num = v => (v === null || v === undefined || v === '' ? null : Number(v))
  const g = (rec.gender || rec.member_gender) === 'female' ? 'female' : 'male'
  const std = BODY_STD[g]
  const lin = (v, lo, hi) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)))
  const w = num(rec.weight)
  const sm = num(rec.skeletal_muscle)
  const smr = w > 0 && sm > 0 ? Math.round(sm / w * 1000) / 10 : null
  const mr = num(rec.muscle_rate)
  const bf = num(rec.body_fat)
  let atkPct = 0
  if (smr !== null) atkPct = BODY_ATK_MAX * lin(smr, std.smr[0], std.smr[1])
  else if (mr) atkPct = BODY_ATK_MAX * lin(mr, std.mr[0], std.mr[1])
  // 体脂率：到理想区间下限就满了，再低不多给；高过上限 5 个点就没有了
  const hpPct = bf ? BODY_HP_MAX * (1 - lin(bf, std.bf[0], std.bf[1])) : 0
  atkPct = Math.round(atkPct)
  const hp = Math.round(hpPct)
  // 根骨：有体测仪评分按评分；没有就按前两项推（满分 25 折成百分）
  const ds = num(rec.device_score)
  const score = ds > 0 ? ds : (atkPct + hp) / (BODY_ATK_MAX + BODY_HP_MAX) * 100
  let grade = 0
  GRADES.forEach((x, i) => { if (score >= x.min) grade = i })
  return {
    has: true, atkPct, hpPct: hp, grade, gradeName: GRADES[grade].name, gradePct: GRADES[grade].pct,
    byScore: ds > 0,
    // 下面这些是会员自己的体测数值，只在自己的洞府里给（斗法时对手拿不到）
    raw: { id: rec.id, date: rec.date, gender: g, smr, muscleRate: mr, bodyFat: bf, deviceScore: ds > 0 ? ds : null }
  }
}

// 战斗属性：境界基础 + 法宝（衣柜评分）+ 体魄（最新体测：骨骼肌率 → 攻击、体脂率 → 气血、根骨 → 两样都加）
async function spellLevels(openid) {
  const rows = (await query('select key, level from xiu_spells where openid = $1', [openid])).rows
  const out = {}
  rows.forEach(r => { out[r.key] = r.level })
  return out
}

// 当前携带：存的为准，去掉没解锁 / 超出槽位的；没存过就按默认顺序挑
function loadoutOf(st, realm) {
  const slots = slotsOf(realm)
  const saved = Array.isArray(st && st.loadout) ? st.loadout : []
  const ok = saved.filter(k => SPELL_BY_KEY.has(k) && SPELL_BY_KEY.get(k).realm <= realm)
  const uniq = Array.from(new Set(ok)).slice(0, slots)
  if (uniq.length || saved.length) return uniq
  return SPELLS.filter(s => s.realm <= realm).map(s => s.key).slice(0, slots)
}

async function consumeBattleSupply(openid, st, school, equipKey) {
  if (!openid || (school !== 'dan' && school !== 'fu')) return false
  const col = school === 'dan' ? 'dan_pouch' : 'fu_pouch'
  return tx(async c => {
    const row = (await c.query('select ' + col + ' from xiu_state where openid = $1 for update', [openid])).rows[0]
    const pouch = (row && row[col] && typeof row[col] === 'object') ? Object.assign({}, row[col]) : {}
    const cnt = Math.floor(Number(pouch[equipKey]) || 0)
    if (cnt <= 0) return false
    pouch[equipKey] = cnt - 1
    if (pouch[equipKey] <= 0) delete pouch[equipKey]
    await c.query('update xiu_state set ' + col + ' = $2::jsonb where openid = $1', [openid, JSON.stringify(pouch)])
    if (st) st[col] = pouch
    return true
  })
}

async function fighterStats(openid, realm, chances, st, opts) {
  const [g, rec, combat] = await Promise.all([gearTotals(openid), bodyLatest(openid), combatGet()])
  const body = bodyStatsOf(rec)
  const school = schoolOf(st, realm)
  const marks = school ? await schoolMarks(openid) : { jianyi: false, yaoguGrace: false, xuanweiCalm: false }
  const gf = require('./xiu-gongfa').internal.activeGongfaOf(st, realm, combat)
  const gfs = gf ? gf.stats : { hpPct: 0, atkPct: 0, drPct: 0, critPct: 0, spdPct: 0, cdPct: 0, elemPct: 0, spellPct: 0, regenPct: 0 }
  // 本命剑：剑修拿着剑才有
  const bmCrit = combat.benmingCrit !== undefined ? combat.benmingCrit : BENMING_CRIT
  const benming = school === 'jian' && g.weaponQ >= 0 && g.weaponType === 'sword' ? bmCrit * (realm - SCHOOL_REALM + 1) : 0
  // 符修被动减冷却
  const fuCdRed = school === 'fu' ? fuCdRedOf(realm, combat) : 0
  // 丹修 / 符修装备的战丹 / 灵符，以及真战消耗 1 份获得整场增幅
  const danEquip = DAN_RECIPES.some(r => r.kind === 'battle' && r.key === (st && st.dan_equip)) ? st.dan_equip : 'huichun'
  const fuEquip = FU_RECIPES.some(r => r.key === (st && st.fu_equip)) ? st.fu_equip : 'leihuo'
  let danEnhanced = false
  let fuEnhanced = false
  if (school === 'dan') {
    const have = Math.floor(Number((st && st.dan_pouch && st.dan_pouch[danEquip]) || 0))
    if (opts && opts.consumeSupply && have > 0) danEnhanced = await consumeBattleSupply(openid, st, 'dan', danEquip)
    else danEnhanced = have > 0
  } else if (school === 'fu') {
    const have = Math.floor(Number((st && st.fu_pouch && st.fu_pouch[fuEquip]) || 0))
    if (opts && opts.consumeSupply && have > 0) fuEnhanced = await consumeBattleSupply(openid, st, 'fu', fuEquip)
    else fuEnhanced = have > 0
  }
  const hp = (combat.baseHp || 300) + (combat.hpPerRealm || 60) * realm
  const atk = (combat.baseAtk || 20) + (combat.atkPerRealm || 5) * realm
  // 当日坊市流派互助祝福（温养剑胚 / 丹香温脉 / 护身赐符 / 同门打气）
  const ab = st && st.aid_buff && typeof st.aid_buff === 'object' && st.aid_buff.date === cnDate(Date.now()) ? st.aid_buff : {}
  const totalCdPct = Math.min(55, g.cd + (gfs.cdPct || 0) + fuCdRed + (Number(ab.cdPct) || 0))
  return {
    maxHp: Math.round(hp * (1 + (g.hp + body.hpPct + body.gradePct + (gfs.hpPct || 0) + (Number(ab.hpPct) || 0)) / 100)),
    atk: Math.round(atk * (1 + (g.atk + body.atkPct + body.gradePct + (gfs.atkPct || 0) + (Number(ab.atkPct) || 0)) / 100)),
    // 法宝 / 功法 / 符修的其它属性交给战斗引擎
    cdMul: Math.round((1 - totalCdPct / 100) * 100) / 100,
    spdMul: Math.round((1 + (g.spd + (gfs.spdPct || 0)) / 100) * 100) / 100,
    elemPlus: Math.round((g.elem + (gfs.elemPct || 0)) * 10) / 1000,
    // 兵器 + 本命剑 + 功法暴击率 + 温养剑胚祝福
    critPct: Math.min(75, Math.round(g.crit + benming + (gfs.critPct || 0) + (Number(ab.critPct) || 0))),
    weapon: g.weaponQ >= 0 ? { type: g.weaponType || 'sword', q: g.weaponQ } : null,
    // 第四期：蓬莱遗府参悟/自创的道统仙术
    customArt: await require('./xiu-legacy').internal.activeCustomArtOf(st),
    // 流派：'' / jian / zhen / dan / fu
    school,
    jianyi: school === 'jian' && marks.jianyi,
    zhenMax: school === 'zhen' ? zhenMaxOf(realm) : 0,
    danMax: school === 'dan' ? (danMaxOf(realm) + (marks.yaoguGrace ? 1 : 0)) : 0,
    danEquip,
    danEnhanced,
    danMasteryPct: school === 'dan' ? danMasteryOf(realm, combat) : 0,
    fuMax: school === 'fu' ? (fuMaxOf(realm) + (marks.xuanweiCalm ? 1 : 0)) : 0,
    fuEquip,
    fuEnhanced,
    fuCdRedPct: fuCdRed,
    benming,
    // 当前激活战斗功法（供引擎算减伤 / 回血 / 法术增威）
    gongfa: gf ? { key: gf.key, name: gf.name, lv: gf.lv, drPct: gfs.drPct || 0, regenPct: gfs.regenPct || 0, spellPct: gfs.spellPct || 0 } : null,
    glow: g.best >= 2 ? QUALITY_COLOR[g.best] : '',
    // 纸娃娃衣着档：法袍凡/灵品 0、玄/地品 1、天品 2（没穿按 0）
    outfit: g.bodyQ >= 4 ? 2 : (g.bodyQ >= 2 ? 1 : 0),
    outfitQ: Math.max(0, g.bodyQ),
    gear: { atk: g.atk, hp: g.hp, cd: g.cd, elem: g.elem, spd: g.spd, crit: g.crit },
    // 体魄加成（不带体测原始数值）
    body: { atkPct: body.atkPct, hpPct: body.hpPct, gradeName: body.gradeName, gradePct: body.gradePct },
    // 携带的法术 + 等级（引擎按等级放大效果）
    spells: await (async () => {
      const lv = await spellLevels(openid)
      return loadoutOf(st, realm).map(k => ({ key: k, lv: lv[k] || 1 }))
    })()
  }
}

// 心魔开场白：只读训练次数，不读体重、体脂等敏感数据
async function tauntOf(openid, now, chances) {
  const week = mondayOf(cnDate(now))
  const r = (await query(
    `select count(distinct date)::int as days from xiu_ledger where openid = $1 and source = 'checkin' and week = $2`,
    [openid, week]
  )).rows[0]
  const n = r ? r.days : 0
  const streakPath = chances && chances.paths.find(p => p.path === 'streak')
  const streak = streakPath ? streakPath.streak : 0
  if (streak >= 4) return '连练 ' + streak + ' 周了？哼，倒是有几分根骨。'
  if (n <= 1) return '这周你只练了 ' + n + ' 次，真扛得住天雷？'
  return '这周练了 ' + n + ' 次……区区凡躯，也敢渡劫？'
}

async function tribInfo(openid, st, status, rules, now, chances) {
  // 修为已满（被拦）时返回；还差一点（后期）时也返回，让会员提前知道要准备机缘
  const tier = status.blocked ? status.cap + 1 : (status.layer === 2 && TRIBS[status.realm + 1] ? status.realm + 1 : 0)
  const T = TRIBS[tier]
  if (!T) return null
  const [retry, red] = await Promise.all([retryBlocked(openid, st, rules), reductionOf(openid, st, now)])
  const hasChance = !!(chances && chances.available > 0)
  const counter = ELEMS.find(e => BEATS[e] === T.bossElem)
  const weak = BEATS[T.bossElem]
  return {
    tier, name: T.name, bossName: T.bossName, targetName: REALMS[tier],
    bossElem: T.bossElem,
    elemHint: '心魔属' + T.bossElem + '：' + counter + '系法术克制它（伤害 +30%），' + weak + '系法术被它克制（伤害 -15%）',
    xpReady: !!status.blocked, hasChance, needRetryCheckin: retry,
    ready: !!status.blocked && hasChance && !retry,
    fails: Number(st.trib_fails) || 0,
    talisman: (Number(st.talisman) || 0) > 0,
    reduction: red.total,
    reductionNote: red.note
  }
}

// ---------- 试炼（会员练手、教练 / 管理员测手感）----------
// 三种战斗的开局接口带 practice: true：不查次数 / 境界 / 机缘，不建票、不结算，返回的 id 为空（前端按演示处理）。
// 可以临时换兵器、法袍颜色、发色，只影响这一场（不改身上的法宝）。
// 会员只能换基础款（PRACTICE_MEMBER）；教练 / 管理员全部可选。
const PRACTICE_MEMBER = { weapon: ['none', '0'], q: ['0', '1'], hair: ['topknot', 'topknot_brown'] }
function isStaff(me) {
  return (ROLE_LEVEL[me && me.role] || 0) >= ROLE_LEVEL.coach
}
// 渡劫试炼只给管理员（会员、教练改去木人桩测伤害）；秘境 / 斗法的试炼不变
function isAdmin(me) {
  return (ROLE_LEVEL[me && me.role] || 0) >= ROLE_LEVEL.admin
}
function practiceOf(me, data) {
  if (!(data && data.practice)) return null
  need(me, 'member')
  if (!isStaff(me)) {
    const w = data.weapon
    const wk = w === undefined ? null : (w && WEAPON_BY_TYPE.has(w.type) ? String(Math.floor(Number(w.q) || 0)) : 'none')
    if (wk !== null && PRACTICE_MEMBER.weapon.indexOf(wk) < 0) fail('这把兵器只有教练能试')
    if (data.q !== undefined && PRACTICE_MEMBER.q.indexOf(String(data.q)) < 0) fail('这个袍色只有教练能试')
    if (data.hair !== undefined && PRACTICE_MEMBER.hair.indexOf(String(data.hair)) < 0) fail('这个发色只有教练能试')
  }
  const pr = {}
  if (data.weapon !== undefined) {
    const w = data.weapon
    const wt = w && WEAPON_BY_TYPE.has(w.type) ? w.type : ''
    pr.weapon = wt ? { type: wt, q: Math.max(0, Math.min(4, Math.floor(Number(w.q) || 0))) } : null
  }
  if (data.q !== undefined) pr.q = Math.max(0, Math.min(4, Math.floor(Number(data.q) || 0)))
  if (data.hair !== undefined) pr.hair = /^[a-z_]{1,32}$/.test(String(data.hair)) ? String(data.hair) : ''
  return pr
}
function applyPractice(player, pr) {
  if (!pr) return player
  const look = Object.assign({}, player.look)
  if (pr.weapon !== undefined) {
    player.weapon = pr.weapon; look.weapon = pr.weapon
    // 试炼换成空手或非剑兵器：本命剑的暴击也跟着没了
    if ((!pr.weapon || pr.weapon.type !== 'sword') && player.benming) { player.critPct -= player.benming; player.benming = 0 }
  }
  if (pr.q !== undefined) look.q = pr.q
  if (pr.hair !== undefined) look.hair = pr.hair
  player.look = look
  return player
}

async function xiuTribStart({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  const pr = practiceOf(me, data)
  if (pr && !isAdmin(me)) fail('渡劫试炼只有管理员能用，去木人桩试试伤害吧')
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  if (!pr && !status.blocked) fail('修为还没满，暂时不用渡劫')
  // 试炼：渡哪一重天劫自己选（2 三九 / 3 雷火 / 4 天魔）
  const tier = pr ? (TRIBS[Number(data.tier)] ? Number(data.tier) : 2) : status.cap + 1
  const T = TRIBS[tier]
  if (!T) fail('这一重天劫还没开放')
  const chances = await chancesOf(me._id, now, st.cap_at)
  if (!pr && !chances.available) fail('还缺一份破境机缘')
  if (!pr && await retryBlocked(me._id, st, rules)) fail('上次渡劫失败了，回去练一次（友圈打卡）再来')
  const [red, stats, taunt, combatCfg] = await Promise.all([
    reductionOf(me._id, st, now), fighterStats(me._id, status.realm, chances, st, { consumeSupply: !pr }), tauntOf(me._id, now, chances), combatGet()
  ])
  const figure = figureOf(st, me.gender)
  const id = newId()
  const params = {
    tier, key: T.key, name: T.name, targetName: REALMS[tier],
    waves: 3, strikes: T.strikes, strikeDmg: T.dmg, fire: T.fire, shrink: T.shrink,
    boss: T.boss, bossName: T.bossName, bossElem: T.bossElem, bossHp: Math.round(stats.atk * T.bossHp), bossDmg: T.bossDmg,
    bossLine: T.bossLine, minions: T.minions, minionHp: Math.round(stats.atk * 3),
    reduction: red.total, talisman: red.talisman, taunt, combatCfg,
    player: applyPractice(Object.assign(stats, { name: memberLabel(me), portrait: artOf(status.realm, figure === 'f' ? 'female' : 'male').portrait, look: lookOf(figure, stats, st) }), pr),
    art: {
      bg: '/xiu/trib/bg.png?v=' + ART_VERSION,
      boss: '/xiu/trib/' + T.boss + '.png?v=' + ART_VERSION,
      minion: '/xiu/trib/minion.png?v=' + ART_VERSION
    }
  }
  if (pr) return Object.assign({ id: '', practice: true }, params)
  await query(
    `insert into xiu_trib (id, openid, tier, status, params, started_at) values ($1, $2, $3, 'started', $4, $5)`,
    [id, me._id, tier, JSON.stringify(params), now]
  )
  return Object.assign({ id }, params)
}

// ---------- 木人桩：拿自己现在的战斗数值打不还手的木桩，看伤害 ----------
// 不建票、不结算、不查次数；兵器可以像试炼一样临时换（会员只能换基础款）。dummies = 木桩个数（1 或 3）
async function xiuDummyStart({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  const pr = practiceOf(me, Object.assign({}, data, { practice: true }))
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  const chances = await chancesOf(me._id, now, st.cap_at)
  const [stats, combatCfg] = await Promise.all([fighterStats(me._id, status.realm, chances, st, { consumeSupply: !pr }), combatGet()])
  const figure = figureOf(st, me.gender)
  return {
    id: '', mode: 'dummy', practice: true, name: '木人桩',
    dummies: Number(data && data.dummies) === 3 ? 3 : 1,
    combatCfg,
    player: applyPractice(Object.assign(stats, { name: memberLabel(me), portrait: artOf(status.realm, figure === 'f' ? 'female' : 'male').portrait, look: lookOf(figure, stats, st) }), pr),
    art: { bg: '/xiu/duel/bg.png?v=' + ART_VERSION }
  }
}

async function xiuTribFinish({ me, data }) {
  const idleRules = await rulesGet()
  need(me, 'member')
  const now = Date.now()
  const id = String((data && data.id) || '')
  const claimWin = !!(data && data.win === true)
  const ms = Math.max(0, Math.min(36e5, Math.round(Number(data && data.ms) || 0)))
  const out = await tx(async c => {
    const row = (await c.query('select * from xiu_trib where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
    if (!row) fail('找不到这次渡劫')
    if (row.status !== 'started') fail('这次渡劫已经结算过了')
    const elapsed = now - Number(row.started_at)
    let win = claimWin
    let note = ''
    if (win && (ms < MIN_WIN_MS || elapsed < MIN_WIN_MS - 5000)) { win = false; note = '用时异常，按失败处理' }
    if (elapsed > TRIB_EXPIRE_MS) { win = false; note = '渡劫超时' }
    if (me.isTest) {
      await c.query(
        'update xiu_trib set status = $2, ms = $3, note = $4, finished_at = $5 where id = $1',
        [id, 'test', ms, note || '测试账号不计收益与记录', now]
      )
      return { win, note: note || '测试账号不计收益与记录', tier: row.tier, name: row.params.name, reward: 0, testAccount: true }
    }
    await c.query(
      'update xiu_trib set status = $2, ms = $3, note = $4, finished_at = $5 where id = $1',
      [id, win ? 'win' : 'lose', ms, note, now]
    )
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const usedTalisman = !!(row.params && row.params.talisman)
    let reward = 0
    if (win) {
      reward = 50 * row.tier
      await saveIdleSegment(c, st, idleRules)
      await c.query(
        `update xiu_state set realm_cap = greatest(realm_cap, $2), cap_at = $3, trib_fails = 0, talisman = 0, last_fail_at = 0
          where openid = $1`, [me._id, row.tier, cnDate(now)]
      )
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, note, ref, created_at)
         values ($1, $2, 'trib', 0, $3, 0, $4, $5, $6)`,
        [newId(), me._id, reward, '渡过' + row.params.name, 'trib:' + id, now]
      )
    } else {
      const fails = (Number(st.trib_fails) || 0) + 1
      let talisman = usedTalisman ? 0 : (Number(st.talisman) || 0)
      if (fails % 3 === 0) talisman = 1    // 连败 3 次送一道护体雷符
      await c.query(
        'update xiu_state set trib_fails = $2, talisman = $3, last_fail_at = $4 where openid = $1',
        [me._id, fails, talisman, now]
      )
    }
    return { win, note, tier: row.tier, name: row.params.name, reward }
  })
  return Object.assign(out, {
    targetName: REALMS[out.tier],
    wallet: await walletOf(me._id)
  })
}

// ---------- 法术 ----------

async function spellBook(me) {
  const [rules, combat] = await Promise.all([rulesGet(), combatGet()])
  const [st, levels, wallet] = await Promise.all([stateOf(me._id), spellLevels(me._id), walletOf(me._id)])
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  const realm = status.realm
  const loadout = loadoutOf(st, realm)
  const maxLv = combat.spellMaxLv || SPELL_MAX_LV
  const step = (combat.spellLevelStep !== undefined ? combat.spellLevelStep : 15) / 100
  const costBase = combat.spellCostBase !== undefined ? combat.spellCostBase : 30
  return {
    realm,
    realmName: status.fullName,
    slots: slotsOf(realm),
    loadout,
    wallet,
    elems: ELEMS,
    beats: BEATS,
    maxLv,
    stepPct: Math.round(step * 100),
    spells: SPELLS.map(s => {
      const lv = Math.min(maxLv, levels[s.key] || 1)
      const dynCd = combat[s.key + 'Cd'] !== undefined ? combat[s.key + 'Cd'] : s.cd
      return Object.assign({}, s, {
        cd: dynCd,
        unlocked: s.realm <= realm,
        unlockName: REALMS[s.realm],
        level: lv,
        power: Math.round((1 + step * (Math.max(1, lv) - 1)) * 100),
        cost: lv < maxLv ? costBase * lv : 0,
        equipped: loadout.indexOf(s.key) >= 0
      })
    })
  }
}

async function xiuSpells({ me }) {
  need(me, 'member')
  await syncMembers([me._id])
  return spellBook(me)
}

async function xiuSpellEquip({ me, data }) {
  need(me, 'member')
  const keys = Array.isArray(data && data.keys) ? data.keys.map(String) : []
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const realm = realmCapped(st.total, st.realm_cap, rules.thresholds).realm
  if (!keys.length) fail('至少带一个法术')
  if (new Set(keys).size !== keys.length) fail('同一个法术不能带两次')
  if (keys.length > slotsOf(realm)) fail('法术槽只有 ' + slotsOf(realm) + ' 个，境界越高槽越多')
  for (const k of keys) {
    const s = SPELL_BY_KEY.get(k)
    if (!s) fail('没有这个法术')
    if (s.realm > realm) fail(s.name + '要到' + REALMS[s.realm] + '才能学')
  }
  await query(
    `insert into xiu_state (openid, loadout) values ($1, $2)
     on conflict (openid) do update set loadout = excluded.loadout`, [me._id, JSON.stringify(keys)]
  )
  return spellBook(me)
}

async function xiuSpellUpgrade({ me, data }) {
  need(me, 'member')
  const key = String((data && data.key) || '')
  const s = SPELL_BY_KEY.get(key)
  if (!s) fail('没有这个法术')
  const [rules, combat] = await Promise.all([rulesGet(), combatGet()])
  const maxLv = combat.spellMaxLv || SPELL_MAX_LV
  const costBase = combat.spellCostBase !== undefined ? combat.spellCostBase : 30
  await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
  const now = Date.now()
  const res = await tx(async c => {
    // 锁住会员的修炼状态行：同一个人的升级 / 收取串行，余额不会被并发扣成负数
    const st = (await c.query('select total, realm_cap from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const realm = realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (s.realm > realm) fail(s.name + '要到' + REALMS[s.realm] + '才能学')
    const cur = (await c.query('select level from xiu_spells where openid = $1 and key = $2', [me._id, key])).rows[0]
    const lv = cur ? cur.level : 1
    if (lv >= maxLv) fail(s.name + '已经满级了')
    const useScroll = !!(data && data.useScroll)
    const cost = useScroll ? 0 : costBase * lv
    const bal = (await c.query(
      'select coalesce(sum(stones), 0)::int as stones, coalesce(sum(scrolls), 0)::int as scrolls from xiu_claims where openid = $1',
      [me._id])).rows[0]
    if (useScroll && bal.scrolls < 1) fail('没有法术残卷了：秘境首次通关、首次三星都送残卷')
    if (!useScroll && bal.stones < cost) fail('灵石不够：升到 ' + (lv + 1) + ' 级要 ' + cost + '，还差 ' + (cost - bal.stones))
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'spell', 0, $3, 0, $4, $5, '', $6)`,
      [newId(), me._id, -cost, useScroll ? -1 : 0, s.name + ' 升到 ' + (lv + 1) + ' 级' + (useScroll ? '（用残卷）' : ''), now]
    )
    await c.query(
      `insert into xiu_spells (openid, key, level, updated_at) values ($1, $2, $3, $4)
       on conflict (openid, key) do update set level = excluded.level, updated_at = excluded.updated_at`,
      [me._id, key, lv + 1, now]
    )
    return { key, level: lv + 1, cost, usedScroll: useScroll }
  })
  return Object.assign(res, { book: await spellBook(me) })
}

// ---------- 秘境 ----------

const MIJING_MIN_WIN_MS = 60e3

// 今天还能打几次：每天免费 mijingFree 次，当天打过卡再加 mijingPerCheckin 次
async function mijingAttempts(openid, rules, now) {
  const today = cnDate(now)
  const [used, chk] = await Promise.all([
    query('select count(*)::int as n from xiu_mijing where openid = $1 and date = $2', [openid, today]),
    query("select 1 from xiu_ledger where openid = $1 and source = 'checkin' and date = $2 limit 1", [openid, today])
  ])
  const total = rules.mijingFree + (chk.rows.length ? rules.mijingPerCheckin : 0)
  const u = used.rows[0].n
  return { used: u, total, left: Math.max(0, total - u), checkedIn: !!chk.rows.length }
}

async function mijingProgress(openid) {
  const rows = (await query(
    `select chapter, max(stars)::int as stars, count(*) filter (where status = 'win')::int as wins
       from xiu_mijing where openid = $1 group by chapter`, [openid])).rows
  const out = {}
  rows.forEach(r => { out[r.chapter] = { stars: r.stars, wins: r.wins } })
  return out
}

// ---------- 世界地图（出关游历）----------
// 上北下南，按五行方位排布：中土山门、东木灵谷、西金万剑山、南火炎狱、北水北冥。设定见草案「世界地图方案」。
// kind：home 回洞府 / trib 渡劫 / mijing 秘境（chapter）/ soon 还没有玩法（奇遇等后续开放）
const MAP_REGIONS = [
  { key: 'shanmen', name: '炼体宗山门', dir: '中 · 土', realm: 0, kind: 'home', desc: '宗门所在。洞府、斗法台、藏经阁、告示栏都在山门里，回去走走。' },
  { key: 'wentian', name: '问天峰', dir: '山门主峰', realm: 0, kind: 'trib', desc: '峰顶天劫台。修为圆满、备好破境机缘，便来此渡劫。' },
  { key: 'lingu', name: '后山灵谷', dir: '东 · 木', realm: MIJING[1].realm, kind: 'mijing', chapter: 1, desc: '灵草遍地，木气最盛。秘境「后山灵谷」：赤鬃猪王。' },
  { key: 'beiming', name: '北冥寒潭', dir: '北 · 水', realm: MIJING[2].realm, kind: 'mijing', chapter: 2, desc: '潭底沉着北海龙宫的残殿。秘境「寒潭水府」：玄冰蛟。' },
  { key: 'wanjian', name: '万剑山', dir: '西 · 金', realm: 1, kind: 'school', school: 'jian', desc: '古剑插满山岩，剑修由此入门：筑基起可在剑阁修《青莲剑歌》。练力量的日子，这里多半会冒出奇遇。' },
  { key: 'luoxia', name: '落霞古道', dir: '西南', realm: 1, kind: 'soon', desc: '散修往来的古道，常有劫修拦路。跑步、骑车、走路的日子，这里多半会冒出奇遇。' },
  { key: 'zixiao', name: '紫霄峰', dir: '东北', realm: 2, kind: 'school', school: 'fu', desc: '云海之上的静修之地，符修由此入门：筑基起可在紫霄峰修《太乙灵符真解》。静修的日子，这里也会生出心魔奇遇。' },
  { key: 'fangshi', name: '青石坊市', dir: '南 · 山脚', realm: 1, kind: 'market', desc: '山脚下的热闹坊市。摆摊老者、药姑药铺、血煞暗市按你的善恶与声望论价，更可与同门互通有无、流派互助。' },
  { key: 'yanyu', name: '炎狱火山', dir: '南疆 · 火', realm: MIJING[3].realm, kind: 'mijing', chapter: 3, school: 'dan', desc: '岩浆在山腹里翻滚，丹鼎阁就在火山脚下（筑基起可拜入丹修）。秘境「炎狱火山」：赤焰蟾王。' },
  { key: 'jinge', name: '金戈古战场', dir: '西金 · 古墟', realm: MIJING[4].realm, kind: 'mijing', chapter: 4, desc: '万载古战墟，残剑插满黄沙。秘境「金戈古战场」：战魂将军（元婴起可入，剑意自天而落）。' },
  { key: 'xuesha', name: '血煞谷', dir: '西北', realm: 3, kind: 'soon', desc: '血煞魔门盘踞之地，恶名在外者的去处。金丹起可在此触发「血煞暗约」奇遇。' },
  { key: 'penglai', name: '蓬莱遗府', dir: '东南 · 海外', realm: 1, kind: 'legacy', desc: '海外仙山与宗门道统碑所在。元婴真君可自创仙术留道统，后世弟子可参悟前辈绝学、访贤问道。' }
]
// 地图图片的像素坐标（384x680）：spot 是可点的范围，label 是名字牌的位置。换图时只改这里和 v
const MAP_ART = {
  url: '/xiu/map/world.png', v: 1, w: 384, h: 680,
  spots: {
    xuesha: { x: 0, y: 0, w: 135, h: 185, lx: 64, ly: 92 },
    jinge: { x: 0, y: 186, w: 135, h: 108, lx: 66, ly: 226 },
    beiming: { x: 135, y: 0, w: 170, h: 112, lx: 222, ly: 52 },
    zixiao: { x: 300, y: 0, w: 84, h: 200, lx: 343, ly: 62 },
    wentian: { x: 150, y: 118, w: 140, h: 172, lx: 186, ly: 196 },
    shanmen: { x: 150, y: 296, w: 150, h: 200, lx: 225, ly: 462 },
    wanjian: { x: 0, y: 296, w: 122, h: 180, lx: 52, ly: 300 },
    lingu: { x: 300, y: 220, w: 84, h: 260, lx: 343, ly: 268 },
    luoxia: { x: 0, y: 478, w: 145, h: 180, lx: 64, ly: 586 },
    fangshi: { x: 150, y: 530, w: 140, h: 100, lx: 222, ly: 532 },
    penglai: { x: 290, y: 520, w: 94, h: 140, lx: 346, ly: 646 },
    yanyu: { x: 150, y: 632, w: 140, h: 48, lx: 222, ly: 648 }
  }
}

async function xiuMap({ me }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  const [chances, prog, att, news, gear, legacyCntRow] = await Promise.all([
    chancesOf(me._id, now, st.cap_at), mijingProgress(me._id), mijingAttempts(me._id, rules, now), duelNews(me._id), gearTotals(me._id),
    query('select count(*)::int as n from xiu_custom_arts a join members m on m.openid = a.creator where coalesce(m.is_test, false) = false')
  ])
  const legacyCount = legacyCntRow.rows[0] ? legacyCntRow.rows[0].n : 0
  const trib = await tribInfo(me._id, st, status, rules, now, chances)
  // 奇遇（模块在调用时再加载，避免和 xiu-qiyu.js 互相 require）
  const qy = await require('./xiu-qiyu').internal.summary(me, now, { st, realm: status.realm })
  return {
    realm: status.realm, realmName: status.fullName,
    karma: qy.karma, title: qy.title, qiyuLeft: qy.left,
    // 宗门任务：还有几项能领（大殿上的小红点）
    tasksUnclaimed: await require('./xiu-task').internal.unclaimedCount(me, now),
    art: Object.assign({}, MAP_ART, { url: MAP_ART.url + '?v=' + MAP_ART.v }),
    // 山门场景里走动的小人：和洞府、战斗里同一个纸娃娃
    look: lookOf(figureOf(st, me.gender), { outfitQ: Math.max(0, gear.bodyQ), weapon: gear.weaponQ >= 0 ? { type: gear.weaponType || 'sword', q: gear.weaponQ } : null }, st),
    regions: MAP_REGIONS.map(r => {
      const open = status.realm >= r.realm
      const out = { key: r.key, name: r.name, dir: r.dir, kind: r.kind, desc: r.desc, open, unlockName: REALMS[r.realm] }
      if (r.key === 'penglai') out.legacyCount = legacyCount
      if (r.kind === 'mijing') {
        const p = prog[r.chapter] || { stars: 0, wins: 0 }
        out.chapter = r.chapter
        out.stars = p.stars
        out.cleared = p.wins > 0
      }
      if (r.key === 'shanmen') out.duelNews = news || 0
      if (r.school) { out.school = r.school; out.schoolName = SCHOOLS[r.school] ? SCHOOLS[r.school].name : ''; out.schoolOpen = status.realm >= SCHOOL_REALM; out.mySchool = schoolOf(st, status.realm) === r.school }
      if (r.kind === 'trib') out.trib = trib ? { name: trib.name, xpReady: !!trib.xpReady, ready: !!trib.ready } : null
      out.events = qy.list.filter(e => e.region === r.key)
      return out
    }),
    mijingLeft: att.left
  }
}

async function xiuMijing({ me }) {
  need(me, 'member')
  const now = Date.now()
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const [st, prog, att, wallet] = await Promise.all([
    stateOf(me._id), mijingProgress(me._id), mijingAttempts(me._id, rules, now), walletOf(me._id)
  ])
  const realm = realmCapped(st.total, st.realm_cap, rules.thresholds).realm
  return {
    attempts: att,
    wallet,
    canPractice: true, practiceFull: isStaff(me),
    chapters: Object.keys(MIJING).map(Number).map(n => {
      const c = MIJING[n]
      const p = prog[n] || { stars: 0, wins: 0 }
      return {
        n, name: c.name, elem: c.elem, bossName: c.bossName, terrain: c.terrain,
        unlocked: realm >= c.realm, unlockName: REALMS[c.realm],
        stars: p.stars, cleared: p.wins > 0,
        bg: (c.bgArt || ('/xiu/mj/' + c.key + '_bg.png')) + '?v=' + ART_VERSION
      }
    }),
    // 后面两章先占位，让会员知道还有什么
    more: [
      { n: 5, name: '厚土地宫', elem: '土', unlockName: '化神' },
      { n: 6, name: '心魔幻境', elem: '五行', unlockName: '合体' }
    ]
  }
}

async function xiuMijingStart({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  const n = Math.floor(Number(data && data.chapter) || 0)
  const C = MIJING[n]
  if (!C) fail('没有这一章')
  const pr = practiceOf(me, data)
  await syncMembers([me._id], now)
  const rules = await rulesGet()
  const st = await stateOf(me._id)
  const status = realmCapped(st.total, st.realm_cap, rules.thresholds)
  if (!pr && status.realm < C.realm) fail(C.name + '要到' + REALMS[C.realm] + '才能进')
  const att = await mijingAttempts(me._id, rules, now)
  if (!pr && att.left <= 0) fail(att.checkedIn ? '今天的秘境次数用完了，明天再来' : '今天的免费次数用完了：请教练代记一次修炼，再送一次')
  const [chances, prog] = await Promise.all([chancesOf(me._id, now, st.cap_at), mijingProgress(me._id)])
  const [stats, combatCfg] = await Promise.all([fighterStats(me._id, status.realm, chances, st, { consumeSupply: !pr }), combatGet()])
  const figure = figureOf(st, me.gender)
  const first = !pr && !(prog[n] && prog[n].wins > 0)
  const id = newId()
  const params = {
    mode: 'mijing', chapter: n, key: C.key, name: C.name, elem: C.elem, terrain: C.terrain,
    bossElem: C.elem, boss: C.boss, bossName: C.bossName, minionKinds: C.minions,
    minionHp: Math.round(stats.atk * 3 * C.hpMul), eliteHp: Math.round(stats.atk * 14 * C.hpMul),
    bossHp: Math.round(stats.atk * 75 * C.hpMul), dmgMul: C.dmgMul, combatCfg,
    first, story: { intro: first ? C.intro : [], clear: first ? C.clear : [] },
    player: applyPractice(Object.assign(stats, { name: memberLabel(me), portrait: artOf(status.realm, figure === 'f' ? 'female' : 'male').portrait, look: lookOf(figure, stats, st) }), pr),
    art: {
      bg: (C.bgArt || ('/xiu/mj/' + C.key + '_bg.png')) + '?v=' + ART_VERSION,
      boss: (C.bossArt || ('/xiu/mj/' + C.boss + '.png')) + '?v=' + ART_VERSION,
      minions: C.minions.reduce((o, k) => { o[k] = (k === 'lazy' ? '/xiu/trib/minion.png' : '/xiu/mj/' + k + '.png') + '?v=' + ART_VERSION; return o }, {})
    }
  }
  if (pr) return Object.assign({ id: '', practice: true }, params)
  await query(
    `insert into xiu_mijing (id, openid, chapter, status, date, params, started_at) values ($1, $2, $3, 'started', $4, $5, $6)`,
    [id, me._id, n, cnDate(now), JSON.stringify(params), now]
  )
  return Object.assign({ id }, params)
}

// 三星：通关 / 通关时生命不低于一半 / 3 分钟内
function starsOf(win, ms, hpPct) {
  if (!win) return 0
  return 1 + (hpPct >= 50 ? 1 : 0) + (ms > 0 && ms <= 180e3 ? 1 : 0)
}

async function xiuMijingFinish({ me, data }) {
  need(me, 'member')
  const now = Date.now()
  const rules = await rulesGet()
  const id = String((data && data.id) || '')
  const ms = Math.max(0, Math.min(36e5, Math.round(Number(data && data.ms) || 0)))
  const hpPct = Math.max(0, Math.min(100, Math.round(Number(data && data.hpPct) || 0)))
  const floor = Math.max(0, Math.min(5, Math.round(Number(data && data.floor) || 0)))
  const loot = Math.max(0, Math.min(30, Math.round(Number(data && data.loot) || 0)))   // 场上捡的灵石，封顶 30
  const doubled = !!(data && data.doubled)
  const out = await tx(async c => {
    const row = (await c.query('select * from xiu_mijing where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
    if (!row) fail('找不到这次秘境')
    if (row.status !== 'started') fail('这次秘境已经结算过了')
    const elapsed = now - Number(row.started_at)
    let win = !!(data && data.win === true)
    let note = ''
    if (win && (ms < MIJING_MIN_WIN_MS || elapsed < MIJING_MIN_WIN_MS - 5000)) { win = false; note = '用时异常，按失败处理' }
    if (elapsed > TRIB_EXPIRE_MS) { win = false; note = '秘境超时' }
    const n = row.chapter
    const stars = starsOf(win, ms, hpPct)
    if (me.isTest) {
      await c.query(
        'update xiu_mijing set status = $2, stars = $3, ms = $4, hp_pct = $5, floor = $6, note = $7, finished_at = $8 where id = $1',
        [id, 'test', stars, ms, hpPct, floor, note || '测试账号不计收益与记录', now]
      )
      return {
        win, note: note || '测试账号不计收益与记录', stars, firstClear: false, firstThree: false,
        rewards: { stones: 0, herbs: 0, scrolls: 0, xp: 0 },
        drops: [],
        story: [],
        name: MIJING[n].name,
        bossName: MIJING[n].bossName,
        testAccount: true
      }
    }
    const st = (await c.query('select total, realm_cap from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const beforeTotal = st ? Number(st.total) || 0 : 0
    const realmCap = st ? st.realm_cap : -1
    const before = (await c.query(
      `select coalesce(max(stars), 0)::int as stars, count(*) filter (where status = 'win')::int as wins
         from xiu_mijing where openid = $1 and chapter = $2 and id <> $3`, [me._id, n, id])).rows[0]
    const firstClear = win && before.wins === 0
    const firstThree = stars === 3 && before.stars < 3
    let stones = 0
    let herbs = 0
    let scrolls = 0
    let firstXp = 0
    const drops = []
    if (win) drops.push(await grantItem(c, me._id, rollItem(null, rollQuality(n, stars)), 'mijing', now))
    // 奇遇「古修遗府」：必出一件法宝（到了第 3 层以后就算数，没通关也给）
    if (data && data.chest && floor >= 3) drops.push(await grantItem(c, me._id, rollItem(null, rollQuality(n, stars) + 1), 'chest', now))
    if (win) {
      stones = (40 * n + loot) * (doubled ? 2 : 1)
      herbs = 2
      if (firstClear) scrolls++
      if (firstThree) scrolls++
      // 首次击败本章首领：按面额直接 +mijingFirstXp 修为（每章限一次，与 ref 强去重）
      if ((rules.mijingFirstXp || 0) > 0) {
        const fRef = 'mijing_first:' + me._id + ':' + n
        const ins = await c.query(
          `insert into xiu_claims (id, openid, kind, xp, note, ref, created_at)
           values ($1, $2, 'mijing_first', $3, $4, $5, $6) on conflict do nothing returning id`,
          [newId(), me._id, rules.mijingFirstXp, '首次击败' + MIJING[n].bossName, fRef, now]
        )
        if (ins.rowCount) firstXp = rules.mijingFirstXp
      }
    } else {
      stones = 5 * floor + Math.floor(loot / 2)   // 没打完也有一点辛苦费
    }
    await c.query(
      'update xiu_mijing set status = $2, stars = $3, ms = $4, hp_pct = $5, floor = $6, note = $7, finished_at = $8 where id = $1',
      [id, win ? 'win' : 'lose', stars, ms, hpPct, floor, note, now]
    )
    if (stones || herbs || scrolls) {
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'mijing', 0, $3, $4, $5, $6, $7, $8)`,
        [newId(), me._id, stones, herbs, scrolls, MIJING[n].name + (win ? ' 通关' : ' 第 ' + floor + ' 层'), 'mijing:' + id, now]
      )
    }
    return {
      win, note, stars, firstClear, firstThree,
      rewards: { stones, herbs, scrolls, xp: firstXp },
      drops,
      story: firstClear ? MIJING[n].clear : [],
      name: MIJING[n].name,
      bossName: MIJING[n].bossName,
      _beforeTotal: beforeTotal,
      _realmCap: realmCap,
      _firstXp: firstXp
    }
  })
  if (out._firstXp > 0) {
    await syncMembers([me._id], now)
    const afterSt = await stateOf(me._id)
    out.xpProgress = xpProgressOf(out._beforeTotal, afterSt.total, out._realmCap, rules.thresholds, out._firstXp, '首次击败' + out.bossName)
  }
  delete out._beforeTotal
  delete out._realmCap
  delete out._firstXp
  return out
}

// ---------- 储物袋 ----------

async function bagView(me) {
  const rows = (await query('select * from xiu_items where openid = $1 order by equipped desc, quality desc, created_at desc', [me._id])).rows
  const items = rows.map(itemView)
  const g = await gearTotals(me._id)
  return {
    slots: ITEM_SLOTS.map(s => ({ id: s.id, name: s.name, statName: STAT_NAME[s.stat], item: items.find(i => i.equipped && i.slot === s.id) || null, icon: '/xiu/items/' + s.id + '_0.png?v=' + ART_VERSION })),
    items: items.filter(i => !i.equipped),
    cap: BAG_CAP,
    count: items.length,
    totals: { atk: g.atk, hp: g.hp, cd: g.cd, elem: g.elem, spd: g.spd, crit: g.crit },
    totalsText: statText({ atk: g.atk, hp: g.hp, cd: g.cd, elem: g.elem, spd: g.spd, crit: g.crit }) || '还没穿法宝',
    quality: QUALITY.map((n, i) => ({ name: n, color: QUALITY_COLOR[i] })),
    wallet: await walletOf(me._id)
  }
}

async function xiuBag({ me }) {
  need(me, 'member')
  await syncMembers([me._id])
  const migrated = await migrateLegacy(me._id)
  return Object.assign(await bagView(me), { migrated })
}

async function xiuItemEquip({ me, data }) {
  need(me, 'member')
  const id = String((data && data.id) || '')
  await tx(async c => {
    const it = (await c.query('select * from xiu_items where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
    if (!it) fail('没有这件法宝')
    await c.query('update xiu_items set equipped = false where openid = $1 and slot = $2 and equipped', [me._id, it.slot])
    await c.query('update xiu_items set equipped = true where id = $1', [id])
  })
  return bagView(me)
}

async function xiuItemUnequip({ me, data }) {
  need(me, 'member')
  const slot = String((data && data.slot) || '')
  if (!SLOT_BY_ID.has(slot)) fail('没有这个部位')
  await query('update xiu_items set equipped = false where openid = $1 and slot = $2 and equipped', [me._id, slot])
  return bagView(me)
}

// 分解：只能分解没穿的，换灵石
async function xiuItemSalvage({ me, data }) {
  need(me, 'member')
  const ids = Array.isArray(data && data.ids) ? data.ids.map(String).slice(0, BAG_CAP) : []
  if (!ids.length) fail('先选要分解的法宝')
  const now = Date.now()
  const got = await tx(async c => {
    const rows = (await c.query('delete from xiu_items where openid = $1 and id = any($2::text[]) and not equipped returning quality, name', [me._id, ids])).rows
    if (!rows.length) fail('选中的法宝不能分解（穿着的要先卸下）')
    const stones = rows.reduce((a, r) => a + (SALVAGE[r.quality] || 5), 0)
    await c.query(
      `insert into xiu_claims (id, openid, kind, stones, note, created_at) values ($1, $2, 'salvage', $3, $4, $5)`,
      [newId(), me._id, stones, '分解法宝 ' + rows.length + ' 件', now]
    )
    return { n: rows.length, stones }
  })
  return Object.assign(await bagView(me), { salvaged: got })
}

// ---------- 斗法台 ----------
// 测试账号（members.is_test = true）保留陪练/测试体验，榜位恒为 0，不参与任何排名与收益。

const DUEL_MIN_WIN_MS = 15e3
const DUEL_EXPIRE_MS = HOUR
const DUEL_DEFEND_CAP = 5     // 分身守住给灵石：每天最多几次

// 对外不暴露 openid：用不可逆的短 id 指代对手
function pidOf(openid) {
  return crypto.createHash('sha256').update('xiu-duel:' + openid).digest('hex').slice(0, 16)
}

// 斗法时每个人的「本命五行」：携带法术里最多的那一种（打它用克制属性的法术 +30%）
function mainElem(spells) {
  const n = {}
  for (const s of spells) {
    const d = SPELL_BY_KEY.get(s.key || s)
    if (d && d.elem) n[d.elem] = (n[d.elem] || 0) + 1
  }
  let best = ''
  let bn = 0
  for (const s of spells) {
    const d = SPELL_BY_KEY.get(s.key || s)
    if (d && d.elem && n[d.elem] > bn) { bn = n[d.elem]; best = d.elem }
  }
  return best
}

// 有修为的普通会员自动入榜（按修为从高到低接在榜尾），测试账号固定 rank = 0 不参与排名
async function ensureLadder() {
  await tx(async c => {
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ladder'))")
    // 1. 若有测试账号占了正榜位，移至 rank = 0 并压缩后续名次
    const badTests = (await c.query(
      `select l.openid, l.rank from xiu_ladder l join members m on m.openid = l.openid
        where m.is_test = true and l.rank > 0 order by l.rank desc for update`
    )).rows
    for (const row of badTests) {
      await c.query('update xiu_ladder set rank = 0 where openid = $1', [row.openid])
      await c.query('update xiu_ladder set rank = rank - 1 where rank > $1', [row.rank])
    }
    // 2. 非测试账号且有修为但 rank = 0 的（例如雷阵雨曾被置 0），恢复到正榜
    const zeroNormals = (await c.query(
      `select l.openid from xiu_ladder l join members m on m.openid = l.openid
         join xiu_state s on s.openid = l.openid
        where not m.is_test and s.total > 0 and l.rank <= 0
        order by s.total desc, l.openid for update`
    )).rows
    if (zeroNormals.length) {
      let nextRank = (await c.query('select coalesce(max(rank), 0)::int as m from xiu_ladder')).rows[0].m
      for (const row of zeroNormals) {
        nextRank++
        await c.query('update xiu_ladder set rank = $2, updated_at = $3 where openid = $1', [row.openid, nextRank, Date.now()])
      }
    }
    // 3. 尚未入榜的普通会员自动入正榜；测试账号若有修为则仅以 rank = 0 挂名方便陪练测试
    await c.query(
      `insert into xiu_ladder (openid, rank, updated_at)
       select s.openid,
              case when m.is_test then 0 else
                coalesce((select max(rank) from xiu_ladder), 0) +
                row_number() over (partition by m.is_test order by s.total desc, s.openid)
              end,
              $1
         from xiu_state s join members m on m.openid = s.openid
        where s.total > 0 and not exists (select 1 from xiu_ladder l where l.openid = s.openid)`,
      [Date.now()]
    )
  })
}

async function duelAttempts(openid, rules, now) {
  const today = cnDate(now)
  const [used, chk] = await Promise.all([
    query('select count(*)::int as n from xiu_duel where openid = $1 and date = $2', [openid, today]),
    query("select 1 from xiu_ledger where openid = $1 and source = 'checkin' and date = $2 limit 1", [openid, today])
  ])
  const total = rules.duelFree + (chk.rows.length ? rules.duelPerCheckin : 0)
  return { used: used.rows[0].n, total, left: Math.max(0, total - used.rows[0].n), checkedIn: !!chk.rows.length }
}

async function ladderRows(rules) {
  const rows = (await query(
    `select l.*, s.total, s.realm_cap, s.loadout, s.figure, s.karma, m.nick_name, m.phone, m.avatar, m.gender
       from xiu_ladder l join xiu_state s on s.openid = l.openid join members m on m.openid = l.openid
      order by l.rank asc`)).rows
  return rows.map(r => {
    const realm = realmCapped(r.total, r.realm_cap, rules.thresholds)
    const loadout = loadoutOf(r, realm.realm)
    return {
      openid: r.openid, pid: pidOf(r.openid), rank: r.rank,
      name: r.daohao || memberLabel({ nickName: r.nick_name, phone: r.phone }),
      daohao: r.daohao, realm: realm.realm, realmName: realm.fullName,
      avatar: /^https:\/\//.test(r.avatar || '') ? r.avatar : '',
      elem: mainElem(loadout), wins: r.wins, losses: r.losses, defends: r.defends,
      title: require('./xiu-qiyu').internal.titleOf(r.karma),
      defSeenAt: Number(r.def_seen_at) || 0,
      raw: r
    }
  })
}

function publicRow(x, meId) {
  return { pid: x.pid, rank: x.rank, name: x.name, title: x.title || '', realmName: x.realmName, avatar: x.avatar, elem: x.elem, wins: x.wins, defends: x.defends, isMe: x.openid === meId }
}

async function defenseLog(openid, limit) {
  const rows = (await query(
    `select d.status, d.finished_at, d.cross_tier, l.daohao, m.nick_name, m.phone
       from xiu_duel d join members m on m.openid = d.openid left join xiu_ladder l on l.openid = d.openid
      where d.defender = $1 and d.status in ('win', 'lose') and not m.is_test order by d.finished_at desc limit $2`, [openid, limit || 10])).rows
  return rows.map(r => {
    const who = r.daohao || memberLabel({ nickName: r.nick_name, phone: r.phone })
    const held = r.status === 'lose'
    return {
      at: Number(r.finished_at),
      time: cnDate(Number(r.finished_at)),
      held,
      text: who + ' 挑战了你的分身，' + (held ? '你的分身守住了' : '你的分身败了，名次被换走')
    }
  })
}

async function xiuDuel({ me }) {
  need(me, 'member')
  const now = Date.now()
  await syncMembers([me._id], now)
  await ensureLadder()
  const rules = await rulesGet()
  const rows = await ladderRows(rules)
  const mine = rows.find(x => x.openid === me._id)
  const [att, log, wallet] = await Promise.all([duelAttempts(me._id, rules, now), defenseLog(me._id, 10), walletOf(me._id)])
  if (mine) await query('update xiu_ladder set def_seen_at = $2 where openid = $1', [me._id, now])
  // 默认只显示同境界和上下一个大境界的对手
  const opponents = mine
    ? rows.filter(x => x.rank > 0 && x.openid !== me._id && Math.abs(x.realm - mine.realm) <= 1).map(x => Object.assign(publicRow(x, me._id), {
        canSwap: x.rank < mine.rank,
        crossTier: x.realm > mine.realm
      }))
    : []
  return {
    me: mine ? Object.assign(publicRow(mine, me._id), { daohao: mine.daohao, losses: mine.losses, realm: mine.realm }) : null,
    joined: !!mine,
    attempts: att,
    wallet,
    opponents,
    top: rows.filter(x => x.rank > 0).slice(0, 20).map(x => publicRow(x, me._id)),
    log,
    rules: { win: rules.duelWin, defend: rules.duelDefend },
    canPractice: true, practiceFull: isStaff(me)
  }
}

async function xiuDaohao({ me, data }) {
  need(me, 'member')
  const name = String((data && data.daohao) || '').trim()
  if (name && (name.length < 2 || name.length > 8)) fail('道号 2~8 个字（留空就用昵称）')
  if (/[<>\/\\]|https?:/i.test(name)) fail('道号里不能有特殊符号')
  await ensureLadder()
  const r = await query('update xiu_ladder set daohao = $2, updated_at = $3 where openid = $1', [me._id, name, Date.now()])
  if (!r.rowCount) fail('先打一次卡、有了修为，才能上斗法台')
  return { daohao: name }
}

// 境界差带来的属性优势封顶 +30%：按「生命 × 攻击」算总强度，强的一方两项同比例压到弱方的 1.3 倍以内
// （分开各封 30% 的话合起来是 1.69 倍，越阶就完全没机会了）
function capAdvantage(a, b) {
  const pa = a.maxHp * a.atk
  const pb = b.maxHp * b.atk
  const cap = (x, ratio) => {
    const f = Math.sqrt(1.3 / ratio)
    x.maxHp = Math.round(x.maxHp * f)
    x.atk = Math.round(x.atk * f)
  }
  if (pa > pb * 1.3) cap(a, pa / pb)
  else if (pb > pa * 1.3) cap(b, pb / pa)
}

async function xiuDuelStart({ me, data }) {
  need(me, 'member')
  await needBody(me)
  const now = Date.now()
  const pr = practiceOf(me, data)
  await syncMembers([me._id], now)
  await ensureLadder()
  const rules = await rulesGet()
  const rows = await ladderRows(rules)
  const mine = rows.find(x => x.openid === me._id)
  if (!mine) fail('先打一次卡、有了修为，才能上斗法台')
  const opp = rows.find(x => x.pid === String((data && data.target) || ''))
  if (!opp || !opp.rank || opp.openid === me._id) fail('找不到这位同门')
  if (!pr && Math.abs(opp.realm - mine.realm) > 1) fail('只能挑战同境界和上下一个大境界的同门')
  const att = await duelAttempts(me._id, rules, now)
  if (!pr && att.left <= 0) fail(att.checkedIn ? '今天的斗法次数用完了' : '今天的次数用完了：请教练代记一次修炼，再送一次')
  const [myState, oppState] = await Promise.all([stateOf(me._id), stateOf(opp.openid)])
  const [myCh, oppCh] = await Promise.all([chancesOf(me._id, now, myState.cap_at), chancesOf(opp.openid, now, oppState.cap_at)])
  const [a, b, combatCfg] = await Promise.all([
    fighterStats(me._id, mine.realm, myCh, myState, { consumeSupply: !pr }),
    fighterStats(opp.openid, opp.realm, oppCh, oppState),
    combatGet()
  ])
  capAdvantage(a, b)
  // 斗法生命 ×4：一场打 40~60 秒，有来有回（秘境 / 渡劫的生命是按心魔数量配的，单挑会太快）
  a.maxHp *= 4
  b.maxHp *= 4
  const myFig = figureOf(myState, me.gender)
  const oppFig = figureOf(oppState, opp.raw.gender)
  const id = newId()
  const crossTier = opp.realm > mine.realm
  const params = {
    mode: 'duel', name: '斗法 · ' + opp.name, combatCfg,
    player: applyPractice(Object.assign(a, { name: mine.name, elem: mainElem(a.spells), portrait: artOf(mine.realm, myFig === 'f' ? 'female' : 'male').portrait, look: lookOf(myFig, a, myState) }), pr),
    opp: Object.assign(b, { name: opp.name, realmName: opp.realmName, elem: mainElem(b.spells), portrait: artOf(opp.realm, oppFig === 'f' ? 'female' : 'male').portrait, look: lookOf(oppFig, b, oppState) }),
    crossTier, canSwap: opp.rank < mine.rank, myRank: mine.rank, oppRank: opp.rank,
    timeLimit: 90,
    art: { bg: '/xiu/duel/bg.png?v=' + ART_VERSION }
  }
  if (pr) return Object.assign({ id: '', practice: true }, params)
  await query(
    `insert into xiu_duel (id, openid, defender, status, chal_rank, def_rank, cross_tier, date, params, started_at)
     values ($1, $2, $3, 'started', $4, $5, $6, $7, $8, $9)`,
    [id, me._id, opp.openid, mine.rank, opp.rank, crossTier, cnDate(now), JSON.stringify(params), now]
  )
  return Object.assign({ id }, params)
}

async function xiuDuelFinish({ me, data }) {
  need(me, 'member')
  const now = Date.now()
  const id = String((data && data.id) || '')
  const ms = Math.max(0, Math.min(36e5, Math.round(Number(data && data.ms) || 0)))
  const rules = await rulesGet()
  return tx(async c => {
    const row = (await c.query('select * from xiu_duel where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
    if (!row) fail('找不到这场斗法')
    if (row.status !== 'started') fail('这场斗法已经结算过了')
    const elapsed = now - Number(row.started_at)
    let win = !!(data && data.win === true)
    let note = ''
    if (win && (ms < DUEL_MIN_WIN_MS || elapsed < DUEL_MIN_WIN_MS - 3000)) { win = false; note = '用时异常，按失败处理' }
    if (elapsed > DUEL_EXPIRE_MS) { win = false; note = '斗法超时' }
    if (me.isTest) {
      await c.query('update xiu_duel set status = $2, ms = $3, note = $4, finished_at = $5 where id = $1', [id, 'test', ms, note || '测试账号不计收益与排名', now])
      return {
        win, note: note || '测试账号不计收益与排名', swapped: false, crossTier: row.cross_tier,
        rewards: { stones: 0 },
        myRank: 0,
        oppName: row.params && row.params.opp ? row.params.opp.name : '',
        testAccount: true
      }
    }
    await c.query('update xiu_duel set status = $2, ms = $3, note = $4, finished_at = $5 where id = $1', [id, win ? 'win' : 'lose', ms, note, now])
    // 锁住两人的榜位（按 openid 排序加锁，避免互相等待）
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ladder'))")
    const pair = [row.openid, row.defender].sort()
    const lr = (await c.query('select l.*, m.is_test from xiu_ladder l join members m on m.openid = l.openid where l.openid = any($1::text[]) order by l.openid for update', [pair])).rows
    const meRow = lr.find(r => r.openid === row.openid)
    const defRow = lr.find(r => r.openid === row.defender)
    let swapped = false
    let stones = 0
    if (win) {
      if (meRow && defRow && meRow.rank > 0 && defRow.rank > 0 && !meRow.is_test && !defRow.is_test && defRow.rank < meRow.rank) {
        // 交换名次（rank 没有唯一约束，直接对调）
        await c.query('update xiu_ladder set rank = $2, updated_at = $3 where openid = $1', [meRow.openid, defRow.rank, now])
        await c.query('update xiu_ladder set rank = $2, updated_at = $3 where openid = $1', [defRow.openid, meRow.rank, now])
        swapped = true
      }
      stones = rules.duelWin * (row.cross_tier ? 2 : 1)
      await c.query('update xiu_ladder set wins = wins + 1 where openid = $1', [row.openid])
    } else {
      await c.query('update xiu_ladder set losses = losses + 1 where openid = $1', [row.openid])
      if (!defRow || !defRow.is_test) {
        await c.query('update xiu_ladder set defends = defends + 1 where openid = $1', [row.defender])
        // 分身守住：给主人一点灵石（每天封顶）
        const today = cnDate(now)
        const got = (await c.query(
          `select count(*)::int as n from xiu_claims where openid = $1 and kind = 'duel_def' and created_at >= $2`,
          [row.defender, Date.parse(today + 'T00:00:00+08:00')])).rows[0].n
        if (got < DUEL_DEFEND_CAP && rules.duelDefend > 0) {
          await c.query(
            `insert into xiu_claims (id, openid, kind, stones, note, ref, created_at) values ($1, $2, 'duel_def', $3, '分身守住斗法台', $4, $5)`,
            [newId(), row.defender, rules.duelDefend, 'duel_def:' + id, now]
          )
        }
      }
    }
    if (stones) {
      await c.query(
        `insert into xiu_claims (id, openid, kind, stones, note, ref, created_at) values ($1, $2, 'duel', $3, $4, $5, $6)`,
        [newId(), row.openid, stones, '斗法胜' + (row.cross_tier ? '（越阶 ×2）' : ''), 'duel:' + id, now]
      )
    }
    const ranks = (await c.query('select openid, rank from xiu_ladder where openid = any($1::text[])', [pair])).rows
    return {
      win, note, swapped, crossTier: row.cross_tier,
      rewards: { stones },
      myRank: (ranks.find(r => r.openid === row.openid) || {}).rank,
      oppName: row.params && row.params.opp ? row.params.opp.name : ''
    }
  })
}

// 首页 / 修炼页的小红点：上次看防守记录之后，又有几次分身被挑战（排除测试账号）
async function duelNews(openid) {
  const r = (await query(
    `select count(*)::int as n from xiu_duel d
       join xiu_ladder l on l.openid = d.defender
       join members m on m.openid = d.openid
      where d.defender = $1 and d.status in ('win', 'lose') and not m.is_test and d.finished_at > l.def_seen_at`, [openid])).rows[0]
  return r ? r.n : 0
}

// ---------- action ----------

async function xiuMe({ me, data }) {
  need(me, 'member')
  const now = Date.now()
  // 没体测过：直接告知无缘仙门，不建修炼档（教练 / 管理员 / 测试账号放行）
  if (!isStaff(me) && !me.isTest && !(await hasBody(me._id))) return { noBody: true, name: memberLabel(me) }
  await syncMembers([me._id], now)
  await ensureIdleStart(me._id, now)
  const [rules, combat] = await Promise.all([rulesGet(), combatGet()])
  const today = cnDate(now)
  const week = mondayOf(today)
  const [st, sessionXp, wk, wallet, gear, bodyRec] = await Promise.all([
    stateOf(me._id), perSession(me._id, today, rules), weekGainAndRank(me._id, week), walletOf(me._id), gearTotals(me._id), bodyLatest(me._id)
  ])
  const figure = figureOf(st, me.gender)
  const status = statusView(st, rules, figure === 'f' ? 'female' : 'male', sessionXp)
  const seen = Math.max(0, Number(st.seen_level) || 0)
  const out = {
    name: memberLabel(me),
    isTest: !!me.isTest,
    figure,
    figureChosen: st.figure === 'f' || st.figure === 'm',
    look: lookView(st, me.gender, combat),
    // 洞府里打坐的小人：和战斗里同一个纸娃娃（体型 / 法袍品质换色 / 发色）
    // 装备了兵器的话，洞府剑架上摆着那一把
    seat: lookOf(figure, { outfitQ: Math.max(0, gear.bodyQ), weapon: gear.weaponQ >= 0 ? { type: gear.weaponType || 'sword', q: gear.weaponQ } : null }, st),
    status,
    week: { start: week, gain: wk.gain, rank: wk.rank, players: wk.players },
    cultivationRules: rules,
    wallet,
    idle: idleView(Number(st.idle_from) || 0, status.realm, rules, now, idleBonusOf(st, status.realm), st),
    // 主修流派（筑基起才有）与战斗功法
    school: (() => { const k = schoolOf(st, status.realm); return k ? { key: k, name: SCHOOLS[k].name } : null })(),
    gongfa: require('./xiu-gongfa').internal.activeGongfaOf(st, status.realm, combat),
    body: (() => { const b = bodyStatsOf(bodyRec); return b.has ? Object.assign({ atkPct: b.atkPct, hpPct: b.hpPct, gradeName: b.gradeName, gradePct: b.gradePct, byScore: b.byScore }, b.raw) : null })(),
    // 有没突破动画要播：首次进入（补算历史修为）或境界 / 层提升了
    levelUp: (!st.welcomed || status.level > seen) ? {
      from: seen, fromName: levelName(seen), to: status.level, toName: status.fullName,
      bigRealm: Math.floor(status.level / 3) > Math.floor(seen / 3),
      first: !st.welcomed, total: status.total
    } : null
  }
  if (!(data && data.lite)) {
    const recent = (await query(
      'select * from xiu_ledger where openid = $1 order by date desc, created_at desc, id desc limit $2',
      [me._id, LEDGER_PAGE]
    )).rows
    out.recent = recent.map(entryView)
    out.sources = SOURCE_NAMES
    out.realms = REALMS.map((name, i) => ({ name, at: rules.thresholds[i], art: artOf(i, figure === 'f' ? 'female' : 'male').portrait }))
    out.chances = await chancesOf(me._id, now, st.cap_at)
    out.trib = await tribInfo(me._id, st, status, rules, now, out.chances)
    // 洞府「试炼渡劫」和渡劫页的试炼只给管理员；人人都有木人桩（canDummy）
    out.canPractice = isAdmin(me)
    out.practiceFull = isStaff(me)
    out.canDummy = true
    out.duelNews = await duelNews(me._id)
    const qy = await require('./xiu-qiyu').internal.summary(me, now, { st, realm: status.realm })
    out.qiyuReady = qy.ready
    out.rest = qy.rest
    out.karma = qy.karma
    out.karmaTitle = qy.title
    out.tasksUnclaimed = await require('./xiu-task').internal.unclaimedCount(me, now)
    out.milestones = await milestonesOf(me._id, rules, !!me.isTest)
    const trainedToday = await hasTrainedOn(me._id, today)
    out.enlighten = {
      trainedToday,
      checkedToday: (st.enlighten_last_date || '') === today,
      ready: !me.isTest && trainedToday && (st.enlighten_last_date || '') !== today && (rules.enlightenXp || 0) > 0,
      miss: Number(st.enlighten_miss) || 0,
      pity: rules.enlightenPity || 5,
      chance: rules.enlightenChance || 20,
      xp: rules.enlightenXp || 40
    }
    const sp = await sponsorGet()
    out.sponsor = (sp.enabled && sp.qrUrl) ? { title: sp.title, desc: sp.desc, qrUrl: sp.qrUrl } : null
  }
  return out
}

async function xiuSeen({ me, data }) {
  need(me, 'member')
  const level = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Number(data && data.level) || 0)))
  await query(
    `insert into xiu_state (openid, seen_level, welcomed) values ($1, $2, true)
     on conflict (openid) do update set seen_level = greatest(xiu_state.seen_level, excluded.seen_level), welcomed = true`,
    [me._id, level]
  )
  return { ok: true }
}

// ---------- 形象定制：体型（男修 / 女修）+ 发色 ----------
// 前 LOOK_FREE 次免费，之后每次 LOOK_COST 灵石；和现在一样的不算一次、不收费
const HAIRS = [
  { key: 'topknot', name: '黑' }, { key: 'topknot_brown', name: '棕' },
  { key: 'topknot_silver', name: '银' }, { key: 'topknot_navy', name: '藏青' }
]
const LOOK_FREE = 3
const LOOK_COST = 50
function lookView(st, gender, combat) {
  const used = Number(st && st.look_changes) || 0
  const freeN = combat && combat.lookFree !== undefined ? combat.lookFree : LOOK_FREE
  const costN = combat && combat.lookCost !== undefined ? combat.lookCost : LOOK_COST
  return {
    figure: figureOf(st, gender),
    hair: (st && HAIRS.some(h => h.key === st.hair)) ? st.hair : 'topknot',
    freeLeft: Math.max(0, freeN - used),
    cost: used >= freeN ? costN : 0,
    nextCost: costN,
    hairs: HAIRS
  }
}

async function xiuFigure({ me, data }) {
  need(me, 'member')
  const f = data && data.figure !== undefined ? String(data.figure) : null
  const h = data && data.hair !== undefined ? String(data.hair) : null
  if (f !== null && !['m', 'f', ''].includes(f)) fail('形象只能选男修或女修')
  if (h !== null && !HAIRS.some(x => x.key === h)) fail('没有这个发色')
  const combat = await combatGet()
  const freeN = combat.lookFree !== undefined ? combat.lookFree : LOOK_FREE
  const costN = combat.lookCost !== undefined ? combat.lookCost : LOOK_COST
  await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
  const res = await tx(async c => {
    // 锁住修炼状态行：改形象计次和扣灵石串行
    const st = (await c.query('select figure, hair, look_changes from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const nf = f === null ? st.figure : f
    const nh = h === null ? (st.hair || 'topknot') : h
    // 看起来和现在一样（比如资料是女、从「跟随资料」改成「女修」）：只记下选择，不算一次
    if (figureOf({ figure: nf }, me.gender) === figureOf(st, me.gender) && nh === (st.hair || 'topknot')) {
      await c.query('update xiu_state set figure = $2, hair = $3 where openid = $1', [me._id, nf, nh])
      return { charged: 0 }
    }
    const used = Number(st.look_changes) || 0
    const cost = used >= freeN ? costN : 0
    if (cost) {
      const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.stones < cost) fail('灵石不够：改形象要 ' + cost + ' 灵石，还差 ' + (cost - bal.stones))
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'look', 0, $3, 0, 0, '改形象', '', $4)`, [newId(), me._id, -cost, Date.now()]
      )
    }
    await c.query('update xiu_state set figure = $2, hair = $3, look_changes = look_changes + 1 where openid = $1', [me._id, nf, nh])
    return { charged: cost }
  })
  const st = await stateOf(me._id)
  return Object.assign(lookView(st, me.gender, combat), res)
}

async function xiuLedger({ me, data }) {
  need(me, 'member')
  // 游标：上一页最后一条的 date + id
  const beforeDate = isDate(data && data.beforeDate) ? data.beforeDate : '9999-12-31'
  const beforeId = String((data && data.beforeId) || '￿')
  const rows = (await query(
    `select * from xiu_ledger where openid = $1 and (date, id) < ($2, $3)
      order by date desc, id desc limit $4`,
    [me._id, beforeDate, beforeId, LEDGER_PAGE]
  )).rows
  return { list: rows.map(entryView), hasMore: rows.length === LEDGER_PAGE }
}

async function xiuBoard({ me }) {
  need(me, 'member')
  await syncAll(false)
  await syncMembers([me._id])
  const rules = await rulesGet()
  const today = cnDate(Date.now())
  const week = mondayOf(today)
  const lastWeek = addDays(week, -7)
  const [cur, prev, wall, breaks] = await Promise.all([
    query(
      `select l.openid, sum(l.amount)::int as gain, m.nick_name, m.phone, m.avatar, s.total, s.realm_cap
         from xiu_ledger l join members m on m.openid = l.openid
         left join xiu_state s on s.openid = l.openid
        where l.week = $1 and not m.is_test group by l.openid, m.nick_name, m.phone, m.avatar, s.total, s.realm_cap
       having sum(l.amount) > 0 order by gain desc, s.total desc nulls last limit 100`, [week]),
    query(
      `select l.openid, sum(l.amount)::int as gain, m.nick_name, m.phone, m.avatar
         from xiu_ledger l join members m on m.openid = l.openid
        where l.week = $1 and not m.is_test group by l.openid, m.nick_name, m.phone, m.avatar
       having sum(l.amount) > 0 order by gain desc limit 3`, [lastWeek]),
    query(
      `select s.openid, s.total, s.realm_cap, m.nick_name, m.phone, m.avatar from xiu_state s
         join members m on m.openid = s.openid where s.total > 0 and not m.is_test order by s.total desc limit 300`),
    query(
      `select t.tier, t.finished_at, m.nick_name, m.phone from xiu_trib t join members m on m.openid = t.openid
        where t.status = 'win' and not m.is_test order by t.finished_at desc limit 5`)
  ])
  const person = r => ({
    name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
    // 早期的云开发头像（cloud://）在自建后端下打不开：只给 https 的，其余前端显示名字首字
    avatar: /^https:\/\//.test(r.avatar || '') ? r.avatar : '',
    isMe: r.openid === me._id
  })
  const board = cur.rows.map((r, i) => Object.assign(person(r), {
    rank: i + 1, gain: r.gain, realmName: realmCapped(r.total, r.realm_cap, rules.thresholds).fullName
  }))
  const mine = board.find(b => b.isMe) || null
  // 境界墙：只展示、不排名，按境界从高到低分组
  const groups = REALMS.map((name, realm) => ({ realm, name, members: [] }))
  for (const r of wall.rows) {
    const info = realmCapped(r.total, r.realm_cap, rules.thresholds)
    groups[info.realm].members.push(Object.assign(person(r), { layerName: info.fullName }))
  }
  return {
    week: { start: week, end: addDays(week, 6) },
    board,
    me: mine,
    lastWeekTop3: prev.rows.map((r, i) => Object.assign(person(r), { rank: i + 1, gain: r.gain })),
    wall: groups.filter(g => g.members.length).reverse(),
    // 突破喜报：最近 5 次渡劫成功
    breaks: breaks.rows.map(r => ({
      name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
      text: '渡过' + ((TRIBS[r.tier] || {}).name || '天劫') + '，突破' + (REALMS[r.tier] || ''),
      date: cnDate(Number(r.finished_at) || Date.now())
    }))
  }
}

// 教练 / 管理员：把某条动态的打卡判为无效（void=false 撤销），作者修为立即重算
async function xiuVoid({ me, data }) {
  need(me, 'coach')
  const id = String((data && data.id) || '')
  const row = (await query('select id, openid from moments where id = $1', [id])).rows[0]
  if (!row) fail('动态不存在')
  if (data.void === false) {
    await query('delete from xiu_void where moment_id = $1', [id])
  } else {
    const reason = String(data.reason || '').slice(0, 100)
    await query(
      `insert into xiu_void (moment_id, openid, operator, reason, created_at) values ($1, $2, $3, $4, $5)
       on conflict (moment_id) do update set operator = excluded.operator, reason = excluded.reason, created_at = excluded.created_at`,
      [id, row.openid, me._id, reason, Date.now()]
    )
  }
  await syncMembers([row.openid])
  // 点赞修为也跟着这条动态走：给它点过赞的人一并重算
  await syncAll(true)
  return { ok: true, voided: data.void !== false }
}

module.exports = {
  xiuMe, xiuSeen, xiuLedger, xiuBoard, xiuVoid, xiuFigure, xiuIdleClaim, xiuMethodChange, xiuTribStart, xiuTribFinish, xiuDummyStart,
  xiuMilestoneClaim, xiuPillUse, xiuMijingFirstClaim, xiuGiftClaim,
  xiuSpells, xiuSpellEquip, xiuSpellUpgrade,
  xiuMijing, xiuMijingStart, xiuMijingFinish, xiuMap,
  xiuDuel, xiuDuelStart, xiuDuelFinish, xiuDaohao,
  xiuBag, xiuItemEquip, xiuItemUnequip, xiuItemSalvage,
  // 内部工具：放在对象里，index.js 只注册函数，不会把它们暴露成 action
  internal: {
    REALMS, LAYERS, MAX_LEVEL, DEFAULT_RULES, DEFAULT_COMBAT, SOURCE_NAMES, saveIdleSegment,
    rulesGet, rulesSet, rulesDescribe, normalizeRules, combatGet, combatSet, combatDescribe, sponsorGet, sponsorSet, checkinValue, checkinNote, realmOf, levelName, mondayOf, xpProgressOf, trainDaysOf, milestonesOf, giftsList, giftSave, giftToggle,
    SCHOOLS, SCHOOL_REALM, SCHOOL_JOIN, SCHOOL_SWITCH, BENMING_CRIT, DAN_RECIPES, FU_RECIPES, schoolOf, zhenMaxOf, danMaxOf, fuMaxOf, danMasteryOf, fuCdRedOf, idleBonusOf, jianMarks, schoolMarks, cnDate,
    computeEntries, syncMembers, bodyStatsOf, bodyLatest, needBody, stateOf, artOf, lookOf, figureOf, grantItem, itemView, ART_VERSION, BODY_STD, MAP_REGIONS, MAP_ART, syncAll, dayTotal, idleView, walletOf, chancesOf, realmCapped, effCap, TRIBS, SPELLS, slotsOf, upgradeCost, loadoutOf, MIJING, starsOf, mainElem, capAdvantage, pidOf, ensureLadder, rollItem, rollQuality, gearTotals, migrateLegacy, fighterStats, ITEM_SLOTS, BAG_CAP, canVoid: me => (ROLE_LEVEL[me && me.role] || 0) >= ROLE_LEVEL.coach
  }
}
