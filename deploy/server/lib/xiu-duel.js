// 炼体宗 · 斗法台（排名梯子、AI 分身挑战、防守日志、道号）
// 测试账号（members.is_test = true）保留陪练/测试体验，榜位恒为 0，不参与任何排名与收益。
const { query, tx } = require('./db')
const { need, fail, cnDate, memberLabel, HOUR, newId } = require('./common')
const { combatGet } = require('./xiu-combat-cfg')
const defs = require('./xiu-defs')

const DUEL_MIN_WIN_MS = 15e3
const DUEL_EXPIRE_MS = HOUR
const DUEL_DEFEND_CAP = 5     // 分身守住给灵石：每天最多几次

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
    const realm = defs.realmCapped(r.total, r.realm_cap, rules.thresholds)
    const loadout = defs.loadoutOf(r, realm.realm)
    return {
      openid: r.openid, pid: defs.pidOf(r.openid), rank: r.rank,
      name: r.daohao || memberLabel({ nickName: r.nick_name, phone: r.phone }),
      daohao: r.daohao, realm: realm.realm, realmName: realm.fullName,
      avatar: /^https:\/\//.test(r.avatar || '') ? r.avatar : '',
      elem: defs.mainElem(loadout), wins: r.wins, losses: r.losses, defends: r.defends,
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

// 首页 / 修炼页的小红点：上次看防守记录之后，又有几次分身被挑战（排除测试账号）
async function duelNews(openid) {
  const r = (await query(
    `select count(*)::int as n from xiu_duel d
       join xiu_ladder l on l.openid = d.defender
       join members m on m.openid = d.openid
      where d.defender = $1 and d.status in ('win', 'lose') and not m.is_test and d.finished_at > l.def_seen_at`, [openid])).rows[0]
  return r ? r.n : 0
}

function createDuel(core) {
  const { rulesGet, needBody, syncMembers, stateOf, walletOf, chancesOf, fighterStats, practiceOf, applyPractice, isStaff } = core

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
    defs.capAdvantage(a, b)
    a.maxHp *= 4
    b.maxHp *= 4
    const myFig = defs.figureOf(myState, me.gender)
    const oppFig = defs.figureOf(oppState, opp.raw.gender)
    const id = newId()
    const crossTier = opp.realm > mine.realm
    const params = {
      mode: 'duel', name: '斗法 · ' + opp.name, combatCfg,
      player: applyPractice(Object.assign(a, { name: mine.name, elem: defs.mainElem(a.spells), portrait: defs.artOf(mine.realm, myFig === 'f' ? 'female' : 'male').portrait, look: defs.lookOf(myFig, a, myState) }), pr),
      opp: Object.assign(b, { name: opp.name, realmName: opp.realmName, elem: defs.mainElem(b.spells), portrait: defs.artOf(opp.realm, oppFig === 'f' ? 'female' : 'male').portrait, look: defs.lookOf(oppFig, b, oppState) }),
      crossTier, canSwap: opp.rank < mine.rank, myRank: mine.rank, oppRank: opp.rank,
      timeLimit: 90,
      art: { bg: '/xiu/duel/bg.png?v=' + defs.ART_VERSION }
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
      await c.query("select pg_advisory_xact_lock(hashtext('xiu_ladder'))")
      const pair = [row.openid, row.defender].sort()
      const lr = (await c.query('select l.*, m.is_test from xiu_ladder l join members m on m.openid = l.openid where l.openid = any($1::text[]) order by l.openid for update', [pair])).rows
      const meRow = lr.find(r => r.openid === row.openid)
      const defRow = lr.find(r => r.openid === row.defender)
      let swapped = false
      let stones = 0
      if (win) {
        if (meRow && defRow && meRow.rank > 0 && defRow.rank > 0 && !meRow.is_test && !defRow.is_test && defRow.rank < meRow.rank) {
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

  return {
    ensureLadder, duelAttempts, ladderRows, publicRow, defenseLog, duelNews,
    xiuDuel, xiuDaohao, xiuDuelStart, xiuDuelFinish
  }
}

module.exports = { createDuel }
