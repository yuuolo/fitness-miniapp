// 炼体宗 · 青石坊市（NPC 善恶商铺 + 同门交易行 + 流派每日互助）
//
// 1. NPC 商铺：摆摊老者（散修）、药姑药铺（丹鼎阁）、血煞暗市（血煞门）
//    记住玩家善恶值（karma）与势力声望（rep），动态调整折扣与台词。
// 2. 同门交易行：上架/撤回/购买灵草、战丹、灵符、闲置法宝（收 5% 摊位税，最低 1 灵石；测试账号隔离）。
// 3. 流派互助：剑修「温养剑胚」、阵修「替人布阵」、丹修「丹香温脉」、符修「护身赐符」（无流派「同门打气」）。
//    每日最多助 3 人，每次 +8 灵石 & 善恶 +1（纯社交，不锻炼也能稳步攒灵石）。
const { query, tx } = require('./db')
const { need, fail, newId, memberLabel } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const MARKET_TAX_PCT = 5
const MAX_OPEN_LISTINGS = 5
const AID_DAILY_LIMIT = 3
const AID_REWARD_STONES = 8

// NPC 货摊商品
const NPC_GOODS = [
  // 摆摊老者（正道善缘享 85 折，恶名涨 15%）
  {
    key: 'stall_herb', vendor: 'laozhe', vendorName: '摆摊老者', name: '山谷灵草 ×2',
    basePrice: 28, dailyCap: 3, reward: { herbs: 2 },
    desc: '晨露未干的灵谷灵草，可用于丹鼎炉炼丹或画符。'
  },
  {
    key: 'stall_scroll', vendor: 'laozhe', vendorName: '摆摊老者', name: '法术残卷 ×1',
    basePrice: 45, dailyCap: 2, reward: { scrolls: 1 },
    desc: '前人手抄的法术残卷，升级法术时可抵灵石消耗。'
  },
  {
    key: 'stall_box', vendor: 'laozhe', vendorName: '摆摊老者', name: '旧货法宝匣（灵品起）',
    basePrice: 65, dailyCap: 2, reward: { boxQ: 1 },
    desc: '随机开出一件灵品（30% 几率玄品）法宝，直接收入储物袋。'
  },
  // 药姑药铺（丹鼎阁声望/学徒享 8 折，大恶涨 25%）
  {
    key: 'yaogu_herb', vendor: 'yaogu', vendorName: '丹鼎阁 · 药姑', name: '药圃灵草 ×3',
    basePrice: 40, dailyCap: 2, reward: { herbs: 3 },
    desc: '丹鼎阁药圃培育的上等灵草，药力纯厚。'
  },
  {
    key: 'yaogu_huichun', vendor: 'yaogu', vendorName: '丹鼎阁 · 药姑', name: '回春丹补给 ×2',
    basePrice: 36, dailyCap: 2, reward: { dan: 'huichun', qty: 2 },
    desc: '丹鼎阁成丹，入丹囊备用（丹修战前携带可增效 35%）。'
  },
  {
    key: 'yaogu_huxin', vendor: 'yaogu', vendorName: '丹鼎阁 · 药姑', name: '玄甲护心丹 ×2',
    basePrice: 42, dailyCap: 2, reward: { dan: 'huxin', qty: 2 },
    desc: '厚重护盾与减伤战丹，入丹囊备用。'
  },
  // 血煞暗市（恶名 / 血煞声望享 8 折，大善涨 20%）
  {
    key: 'xs_kuangbao', vendor: 'xuesha', vendorName: '血煞暗市', name: '赤焰狂体丹 ×2',
    basePrice: 40, dailyCap: 2, reward: { dan: 'kuangbao', qty: 2 },
    desc: '烈性战丹，入丹囊备用，饮后增攻提速。'
  },
  {
    key: 'xs_leihuo', vendor: 'xuesha', vendorName: '血煞暗市', name: '天雷火符 ×3',
    basePrice: 38, dailyCap: 2, reward: { fu: 'leihuo', qty: 3 },
    desc: '暗市流出的霸道雷火真符，入符囊备用。'
  },
  {
    key: 'xs_weapon', vendor: 'xuesha', vendorName: '血煞暗市', name: '黑市兵器匣（玄品保底）',
    basePrice: 120, dailyCap: 1, reward: { weaponQ: 2 },
    desc: '必出玄品（25% 地品）兵器一件，随机剑/刀/棍/拳套。'
  }
]

