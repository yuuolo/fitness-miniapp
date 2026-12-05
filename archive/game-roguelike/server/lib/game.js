// 肉鸽游戏《炼体者》数据链路（M2 / G1）
//
// 对外动作（全部走 /api 协议，action + data）：
//   gameTokenMint      小程序内（wx 登录态）签发 5 分钟一次性 game_token
//   gameSessionExchange  H5 用 game_token 换 2 小时 game_session（不消耗 wx code）
//   gameSnapshot        H5 拉实时天赋快照（since 版本戳，无变化返回 {changed:false}）
//   gameSaveGet         H5 读存档
//   gameSavePut         H5 写存档（乐观锁版本号）
//
// 红线（设计文档 §1）：
//   业务表 members / body_records / strength_records / lift_items 只读（仅 SELECT）；
//   唯一写入对象是 game_saves（游戏进度），物理隔离，游戏永不回写身体数据。
const { query, one } = require('./db')
const { fail, need, memberLabel, memberRow, configGet, configSet } = require('./common')
const { scoreBody, sbdOf, sbdCountOf, sbdMissingOf } = require('./fitness')
const rank = require('./rank')
const competition = require('./competition')
const { mintToken, mintSession, verifyToken, verifySession, TTL_TOKEN, TTL_SESSION } = require('./game-token')

// H5 会话可调用的 action：除 game* 外，也允许用会话调现有只读接口（复用 memberFitness / leaderboard）
const GAME_SESSION_ACTIONS = new Set([
  'gameSnapshot', 'gameSaveGet', 'gameSavePut',
  'memberFitness', 'myFitness', 'leaderboard',
  // 角色档案：H5 与小程序共用（装备持久化 + 会员对比）
  'wardrobeGet', 'wardrobeSave', 'wardrobeBoard',
  // 成就与排行榜：H5 端引擎局末上报、成就墙查询
  'achReport', 'achBoard'
])

// game_token 一次性：交换过的 nonce 记在内存（单容器部署成立；重启后已换过的票会失效，属于安全侧偏差）
const usedTokens = new Map()
function pruneUsed(now) {
  if (usedTokens.size < 500) return
  for (const [k, exp] of usedTokens) if (exp < now) usedTokens.delete(k)
}
function consumeToken(nonce, exp) {
  const now = Date.now()
  pruneUsed(now)
  if (usedTokens.has(nonce)) fail('游戏登录票已使用，请从小程序重新进入')
  usedTokens.set(nonce, exp)
}

// 由 index.js 在找不到 wx code 时调用：返回会话/token 绑定的 openid；非游戏动作返回 null 回落到老路径
async function openidFor(action, data) {
  const payload = data || {}
  if (action === 'gameSessionExchange') {
    const t = verifyToken(payload.token)
    if (!t) fail('游戏登录已过期，请从小程序重新进入')
    return t.o
  }
  // 只有「长得像会话令牌」的值才走会话校验（base64url payload + '.' + 签名）。
  // 原生小程序端引擎用 'native-login' 占位满足内部守卫，实际身份由 wx code 解出——
  // 若把占位值也当会话校验，会让每层 refreshData/cloudSave 必失败（游戏会话已过期）。
  if (GAME_SESSION_ACTIONS.has(action) && payload.session && payload.session.indexOf('.') > 0) {
    const s = verifySession(payload.session)
    if (!s) fail('游戏会话已过期，请重新进入游戏')
    return s.o
  }
  return null
}

// ---------- 天赋折算（服务端唯一权威，客户端只渲染） ----------
// 系数全部来自 scoreBody 已上线三曲线，并标 [待校准]：M1 上线两周后用真实分布回调。
const ATK_PER_STR = 0.30      // 相对力量满 40 分 → 攻击 +30%
const HP_PER_BMI = 0.25       // BMI 满 20 分 → 生命 +25%
const REGEN_PER_FAT = 0.008   // 体脂满 40 分 → 每秒回复 0.8% 生命
const AFFINITY_BONUS = 0.12   // 单系亲和满 → 该系伤害 +12%
const SBD_TARGET = { male: 3.0, female: 2.2 }          // 三项合计 ÷ 体重 的满分线（scoreBody 同源）
const AFFINITY_TARGET = { bench: 1.2, squat: 1.5, deadlift: 1.8 }  // 单项 ÷ 体重 的满亲和线
const SYSTEM_OF_LIFT = { deadlift: 'blade', squat: 'heavy', bench: 'burst' }

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const r3 = v => Math.round(v * 1000) / 1000

