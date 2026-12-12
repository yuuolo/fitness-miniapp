// 炼体宗 · 第四期：核心 NPC 问道（5 位核心人物）
//
// 规则（2026-12-07 拍板）：
//   试点 5 位核心 NPC：沈青崖（剑修）、药姑（丹修）、玄微道人（符修/问心）、摆摊老者（青石坊市）、周玄机（藏经阁守阵）。
//   自动读取玩家与该 NPC 的真实好感、历史奇遇标记、善恶值、境界、主修流派与功法。
//   2026-12-12 个人主体过审：不再收自由文本、不再接大模型。每位 NPC 有几个固定问题按钮（topics），
//   回答由下面的情境台词按玩家真实记忆生成（fallbackReply）。
const { query } = require('./db')
const { need, fail, newId, memberLabel } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const DAILY_CHAT_LIMIT = 10

const CORE_NPCS = {
  shen: {
    id: 'shen', name: '沈青崖', title: '万剑山 · 残剑客',
    where: '万剑山剑阁',
    persona: '昔年万剑山绝顶剑客，如今寡言沉稳、惜字如金，看重重诺与练剑的恒心。',
    greet: '山风吹过剑冢，沈青崖按着断剑柄抬眼看你：「来问剑，还是来叙旧？」',
    topics: ['请前辈指点剑法', '想拜入万剑山学剑', '前辈近来可好']
  },
  yaogu: {
    id: 'yaogu', name: '药姑', title: '丹鼎阁 · 执炉丹师',
    where: '炎狱脚下丹鼎阁',
    persona: '温婉爽朗的青衣丹师，通晓百草药理与地火控温，重恩情、最厌假丹害人。',
    greet: '丹炉里飘出一缕清苦药香，药姑笑着拭了拭手：「炼体宗的道友来了，今日想聊炼丹还是聊伤势？」',
    topics: ['请教炼丹之道', '受了伤该怎么调养', '近来可好']
  },
  xuanwei: {
    id: 'xuanwei', name: '玄微道人', title: '紫霄峰 · 守山道人',
    where: '紫霄峰云海',
    persona: '白发竹杖的云海高人，言辞淡远通透，喜论修心、静气与太乙符理。',
    greet: '云海在崖边翻涌，玄微道人轻叩竹杖：「身已练得扎实，今日心神可曾安稳？」',
    topics: ['请教符道', '心魔该如何应对', '今日心神不宁']
  },
  laozhe: {
    id: 'laozhe', name: '摆摊老者', title: '青石坊市 · 百晓摊主',
    where: '青石坊市',
    persona: '常年混迹青石坊市的老散修，消息灵通、精于算计却讲江湖规矩，最懂各地风声与买卖行情。',
    greet: '老者摇着蒲扇眯眼一笑：「道友眼熟得很！打听山外消息，还是问坊市行情？」',
    topics: ['怎么多攒些灵石', '想打听坊市买卖', '最近有什么风声']
  },
  zhouxuanji: {
    id: 'zhouxuanji', name: '周玄机', title: '藏经阁 · 守阵老人',
    where: '炼体宗藏经阁',
    persona: '炼体宗藏经阁老前辈，熟读五行阵图与历代功法典籍，爱提携后进弟子。',
    greet: '周玄机从古卷后探出头来：「藏经阁里藏着阵图与五门战斗功法，小友今日有何疑惑？」',
    topics: ['请教功法搭配', '元婴之后该修什么', '想多看看阵图']
  }
}

