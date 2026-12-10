// 炼体宗 · 三期战斗功法（山门藏经阁 · 功法阁）
//
// 与「闭关心法」（只加离线修为产速）不同，战斗功法直接提供战斗属性与被动机制，
// 一次主修一门，随时可切换已领悟的功法（保留原等级），最高 5 级。
const { query, tx } = require('./db')
const { need, fail, newId } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const GONGFA_MAX_LV = 5

// 战斗功法定义：
//   base / per: { hpPct, atkPct, drPct, critPct, spdPct, cdPct, elemPct, spellPct, regenPct }
//   实际值 = (base + (lv - 1) * per) * combat.gongfaMul
const GONGFAS = [
  {
    key: 'jingang',
    name: '《金刚不坏身》',
    tag: '体修根基 · 坚韧承伤',
    realm: 1,       // 练气
    cost: 40,
    desc: '淬骨炼筋的护体功法，大幅提升最大气血，并常驻降低战斗中受到的一切伤害。',
    base: { hpPct: 10, drPct: 6 },
    per:  { hpPct: 3,  drPct: 2 }
  },
  {
    key: 'chunyang',
    name: '《纯阳焚天功》',
    tag: '刚猛爆发 · 暴击增攻',
    realm: 2,       // 筑基
    cost: 80,
    desc: '引至阳真气入脉，强化攻击与暴击率，适合追求高爆发的剑修与猛攻体修。',
    base: { atkPct: 10, critPct: 4 },
    per:  { atkPct: 3,  critPct: 2 }
  },
  {
    key: 'qingfeng',
    name: '《青风御虚诀》',
    tag: '灵动游斗 · 提速减冷',
    realm: 2,       // 筑基
    cost: 80,
    desc: '步履轻盈如风，提升移动速度并缩短主动法术冷却，适合符修、阵修与拉扯流。',
    base: { spdPct: 8, cdPct: 6 },
    per:  { spdPct: 2, cdPct: 2 }
  },
  {
    key: 'wuxing',
    name: '《五行轮转经》',
    tag: '法术专精 · 五行增威',
    realm: 3,       // 金丹
    cost: 120,
    desc: '融汇金木水火土五气，放大五行克制收益并直接提高所有主动法术威力。',
    base: { elemPct: 12, spellPct: 8 },
    per:  { elemPct: 4,  spellPct: 3 }
  },
  {
    key: 'jiuzhuan',
    name: '《九转玄元功》',
    tag: '无上续航 · 气血生生',
    realm: 4,       // 元婴
    cost: 180,
    desc: '元婴境上乘功法，兼顾气血与攻击，且在战斗中每秒自动恢复一定比例最大生命。',
    base: { hpPct: 8, atkPct: 8, regenPct: 0.5 },
    per:  { hpPct: 3, atkPct: 3, regenPct: 0.15 }
  }
]

const GONGFA_BY_KEY = new Map(GONGFAS.map(g => [g.key, g]))

function upgradeCostOf(lv) {
  return Math.max(1, lv) * 50
}

function round1(n) {
  return Math.round(n * 10) / 10
}

function statsAt(g, lv, mul) {
  const m = Number.isFinite(Number(mul)) && Number(mul) > 0 ? Number(mul) : 1
  const l = Math.max(1, Math.min(GONGFA_MAX_LV, Math.floor(Number(lv) || 1)))
  const out = { hpPct: 0, atkPct: 0, drPct: 0, critPct: 0, spdPct: 0, cdPct: 0, elemPct: 0, spellPct: 0, regenPct: 0 }
  for (const k of Object.keys(out)) {
    const b = (g.base && g.base[k]) || 0
    const p = (g.per && g.per[k]) || 0
    if (b || p) {
      const v = (b + (l - 1) * p) * m
      out[k] = k === 'regenPct' ? Math.round(v * 100) / 100 : round1(v)
    }
  }
  return out
}

function formatBonusText(s) {
  const parts = []
  if (s.hpPct) parts.push('气血 +' + s.hpPct + '%')
  if (s.atkPct) parts.push('攻击 +' + s.atkPct + '%')
  if (s.drPct) parts.push('承伤 -' + s.drPct + '%')
  if (s.critPct) parts.push('暴击率 +' + s.critPct + '%')
  if (s.spdPct) parts.push('移速 +' + s.spdPct + '%')
  if (s.cdPct) parts.push('法术冷却 -' + s.cdPct + '%')
  if (s.elemPct) parts.push('五行克制 +' + s.elemPct + '%')
  if (s.spellPct) parts.push('法术威力 +' + s.spellPct + '%')
  if (s.regenPct) parts.push('战中每秒回血 +' + s.regenPct + '%')
  return parts.join('，')
}

function booksOf(st) {
  const raw = st && st.gongfa_books && typeof st.gongfa_books === 'object' ? st.gongfa_books : {}
  const out = {}
  for (const g of GONGFAS) {
    const lv = Math.floor(Number(raw[g.key]) || 0)
    if (lv >= 1) out[g.key] = Math.min(GONGFA_MAX_LV, lv)
  }
  return out
}