// ---------- 游戏设置（config/game_settings）：装备穿戴上限等 ----------
// 快照随 gameSnapshot 下发 gearCap（1~12），管理后台可改，5 秒缓存。
const DEFAULT_GEAR_CAP = 5     // 1.9.8 起只有 5 个部位
const DEFAULT_GEAR_VIS = 'simple'   // simple = 只画 6 件轮廓大件；full = 全 12 件
// 1.8.0：合作房间人数上限 + 怪物参数（后台可调，随 gameSnapshot 下发到两端引擎）
//   roomMax  0 = 不限人数；>0 为每房上限
//   monCount 每层普通怪基础数量（0 = 用引擎内置公式）；monMode 'all' 一次性全出 | 'wave' 逐批
//   monAggro 'normal' | 'frenzy'（狂暴：追击更快、出手更频、几乎不恐惧）
//   bossScale 首领体积放大倍数；dmgBase 怪物伤害基数倍率
const DEFAULT_GAME_CFG = {
  gearCap: DEFAULT_GEAR_CAP, gearVis: DEFAULT_GEAR_VIS,
  roomMax: 0, monCount: 0, monMode: 'all', monAggro: 'normal',
  bossScale: 1.5, dmgBase: 1
}
const num = (v, lo, hi, dflt) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt
}
const int = (v, lo, hi, dflt) => Math.round(num(v, lo, hi, dflt))
function normalizeSettings(row) {
  const r = row || {}
  const cap = Number(r.gearCap)
  return {
    // 旧配置可能存着 6~12：一律按 5 部位封顶
    gearCap: cap >= 1 ? Math.min(5, Math.round(cap)) : DEFAULT_GEAR_CAP,
    gearVis: r.gearVis === 'full' ? 'full' : DEFAULT_GEAR_VIS,
    roomMax: int(r.roomMax, 0, 99, 0),
    monCount: int(r.monCount, 0, 80, 0),
    monMode: r.monMode === 'wave' ? 'wave' : 'all',
    monAggro: r.monAggro === 'frenzy' ? 'frenzy' : 'normal',
    bossScale: num(r.bossScale, 1, 4, 1.5),
    dmgBase: num(r.dmgBase, 0.2, 5, 1),
    // 保存时间：并进快照版本号，局内下一层就能拿到新设置
    updatedAt: Number(r.updatedAt) || 0
  }
}
let settingsCache = null
let settingsAt = 0
async function gameSettings() {
  if (settingsCache && Date.now() - settingsAt < 5000) return settingsCache
  settingsCache = normalizeSettings(await configGet('game_settings'))
  settingsAt = Date.now()
  return settingsCache
}
function invalidateSettings() { settingsCache = null; settingsAt = 0 }
async function gameSettingsSet(patch) {
  const p = patch || {}
  const next = Object.assign({}, DEFAULT_GAME_CFG, await gameSettings())
  if (p.gearCap != null && p.gearCap !== '') {
    const n = Math.round(Number(p.gearCap))
    if (!(n >= 1 && n <= 5)) fail('装备上限须在 1~5 之间（共 5 个部位）')
    next.gearCap = n
  }
  if (p.gearVis != null && p.gearVis !== '') {
    if (p.gearVis !== 'simple' && p.gearVis !== 'full') fail('装备外观只能是 simple 或 full')
    next.gearVis = p.gearVis
  }
  // 1.8.0：房间人数 0~99（0 = 不限），怪物数量 0~80（0 = 内置公式）
  if (p.roomMax != null && p.roomMax !== '') {
    const n = Math.round(Number(p.roomMax))
    if (!(n >= 0 && n <= 99)) fail('房间人数上限须在 0~99 之间（0 = 不限）')
    next.roomMax = n
  }
  if (p.monCount != null && p.monCount !== '') {
    const n = Math.round(Number(p.monCount))
    if (!(n >= 0 && n <= 80)) fail('每层怪物数量须在 0~80 之间（0 = 内置公式）')
    next.monCount = n
  }
  if (p.monMode != null && p.monMode !== '') {
    if (p.monMode !== 'all' && p.monMode !== 'wave') fail('怪物出现方式只能是 all 或 wave')
    next.monMode = p.monMode
  }
  if (p.monAggro != null && p.monAggro !== '') {
    if (p.monAggro !== 'normal' && p.monAggro !== 'frenzy') fail('攻击积极性只能是 normal 或 frenzy')
    next.monAggro = p.monAggro
  }
  if (p.bossScale != null && p.bossScale !== '') {
    const n = Number(p.bossScale)
    if (!(n >= 1 && n <= 4)) fail('首领体积倍数须在 1~4 之间')
    next.bossScale = n
  }
  if (p.dmgBase != null && p.dmgBase !== '') {
    const n = Number(p.dmgBase)
    if (!(n >= 0.2 && n <= 5)) fail('伤害基数倍率须在 0.2~5 之间')
    next.dmgBase = n
  }
  next.updatedAt = Date.now()
  await configSet('game_settings', next)
  invalidateSettings()
  return gameSettings()
}