// 按问题关键词 + 玩家真实记忆（境界 / 流派 / 善恶 / 奇遇标记）给出情境台词
function fallbackReply(npc, msg, ctx) {
  const m = String(msg || '')
  const marks = ctx.marks || []
  const scName = ctx.schoolName || '散修体修'
  const rName = ctx.realmName || '淬体'
  const gfName = ctx.gongfaName || ''

  if (npc.id === 'shen') {
    if (marks.includes('master')) {
      if (/剑|连招|流派|打/.test(m)) return '「既入我门下，记住《青莲剑歌》的要诀：剑意满五层后，天剑坠落定再接一剑，三光自现。不必贪多，稳住节奏。」'
      return '「徒儿如今已是' + rName + '，气血比初见时沉稳多了。剑在人在，莫忘每日淬体。」'
    }
    if (/剑|拜师|青莲/.test(m)) return '「万剑山的剑只认两样东西：稳得住的呼吸，和不断掉的连招。到了筑基，便来剑阁试一试。」'
    return '「' + rName + '的底子不错。修行如磨剑，快不得，也停不得。」'
  }
  if (npc.id === 'yaogu') {
    if (marks.includes('student') && /丹|草|炉|炼/.test(m)) return '「你当年在坊市帮过小七，丹鼎阁的炉火随时为你留着。战前揣上回春丹或护心丹，整场丹效都能涨三成半；凝元丹每周炼一颗便够了，切忌急躁。」'
    if (ctx.karma <= -15) return '「你身上煞气有些重了……丹药虽能补血，却补不了心性，在青石坊市少沾血煞门的买卖吧。」'
    if (/丹|药|血|伤/.test(m)) return '「灵草采自洞府闭关与后山灵谷。若主修丹修，打斗时一颗玄甲护心丹，比硬扛首领大招划算得多。」'
    return '「' + rName + '道友气色尚可！练累了就回洞府静坐喝碗安神汤，炼体宗讲究细水长流。」'
  }
  if (npc.id === 'xuanwei') {
    if (marks.includes('disciple')) return '「既拜在紫霄峰下，画符时须心如止水。你如今修' + scName + '、境至' + rName + '，遇到难关时先调匀呼吸，符威自然多添几分。」'
    if (/符|雷|心魔|静/.test(m)) return '「心魔不是外敌，是你偷懒或焦躁时的影子。若修符道，天雷火符破阵、镇妖定身符控场，再配一门减冷却功法，游斗极妙。」'
    return '「云海起落皆有时。无论今日练得重或轻，只要心里没放下这口气，便一直在进境。」'
  }
  if (npc.id === 'laozhe') {
    if (ctx.karma >= 15) return '「嘿，正道大侠驾到！您在青石坊市口碑顶呱呱，老朽摊上给您打八五折。对了，每日帮同门互助三次，不锻炼也能稳赚二十四块灵石！」'
    if (ctx.karma <= -10) return '「嘘——您这名声在血煞暗市吃得开得很，去暗市买狂体丹和黑市兵器匣能打八折呢！」'
    if (/钱|灵石|买|卖|交易/.test(m)) return '「攒灵石有三条快路：洞府闭关定时收、坊市每日流派互助、把多余法宝和灵草挂去同门交易行！」'
    return '「坊市最近听说元婴真君们在蓬莱遗府刻了道统碑，道友若有空，定要去参悟一门前辈绝学！」'
  }
  // zhouxuanji
  if (/功法|心法|阵/.test(m)) return '「藏经阁有两类书：洞府闭关心法只管离线修为；功法阁里五门战斗功法则直接加血攻减伤回血！' + (gfName ? '你当下主修' + gfName + '，' : '') + '境至' + rName + '，可精进至五级以配' + scName + '。」'
  if (/渡劫|元婴|道统|仙术/.test(m)) return '「元婴起藏经阁新开了三昧真火、移山术、引雷诀、法天象地四门上乘仙术；更能去蓬莱遗府自创绝学，传给后来同门！」'
  return '「小友既至' + rName + '，不妨多来藏经阁翻翻阵图与功法典籍，打法搭配得当，跨境也能一战。」'
}