const AID_DEFS = {
  jian: { kind: 'jian', name: '温养剑胚', effectText: '今日战斗暴击率 +5%', buff: { critPct: 5 } },
  zhen: { kind: 'zhen', name: '替人布阵', effectText: '今日洞府闭关产出 +10%', buff: { idlePct: 10 } },
  dan:  { kind: 'dan',  name: '丹香温脉', effectText: '今日战斗最大气血 +6%', buff: { hpPct: 6 } },
  fu:   { kind: 'fu',   name: '护身赐符', effectText: '今日战斗法术冷却 -5%', buff: { cdPct: 5 } },
  none: { kind: 'none', name: '同门打气', effectText: '今日战斗攻击 +3%', buff: { atkPct: 3 } }
}

function vendorPriceMeta(vendor, karma, rep, yaoguStudent) {
  const r = rep && typeof rep === 'object' ? rep : {}
  if (vendor === 'laozhe') {
    if (karma >= 15) return { mul: 0.85, tag: '善缘 85 折', line: '「道友在坊市口碑极好，老朽给你算八五折。」' }
    if (karma <= -15) return { mul: 1.15, tag: '恶名 +15%', line: '「听说你手脚不太干净……货照卖，价钱得多加点。」' }
    return { mul: 1.0, tag: '平价', line: '「青石坊市童叟无欺，挑挑看吧。」' }
  }
  if (vendor === 'yaogu') {
    if (yaoguStudent || (Number(r.danding) || 0) >= 15) {
      return { mul: 0.8, tag: '丹鼎故交 8 折', line: '「是炼体宗的故人呀，药圃里的好东西给你留着，八折拿去。」' }
    }
    if (karma <= -20) return { mul: 1.25, tag: '丹鼎戒备 +25%', line: '「血煞气这么重，丹鼎阁不欢迎惹事之人，要买就按高价。」' }
    return { mul: 1.0, tag: '平价', line: '「灵草与成丹都在架上，按需取用。」' }
  }
  // xuesha
  if (karma <= -10 || (Number(r.xuesha) || 0) >= 10) {
    return { mul: 0.8, tag: '暗市熟客 8 折', line: '「嘿嘿，同道中人！黑市里的烈丹狠货，一律八折。」' }
  }
  if (karma >= 20) return { mul: 1.2, tag: '正道加价 +20%', line: '「满身正气也来逛暗市？行，多掏两成灵石。」' }
  return { mul: 1.0, tag: '平价', line: '「不问来路，只认灵石。」' }
}

function pouchOf(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const k of Object.keys(raw)) {
    const n = Math.floor(Number(raw[k]) || 0)
    if (n > 0) out[k] = n
  }
  return out
}

function activeAidBuffOf(st, today) {
  const b = st && st.aid_buff && typeof st.aid_buff === 'object' ? st.aid_buff : null
  if (!b || b.date !== today) return null
  return b
}