// 体态：给 hero() 的连续参数（fat/muscle 0–1），体脂越低肌肉越清晰
function viewOf(gender, weight, bodyFat, sbdTotal) {
  const target = SBD_TARGET[gender === 'female' ? 'female' : 'male']
  const ratio = weight > 0 ? sbdTotal / weight : 0
  const muscle = clamp(0.22 + 0.78 * (ratio / target), 0.2, 1)
  const fatBase = gender === 'female' ? 14 : 8
  const fat = bodyFat > 0 ? clamp((bodyFat - fatBase) / 26, 0.05, 1) : 0.4
  return { fat: r3(fat), muscle: r3(muscle), sex: gender === 'female' ? 'f' : 'm' }
}

function affinityOf(gender, weight, bestLift) {
  const out = { blade: 0, heavy: 0, burst: 0 }
  if (!(weight > 0)) return out
  const scale = gender === 'female' ? 0.8 : 1
  for (const lift of ['bench', 'squat', 'deadlift']) {
    const v = (bestLift && bestLift[lift] && bestLift[lift].oneRM) || 0
    if (!v) continue      // 缺项 → 该系 0 亲和（迷雾点亮语义）
    const a = clamp((v / weight) / (AFFINITY_TARGET[lift] * scale), 0, 1)
    out[SYSTEM_OF_LIFT[lift]] = r3(a)
  }
  return out
}

async function lvOf(score) {
  let steps = []
  try {
    const r = await rank.readSteps()
    steps = (r && r.steps) || []
  } catch (e) { steps = [] }
  if (!steps.length) return { lv: 1, title: '迷雾行者' }
  const hit = steps.find(s => score >= s.min && score <= s.max) || steps[steps.length - 1]
  return { lv: hit.lv, title: hit.title }
}

// 起始层：低段位从 1 层开始，高段位解锁更高起点（最多 4 层，避免直接跳过首个首领层）
function startFloorOf(lv) {
  if (lv >= 8) return 4
  if (lv >= 6) return 3
  if (lv >= 4) return 2
  return 1
}

async function talentOf(member, extra) {
  const body = member.latestBody || {}
  const gender = member.gender || body.gender || ''
  const weight = Number(body.weight) || 0
  const height = Number(member.height || body.height) || 0
  const bodyFat = Number(body.bodyFat) || 0
  const bestLift = member.bestLift || {}
  const sbdTotal = Number(member.sbdTotal) || sbdOf(bestLift)
  const scored = scoreBody({
    gender,
    weight,
    height,
    bodyFat,
    sbdTotal,
    sbdCount: sbdCountOf(bestLift),
    sbdMissing: sbdMissingOf(bestLift)
  })
  const part = key => {
    const hit = (scored.detail || []).find(d => d.key === key)
    return hit ? hit.score : 0
  }
  const score = scored.score == null ? 0 : scored.score
  const lvInfo = await lvOf(score)
  const affinity = affinityOf(gender, weight, bestLift)
  return {
    total: score,
    detail: scored.detail || [],
    parts: { fat: part('fat'), strength: part('strength'), bmi: part('bmi') },
    lv: lvInfo.lv,
    title: lvInfo.title,
    talent: {
      atkMul: r3(1 + ATK_PER_STR * part('strength') / 40),
      hpMul: r3(1 + HP_PER_BMI * part('bmi') / 20),
      regen: r3(REGEN_PER_FAT * part('fat') / 40),
      affinity,
      startFloor: startFloorOf(lvInfo.lv)
    },
    view: viewOf(gender, weight, bodyFat, sbdTotal),
    raw: {
      weight, height, bodyFat, gender,
      bmi: body.bmi == null ? 0 : Number(body.bmi),
      sbdTotal,
      lifts: {
        bench: (bestLift.bench && bestLift.bench.oneRM) || 0,
        squat: (bestLift.squat && bestLift.squat.oneRM) || 0,
        deadlift: (bestLift.deadlift && bestLift.deadlift.oneRM) || 0
      }
    },
    ready: weight > 0 && score > 0
  }
}

