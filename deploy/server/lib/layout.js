// 首页布局：管理员按角色编排首页模块（顺序、开关、自定义快捷入口）
//
// 存 config 表的 layout 键。小程序首页按当前登录人的角色取对应数组，
// 按顺序渲染。管理员在后台可以上下移动、隐藏模块，还能把任意页面
// 做成「快捷入口卡片」放到首页更靠前的位置。
const { query } = require('./db')
const { fail, need, ROLE_LEVEL } = require('./common')

const CONFIG_KEY = 'layout'
const CACHE_MS = 5000
let cache = { at: 0, value: null }

// 可用的模块类型（前端按 type 渲染固定样式）
const BLOCK_TYPES = [
  { type: 'hero', name: '欢迎', desc: '顶部问候语', scope: 'all' },
  { type: 'xiu', name: '炼体宗修炼卡', desc: '我的境界、再练几次突破、本周宗门名次', scope: 'all', feature: 'xiuxian' },
  { type: 'quick', name: '快捷入口', desc: '综合评分榜（六边形）、健身友圈、秘境三个宫格', scope: 'all' },
  { type: 'rank', name: '排行榜预览', desc: '排行榜前 5 名 + 我的名次', scope: 'all', feature: 'rank' },
  { type: 'competitions', name: '竞赛预览', desc: '进行中的竞赛', scope: 'all', feature: 'rank' },
  { type: 'challenge', name: '挑战预览', desc: '待你应战 / 待你判决 / 进行中', scope: 'all', feature: 'challenge' },
  { type: 'moments', name: '友圈预览', desc: '最新几条动态', scope: 'all', feature: 'moments' },
  { type: 'link', name: '自定义快捷入口', desc: '指向任意页面的一张卡片', scope: 'all' }
]

// 可以做成快捷入口的页面（必须真实存在于 miniprogram/app.json）
const PAGE_CATALOG = [
  { path: '/pages/xiu/xiu', name: '炼体宗修炼', tab: false },
  { path: '/pages/mijing/mijing', name: '秘境', tab: false },
  { path: '/pages/duel/duel', name: '斗法台', tab: false },
  { path: '/pages/spells/spells', name: '法术', tab: false },
  { path: '/pages/bag/bag', name: '储物袋（法宝）', tab: false },
  { path: '/pages/moments/moments', name: '健身友圈', tab: true },
  { path: '/pages/rank/rank', name: '力量排行榜', tab: false },
  { path: '/pages/competitions/competitions', name: '竞赛', tab: false },
  { path: '/pages/challenges/list/list', name: '会员挑战', tab: false },
  { path: '/pages/challenges/board/board', name: '挑战榜', tab: false },
  { path: '/pages/fitness/fitness', name: '我的身体数据', tab: false },
  { path: '/pages/profile/profile', name: '个人资料', tab: false },
  { path: '/pages/mine/mine', name: '我的', tab: true },
  { path: '/pages/staff/index/index', name: '员工工作台', tab: false },
  { path: '/pages/staff/members/members', name: '会员资料与体测', tab: false },
  { path: '/pages/staff/competitions/competitions', name: '竞赛管理', tab: false }
]

const PAGE_PATHS = new Set(PAGE_CATALOG.map(p => p.path))
const TYPES = new Set(BLOCK_TYPES.map(b => b.type))
// 角色只有会员 / 教练 / 管理员（原「前台」已移除）
const ROLES = ['member', 'coach', 'admin']

const MAX_BLOCKS = 20
// 布局版本：2 = 有了「炼体宗修炼卡」。版本 1 的老布局读出来时把新模块补到「欢迎」后面（只迁移一次），
// 管理员保存后就是版本 2，之后删掉 / 隐藏修炼卡都会被尊重，不会再被补回来。
const LAYOUT_VERSION = 2
const NEW_BLOCKS = ['xiu']
const MAX_LINKS_PER_ROLE = 8

let seq = 0
function newId(type) {
  seq = (seq + 1) % 1000
  return type + '_' + Date.now().toString(36) + seq.toString(36)
}

function block(type, extra) {
  const meta = BLOCK_TYPES.find(b => b.type === type)
  return Object.assign({
    id: type,
    type,
    title: meta ? meta.name : type,
    desc: meta ? meta.desc : '',
    enabled: true
  }, extra || {})
}

// 各角色的默认布局
function defaults() {
  // 会员首页：欢迎 → 快捷入口 → 竞赛预览 → 排行榜预览 → 友圈预览
  const social = [
    block('hero'),
    block('xiu'),
    block('quick'),
    block('challenge'),
    block('competitions'),
    block('rank'),
    block('moments')
  ]
  return {
    member: social,
    coach: [block('hero'), block('xiu'), block('quick'), block('challenge'), block('competitions'), block('rank'), block('members-link', {
      type: 'link', title: '会员资料与体测', desc: '查会员、录体测', icon: '📋',
      page: '/pages/staff/members/members', enabled: true
    })],
    admin: [block('hero'), block('xiu'), block('quick'), block('challenge'), block('competitions'), block('rank'), block('moments')]
  }
}

