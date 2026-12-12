// 功能开关：控制 友圈 / 友圈海报 / 健身数据 / 微信提醒 / 排行榜 / 会员挑战 / 小游戏 是否对外开放
//
// 早期只有一部分功能会用上，开关放在服务器管理页，改完几秒内生效（带 5 秒缓存）。
// 关闭后：
//   - 小程序里对应的入口、tab 会隐藏
//   - 服务端对应 action 会直接返回「功能暂未开放」，避免被旧链接或缓存页面绕过
const { one, query } = require('./db')
const { fail } = require('./common')

const CONFIG_KEY = 'features'
const CACHE_MS = 5000

// 顺序即管理页展示顺序
const FEATURES = [
  {
    key: 'moments',
    name: '训练记录',
    desc: '教练代发的训练照片 / 视频，只有本人和教练能看（2026-12-12 起私密，原「健身友圈」）',
    covers: 'momentList / postMoment / likeMoment / momentPoster 等'
  },
  {
    key: 'poster',
    name: '分享海报（已下线）',
    desc: '训练记录私密后不再生成分享海报，这个开关已不起作用',
    covers: 'momentPoster'
  },
  {
    key: 'fitness',
    name: '健身数据',
    desc: '身体数据、力量成绩、运动记录',
    covers: 'saveBodyRecord / saveStrength / saveActivity / myFitness 等'
  },
  {
    key: 'notify',
    name: '微信提醒',
    // 这是「订阅消息」的总闸：管的是发不发，不管内容是哪个模块。
    // 关掉后服务端一律不推送，小程序也隐藏「微信提醒」入口。
    desc: '订阅消息总闸：竞赛、排行榜。关闭后不再向任何会员推送微信消息',
    covers: 'notifyTemplates / notifyTopicTemplates / subscribeTopic / mySubscriptions / clearSubscription + 服务端发送'
  },
  {
    key: 'rank',
    name: '力量排行榜',
    // desc/covers 要如实写清范围：这个开关管的不只是榜单，关掉会把竞赛一起停掉。
    // 订阅通知已拆到「微信提醒」，这里不再牵连。
    desc: '排行榜、举铁项目、竞赛',
    covers: 'leaderboard / competition* 等约 15 个接口'
  },
  {
    key: 'challenge',
    name: '会员挑战（已下线）',
    desc: '会员视频约战 2026-12-12 按个人主体过审要求下线，小程序里已没有入口；这个开关只剩订阅提醒的兼容判断',
    covers: 'createChallenge / respondChallenge / submitChallengeVideo / judgeChallenge / challengeList 等 21 个接口'
  },
  {
    key: 'xiuxian',
    name: '炼体宗修炼',
    desc: '修仙版养成与玩法：打卡换修为、境界、洞府闭关、渡劫、法术、秘境、斗法台、法宝储物袋（首页修炼卡 / 秘境格子 / 修炼页）',
    covers: 'xiuMe / xiuSeen / xiuLedger / xiuBoard / xiuVoid / xiuFigure / xiuIdleClaim / xiuTribStart / xiuTribFinish / xiuDummyStart / xiuSpells / xiuSpellEquip / xiuSpellUpgrade / xiuMap / xiuQiyu / xiuQiyuChoose / xiuQiyuFightStart / xiuQiyuFightFinish / xiuCalm / xiuInjury / xiuTasks / xiuTaskClaim / xiuTaskElder / xiuMijing / xiuMijingStart / xiuMijingFinish / xiuDuel / xiuDuelStart / xiuDuelFinish / xiuDaohao / xiuBag / xiuItemEquip / xiuItemUnequip / xiuItemSalvage'
  },
]

const KEYS = FEATURES.map(f => f.key)
const DEFAULT_STATE = KEYS.reduce((acc, key) => { acc[key] = true; return acc }, {})

let cache = null
let cachedAt = 0

function labelOf(key) {
  const hit = FEATURES.find(f => f.key === key)
  return hit ? hit.name : key
}