// 排行榜前 N（复用 scoreBody 实时评分逻辑，与 leaderboard action 的 score 榜一致）
async function topScorers(limit) {
  const rows = (await query('select * from members order by created_at')).rows.map(memberRow)
  const out = []
  for (const m of rows) {
    if (!m.latestBody || !m.latestBody.weight) continue
    const scored = scoreBody({
      gender: m.gender || m.latestBody.gender,
      weight: m.latestBody.weight,
      height: m.height || m.latestBody.height,
      bodyFat: m.latestBody.bodyFat,
      sbdTotal: sbdOf(m.bestLift),
      sbdCount: sbdCountOf(m.bestLift),
      sbdMissing: sbdMissingOf(m.bestLift)
    })
    if (scored.score == null) continue
    out.push({
      openid: m._id,
      name: memberLabel(m),
      score: scored.score,
      parts: (scored.detail || []).map(d => ({ key: d.key, label: d.label, score: d.score }))
    })
  }
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, Math.max(1, limit || 20)).map((r, i) => Object.assign({ rank: i + 1 }, r))
}

// 变化版本戳：身体数据 / 力量成绩 / 存档任一变化都要让 H5 重新拉天赋
async function versionOf(openid) {
  const row = await one(
    `select greatest(
       coalesce((select max(created_at) from body_records where openid = $1), 0),
       coalesce((select max(created_at) from strength_records where openid = $1), 0)
     ) as v`,
    [openid]
  )
  return Number(row && row.v) || 0
}

async function freshMember(openid) {
  return memberRow((await query('select * from members where openid = $1', [openid])).rows[0])
}

async function readSave(openid) {
  const row = await one('select data, version, updated_at from game_saves where openid = $1', [openid])
  if (!row) return null
  return { data: row.data || {}, version: Number(row.version) || 0, updatedAt: Number(row.updated_at) || 0 }
}

// ---------- actions ----------

// 带票的 H5 地址：小程序 web-view 与二维码共用，保证两条入口的 URL 完全一致
function gameUrl(token) {
  // 默认与 API 同域：index.js 的 /game 静态路由托管游戏页，无需额外子域名与证书
  const origin = (process.env.GAME_ORIGIN || 'https://gym.novrein.com/game').replace(/\/+$/, '')
  // 体验版：页面与接口都留在测试环境，票是本环境签的，拿去正式库换会话会验签失败。
  // H5 用 ?api= 覆盖默认的 /api。
  const apiBase = (process.env.GAME_API_BASE || '').replace(/\/+$/, '')
  return origin + '/?t=' + encodeURIComponent(token) +
    (apiBase ? '&api=' + encodeURIComponent(apiBase) : '')
}

// 小程序内调用（需要 wx 登录态）：签一张 5 分钟一次性票，拼好入口地址
async function gameTokenMint({ me }) {
  need(me, 'member')
  const t = mintToken(me._id, TTL_TOKEN)
  return {
    token: t.token,
    exp: t.exp,
    ttl: Math.round(TTL_TOKEN / 1000),
    url: gameUrl(t.token)
  }
}