// ---------- 主视图：坊市商铺 + 同门交易行 + 流派互助 ----------
async function xiuMarket({ me }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  const today = X.cnDate(now)
  await X.syncMembers([me._id], now)
  const [rules, st, wallet, marks] = await Promise.all([
    X.rulesGet(), X.stateOf(me._id), X.walletOf(me._id), X.schoolMarks(me._id)
  ])
  const status = X.realmCapped(st.total, st.realm_cap, rules.thresholds)
  const karma = Number(st.karma) || 0
  const rep = st.rep || {}

  // 今日 NPC 商铺限购已用次数
  const boughtRows = (await query('select good_key, qty from xiu_npc_shop_log where openid = $1 and date = $2', [me._id, today])).rows
  const boughtMap = {}
  boughtRows.forEach(r => { boughtMap[r.good_key] = r.qty })

  const vendors = ['laozhe', 'yaogu', 'xuesha'].map(vk => {
    const vm = vendorPriceMeta(vk, karma, rep, marks.yaoguStudent)
    const goods = NPC_GOODS.filter(g => g.vendor === vk).map(g => {
      const price = Math.max(1, Math.round(g.basePrice * vm.mul))
      const used = boughtMap[g.key] || 0
      return {
        key: g.key, name: g.name, desc: g.desc,
        basePrice: g.basePrice, price,
        dailyCap: g.dailyCap, left: Math.max(0, g.dailyCap - used)
      }
    })
    return {
      key: vk,
      name: goods[0] ? goods[0].name && NPC_GOODS.find(x => x.vendor === vk).vendorName : vk,
      tag: vm.tag, line: vm.line, goods
    }
  })

  // 同门交易行在售挂单（最近 40 条）
  const listRows = (await query(
    `select l.*, m.nick_name, m.phone, m.avatar
       from xiu_market_listings l
       join members m on m.openid = l.seller
      where l.status = 'open' and coalesce(m.is_test, false) = false
      order by l.created_at desc limit 40`
  )).rows
  const listings = listRows.map(r => ({
    id: r.id,
    mine: r.seller === me._id,
    sellerName: memberLabel({ nickName: r.nick_name, phone: r.phone }),
    kind: r.kind,
    itemKey: r.item_key,
    itemName: r.item_name,
    meta: r.item_meta || {},
    qty: r.qty,
    price: r.price,
    createdAt: Number(r.created_at) || 0
  }))

  // 自己可上架的储物袋闲置法宝 + 灵草/战丹/灵符库存
  const bagItems = (await query(
    'select id, slot, quality, name, stats from xiu_items where openid = $1 and not equipped order by quality desc, created_at desc limit 20',
    [me._id]
  )).rows.map(r => X.itemView(r))

  // 流派互助：今日已助谁 + 可助同门列表 + 今日收到祝福
  const mySchool = X.schoolOf(st, status.realm) || 'none'
  const myAid = AID_DEFS[mySchool] || AID_DEFS.none
  const helpedRows = (await query('select to_openid from xiu_aid where from_openid = $1 and date = $2', [me._id, today])).rows
  const helpedSet = new Set(helpedRows.map(r => r.to_openid))
  const receivedRows = (await query(
    `select a.kind, a.note, a.created_at, m.nick_name, m.phone
       from xiu_aid a join members m on m.openid = a.from_openid
      where a.to_openid = $1 and a.date = $2 and coalesce(m.is_test, false) = false order by a.created_at desc limit 5`,
    [me._id, today]
  )).rows
  const peers = (await query(
    `select s.openid, s.total, s.realm_cap, s.school, m.nick_name, m.phone, m.avatar, l.daohao
       from xiu_state s
       join members m on m.openid = s.openid
       left join xiu_ladder l on l.openid = s.openid
      where s.openid <> $1
        and coalesce(m.is_test, false) = false
        and (coalesce(trim(m.nick_name), '') <> '' or coalesce(trim(m.phone), '') <> '')
      order by s.synced_at desc, s.total desc limit 20`,
    [me._id]
  )).rows.map(r => {
    const rs = X.realmCapped(r.total, r.realm_cap, rules.thresholds)
    const sc = X.schoolOf(r, rs.realm)
    const label = memberLabel({ nickName: r.nick_name, phone: r.phone })
    const daohao = (r.daohao || '').trim()
    return {
      pid: X.pidOf(r.openid),
      name: daohao && daohao !== label ? (label + '（' + daohao + '）') : label,
      avatar: r.avatar || '',
      realmName: rs.fullName,
      schoolName: sc && X.SCHOOLS[sc] ? X.SCHOOLS[sc].name : '',
      helped: helpedSet.has(r.openid)
    }
  })

  return {
    isTest: !!me.isTest,
    realm: status.realm,
    realmName: status.fullName,
    karma,
    stones: wallet.stones,
    herbs: wallet.herbs,
    scrolls: wallet.scrolls,
    danPouch: pouchOf(st.dan_pouch),
    fuPouch: pouchOf(st.fu_pouch),
    vendors,
    listings,
    bagItems,
    aid: {
      mySchool,
      myAidName: myAid.name,
      myAidEffect: myAid.effectText,
      used: helpedSet.size,
      limit: AID_DAILY_LIMIT,
      left: Math.max(0, AID_DAILY_LIMIT - helpedSet.size),
      rewardStones: AID_REWARD_STONES,
      activeBuff: activeAidBuffOf(st, today),
      received: receivedRows.map(r => ({
        fromName: memberLabel({ nickName: r.nick_name, phone: r.phone }),
        note: r.note,
        at: Number(r.created_at) || 0
      })),
      peers
    }
  }
}