// 供 fighterStats / xiuMe 调用：返回当前激活功法的精确属性加成（无主修返回 null）
function activeGongfaOf(st, realm, combat) {
  const key = String((st && st.gongfa) || '')
  const g = GONGFA_BY_KEY.get(key)
  if (!g || realm < g.realm) return null
  const books = booksOf(st)
  const lv = books[key] || 0
  if (lv < 1) return null
  const mul = combat && combat.gongfaMul !== undefined ? combat.gongfaMul : 1
  const stats = statsAt(g, lv, mul)
  return {
    key: g.key,
    name: g.name,
    lv,
    maxLv: GONGFA_MAX_LV,
    text: formatBonusText(stats),
    stats
  }
}

async function viewOf(me) {
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const [rules, combat, st, wallet] = await Promise.all([X.rulesGet(), X.combatGet(), X.stateOf(me._id), X.walletOf(me._id)])
  const status = X.realmCapped(st.total, st.realm_cap, rules.thresholds)
  const realm = status.realm
  const books = booksOf(st)
  const mul = combat && combat.gongfaMul !== undefined ? combat.gongfaMul : 1
  const activeKey = (st.gongfa && books[st.gongfa] && GONGFA_BY_KEY.has(st.gongfa) && realm >= GONGFA_BY_KEY.get(st.gongfa).realm) ? st.gongfa : ''
  const active = activeGongfaOf(st, realm, combat)
  return {
    realm,
    realmName: status.fullName,
    stones: wallet.stones,
    activeKey,
    active,
    maxLv: GONGFA_MAX_LV,
    list: GONGFAS.map(g => {
      const lv = books[g.key] || 0
      const unlocked = realm >= g.realm
      const curStats = statsAt(g, lv || 1, mul)
      const nextStats = lv >= 1 && lv < GONGFA_MAX_LV ? statsAt(g, lv + 1, mul) : null
      return {
        key: g.key,
        name: g.name,
        tag: g.tag,
        realm: g.realm,
        realmName: X.REALMS[g.realm],
        unlocked,
        cost: g.cost,
        desc: g.desc,
        level: lv,
        learned: lv >= 1,
        active: activeKey === g.key,
        maxed: lv >= GONGFA_MAX_LV,
        upgradeCost: lv >= 1 && lv < GONGFA_MAX_LV ? upgradeCostOf(lv) : 0,
        bonusText: formatBonusText(curStats),
        nextText: nextStats ? formatBonusText(nextStats) : ''
      }
    })
  }
}

async function xiuGongfa({ me }) {
  need(me, 'member')
  await X.needBody(me)
  return viewOf(me)
}

// 领悟并主修（未领悟扣灵石；已领悟则免费切换为主修）
async function xiuGongfaLearn({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const g = GONGFA_BY_KEY.get(key)
  if (!g) fail('没有这门功法')
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()
  await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
  const res = await tx(async c => {
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (realm < g.realm) fail('需达到' + X.REALMS[g.realm] + '才能领悟' + g.name)
    const books = booksOf(st)
    const already = !!books[key]
    if (already && st.gongfa === key) fail('你当前已经在主修' + g.name + '了')
    let charged = 0
    if (!already && g.cost > 0) {
      const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.stones < g.cost) fail('灵石不够：领悟' + g.name + '需要 ' + g.cost + ' 灵石，还差 ' + (g.cost - bal.stones))
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'gongfa', 0, $3, 0, 0, $4, '', $5)`,
        [newId(), me._id, -g.cost, '领悟功法 ' + g.name, now]
      )
      charged = g.cost
    }
    if (!already) books[key] = 1
    await c.query(
      'update xiu_state set gongfa = $2, gongfa_books = $3::jsonb where openid = $1',
      [me._id, key, JSON.stringify(books)]
    )
    return { charged, switched: already, key }
  })
  return Object.assign(await viewOf(me), res)
}

// 精进升级已领悟的功法（最高 5 级）
async function xiuGongfaUpgrade({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const g = GONGFA_BY_KEY.get(key)
  if (!g) fail('没有这门功法')
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()
  const res = await tx(async c => {
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    if (!st) fail('尚未领悟任何功法')
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (realm < g.realm) fail('境界不足')
    const books = booksOf(st)
    const lv = books[key] || 0
    if (lv < 1) fail('请先领悟' + g.name)
    if (lv >= GONGFA_MAX_LV) fail(g.name + '已修炼至圆满（' + GONGFA_MAX_LV + ' 级）')
    const cost = upgradeCostOf(lv)
    const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
    if (bal.stones < cost) fail('灵石不够：精进至 ' + (lv + 1) + ' 级需要 ' + cost + ' 灵石，还差 ' + (cost - bal.stones))
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'gongfa', 0, $3, 0, 0, $4, '', $5)`,
      [newId(), me._id, -cost, '精进功法 ' + g.name + ' 至 ' + (lv + 1) + ' 级', now]
    )
    books[key] = lv + 1
    await c.query('update xiu_state set gongfa_books = $2::jsonb where openid = $1', [me._id, JSON.stringify(books)])
    return { charged: cost, level: lv + 1, key }
  })
  return Object.assign(await viewOf(me), res)
}

module.exports = {
  xiuGongfa,
  xiuGongfaLearn,
  xiuGongfaUpgrade,
  internal: { GONGFAS, GONGFA_MAX_LV, activeGongfaOf, booksOf, statsAt, formatBonusText }
}