/** 读取开关（全部为布尔值，缺省视为开启；另带 updatedAt/updatedBy 元信息） */
async function get() {
  if (cache && Date.now() - cachedAt < CACHE_MS) return cache
  const row = await one('select value from config where key = $1', [CONFIG_KEY])
  const stored = (row && row.value) || {}
  const state = Object.assign({}, DEFAULT_STATE)
  for (const key of KEYS) {
    if (typeof stored[key] === 'boolean') state[key] = stored[key]
  }
  state.updatedAt = typeof stored.updatedAt === 'number' ? stored.updatedAt : 0
  state.updatedBy = typeof stored.updatedBy === 'string' ? stored.updatedBy : ''
  cache = state
  cachedAt = Date.now()
  return state
}

/** 只要布尔开关（给小程序的 featureFlags action 用） */
async function memberState(me) {
  const state = await get()
  const identified = me && (String(me.nickName || '').trim() || String(me.phone || '').trim())
  return Object.assign({}, state, { xiuxian: !!identified && state.xiuxian !== false })
}

async function flags(me) {
  const state = await memberState(me)
  return KEYS.reduce((acc, key) => { acc[key] = state[key] !== false; return acc }, {})
}

/** 单个开关是否开启（布尔判断，不抛错；读不到时按开启处理） */
async function isOn(key) {
  const state = await get()
  return state[key] !== false
}

/**
 * 保存开关。
 * @param {object} patch 形如 { cards: true, classes: false }
 * @param {string} operator 操作人
 * @returns {Promise<object>} 保存后的完整开关
 */
async function set(patch, operator) {
  const current = await get()
  const next = Object.assign({}, current)
  for (const [key, value] of Object.entries(patch || {})) {
    if (!KEYS.includes(key)) throw new Error('未知的功能开关：' + key)
    if (typeof value !== 'boolean') throw new Error('开关值必须是 true 或 false')
    next[key] = value
  }
  next.updatedAt = Date.now()
  next.updatedBy = operator || 'admin'
  await query(
    `insert into config (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [CONFIG_KEY, JSON.stringify(next)]
  )
  cache = null
  cachedAt = 0
  return get()
}

/**
 * 断言某功能已开启，关闭时抛业务错误（会被映射成 code=400）。
 *
 * 支持三种写法：
 *   'rank'                    —— 该开关必须开启
 *   ['rank', 'challenge']     —— 任一开启即可（被多个模块共用的能力）
 *   { all: ['notify'], any: ['rank', 'challenge'] }
 *                             —— all 全部要开，且 any 至少一个开
 *                                用于「总闸 + 业务侧」的组合，例如微信提醒
 */
async function assertEnabled(spec) {
  const state = await get()
  if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
    const all = Array.isArray(spec.all) ? spec.all : []
    const any = Array.isArray(spec.any) ? spec.any : []
    const closed = all.filter(k => state[k] === false)
    if (closed.length) fail('「' + labelOf(closed[0]) + '」功能暂未开放')
    if (any.length && any.every(k => state[k] === false)) fail('相关功能暂未开放')
    return
  }
  const keys = Array.isArray(spec) ? spec : [spec]
  if (keys.every(k => state[k] === false)) {
    fail(keys.length > 1 ? '相关功能暂未开放' : '「' + labelOf(keys[0]) + '」功能暂未开放')
  }
}

/** 给管理页 / 小程序用的完整描述 */
async function describe() {
  const state = await get()
  return {
    features: FEATURES.map(f => ({
      key: f.key,
      name: f.name,
      desc: f.desc,
      covers: f.covers,
      enabled: state[f.key] !== false
    })),
    state: KEYS.reduce((acc, key) => { acc[key] = state[key] !== false; return acc }, {}),
    updatedAt: state.updatedAt || 0,
    updatedBy: state.updatedBy || ''
  }
}

module.exports = { FEATURES, KEYS, DEFAULT_STATE, get, memberState, flags, isOn, set, assertEnabled, describe, labelOf }