async function xiuNpcChatList({ me }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const today = X.cnDate(now)
  const [npcRows, usedRow, histRows] = await Promise.all([
    query('select npc, rel, marks from xiu_npc where openid = $1', [me._id]),
    query('select count(*)::int as n from xiu_npc_chat_log where openid = $1 and date = $2', [me._id, today]),
    query('select npc, user_msg, reply, created_at from xiu_npc_chat_log where openid = $1 order by created_at desc limit 50', [me._id])
  ])
  const relMap = {}
  npcRows.rows.forEach(r => { relMap[r.npc] = { rel: Number(r.rel) || 0, marks: Array.isArray(r.marks) ? r.marks : [] } })
  const history = {}
  for (const r of histRows.rows.slice().reverse()) {
    const arr = history[r.npc] || (history[r.npc] = [])
    arr.push({ who: 'me', text: r.user_msg })
    arr.push({ who: 'npc', name: (CORE_NPCS[r.npc] && CORE_NPCS[r.npc].name) || r.npc, text: r.reply })
  }
  for (const k of Object.keys(history)) {
    if (history[k].length > 20) history[k] = history[k].slice(-20)
  }
  const used = usedRow.rows[0] ? usedRow.rows[0].n : 0
  return {
    llmEnabled: false,
    used,
    limit: DAILY_CHAT_LIMIT,
    left: Math.max(0, DAILY_CHAT_LIMIT - used),
    history,
    npcs: Object.keys(CORE_NPCS).map(k => {
      const n = CORE_NPCS[k]
      const mem = relMap[k] || { rel: 0, marks: [] }
      return { id: n.id, name: n.name, title: n.title, where: n.where, greet: n.greet, topics: n.topics, rel: mem.rel, marksCount: mem.marks.length }
    })
  }
}

async function xiuNpcTalk({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const npcId = String((data && data.npc) || '')
  const npc = CORE_NPCS[npcId]
  if (!npc) fail('这位前辈不在宗门中')
  const ti = Number(data && data.topic)
  const msg = (Number.isInteger(ti) && npc.topics[ti]) || ''
  if (!msg) fail('请选一个想问前辈的问题')

  const now = Date.now()
  await X.syncMembers([me._id], now)
  const today = X.cnDate(now)
  const used = (await query('select count(*)::int as n from xiu_npc_chat_log where openid = $1 and date = $2', [me._id, today])).rows[0].n
  if (used >= DAILY_CHAT_LIMIT) fail('今日访贤问道的次数已用完（每日最多 ' + DAILY_CHAT_LIMIT + ' 次），明日再来')

  const [rules, st, npcRow] = await Promise.all([
    X.rulesGet(),
    X.stateOf(me._id),
    query('select rel, marks from xiu_npc where openid = $1 and npc = $2', [me._id, npcId])
  ])
  const status = X.realmCapped(st.total, st.realm_cap, rules.thresholds)
  const scKey = X.schoolOf(st, status.realm)
  const scName = scKey && X.SCHOOLS[scKey] ? X.SCHOOLS[scKey].name : '未定流派'
  const gfDef = st.gongfa ? require('./xiu-gongfa').internal.GONGFAS.find(g => g.key === st.gongfa) : null
  const gfName = gfDef ? gfDef.name : ''
  const mem = npcRow.rows[0] ? { rel: Number(npcRow.rows[0].rel) || 0, marks: Array.isArray(npcRow.rows[0].marks) ? npcRow.rows[0].marks : [] } : { rel: 0, marks: [] }

  const reply = fallbackReply(npc, msg, { realmName: status.fullName, schoolName: scName, gongfaName: gfName, karma: Number(st.karma) || 0, marks: mem.marks })
  const usedLlm = false

  await query(
    `insert into xiu_npc_chat_log (id, openid, npc, user_msg, reply, used_llm, date, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [newId(), me._id, npcId, msg, reply, usedLlm, today, now]
  )

  return {
    npc: npcId,
    npcName: npc.name,
    reply,
    usedLlm,
    left: Math.max(0, DAILY_CHAT_LIMIT - used - 1)
  }
}

module.exports = {
  xiuNpcChatList,
  xiuNpcTalk,
  internal: { CORE_NPCS }
}