// ---------- NPC 商铺购买 ----------
async function xiuMarketNpcBuy({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const good = NPC_GOODS.find(g => g.key === key)
  if (!good) fail('商铺没有这件货品')
  const now = Date.now()
  const today = X.cnDate(now)
  await X.syncMembers([me._id], now)
  const marks = await X.schoolMarks(me._id)

  const res = await tx(async c => {
    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const usedRow = (await c.query('select qty from xiu_npc_shop_log where openid = $1 and date = $2 and good_key = $3 for update', [me._id, today, key])).rows[0]
    const used = usedRow ? usedRow.qty : 0
    if (used >= good.dailyCap) fail('今日「' + good.name + '」已售罄，明天再来')

    const vm = vendorPriceMeta(good.vendor, Number(st.karma) || 0, st.rep || {}, marks.yaoguStudent)
    const price = Math.max(1, Math.round(good.basePrice * vm.mul))
    const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
    if (bal.stones < price) fail('灵石不够：需要 ' + price + ' 灵石（当前 ' + bal.stones + '）')

    const rw = good.reward
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'market_npc', 0, $3, $4, $5, $6, '', $7)`,
      [newId(), me._id, -price, rw.herbs || 0, rw.scrolls || 0, '青石坊市购入 ' + good.name, now]
    )
    let gotItem = null
    if (rw.dan) {
      const p = pouchOf(st.dan_pouch)
      p[rw.dan] = (p[rw.dan] || 0) + (rw.qty || 1)
      await c.query('update xiu_state set dan_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(p)])
    } else if (rw.fu) {
      const p = pouchOf(st.fu_pouch)
      p[rw.fu] = (p[rw.fu] || 0) + (rw.qty || 1)
      await c.query('update xiu_state set fu_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(p)])
    } else if (rw.boxQ !== undefined) {
      const q = Math.random() < 0.3 ? Math.min(4, rw.boxQ + 1) : rw.boxQ
      const item = X.rollItem(null, q)
      gotItem = await X.grantItem(c, me._id, item, 'market_npc', now)
    } else if (rw.weaponQ !== undefined) {
      const q = Math.random() < 0.25 ? Math.min(4, rw.weaponQ + 1) : rw.weaponQ
      const item = X.rollItem('weapon', q)
      gotItem = await X.grantItem(c, me._id, item, 'market_npc', now)
    }

    await c.query(
      `insert into xiu_npc_shop_log (openid, date, good_key, qty) values ($1, $2, $3, 1)
       on conflict (openid, date, good_key) do update set qty = xiu_npc_shop_log.qty + 1`,
      [me._id, today, key]
    )
    return { bought: good.name, price, gotItem }
  })
  return Object.assign(await xiuMarket({ me }), res)
}

// ---------- 同门交易行：上架 ----------
async function xiuMarketList({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  if (me.isTest) fail('测试账号不参与同门交易行')
  const kind = String((data && data.kind) || '')
  const itemKey = String((data && data.itemKey) || '')
  const qty = Math.max(1, Math.min(20, Math.floor(Number(data && data.qty) || 1)))
  const price = Math.floor(Number(data && data.price) || 0)
  if (!['herbs', 'dan', 'fu', 'item'].includes(kind)) fail('不支持的上架类型')
  if (price < 5 || price > 5000) fail('定价须在 5~5000 灵石之间')
  const now = Date.now()

  await tx(async c => {
    const cnt = (await c.query("select count(*)::int as n from xiu_market_listings where seller = $1 and status = 'open'", [me._id])).rows[0].n
    if (cnt >= MAX_OPEN_LISTINGS) fail('最多同时挂 ' + MAX_OPEN_LISTINGS + ' 单，请先撤回或等待成交')

    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]

    let itemName = ''
    let itemMeta = {}
    let realQty = qty
    let realKey = itemKey

    if (kind === 'herbs') {
      const bal = (await c.query('select coalesce(sum(herbs), 0)::int as herbs from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.herbs < qty) fail('灵草不足（当前 ' + bal.herbs + ' 株）')
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'market_escrow', 0, 0, $3, 0, $4, '', $5)`,
        [newId(), me._id, -qty, '坊市上架灵草 ×' + qty, now]
      )
      realKey = 'herbs'
      itemName = '灵草 ×' + qty
    } else if (kind === 'dan') {
      const rec = X.DAN_RECIPES.find(r => r.kind === 'battle' && r.key === itemKey)
      if (!rec) fail('只能上架战丹（回春丹/狂体丹/护心丹）')
      const pouch = pouchOf(st.dan_pouch)
      if ((pouch[itemKey] || 0) < qty) fail(rec.name + '数量不足')
      pouch[itemKey] -= qty
      if (pouch[itemKey] <= 0) delete pouch[itemKey]
      await c.query('update xiu_state set dan_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(pouch)])
      itemName = rec.name + ' ×' + qty
    } else if (kind === 'fu') {
      const rec = X.FU_RECIPES.find(r => r.key === itemKey)
      if (!rec) fail('无效的灵符种类')
      const pouch = pouchOf(st.fu_pouch)
      if ((pouch[itemKey] || 0) < qty) fail(rec.name + '数量不足')
      pouch[itemKey] -= qty
      if (pouch[itemKey] <= 0) delete pouch[itemKey]
      await c.query('update xiu_state set fu_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(pouch)])
      itemName = rec.name + ' ×' + qty
    } else {
      const it = (await c.query('select * from xiu_items where id = $1 and openid = $2 for update', [itemKey, me._id])).rows[0]
      if (!it) fail('储物袋里找不到这件法宝')
      if (it.equipped) fail('请先卸下这件法宝再上架')
      await c.query('delete from xiu_items where id = $1', [it.id])
      realQty = 1
      const iv = X.itemView(it)
      itemName = iv.qualityName + ' · ' + iv.name
      itemMeta = { slot: it.slot, quality: it.quality, name: it.name, stats: it.stats || {}, text: iv.text }
    }

    await c.query(
      `insert into xiu_market_listings (id, seller, kind, item_key, item_name, item_meta, qty, price, status, created_at)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 'open', $9)`,
      [newId(), me._id, kind, realKey, itemName, JSON.stringify(itemMeta), realQty, price, now]
    )
  })
  return xiuMarket({ me })
}