// H5 启动第一步：一次性票换 2 小时会话（openid 已由 openidFor 从票里解出）
async function gameSessionExchange({ me, data }) {
  const payload = verifyToken(data && data.token)
  if (!payload) fail('游戏登录已过期，请从小程序重新进入')
  if (payload.o !== me._id) fail('登录票与会员不匹配')
  consumeToken(payload.nonce, payload.exp)
  const s = mintSession(me._id, TTL_SESSION)
  const save = await readSave(me._id)
  const t = await talentOf(me)
  return {
    session: s.token,
    exp: s.exp,
    ttl: Math.round(TTL_SESSION / 1000),
    member: { name: memberLabel(me), seed: me._id, avatar: me.avatar || '' },
    version: await versionOf(me._id),
    score: { total: t.total, lv: t.lv, title: t.title, parts: t.parts, detail: t.detail },
    ready: t.ready,
    save
  }
}

// H5 拉实时快照：since 与当前版本一致时走极小的 {changed:false}
async function gameSnapshot({ me, data }) {
  need(me, 'member')
  const since = Number((data && data.since) || 0)
  const settings = await gameSettings()
  // 版本 = 身体/力量数据版本 + 后台设置保存时间：任一变化版本号都会变，局内下一层就会拉到新设置
  const version = (await versionOf(me._id)) + (settings.updatedAt || 0)
  if (since && since === version) return { changed: false, version }

  const member = (await freshMember(me._id)) || me
  const t = await talentOf(member)
  const leaders = await topScorers(3)
  const save = await readSave(me._id)
  return {
    changed: true,
    version,
    member: { name: memberLabel(member), seed: member._id, avatar: member.avatar || '' },
    ready: t.ready,
    score: { total: t.total, lv: t.lv, title: t.title, parts: t.parts, detail: t.detail },
    body: t.raw,
    view: t.view,
    talent: t.talent,
    affinityBonus: AFFINITY_BONUS,
    gearCap: settings.gearCap,
    gearVis: settings.gearVis,
    // 1.8.0：后台怪物参数与房间人数上限（引擎 applySnapshot 消费）
    roomMax: settings.roomMax,
    mon: {
      count: settings.monCount,
      mode: settings.monMode,
      aggro: settings.monAggro,
      bossScale: settings.bossScale,
      dmgBase: settings.dmgBase
    },
    boss: leaders[0] || null,
    leaders,
    save
  }
}

async function gameSaveGet({ me }) {
  need(me, 'member')
  return await readSave(me._id)
}

// 乐观锁：客户端带上次拿到的 version，不匹配时返回 conflict + 服务端当前存档，由客户端决定覆盖或放弃
async function gameSavePut({ me, data }) {
  need(me, 'member')
  const payload = data || {}
  const incoming = payload.save == null ? {} : payload.save
  const text = JSON.stringify(incoming)
  if (text.length > 32 * 1024) fail('存档过大（上限 32KB）')

  const current = await readSave(me._id)
  const base = Number(payload.version) || 0
  const expected = current ? current.version : 0
  if (base !== expected) {
    return { conflict: true, version: expected, save: current, saved: false }
  }
  const next = expected + 1
  const now = Date.now()
  await query(
    `insert into game_saves (openid, data, version, updated_at) values ($1, $2::jsonb, $3, $4)
     on conflict (openid) do update set data = excluded.data, version = excluded.version, updated_at = excluded.updated_at`,
    [me._id, text, next, now]
  )

  // 炼体者闯关赛：按 bestFloor 自动登记（只写 competition_entries，失败不影响存档）
  try {
    await competition.recordGameProgress(me._id, incoming, now)
  } catch (e) {
    console.warn('gameSavePut: 竞赛登记失败', e && e.message)
  }

  return { conflict: false, saved: true, version: next, updatedAt: now }
}

// ---------- 角色档案（装备衣柜）：游戏内穿戴的持久化 + 会员间角色对比 ----------
// 1.7.0：新增双持武器档案 { main:{kind,rar,bon}, off:{...}|null }，与 eq 一起跨局持久化。
// 单件武器字段全部夹紧，避免客户端传入超长/非法值撑爆 jsonb。
function sanitizeWeapon (w) {
  if (!w || typeof w !== 'object') return null
  const kind = String(w.kind || '').slice(0, 24)
  if (!/^[a-z][a-z0-9]{0,23}$/.test(kind)) return null
  const rar = Math.max(0, Math.min(3, Math.floor(Number(w.rar) || 0)))
  const b = (w.bon && typeof w.bon === 'object') ? w.bon : null
  const bon = b ? {
    k: String(b.k || '').slice(0, 16),
    v: Math.max(-9999, Math.min(9999, Number(b.v) || 0)),
    txt: String(b.txt || '').slice(0, 40)
  } : null
  // n = 武器中文名（角色档案展示用，避免前端再维护一份武器表）
  return { kind, rar, bon, n: String(w.n || '').slice(0, 24) }
}

