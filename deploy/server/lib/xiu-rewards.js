// 炼体宗 · 洞府闭关、里程碑凝元丹、顿悟、秘境首通补领、活动礼包与心法
const { query, tx } = require('./db')
const { need, fail, cnDate, newId } = require('./common')
const defs = require('./xiu-defs')

const TRAIN_DAY_SOURCES = ['checkin', 'strength', 'activity']

// 持有状态行锁时结存旧倍率的未取整收益。idle_from 始终保留原始封顶起点。
async function saveIdleSegment(c, st, rules) {
  if (!st.idle_from) return
  const realm = defs.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
  const rates = defs.idleRates(realm, rules, defs.idleBonusOf(st, realm), defs.activePct(st))
  const saved = st.idle_saved || {}
  const at = Math.max(Date.now(), saved.at || 0)
  const amounts = defs.idleAmounts(st.idle_from, at, rules, saved, rates)
  await c.query('update xiu_state set idle_saved = $2 where openid = $1', [st.openid, JSON.stringify({ at, ...amounts })])
}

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
      .filter(ch => defs.MIJING[ch] && !refs.has('mijing_first:' + openid + ':' + ch))
      .map(ch => ({ chapter: ch, name: defs.MIJING[ch].name, bossName: defs.MIJING[ch].bossName, xp: firstXp }))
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

function createRewards(core) {
  const { rulesGet, needBody, syncMembers, stateOf, walletOf } = core

  async function xiuIdleClaim({ me }) {
    need(me, 'member')
    await needBody(me)
    const now = Date.now()
    if (me.isTest) {
      const rules = await rulesGet()
      const st = await stateOf(me._id)
      const realm = defs.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
      const v = defs.idleView(Number(st.idle_from) || 0, realm, rules, now, defs.idleBonusOf(st, realm), st)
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
      const realm = defs.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
      const claimAt = Math.max(Date.now(), st.idle_from, st.idle_saved.at || 0)
      const v = defs.idleView(st.idle_from, realm, rules, claimAt, defs.idleBonusOf(st, realm), st)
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
      ? defs.xpProgressOf(got.beforeTotal, afterSt.total, got.realmCap, rules.thresholds, got.xp + got.enlighten.xp, got.enlighten.reason + '（含闭关所得）')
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
      xpProgress: defs.xpProgressOf(meta.beforeTotal, afterSt.total, meta.realmCap, rules.thresholds, pillXp, '服用凝元丹')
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
      )).rows.map(r => Number(r.chapter)).filter(ch => defs.MIJING[ch] && (!wantChapter || ch === wantChapter))
      const claimed = []
      let totalXp = 0
      for (const ch of cleared) {
        const ref = 'mijing_first:' + me._id + ':' + ch
        const ins = await c.query(
          `insert into xiu_claims (id, openid, kind, xp, note, ref, created_at)
           values ($1, $2, 'mijing_first', $3, $4, $5, $6) on conflict do nothing returning id`,
          [newId(), me._id, firstXp, '首次击败' + defs.MIJING[ch].bossName + '（首通补领）', ref, now]
        )
        if (ins.rowCount) {
          claimed.push({ chapter: ch, name: defs.MIJING[ch].name, bossName: defs.MIJING[ch].bossName, xp: firstXp })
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
      xpProgress: defs.xpProgressOf(res.beforeTotal, afterSt.total, res.realmCap, rules.thresholds, res.totalXp, reason)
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

  async function xiuMethodChange({ me, data = {} }) {
    need(me, 'member')
    await needBody(me)
    const book = defs.IDLE_METHODS.find(b => b.key === data.key)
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

  return {
    saveIdleSegment, trainDaysOf, hasTrainedOn, milestonesOf, ensureIdleStart,
    giftsList, giftSave, giftToggle,
    xiuIdleClaim, xiuMilestoneClaim, xiuPillUse, xiuMijingFirstClaim, xiuGiftClaim, xiuMethodChange
  }
}

module.exports = { createRewards }