// ---------- 同门交易行：撤回 ----------
async function xiuMarketCancel({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  if (me.isTest) fail('测试账号不参与同门交易行')
  const id = String((data && data.id) || '')
  const now = Date.now()
  await tx(async c => {
    const row = (await c.query("select * from xiu_market_listings where id = $1 and seller = $2 and status = 'open' for update", [id, me._id])).rows[0]
    if (!row) fail('挂单不存在或已成交')
    await c.query("update xiu_market_listings set status = 'cancelled' where id = $1", [id])
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    if (row.kind === 'herbs') {
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'market_refund', 0, 0, $3, 0, $4, '', $5)`,
        [newId(), me._id, row.qty, '坊市撤单退回灵草 ×' + row.qty, now]
      )
    } else if (row.kind === 'dan') {
      const p = pouchOf(st.dan_pouch)
      p[row.item_key] = (p[row.item_key] || 0) + row.qty
      await c.query('update xiu_state set dan_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(p)])
    } else if (row.kind === 'fu') {
      const p = pouchOf(st.fu_pouch)
      p[row.item_key] = (p[row.item_key] || 0) + row.qty
      await c.query('update xiu_state set fu_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(p)])
    } else if (row.kind === 'item') {
      const m = row.item_meta || {}
      await X.grantItem(c, me._id, { slot: m.slot || 'body', quality: Number(m.quality) || 0, name: m.name || row.item_name, stats: m.stats || {} }, 'market_cancel', now)
    }
  })
  return xiuMarket({ me })
}

// ---------- 同门交易行：购买 ----------
async function xiuMarketBuy({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  if (me.isTest) fail('测试账号不参与同门交易行')
  const id = String((data && data.id) || '')
  const now = Date.now()
  const res = await tx(async c => {
    const row = (await c.query("select * from xiu_market_listings where id = $1 and status = 'open' for update", [id])).rows[0]
    if (!row) fail('这笔挂单已被其他同门买走或撤回')
    if (row.seller === me._id) fail('不能购买自己的挂单')
    const sellerRow = (await c.query('select coalesce(is_test, false) as is_test from members where openid = $1', [row.seller])).rows[0]
    if (sellerRow && sellerRow.is_test) fail('该挂单暂不可购买')

    // 按 openid 顺序锁两方 xiu_state 防止死锁
    const pair = [me._id, row.seller].sort()
    for (const o of pair) {
      await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [o])
      await c.query('select openid from xiu_state where openid = $1 for update', [o])
    }
    const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
    if (bal.stones < row.price) fail('灵石不够：需要 ' + row.price + ' 灵石（当前 ' + bal.stones + '）')

    const tax = Math.max(1, Math.floor(row.price * MARKET_TAX_PCT / 100))
    const sellerGain = Math.max(1, row.price - tax)

    await c.query("update xiu_market_listings set status = 'sold', buyer = $2, sold_at = $3 where id = $1", [id, me._id, now])
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'market_buy', 0, $3, $4, 0, $5, $6, $7)`,
      [newId(), me._id, -row.price, row.kind === 'herbs' ? row.qty : 0, '同门交易行购入 ' + row.item_name, 'mkt_buy:' + id, now]
    )
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'market_sell', 0, $3, 0, 0, $4, $5, $6)`,
      [newId(), row.seller, sellerGain, '同门交易行售出 ' + row.item_name + '（扣税 ' + tax + '）', 'mkt_sell:' + id, now]
    )

    if (row.kind === 'dan' || row.kind === 'fu') {
      const col = row.kind === 'dan' ? 'dan_pouch' : 'fu_pouch'
      const bst = (await c.query('select ' + col + ' from xiu_state where openid = $1', [me._id])).rows[0]
      const p = pouchOf(bst && bst[col])
      p[row.item_key] = (p[row.item_key] || 0) + row.qty
      await c.query('update xiu_state set ' + col + ' = $2::jsonb where openid = $1', [me._id, JSON.stringify(p)])
    } else if (row.kind === 'item') {
      const m = row.item_meta || {}
      await X.grantItem(c, me._id, { slot: m.slot || 'body', quality: Number(m.quality) || 0, name: m.name || row.item_name, stats: m.stats || {} }, 'market_buy', now)
    }
    return { bought: row.item_name, price: row.price }
  })
  return Object.assign(await xiuMarket({ me }), res)
}

// ---------- 流派每日互助（温养剑胚 / 替人布阵 / 丹香温脉 / 护身赐符）----------
async function xiuSchoolAid({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  if (me.isTest) fail('测试账号不参与流派互助')
  const targetPid = String((data && data.target) || '')
  if (!targetPid) fail('请选择一位同门')
  const now = Date.now()
  const today = X.cnDate(now)
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()

  // 按 pid 查目标同门
  const candidates = (await query("select openid, nick_name, phone from members where coalesce(is_test, false) = false")).rows
  const target = candidates.find(m => X.pidOf(m.openid) === targetPid)
  if (!target || target.openid === me._id) fail('找不到这位同门')

  const res = await tx(async c => {
    const usedRows = (await c.query('select to_openid from xiu_aid where from_openid = $1 and date = $2', [me._id, today])).rows
    if (usedRows.length >= AID_DAILY_LIMIT) fail('今日互助次数已用完（每日最多 ' + AID_DAILY_LIMIT + ' 次）')
    if (usedRows.some(r => r.to_openid === target.openid)) fail('今天已经帮助过这位同门了')

    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [target.openid])
    const mySt = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const myRealm = X.realmCapped(mySt.total, mySt.realm_cap, rules.thresholds).realm
    const mySchool = X.schoolOf(mySt, myRealm) || 'none'
    const def = AID_DEFS[mySchool] || AID_DEFS.none
    const myName = memberLabel(me)
    const note = myName + '为你施展「' + def.name + '」：' + def.effectText

    await c.query(
      `insert into xiu_aid (id, from_openid, to_openid, school, kind, note, date, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [newId(), me._id, target.openid, mySchool, def.kind, note, today, now]
    )
    const tgtSt = (await c.query('select aid_buff from xiu_state where openid = $1 for update', [target.openid])).rows[0]
    const curBuff = tgtSt && tgtSt.aid_buff && typeof tgtSt.aid_buff === 'object' ? tgtSt.aid_buff : null
    const keepExisting = curBuff && curBuff.date === today && curBuff.kind && curBuff.kind !== 'none' && def.kind === 'none'
    if (!keepExisting) {
      const buff = Object.assign({ date: today, kind: def.kind, name: def.name, fromName: myName, text: def.effectText }, def.buff)
      await c.query('update xiu_state set aid_buff = $2::jsonb where openid = $1', [target.openid, JSON.stringify(buff)])
    }

    let rewardStones = 0
    if (!me.isTest) {
      rewardStones = AID_REWARD_STONES
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'aid', 0, $3, 0, 0, $4, '', $5)`,
        [newId(), me._id, rewardStones, '坊市互助 · ' + def.name + '（助 ' + memberLabel(target) + '）', now]
      )
      await c.query('update xiu_state set karma = karma + 1 where openid = $1', [me._id])
    }
    return { aidName: def.name, targetName: memberLabel(target), rewardStones, effectText: def.effectText }
  })
  return Object.assign(await xiuMarket({ me }), res)
}

module.exports = {
  xiuMarket,
  xiuMarketNpcBuy,
  xiuMarketList,
  xiuMarketCancel,
  xiuMarketBuy,
  xiuSchoolAid,
  internal: { NPC_GOODS, AID_DEFS, activeAidBuffOf, vendorPriceMeta }
}