// 1.9.7 五官时装：{slot: id}，只认已知部位，id 为短小写标识（画法在前端，未知 id 前端按默认画）
const LOOK_SLOTS = ['hair', 'face', 'eyes', 'brows', 'nose', 'mouth', 'beard', 'paint']
function sanitizeLook (l) {
  const out = {}
  if (!l || typeof l !== 'object') return out
  for (const k of LOOK_SLOTS) {
    const v = l[k]
    if (typeof v === 'string' && /^[a-z]{0,16}$/.test(v)) out[k] = v
  }
  return out
}
// 1.9.7 仓库条目：weapon {kind,rar,bon} / gear {item:{name,c,k,v,txt,pfx}} / look {item:{slot,id,rar,name,c,txt}}
const STASH_MAX = 60
function sanitizeStashEntry (e) {
  if (!e || typeof e !== 'object') return null
  if (e.type === 'weapon') {
    const w = sanitizeWeapon(e)
    if (!w) return null
    delete w.n
    return Object.assign({ type: 'weapon' }, w)
  }
  const it = e.item
  if (!it || typeof it !== 'object') return null
  const str = (v, n) => String(v == null ? '' : v).slice(0, n)
  if (e.type === 'look') {
    const slot = str(it.slot, 16), id = str(it.id, 16)
    if (!LOOK_SLOTS.includes(slot) || !/^[a-z]{1,16}$/.test(id)) return null
    return { type: 'look', item: { slot, id, rar: Math.max(0, Math.min(4, Math.floor(Number(it.rar) || 0))), name: str(it.name, 40), c: str(it.c, 16), txt: str(it.txt, 40) } }
  }
  if (e.type === 'gear') {
    const k = str(it.k, 16)
    if (!k) return null
    return { type: 'gear', item: {
      name: str(it.name, 40), c: str(it.c, 16), k,
      v: Math.max(-9999, Math.min(9999, Number(it.v) || 0)), txt: str(it.txt, 40),
      pfx: Math.max(0, Math.min(6, Math.floor(Number(it.pfx) || 0)))
    } }
  }
  return null
}

async function readWardrobe(openid) {
  const row = await one('select eq, weapon, weapons, look, stash, score, updated_at from member_wardrobe where openid = $1', [openid])
  if (!row) return null
  return {
    eq: row.eq || [], weapon: row.weapon || '', weapons: row.weapons || {},
    look: row.look || {}, stash: Array.isArray(row.stash) ? row.stash : [],
    score: Number(row.score) || 0, updatedAt: Number(row.updated_at) || 0
  }
}

// 读自己的角色档案（游戏开局自动穿戴用；无档案返回 null）
async function wardrobeGet({ me }) {
  need(me, 'member')
  return await readWardrobe(me._id)
}