function blank() {
  return { version: LAYOUT_VERSION, roles: defaults(), updatedAt: 0, updatedBy: '' }
}

/** 归一化：补齐缺的角色、清理非法字段 */
function normalize(raw) {
  const base = blank()
  if (!raw || typeof raw !== 'object') return base
  const migrate = !(Number(raw.version) >= LAYOUT_VERSION)
  const roles = {}
  for (const role of ROLES) {
    const list = Array.isArray(raw.roles && raw.roles[role]) ? raw.roles[role] : base.roles[role]
    roles[role] = list.slice(0, MAX_BLOCKS).map(item => {
      const type = TYPES.has(item && item.type) ? item.type : null
      if (!type) return null
      const meta = BLOCK_TYPES.find(b => b.type === type)
      const out = {
        id: String(item.id || type).slice(0, 40),
        type,
        title: String(item.title || meta.name).slice(0, 20),
        desc: String(item.desc || '').slice(0, 30),
        enabled: item.enabled !== false
      }
      if (type === 'link') {
        out.page = PAGE_PATHS.has(item.page) ? item.page : ''
        out.icon = String(item.icon || '').slice(0, 4)
        if (!out.page) return null
      }
      if (meta.feature) out.feature = meta.feature
      return out
    }).filter(Boolean)
    // 老布局（版本 1）里没有 2.0 新增的模块（修炼卡）：补到「欢迎」后面
    for (const fresh of migrate ? NEW_BLOCKS : []) {
      if (roles[role].some(b => b.type === fresh)) continue
      const at = roles[role].findIndex(b => b.type === 'hero')
      roles[role].splice(at + 1, 0, block(fresh, { feature: (BLOCK_TYPES.find(b => b.type === fresh) || {}).feature }))
    }
  }
  return {
    version: LAYOUT_VERSION,
    roles,
    updatedAt: Number(raw.updatedAt) || 0,
    updatedBy: String(raw.updatedBy || '')
  }
}

async function readRaw() {
  const res = await query('select value from config where key = $1', [CONFIG_KEY])
  if (!res.rows.length) return null
  const value = res.rows[0].value
  if (value === null || value === undefined) return null
  // config.value 是 jsonb：pg 已经解析成对象了；兼容万一存成字符串的情况
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch (e) {
      return null
    }
  }
  return value
}

/** 读整份布局（带 5 秒缓存） */
async function get(force) {
  const now = Date.now()
  if (!force && cache.value && now - cache.at < CACHE_MS) return cache.value
  const value = normalize(await readRaw())
  cache = { at: now, value }
  return value
}

/** 取某个角色生效的模块（已过滤隐藏项） */
async function forRole(role) {
  const layout = await get()
  const useRole = ROLES.includes(role) ? role : 'member'
  return layout.roles[useRole].filter(b => b.enabled)
}

/** 保存整份布局（管理员） */
async function save({ me, data }) {
  need(me, 'admin')
  const payload = normalize({ version: LAYOUT_VERSION, roles: data && data.roles, updatedAt: Date.now(), updatedBy: me.nickName || '管理员' })

  // 每角色的自定义入口数量限制
  for (const role of ROLES) {
    const links = payload.roles[role].filter(b => b.type === 'link')
    if (links.length > MAX_LINKS_PER_ROLE) {
      fail('每个角色最多 ' + MAX_LINKS_PER_ROLE + ' 个自定义快捷入口')
    }
    if (!payload.roles[role].length) fail('每个角色至少保留一个模块')
  }

  payload.updatedAt = Date.now()
  payload.updatedBy = me.nickName || '管理员'
  await query(
    `insert into config (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [CONFIG_KEY, JSON.stringify(payload)]
  )
  cache = { at: 0, value: null }
  return payload
}

function describe() {
  return {
    blocks: BLOCK_TYPES,
    pages: PAGE_CATALOG,
    roles: ROLES.map(r => ({
      key: r,
      name: { member: '会员', coach: '教练', admin: '管理员' }[r]
    })),
    defaults: defaults(),
    maxBlocks: MAX_BLOCKS,
    maxLinks: MAX_LINKS_PER_ROLE
  }
}

/** 新建一个自定义入口模块（供后台「新增」用） */
function makeLink({ title, desc, icon, page }) {
  if (!PAGE_PATHS.has(page)) fail('页面不存在')
  return block('link', {
    id: newId('lnk'),
    title: String(title || '').slice(0, 20) || (PAGE_CATALOG.find(p => p.path === page) || {}).name || '快捷入口',
    desc: String(desc || '').slice(0, 30),
    icon: String(icon || '').slice(0, 4),
    page
  })
}

module.exports = {
  CONFIG_KEY,
  BLOCK_TYPES,
  PAGE_CATALOG,
  ROLES,
  defaults,
  normalize,
  get,
  forRole,
  save,
  describe,
  makeLink,
  maxLinks: MAX_LINKS_PER_ROLE,
  maxBlocks: MAX_BLOCKS
}