// 保存角色档案：装备变更/死亡结算时由引擎调用（eq ≤12 件，16KB 上限）
// 旧客户端（H5 未升级）不传 weapons 时保留库中现值，避免把已存的主/副手武器覆盖掉。
async function wardrobeSave({ me, data }) {
  need(me, 'member')
  const payload = data || {}
  const eq = Array.isArray(payload.eq) ? payload.eq.slice(0, 12) : []
  const text = JSON.stringify(eq)
  if (text.length > 16 * 1024) fail('装备档案过大（上限 16KB）')
  const weapon = String(payload.weapon || '').slice(0, 32)
  const hasWeapons = !!(payload.weapons && typeof payload.weapons === 'object')
  const wsrc = hasWeapons ? payload.weapons : {}
  const weapons = { main: sanitizeWeapon(wsrc.main), off: sanitizeWeapon(wsrc.off) }
  const wtext = JSON.stringify(weapons)
  if (wtext.length > 4096) fail('武器档案过大（上限 4KB）')
  // 1.9.7：外观与仓库。旧客户端（H5 未升级）不传时保留库中现值，不会被清空
  const hasLook = !!(payload.look && typeof payload.look === 'object')
  const look = sanitizeLook(payload.look)
  const hasStash = Array.isArray(payload.stash)
  const stash = hasStash ? payload.stash.map(sanitizeStashEntry).filter(Boolean).slice(0, STASH_MAX) : []
  const stext = JSON.stringify(stash)
  if (stext.length > 32 * 1024) fail('仓库过大（上限 32KB）')
  const score = Math.max(0, Math.min(999999, Math.floor(Number(payload.score) || 0)))
  const now = Date.now()
  await query(
    `insert into member_wardrobe (openid, eq, weapon, weapons, look, stash, score, updated_at)
       values ($1, $2::jsonb, $3, $4::jsonb, $8::jsonb, $10::jsonb, $5, $6)
     on conflict (openid) do update set eq = excluded.eq, weapon = excluded.weapon,
       weapons = case when $7::boolean then excluded.weapons else member_wardrobe.weapons end,
       look = case when $9::boolean then excluded.look else member_wardrobe.look end,
       stash = case when $11::boolean then excluded.stash else member_wardrobe.stash end,
       score = excluded.score, updated_at = excluded.updated_at`,
    [me._id, text, weapon, wtext, score, now, hasWeapons, JSON.stringify(look), hasLook, stext, hasStash]
  )
  return { saved: true, updatedAt: now, weapons, stashCount: stash.length }
}

// 会员角色对比榜：有档案的会员按战力评分排序，附身体战斗数值（体测/力量三曲线）与装备明细
async function wardrobeBoard({ me }) {
  need(me, 'member')
  const wrows = (await query('select openid, eq, weapon, weapons, score, updated_at from member_wardrobe order by score desc')).rows
  if (!wrows.length) return { rows: [] }
  const labelByOpenid = new Map()
  const bodyByOpenid = new Map()
  for (const m of (await query('select * from members')).rows.map(memberRow)) {
    labelByOpenid.set(m._id, memberLabel(m))
    if (!m.latestBody || !m.latestBody.weight) continue
    const scored = scoreBody({
      gender: m.gender || m.latestBody.gender,
      weight: m.latestBody.weight,
      height: m.height || m.latestBody.height,
      bodyFat: m.latestBody.bodyFat,
      sbdTotal: sbdOf(m.bestLift),
      sbdCount: sbdCountOf(m.bestLift),
      sbdMissing: sbdMissingOf(m.bestLift)
    })
    const part = key => { const hit = (scored.detail || []).find(d => d.key === key); return hit ? hit.score : 0 }
    bodyByOpenid.set(m._id, {
      name: memberLabel(m),
      bodyScore: scored.score == null ? 0 : scored.score,
      fat: part('fat'), strength: part('strength'), bmi: part('bmi'),
      // 体态视图（角色预览画布用）：与游戏内 effBody 同源
      view: viewOf(m.gender || m.latestBody.gender, m.latestBody.weight, m.latestBody.bodyFat, sbdOf(m.bestLift))
    })
  }
  const rows = wrows.map(w => {
    const b = bodyByOpenid.get(w.openid) || { bodyScore: 0, fat: 0, strength: 0, bmi: 0, view: null }
    return {
      mine: w.openid === me._id,
      name: labelByOpenid.get(w.openid) || '会员',
      score: Number(w.score) || 0,
      weapon: w.weapon || '',
      weapons: w.weapons || {},
      eq: w.eq || [],
      bodyScore: b.bodyScore,
      parts: { fat: b.fat, strength: b.strength, bmi: b.bmi },
      view: b.view || null,
      updatedAt: Number(w.updated_at) || 0
    }
  })
  rows.sort((a, b) => b.score - a.score)
  return { rows: rows.slice(0, 50) }
}

module.exports = {
  gameTokenMint,
  gameSessionExchange,
  gameSnapshot,
  gameSaveGet,
  gameSavePut,
  wardrobeGet,
  wardrobeSave,
  wardrobeBoard,
  gameSettings,
  gameSettingsSet,
  invalidateSettings,
  // 内部工具（index.js 的 INTERNAL_EXPORTS 会排除，不注册成 action）
  GAME_SESSION_ACTIONS,
  openidFor,
  gameUrl,
  talentOf,
  topScorers,
  versionOf,
  ATK_PER_STR, HP_PER_BMI, REGEN_PER_FAT, AFFINITY_BONUS
}
