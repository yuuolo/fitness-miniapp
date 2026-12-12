// 自建后端入口：与云函数同款的 { action, data, code } → { code, msg, data } 协议
const fs = require('fs')
const path = require('path')
const https = require('https')
const express = require('express')
const http = require('http')

const { query, one, pool, ensureSchema } = require('./lib/db')
const { BizError, getMember } = require('./lib/common')
// 资料完整度（头像 / 昵称 / 手机号）判定，用于 /api 的门禁
const { profileMissing, profileMissingText } = require('./lib/member')
const storage = require('./lib/storage')
const limits = require('./lib/limits')
const video = require('./lib/video')
const prints = require('./lib/prints')
const { receiveToFile } = require('./lib/receive')
const manage = require('./lib/manage')
const features = require('./lib/features')
const backup = require('./lib/backup')
const liftItems = require('./lib/lift-items')
const layout = require('./lib/layout')
const rank = require('./lib/rank')

// 管理页没有微信登录态，用一个虚拟管理员身份调用需要权限的模块函数
const ADMIN_ME = { _id: 'admin-page', openid: 'admin-page', role: 'admin', nickName: '管理页', phone: '' }

const PORT = Number(process.env.PORT || 3000)
const APPID = process.env.WX_APPID
const SECRET = process.env.WX_SECRET

// ---------- 登录：wx.login 的 code 换 openid（同一 code 5 分钟内复用）----------
const sessionCache = new Map()

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000 }, res => {
      let body = ''
      res.on('data', c => (body += c))
      res.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (e) {
          reject(new Error('上游返回不是 JSON'))
        }
      })
    })
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('上游超时'))
    })
  })
}

// 同一个 code 同时来了几个请求（小程序一打开就并发好几个）：只换一次，大家等同一个结果。
// 微信的 code 只能换一次，以前并发时只有第一个成功，其余的报「code 已被使用」再让客户端重新登录重试
const codeInflight = new Map()
function code2openid(code) {
  if (!code) fail('缺少登录 code')
  const hit = sessionCache.get(code)
  if (hit && hit.expire > Date.now()) return Promise.resolve(hit.openid)
  if (codeInflight.has(code)) return codeInflight.get(code)
  const p = exchangeCode(code)
  codeInflight.set(code, p)
  const clear = () => codeInflight.delete(code)
  p.then(clear, clear)
  return p
}

async function exchangeCode(code) {
  const url = 'https://api.weixin.qq.com/sns/jscode2session?appid=' + encodeURIComponent(APPID)
    + '&secret=' + encodeURIComponent(SECRET)
    + '&js_code=' + encodeURIComponent(code)
    + '&grant_type=authorization_code'
  const r = await getJson(url)
  if (!r.openid) fail('登录失败：' + (r.errmsg || '未知错误'))
  sessionCache.set(code, { openid: r.openid, expire: Date.now() + 5 * 60e3 })
  if (sessionCache.size > 5000) sessionCache.clear()
  return r.openid
}

function fail(msg) {
  throw new BizError(msg)
}

// ---------- 仅测试可用：带令牌的本地登录通道 ----------
// 生产环境不设置 DEV_LOGIN_TOKEN 时这段代码完全不生效；
// 测试时用 code='dev:<openid>' + 请求头 x-dev-token 绕过微信换取 openid。
const DEV_LOGIN_TOKEN = process.env.DEV_LOGIN_TOKEN

function devLogin(req, code) {
  if (!DEV_LOGIN_TOKEN) return null
  if (req.get('x-dev-token') !== DEV_LOGIN_TOKEN) return null
  const value = String(code || '')
  return value.startsWith('dev:') ? value.slice(4) : null
}

function resolveOpenid(req, code) {
  const dev = devLogin(req, code)
  return dev ? Promise.resolve(dev) : code2openid(code)
}

// 首次调用自动建会员档案
async function ensureMember(openid) {
  const existing = await getMember(openid)
  if (existing) return existing
  await query(
    'insert into members (openid, created_at) values ($1, $2) on conflict (openid) do nothing',
    [openid, Date.now()]
  )
  return getMember(openid)
}

// ---------- action 路由 ----------
// 这些导出是内部工具/纯函数，不是可调用 action
const INTERNAL_EXPORTS = new Set([
  'LIFTS', 'bmiOf', 'oneRM', 'scoreBody', 'publicMe', 'isInitialized',
  'markNoShows', 'remindClasses', 'remindExpiringCards', 'statusOf',
  // 这些只是 fitness.js 内部复用的小工具，不该注册成可被小程序直接调用的 action
  'sbdOf', 'sbdCountOf', 'sbdMissingOf', 'fatRange',
  // rank.js 里除 rankSteps 之外都是内部工具/需 admin 的写操作，不能当公开 action
  'withRanges', 'normalizeMins', 'readSteps', 'describeSteps', 'saveSteps', 'resetSteps', 'clearCache',
  // member.js 的资料完整度判定，只给下面的门禁逻辑用
  'profileMissing', 'profileReady', 'profileMissingText',
])
// 2.0：旧肉鸽「炼体者」及其成就 / 合作房间 / 周赛已下线，相关模块移到仓库 archive/game-roguelike/server/；
// 历史数据表（game_saves / member_wardrobe / member_achievements / game_stats …）保留并照常备份。
// 会员视频约战（lib/challenge.js）2026-12-12 按个人主体过审要求下线：不再挂 action，历史数据只在管理页 /api/admin/challenges 查看
const MODULES = ['system', 'member', 'admin', 'fitness', 'moment', 'competition', 'subscriptions', 'rank', 'xiu', 'xiu-qiyu', 'xiu-task', 'xiu-school', 'xiu-gongfa', 'xiu-market', 'xiu-legacy', 'xiu-npc-chat', 'xiu-hub']
const handlers = {}
for (const name of MODULES) {
  const file = path.join(__dirname, 'lib', name + '.js')
  if (!fs.existsSync(file)) {
    console.warn('action module not installed yet:', name)
    continue
  }
  const mod = require(file)
  for (const [key, value] of Object.entries(mod)) {
    if (INTERNAL_EXPORTS.has(key)) continue
    if (typeof value !== 'function') continue
    handlers[key] = value
  }
}
console.log('actions (' + Object.keys(handlers).length + '):', Object.keys(handlers).sort().join(', '))

// ---------- 功能开关：action → 所属模块 ----------
// 关闭模块后，这些 action 统一返回「功能暂未开放」，防止旧链接/缓存页面绕过界面隐藏。
const ACTION_FEATURE = {
  // 团课与私教
  // 娱乐项目
  // 健身友圈
  momentList: 'moments',
  postMoment: 'moments',
  uploadLimits: 'moments',
  momentDetail: 'moments',
  deleteMoment: 'moments',
  likeMoment: 'moments',
  momentPoster: 'poster',
  momentByShort: 'moments',
  setPosterQr: 'moments',
  // 健身数据
  saveBodyRecord: 'fitness',
  deleteBodyRecord: 'fitness',
  saveStrength: 'fitness',
  saveActivity: 'fitness',
  deleteActivity: 'fitness',
  deleteStrength: 'fitness',
  importActivity: 'fitness',
  myFitness: 'fitness',
  memberFitness: 'fitness',
  memberProfile: 'fitness',
  bodyTrend: 'fitness',
  bodyHistory: 'fitness',
  parseBodyReport: 'fitness',
  ocrBodyReport: 'fitness',
  // 会员挑战（裁判制）—— 独立开关，可与排行榜/竞赛分开灰度
  createChallenge: 'challenge',
  challengeOpponents: 'challenge',
  pickReferee: 'challenge',
  respondChallenge: 'challenge',
  refereeRespond: 'challenge',
  submitChallengeVideo: 'challenge',
  deleteChallengeVideo: 'challenge',
  deleteChallenge: 'challenge',
  judgeChallenge: 'challenge',
  archiveChallenge: 'challenge',
  restoreChallenge: 'challenge',
  challengeList: 'challenge',
  challengeDetail: 'challenge',
  challengeSummary: 'challenge',
  refereeOptions: 'challenge',
  commentChallenge: 'challenge',
  deleteChallengeComment: 'challenge',
  likeChallengeComment: 'challenge',
  challengeBoard: 'challenge',
  // 订阅通知：「微信提醒」是总闸（all），竞赛/挑战任一侧开着即可（any）
  notifyTemplates: { all: ['notify'], any: ['rank', 'challenge'] },
  notifyTopicTemplates: { all: ['notify'], any: ['rank', 'challenge'] },
  subscribeTopic: { all: ['notify'], any: ['rank', 'challenge'] },
  mySubscriptions: { all: ['notify'], any: ['rank', 'challenge'] },
  clearSubscription: { all: ['notify'], any: ['rank', 'challenge'] },
  // 排行榜与竞赛
  leaderboard: 'rank',  listLiftItems: 'rank',
  saveLiftItem: 'rank',
  setLiftItemEnabled: 'rank',
  deleteLiftItem: 'rank',
  competitionList: 'rank',
  competitionDetail: 'rank',
  saveCompetition: 'rank',
  setCompetitionStatus: 'rank',
  recordCompetitionEntry: 'rank',
  competitionEntries: 'rank',
  deleteCompetitionEntry: 'rank',
  myCompetitions: 'rank',
  // 炼体宗 · 修为与境界（修仙版）
  xiuMe: 'xiuxian',
  xiuSeen: 'xiuxian',
  xiuLedger: 'xiuxian',
  xiuBoard: 'xiuxian',
  xiuVoid: 'xiuxian',
  xiuFigure: 'xiuxian',
  xiuIdleClaim: 'xiuxian',
  xiuMethodChange: 'xiuxian',
  xiuMilestoneClaim: 'xiuxian',
  xiuPillUse: 'xiuxian',
  xiuMijingFirstClaim: 'xiuxian',
  xiuGiftClaim: 'xiuxian',
  xiuTribStart: 'xiuxian',
  xiuTribFinish: 'xiuxian',
  xiuDummyStart: 'xiuxian',
  xiuSpells: 'xiuxian',
  xiuSpellEquip: 'xiuxian',
  xiuSpellUpgrade: 'xiuxian',
  xiuMijing: 'xiuxian',
  xiuMap: 'xiuxian',
  xiuQiyu: 'xiuxian',
  xiuQiyuChoose: 'xiuxian',
  xiuQiyuFightStart: 'xiuxian',
  xiuQiyuFightFinish: 'xiuxian',
  xiuCalm: 'xiuxian',
  xiuTasks: 'xiuxian',
  xiuTaskClaim: 'xiuxian',
  xiuTaskElder: 'xiuxian',
  xiuInjury: 'xiuxian',
  xiuMijingStart: 'xiuxian',
  xiuMijingFinish: 'xiuxian',
  xiuDuel: 'xiuxian',
  xiuDuelStart: 'xiuxian',
  xiuDuelFinish: 'xiuxian',
  xiuDaohao: 'xiuxian',
  xiuBag: 'xiuxian',
  xiuItemEquip: 'xiuxian',
  xiuItemUnequip: 'xiuxian',
  xiuItemSalvage: 'xiuxian',
  xiuSchool: 'xiuxian',
  xiuSchoolJoin: 'xiuxian',
  xiuDanCraft: 'xiuxian',
  xiuDanEquip: 'xiuxian',
  xiuFuCraft: 'xiuxian',
  xiuFuEquip: 'xiuxian',
  xiuGongfa: 'xiuxian',
  xiuGongfaLearn: 'xiuxian',
  xiuGongfaUpgrade: 'xiuxian',
  xiuMarket: 'xiuxian',
  xiuMarketNpcBuy: 'xiuxian',
  xiuMarketList: 'xiuxian',
  xiuMarketCancel: 'xiuxian',
  xiuMarketBuy: 'xiuxian',
  xiuSchoolAid: 'xiuxian',
  xiuLegacy: 'xiuxian',
  xiuLegacyCreate: 'xiuxian',
  xiuLegacyLearn: 'xiuxian',
  xiuNpcChatList: 'xiuxian',
  xiuNpcTalk: 'xiuxian',
  xiuHubTicket: 'xiuxian',
  xiuHubGreet: 'xiuxian',
  xiuSparStart: 'xiuxian',
  xiuSparFinish: 'xiuxian',
}

const app = express()
// ---------- 测试环境反代（体验版专用） ----------
// 体验版把请求发到 https://gym.novrein.com/test-api/*，这里转发给 staging 容器。
// 好处：只用一个老域名（解析稳定、已在微信白名单），大文件上传也不会再遇到 DNS 问题。
if (process.env.STAGING_PROXY_URL) {
  const stagingUrl = process.env.STAGING_PROXY_URL
  app.use('/test-api', (req, res) => {
    let target
    try {
      target = new URL(stagingUrl)
    } catch (e) {
      res.statusCode = 500
      return res.end(JSON.stringify({ code: 500, msg: '测试环境地址配置错误' }))
    }
    const headers = Object.assign({}, req.headers)
    headers.host = target.host

    const preq = http.request({
      hostname: target.hostname,
      port: target.port || 80,
      path: req.url,
      method: req.method,
      headers
    }, pres => {
      res.writeHead(pres.statusCode || 502, pres.headers)
      pres.pipe(res)
    })

    preq.on('error', err => {
      console.warn('staging proxy error', err.message)
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ code: 502, msg: '测试环境暂时不可用' }))
      } else {
        res.end()
      }
    })

    req.pipe(preq)
  })
  console.log('staging proxy enabled ->', stagingUrl)
}

app.use(express.json({ limit: '2mb' }))

// 可选访问日志（排查小程序请求用）：环境变量 ACCESS_LOG=1 打开
if (process.env.ACCESS_LOG === '1') {
  app.use((req, res, next) => {
    const t0 = Date.now()
    res.on('finish', () => {
      const ua = String(req.headers['user-agent'] || '').slice(0, 36)
      console.log('[access] ' + req.method + ' ' + (req.headers.host || '') + req.originalUrl.split('?')[0] +
        ' -> ' + res.statusCode + ' ' + (Date.now() - t0) + 'ms ua=' + ua)
    })
    next()
  })
}

app.get('/health', (req, res) => res.json({ ok: true }))

// ---------- 上传：小程序读成 ArrayBuffer 直接 POST 二进制，避免引入 multipart 依赖 ----------
const UPLOAD_LIMIT = 64 * 1024 * 1024 // express 的硬上限，真正的限制按管理页配置判断
const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime'
}

app.post('/api/upload', express.raw({ type: () => true, limit: UPLOAD_LIMIT }), async (req, res) => {
  try {
    const ext = String(req.query.ext || '').replace(/^\./, '').toLowerCase()
    const mime = MIME_BY_EXT[ext]
    if (!mime) return res.json({ code: 400, msg: '不支持的文件类型' })
    const openid = await resolveOpenid(req, req.query.code)
    const bytes = Buffer.isBuffer(req.body) ? req.body : null
    if (!bytes || !bytes.length) return res.json({ code: 400, msg: '没有收到文件内容' })
    if (bytes.length > UPLOAD_LIMIT) return res.json({ code: 400, msg: '文件超过 64MB' })

    // 管理页配置的上传限制：视频按「压缩后上限」，图片按合计上限
    const kind = String(req.query.kind || '').toLowerCase()
    const cfg = limits.bytesOf(await limits.get())
    if (mime.indexOf('video/') === 0 || kind === 'video') {
      if (cfg.maxVideoBytes > 0 && bytes.length > cfg.maxVideoBytes) {
        return res.json({
          code: 400,
          msg: '视频约 ' + (bytes.length / 1024 / 1024).toFixed(1) + 'MB，超过 ' + cfg.maxVideoMB + 'MB 上限'
        })
      }
    } else if (cfg.maxTotalBytes > 0 && bytes.length > cfg.maxTotalBytes) {
      return res.json({
        code: 400,
        msg: '图片约 ' + (bytes.length / 1024 / 1024).toFixed(1) + 'MB，超过 ' + cfg.maxTotalMB + 'MB 上限'
      })
    }

    // 存储位置由管理页配置：数据库 / 腾讯云 COS / 阿里云 OSS
    const saved = await storage.put(bytes, { ext, mime })
    await ensureMember(openid)
    // 打卡防刷：记内容指纹（发动态时判断「这张图以前发过」）；失败不影响上传
    await prints.record(saved.url, { openid, kind: mime.indexOf('video/') === 0 ? 'video' : 'image', bytes, ext })
    res.json({
      code: 0,
      data: { fileID: saved.url, bytes: bytes.length, mime, storage: saved.driver }
    })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('upload failed', e)
    res.json({ code: 500, msg: '上传失败' })
  }
})

// ---------- 视频上传：超过「视频最长秒数」自动裁切，并把裁切情况返回给上传者 ----------
// 小程序用 wx.uploadFile（multipart）传原视频，这里落盘 → ffprobe 探测 → 超时长用 ffmpeg 裁
app.post('/api/video', async (req, res) => {
  const ext = String(req.query.ext || 'mp4').replace(/^\./, '').toLowerCase()
  const mime = MIME_BY_EXT[ext]
  let tmp = ''
  let outPath = ''
  try {
    if (!mime || mime.indexOf('video/') !== 0) return res.json({ code: 400, msg: '只支持视频文件' })
    const openid = await resolveOpenid(req, req.query.code)
    const cfg = await limits.get()
    if (!(await video.available())) return res.json({ code: 500, msg: '服务器未安装 ffmpeg，无法处理视频' })

    // 0 = 不限，但仍留一个物理安全上限（防止把磁盘塞满）
    const SAFETY_MAX = 1024 * 1024 * 1024
    const maxRaw = cfg.maxRawVideoMB > 0 ? cfg.maxRawVideoMB * 1024 * 1024 : SAFETY_MAX
    // 客户端有 Content-Length 时先拦一道，别让用户白传几十兆
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > maxRaw + 1024 * 1024) {
      req.resume()
      return res.json({
        code: 400,
        msg: cfg.maxRawVideoMB > 0
          ? '原视频约 ' + (declared / 1024 / 1024).toFixed(1) + 'MB，超过 ' + cfg.maxRawVideoMB +
            'MB 上限，无法自动裁切，请到相册里裁剪后再发'
          : '原视频约 ' + (declared / 1024 / 1024).toFixed(1) + 'MB，超过单次上传的物理上限（1GB）'
      })
    }
    tmp = video.tmpFile(ext)
    const got = await receiveToFile(req, { filePath: tmp, maxBytes: maxRaw + 1024 * 1024 })
    if (!got.bytes) return res.json({ code: 400, msg: '没有收到视频内容' })

    // 超时长就裁切（只保留前 maxDuration 秒）
    const prepared = await video.prepare(tmp, {
      maxDuration: cfg.maxDuration,
      ext,
      maxHeight: 720,
      maxBytes: maxRaw,
      // 裁切后还要满足「单视频体积上限」，否则发不出去；0 = 不限
      maxVideoBytes: cfg.maxVideoMB > 0
        ? Math.min(cfg.maxVideoMB, cfg.maxTotalMB > 0 ? cfg.maxTotalMB : cfg.maxVideoMB) * 1024 * 1024
        : 0
    })
    outPath = prepared.path

    const bytes = await fs.promises.readFile(outPath)
    const saved = await storage.put(bytes, { ext, mime })
    await ensureMember(openid)

    // 抽一帧当封面（失败不影响上传）：封面单独存一份，随视频一起返回
    let thumbUrl = ''
    let thumbBuf = null
    try {
      thumbBuf = await video.thumbnail(outPath)
      if (thumbBuf) {
        const thumbSaved = await storage.put(thumbBuf, { ext: 'jpg', mime: 'image/jpeg' })
        thumbUrl = thumbSaved.url
      }
    } catch (e) {
      console.warn('video thumbnail failed', e.message)
    }
    // 打卡防刷：视频的指纹 = 文件 sha256 + 封面帧 dhash
    await prints.record(saved.url, { openid, kind: 'video', bytes, ext, frame: thumbBuf })

    res.json({
      code: 0,
      data: {
        fileID: saved.url,
        thumbUrl,
        bytes: bytes.length,
        mime,
        storage: saved.driver,
        duration: prepared.after.duration,
        originalDuration: prepared.before.duration,
        trimmed: prepared.trimmed,
        keptSeconds: prepared.trimmed ? cfg.maxDuration : null,
        unlimited: {
          duration: !(cfg.maxDuration > 0),
          videoMB: !(cfg.maxVideoMB > 0),
          rawMB: !(cfg.maxRawVideoMB > 0)
        },
        method: prepared.method
      }
    })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    // 体积/时长不合格属于用户侧问题，给 400 和可直接照做的提示
    if (/超过上限|超过.*上限|没有收到/.test(String(e.message || ''))) {
      return res.json({ code: 400, msg: String(e.message).replace('文件超过上限', '原视频超过 ' + (await limits.get()).maxRawVideoMB + 'MB 上限，请裁剪后再发') })
    }
    console.error('video upload failed', e)
    res.json({ code: 500, msg: '视频处理失败：' + (e.message || '未知错误') })
  } finally {
    for (const f of [tmp, outPath]) {
      if (f) fs.promises.rm(f, { force: true }).catch(() => {})
    }
  }
})

// 自建存储的静态图片（比如分享海报用的小程序码）
app.get('/api/media/:id', async (req, res) => {
  try {
    const { rows } = await query('select mime, bytes from media where id = $1', [req.params.id])
    if (!rows.length) return res.status(404).end()
    res.setHeader('content-type', rows[0].mime || 'application/octet-stream')
    res.setHeader('cache-control', 'public, max-age=31536000, immutable')
    res.end(rows[0].bytes)
  } catch (e) {
    console.error('media read failed', e)
    res.status(500).end()
  }
})

// ---------- 服务器管理页 ----------
app.get('/favicon.ico', (req, res) => res.status(204).end())

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'))
})

// ---------- 微信业务域名校验文件 ----------
// web-view 只能打开小程序后台登记过的「业务域名」，登记时微信要求根目录能访问
// https://<域名>/MP_verify_xxxx.txt。这里按根路径直出，文件放 server/public/verify/ 下即可，
// 不用改反代配置（Caddy / 外层 nginx 都是整站反代到本服务）。
const VERIFY_DIR = path.join(__dirname, 'public', 'verify')
app.get(/^\/(MP_verify_[A-Za-z0-9_-]+\.txt)$/, (req, res) => {
  const name = req.params[0]
  const file = path.join(VERIFY_DIR, name)
  if (!fs.existsSync(file)) {
    return res.status(404).type('text/plain; charset=utf-8')
      .send('校验文件未上传：请把微信后台下载的 ' + name + ' 放到 server/public/verify/ 后重启服务')
  }
  res.type('text/plain; charset=utf-8').setHeader('cache-control', 'no-store')
  res.sendFile(file)
})

// ---------- 炼体宗美术素材（境界立绘 / 洞府背景 / 法相 / 场景 / 法宝图标）：放服务器，不进小程序包 ----------
// 文件名带版本参数 ?v=，换图时改 lib/xiu.js 的 ART_VERSION，这里可以放心长缓存
const XIU_DIR = path.join(__dirname, 'public', 'xiu')
app.use('/xiu', express.static(XIU_DIR, {
  index: false,
  etag: true,
  setHeaders(res, file) {
    // 纸娃娃角色的 meta.json 描述图怎么切，换素材时要很快生效：只缓存 5 分钟
    res.setHeader('cache-control', /\.json$/.test(file) ? 'public, max-age=300' : 'public, max-age=604800')
  }
}))

function requireAdmin(req, res, next) {
  if (!manage.enabled()) {
    return res.status(503).json({ code: 503, msg: '未配置 ADMIN_PASSWORD，管理入口已关闭' })
  }
  if (!manage.verify(req.get('x-admin-token'))) {
    return res.status(401).json({ code: 401, msg: '请先登录' })
  }
  next()
}

app.post('/api/admin/login', async (req, res) => {
  try {
    const ip = req.socket.remoteAddress || 'unknown'
    const result = manage.login((req.body || {}).password, ip)
    res.json({ code: 0, data: result })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

app.get('/api/admin/status', requireAdmin, async (req, res) => {
  try {
    const [status, storageStats] = await Promise.all([manage.status(), storage.stats()])
    res.json({ code: 0, data: Object.assign({}, status, { storage: storageStats }) })
  } catch (e) {
    console.error('admin status failed', e)
    res.json({ code: 500, msg: '读取状态失败' })
  }
})

app.get('/api/admin/storage', requireAdmin, async (req, res) => {
  try {
    res.json({ code: 0, data: await storage.getPublicConfig() })
  } catch (e) {
    console.error('admin storage read failed', e)
    res.json({ code: 500, msg: '读取存储配置失败' })
  }
})

app.put('/api/admin/storage', requireAdmin, async (req, res) => {
  try {
    const cfg = await storage.saveConfig(req.body || {}, 'admin')
    console.log('storage config changed ->', cfg.driver)
    res.json({ code: 0, data: cfg })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

app.post('/api/admin/storage/test', requireAdmin, async (req, res) => {
  try {
    const result = await storage.testConfig(req.body || {})
    res.json({ code: 0, data: result })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// 数据库备份：查看最近一次 + 立即备份一次
app.get('/api/admin/backup', requireAdmin, (req, res) => {
  try {
    res.json({ code: 0, data: { latest: backup.latest(), dir: backup.DIR } })
  } catch (e) {
    res.json({ code: 500, msg: e.message })
  }
})

app.post('/api/admin/backup', requireAdmin, async (req, res) => {
  try {
    const one = await backup.dump()
    res.json({ code: 0, data: one })
  } catch (e) {
    console.error('backup failed', e)
    res.json({ code: 500, msg: '备份失败：' + e.message })
  }
})

app.get('/api/admin/features', requireAdmin, async (req, res) => {
  try {
    res.json({ code: 0, data: await features.describe() })
  } catch (e) {
    console.error('admin features read failed', e)
    res.json({ code: 500, msg: '读取功能开关失败' })
  }
})

app.put('/api/admin/features', requireAdmin, async (req, res) => {
  try {
    const patch = (req.body && req.body.state) || {}
    await features.set(patch, 'admin')
    const data = await features.describe()
    const off = data.features.filter(f => !f.enabled).map(f => f.name)
    console.log('features changed ->', JSON.stringify(data.state))
    res.json({ code: 0, data: Object.assign({}, data, { summary: off.length ? '已关闭：' + off.join('、') : '全部功能已开启' }) })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// ---------- 炼体宗修炼规则（修为来源数值、境界门槛）：改完 5 秒生效，整店修为按新规则重算 ----------
app.get('/api/admin/xiu-rules', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    res.json({ code: 0, data: Object.assign({ rules: await xiu.rulesGet() }, xiu.rulesDescribe()) })
  } catch (e) {
    console.error('admin xiu-rules read failed', e)
    res.json({ code: 500, msg: '读取修炼规则失败' })
  }
})

app.post('/api/admin/xiu-rules', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    const rules = await xiu.rulesSet(req.body || {})
    await xiu.syncAll(true)
    res.json({ code: 0, data: { rules }, msg: '已保存，全部会员的修为已按新规则重算' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin xiu-rules save failed', e)
    res.json({ code: 500, msg: '保存修炼规则失败' })
  }
})

// ---------- 炼体宗技能与战斗参数（改完 5 秒生效，下一场战斗立即采用新参数） ----------
app.get('/api/admin/xiu-combat', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    res.json({ code: 0, data: Object.assign({ combat: await xiu.combatGet() }, xiu.combatDescribe()) })
  } catch (e) {
    console.error('admin xiu-combat read failed', e)
    res.json({ code: 500, msg: '读取技能与战斗参数失败' })
  }
})

app.post('/api/admin/xiu-combat', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    const combat = await xiu.combatSet(req.body || {})
    res.json({ code: 0, data: { combat }, msg: '技能与战斗参数已保存，下一场战斗即生效' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin xiu-combat save failed', e)
    res.json({ code: 500, msg: '保存技能与战斗参数失败' })
  }
})

// ---------- 炼体宗活动礼包（每账号每期一次，送凝元丹；修为统一在服丹时入账） ----------
app.get('/api/admin/xiu-gifts', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    res.json({ code: 0, data: { list: await xiu.giftsList() } })
  } catch (e) {
    console.error('admin xiu-gifts read failed', e)
    res.json({ code: 500, msg: '读取活动礼包失败' })
  }
})

app.post('/api/admin/xiu-gifts', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    const list = await xiu.giftSave(req.body || {})
    res.json({ code: 0, data: { list }, msg: '活动礼包已保存，普通会员可在洞府领取凝元丹' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin xiu-gifts save failed', e)
    res.json({ code: 500, msg: '保存活动礼包失败' })
  }
})

app.post('/api/admin/xiu-gifts/toggle', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    const body = req.body || {}
    const list = await xiu.giftToggle(body.code, body.active)
    res.json({ code: 0, data: { list }, msg: body.active ? '礼包已开启' : '礼包已下架' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin xiu-gifts toggle failed', e)
    res.json({ code: 500, msg: '更新礼包状态失败' })
  }
})

// ---------- 炼体宗 · 宗门香火（随喜赞助二维码，纯自愿无游戏回报，提审可一键隐藏） ----------
app.get('/api/admin/xiu-sponsor', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    res.json({ code: 0, data: await xiu.sponsorGet() })
  } catch (e) {
    console.error('admin xiu-sponsor read failed', e)
    res.json({ code: 500, msg: '读取随喜二维码配置失败' })
  }
})

app.post('/api/admin/xiu-sponsor', requireAdmin, async (req, res) => {
  try {
    const xiu = require('./lib/xiu').internal
    const data = await xiu.sponsorSet(req.body || {})
    res.json({ code: 0, data, msg: data.enabled && data.qrUrl ? '已保存并开启洞府底部入口' : '已保存配置' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin xiu-sponsor save failed', e)
    res.json({ code: 500, msg: '保存随喜二维码配置失败' })
  }
})

app.post('/api/admin/xiu-sponsor/upload', requireAdmin, express.raw({ type: () => true, limit: '6mb' }), async (req, res) => {
  try {
    const ext = String(req.query.ext || 'png').replace(/^\./, '').toLowerCase()
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext]
    if (!mime) return res.json({ code: 400, msg: '仅支持 PNG / JPG / WEBP 图片' })
    const bytes = Buffer.isBuffer(req.body) ? req.body : null
    if (!bytes || !bytes.length) return res.json({ code: 400, msg: '未收到图片内容' })
    const saved = await storage.put(bytes, { ext: ext === 'jpeg' ? 'jpg' : ext, mime })
    const xiu = require('./lib/xiu').internal
    const data = await xiu.sponsorSet({ qrUrl: saved.url })
    res.json({ code: 0, data, msg: '二维码已上传并更新' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin xiu-sponsor upload failed', e)
    res.json({ code: 500, msg: '上传二维码失败' })
  }
})

// ---------- 测试账号管理（移入前完整快照、测试期不计收益/排名/记录、移出时 100% 还原） ----------
app.get('/api/admin/test-accounts', requireAdmin, async (req, res) => {
  try {
    const ta = require('./lib/test-accounts')
    const xiu = require('./lib/xiu').internal
    res.json({
      code: 0,
      data: {
        list: await ta.listTestAccounts(),
        realms: xiu.REALMS,
        spells: xiu.SPELLS.map(s => ({ key: s.key, name: s.name }))
      }
    })
  } catch (e) {
    console.error('admin test-accounts list failed', e)
    res.json({ code: 500, msg: '读取测试账号列表失败' })
  }
})

app.get('/api/admin/test-accounts/candidates', requireAdmin, async (req, res) => {
  try {
    const ta = require('./lib/test-accounts')
    const kw = String(req.query.keyword || '').trim()
    res.json({ code: 0, data: { list: await ta.searchNormalMembers(kw) } })
  } catch (e) {
    console.error('admin test-accounts candidates failed', e)
    res.json({ code: 500, msg: '搜索普通会员失败' })
  }
})

app.post('/api/admin/test-accounts/add', requireAdmin, async (req, res) => {
  try {
    const ta = require('./lib/test-accounts')
    const body = req.body || {}
    const out = await ta.moveIn(body.openid, { operator: 'admin', note: body.note || '' })
    res.json({ code: 0, data: out, msg: '已移入测试账号，当前人物全部数值已保存快照' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin test-accounts add failed', e)
    res.json({ code: 500, msg: '移入测试账号失败' })
  }
})

app.post('/api/admin/test-accounts/remove', requireAdmin, async (req, res) => {
  try {
    const ta = require('./lib/test-accounts')
    const body = req.body || {}
    const out = await ta.moveOut(body.openid)
    res.json({ code: 0, data: out, msg: '已移出测试账号，并按快照还原为普通账号全部数值' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin test-accounts remove failed', e)
    res.json({ code: 500, msg: '移出测试账号失败' })
  }
})

app.post('/api/admin/test-accounts/tune', requireAdmin, async (req, res) => {
  try {
    const ta = require('./lib/test-accounts')
    const body = req.body || {}
    const out = await ta.tuneTestAccount(body.openid, body)
    res.json({ code: 0, data: out, msg: '测试账号数值已更新（移出时会自动还原）' })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error('admin test-accounts tune failed', e)
    res.json({ code: 500, msg: '调整测试账号数值失败' })
  }
})

// ---------- 段位切点（管理页） ----------
// 切点存在 config 表里，改完 5 秒生效。这是 F1「待验证」的落点：
// 两周后按真实综合分分布回调切点，只改数据，不用重新发布小程序。
app.get('/api/admin/rank-steps', requireAdmin, async (req, res) => {
  try {
    res.json({ code: 0, data: await rank.describeSteps() })
  } catch (e) {
    console.error('admin rank-steps read failed', e)
    res.json({ code: 500, msg: '读取段位切点失败' })
  }
})

app.put('/api/admin/rank-steps', requireAdmin, async (req, res) => {
  try {
    const mins = (req.body && req.body.mins) || null
    const data = await rank.saveSteps({ me: ADMIN_ME, data: { mins } })
    console.log('rank steps changed ->', JSON.stringify(data.mins))
    res.json({ code: 0, data, msg: '已保存，5 秒内生效，无需重新发布小程序' })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

app.post('/api/admin/rank-steps/reset', requireAdmin, async (req, res) => {
  try {
    const data = await rank.resetSteps({ me: ADMIN_ME })
    console.log('rank steps reset ->', JSON.stringify(data.mins))
    res.json({ code: 0, data, msg: '已恢复默认切点' })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// ---------- 运动记录管理（管理页） ----------
app.get('/api/admin/activity', requireAdmin, async (req, res) => {
  try {
    const keyword = String(req.query.keyword || '').trim()
    const from = String(req.query.from || '').trim()
    const to = String(req.query.to || '').trim()
    const type = String(req.query.type || '').trim()
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
    const where = []
    const args = []
    if (from) { args.push(from); where.push('a.date >= $' + args.length) }
    if (to) { args.push(to); where.push('a.date <= $' + args.length) }
    if (type) { args.push(type); where.push('a.type = $' + args.length) }
    if (keyword) {
      args.push('%' + keyword + '%')
      where.push('(m.nick_name ilike $' + args.length + ' or m.phone ilike $' + args.length +
        ' or a.openid ilike $' + args.length + ')')
    }
    const cond = where.length ? ' where ' + where.join(' and ') : ''
    const selectArgs = args.concat([limit])
    const sql = 'select a.*, m.nick_name, m.phone from activity_records a ' +
      'left join members m on m.openid = a.openid' + cond +
      ' order by a.date desc, a.created_at desc limit $' + selectArgs.length
    const rows = (await query(sql, selectArgs)).rows.map(r => ({
      id: r.id,
      openid: r.openid,
      name: r.nick_name || r.phone || String(r.openid || '').slice(0, 8),
      date: r.date,
      type: r.type,
      typeName: activityTypeName(r.type),
      steps: r.steps,
      distance: Number(r.distance) || 0,
      duration: r.duration,
      calories: r.calories,
      avgHr: r.avg_hr,
      source: r.source,
      operator: r.operator
    }))
    const countSql = 'select count(*)::int as n from activity_records a ' +
      'left join members m on m.openid = a.openid' + cond
    const total = (await query(countSql, args)).rows[0].n
    res.json({ code: 0, data: { rows, total, limit } })
  } catch (e) {
    console.error('admin activity list failed', e)
    res.json({ code: 500, msg: '读取运动记录失败' })
  }
})

app.delete('/api/admin/activity', requireAdmin, async (req, res) => {
  try {
    const id = String((req.body && req.body.id) || req.query.id || '')
    if (!id) return res.json({ code: 400, msg: '缺少记录 ID' })
    const row = (await query('select date, type from activity_records where id = $1', [id])).rows[0]
    if (!row) return res.json({ code: 400, msg: '记录不存在或已删除' })
    await query('delete from activity_records where id = $1', [id])
    console.log('admin deleted activity', id)
    res.json({ code: 0, data: { id, date: row.date, type: row.type } })
  } catch (e) {
    console.error('admin activity delete failed', e)
    res.json({ code: 500, msg: '删除失败' })
  }
})

// 运动类型的显示名（管理页表格用）
function activityTypeName(key) {
  const names = {
    walk: '步行', run: '跑步', cycling: '骑行', swim: '游泳',
    strength: '力量训练', class: '团课', other: '其他'
  }
  return names[key] || key
}

// ---------- 挑战记录管理 ----------
const CHALLENGE_STATUS_NAMES = {
  pending: '待应战', waiting_referee: '上传视频中', accepted: '进行中', ready: '待判决',
  judged: '已判定', declined: '已拒绝', expired: '已失效', cancelled: '已取消',
  void: '流局', referee_vetoed: '裁判被否决'
}
const CHALLENGE_RESULT_NAMES = {
  win_challenger: '发起方胜', win_opponent: '应战方胜', draw: '平局', void: '流局'
}

app.get('/api/admin/challenges', requireAdmin, async (req, res) => {
  try {
    const keyword = String(req.query.keyword || '').trim()
    const status = String(req.query.status || '').trim()
    const archived = String(req.query.archived || '')
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
    const where = []
    const args = []
    if (status) { args.push(status); where.push('c.status = $' + args.length) }
    if (archived === '1') where.push('c.archived_at > 0')
    else if (archived === '0') where.push('c.archived_at = 0')
    if (keyword) {
      args.push('%' + keyword + '%')
      where.push('(mc.nick_name ilike $' + args.length + ' or mo.nick_name ilike $' + args.length +
        ' or c.id ilike $' + args.length + ')')
    }
    const cond = where.length ? ' where ' + where.join(' and ') : ''
    const selArgs = args.concat([limit])
    const sql =
      'select c.*, mc.nick_name as challenger_name, mo.nick_name as opponent_name, ' +
      '(select count(*)::int from challenge_videos v where v.challenge_id = c.id) as video_count ' +
      'from challenges c ' +
      'left join members mc on mc.openid = c.challenger ' +
      'left join members mo on mo.openid = c.opponent' + cond +
      ' order by c.created_at desc limit $' + selArgs.length
    const rows = (await query(sql, selArgs)).rows.map(r => ({
      id: r.id,
      challengerName: r.challenger_name || String(r.challenger || '').slice(0, 8),
      opponentName: r.opponent_name || String(r.opponent || '').slice(0, 8),
      liftKey: r.lift_key,
      status: r.status,
      statusName: CHALLENGE_STATUS_NAMES[r.status] || r.status,
      archivedAt: Number(r.archived_at) || 0,
      judgeResult: r.judge_result || '',
      judgeResultName: CHALLENGE_RESULT_NAMES[r.judge_result] || '',
      videoCount: Number(r.video_count) || 0,
      createdAt: Number(r.created_at) || 0,
      finishedAt: Number(r.finished_at) || Number(r.judged_at) || 0
    }))
    const countSql = 'select count(*)::int as n from challenges c ' +
      'left join members mc on mc.openid = c.challenger ' +
      'left join members mo on mo.openid = c.opponent' + cond
    const total = (await query(countSql, args)).rows[0].n
    res.json({ code: 0, data: { rows, total, limit } })
  } catch (e) {
    console.error('admin challenge list failed', e)
    res.json({ code: 500, msg: '读取挑战记录失败' })
  }
})

app.delete('/api/admin/challenges', requireAdmin, async (req, res) => {
  try {
    const id = String((req.body && req.body.id) || req.query.id || '')
    if (!id) return res.json({ code: 400, msg: '缺少挑战 ID' })
    const row = (await query('select status from challenges where id = $1', [id])).rows[0]
    if (!row) return res.json({ code: 400, msg: '挑战记录不存在或已删除' })
    // 复用同一个删除逻辑：级联清关联数据 + 清理媒体文件。
    // force=true：管理页不受「仅待应战」限制，可删任意状态（这是管理页的能力）。
    const result = await handlers.deleteChallenge({ me: ADMIN_ME, data: { id, force: true } })
    console.log('admin deleted challenge', id)
    res.json({ code: 0, data: result })
  } catch (e) {
    console.error('admin challenge delete failed', e)
    res.json({ code: 500, msg: '删除失败' })
  }
})

// 手动归档 / 恢复挑战（不删数据，小程序里变成只读的历史记录）
app.put('/api/admin/challenges/archive', requireAdmin, async (req, res) => {
  try {
    const id = String((req.body && req.body.id) || '')
    if (!id) return res.json({ code: 400, msg: '缺少挑战 ID' })
    const archived = (req.body && req.body.archived) === true || (req.body && req.body.archived) === '1'
    const action = archived ? 'archiveChallenge' : 'restoreChallenge'
    const result = await handlers[action]({ me: ADMIN_ME, data: { id } })
    console.log('admin', archived ? 'archived' : 'restored', 'challenge', id)
    res.json({ code: 0, data: result })
  } catch (e) {
    console.error('admin challenge archive failed', e)
    res.json({ code: 400, msg: e.message || '操作失败' })
  }
})

// ---------- 上传与展示限制 ----------
app.get('/api/admin/media-limits', requireAdmin, async (req, res) => {
  try {
    const value = await limits.get()
    res.json({ code: 0, data: { value, defaults: limits.DEFAULTS, ranges: limits.RANGES } })
  } catch (e) {
    console.error('media limits read failed', e)
    res.json({ code: 500, msg: '读取上传限制失败' })
  }
})

app.put('/api/admin/media-limits', requireAdmin, async (req, res) => {
  try {
    const value = await limits.save((req.body && req.body.value) || {}, 'admin')
    console.log('media limits changed ->', JSON.stringify(value))
    const say = (v, unit) => (v > 0 ? v + ' ' + unit : '不限')
    res.json({
      code: 0,
      data: {
        value,
        summary: '已保存：时长 ' + say(value.maxDuration, '秒') +
          ' / 成品体积 ' + say(value.maxVideoMB, 'MB') +
          ' / 原视频 ' + say(value.maxRawVideoMB, 'MB') +
          '，最多 ' + value.maxCount + ' 个，合计 ' + say(value.maxTotalMB, 'MB') +
          '，列表显示 ' + value.feedThumbs + ' 个'
      }
    })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// ---------- 排行榜项目（管理页） ----------
app.get('/api/admin/lifts', requireAdmin, async (req, res) => {
  try {
    const items = await liftItems.list({ includeDisabled: true })
    // 带上「能不能删 / 为什么不能删」，管理页直接把原因显示出来
    const withFlags = []
    for (const item of items) {
      const check = await liftItems.canDelete(item)
      withFlags.push(Object.assign({}, item, {
        deletable: check.deletable,
        deleteHint: check.reason
      }))
    }
    res.json({
      code: 0,
      data: {
        items: withFlags,
        metrics: Object.entries(liftItems.METRICS).map(([key, v]) => ({ key, name: v.name, unit: v.unit }))
      }
    })
  } catch (e) {
    console.error('admin lifts read failed', e)
    res.json({ code: 500, msg: '读取排行榜项目失败' })
  }
})

app.post('/api/admin/lifts/restore', requireAdmin, async (req, res) => {
  try {
    const result = await liftItems.restoreDefaults({ me: ADMIN_ME })
    res.json({ code: 0, data: result })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

app.post('/api/admin/lifts', requireAdmin, async (req, res) => {
  try {
    const item = await liftItems.save({ me: ADMIN_ME, data: req.body || {} })
    res.json({ code: 0, data: item })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

app.post('/api/admin/lifts/toggle', requireAdmin, async (req, res) => {
  try {
    const item = await liftItems.setEnabled({ me: ADMIN_ME, data: req.body || {} })
    res.json({ code: 0, data: item })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

app.post('/api/admin/lifts/delete', requireAdmin, async (req, res) => {
  try {
    const result = await liftItems.remove({ me: ADMIN_ME, data: req.body || {} })
    res.json({ code: 0, data: result })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// ---------- 首页布局（管理页） ----------
app.get('/api/admin/layout', requireAdmin, async (req, res) => {
  try {
    const current = await layout.get(true)
    res.json({
      code: 0,
      data: {
        roles: current.roles,
        updatedAt: current.updatedAt,
        updatedBy: current.updatedBy,
        meta: layout.describe()
      }
    })
  } catch (e) {
    console.error('admin layout read failed', e)
    res.json({ code: 500, msg: '读取首页布局失败' })
  }
})

app.post('/api/admin/layout', requireAdmin, async (req, res) => {
  try {
    const saved = await layout.save({ me: ADMIN_ME, data: req.body || {} })
    res.json({ code: 0, data: { roles: saved.roles, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy } })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// 生成一个自定义入口模块（前端点「新增」时调用，不落库）
app.post('/api/admin/layout/link', requireAdmin, (req, res) => {
  try {
    const block = layout.makeLink(req.body || {})
    res.json({ code: 0, data: block })
  } catch (e) {
    res.json({ code: 400, msg: e.message })
  }
})

// 资料未完善时仍然允许调用的 action：
//   首页要能打开（拿 me / 布局 / 功能开关）、资料页要能保存、手机号要能授权绑定
const PROFILE_FREE_ACTIONS = new Set([
  'home', 'updateProfile', 'bindPhone', 'featureFlags', 'uploadLimits',
  // 段位切点只是一张常量表，不含会员数据；进页面先拉它，免得资料没填完时拿不到、段位画错
  'rankSteps',
  // 错误报告：资料没填完时出的问题也要能报上来
  'clientLog'
])

app.post('/api', async (req, res) => {
  const { action, data, code } = req.body || {}
  try {
    const fn = Object.prototype.hasOwnProperty.call(handlers, action) && typeof handlers[action] === 'function'
      ? handlers[action]
      : null
    if (!fn) return res.json({ code: 404, msg: '未知操作' })
    const openid = await resolveOpenid(req, code)
    const me = await ensureMember(openid)

    // 资料门禁：头像 / 昵称 / 手机号三项齐全才能使用业务功能
    // 前端会据此自动跳到「完善资料」页，服务端这一层保证绕过前端也拦得住
    if (!PROFILE_FREE_ACTIONS.has(action)) {
      const missing = profileMissing(me)
      if (missing.length) {
        return res.json({
          code: 428,
          msg: '请先完善' + profileMissingText(me),
          data: { profileMissing: missing }
        })
      }
    }

    const featureKey = ACTION_FEATURE[action]
    if (featureKey) await features.assertEnabled(featureKey)
    const result = await fn({ openid, me, data: data || {} })
    res.json({ code: 0, data: result === undefined ? null : result })
  } catch (e) {
    if (e instanceof BizError) return res.json({ code: 400, msg: e.message })
    console.error(action, e)
    res.json({ code: 500, msg: '服务器开小差了' })
  }
})

// 内部定时任务：每 15 分钟跑一次（等价云开发定时触发器）
function startCron() {
  const file = path.join(__dirname, 'lib', 'cron.js')
  if (!fs.existsSync(file)) return
  const { runCron } = require(file)
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const result = await runCron(Date.now())
      manage.recordCron(result)
      console.log('cron', new Date().toISOString(), JSON.stringify(result))
    } catch (e) {
      console.error('cron failed', e)
    } finally {
      running = false
    }
  }
  setInterval(tick, 15 * 60e3)
  setTimeout(tick, 30e3)
  console.log('cron scheduler started (every 15 min)')
}

// 兜底错误处理：任何未捕获错误都返回 JSON，不把堆栈泄露给客户端
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const status = err.status || err.statusCode || 500
  if (status === 413) {
    return res.status(413).json({ code: 413, msg: '文件太大，超过单次上传上限' })
  }
  if (status >= 400 && status < 500) {
    return res.status(status).json({ code: status, msg: '请求格式不正确' })
  }
  console.error('unhandled error', err)
  res.status(500).json({ code: 500, msg: '服务器开小差了' })
})

ensureSchema()
  .then(async () => {
    // 排行榜默认项目：表为空时写入五项（幂等，老库不动）
    try {
      await require('./lib/lift-items').ensureSeed()
    } catch (e) {
      console.error('lift items seed failed', e)
    }
    // 测试账号一次性迁移（原 Yu 测试号迁移至快照表；明确保证雷阵雨非测试账号并恢复正常榜位）
    try {
      await require('./lib/test-accounts').ensureInitialMigration()
      await require('./lib/xiu').internal.ensureLadder()
    } catch (e) {
      console.error('test accounts migration failed', e)
    }
    const srv = http.createServer(app)
    try {
      require('./lib/xiu-hub').internal.attachWs(srv)
    } catch (e) {
      console.error('xiu-hub ws attach failed', e)
    }
    // 体验版 WS：/test-api/ws* 升级请求转发给 staging 容器
    if (process.env.STAGING_PROXY_URL) {
      const stagingUrl = new URL(process.env.STAGING_PROXY_URL)
      srv.on('upgrade', (req, socket, head) => {
        if (!String(req.url || '').startsWith('/test-api/ws')) return
        const preq = http.request({
          hostname: stagingUrl.hostname,
          port: stagingUrl.port || 80,
          path: String(req.url).replace(/^\/test-api/, ''),
          method: req.method,
          headers: Object.assign({}, req.headers, { host: stagingUrl.host })
        })
        preq.on('upgrade', (pres, psocket, phead) => {
          const lines = ['HTTP/1.1 101 Switching Protocols']
          for (const [k, v] of Object.entries(pres.headers)) lines.push(k + ': ' + v)
          socket.write(lines.join('\r\n') + '\r\n\r\n')
          if (phead && phead.length) socket.write(phead)
          if (head && head.length) psocket.write(head)
          psocket.pipe(socket); socket.pipe(psocket)
          psocket.on('error', () => socket.destroy())
          socket.on('error', () => psocket.destroy())
        })
        preq.on('response', pres => {
          const lines = ['HTTP/1.1 ' + pres.statusCode + ' ' + (pres.statusMessage || '')]
          for (const [k, v] of Object.entries(pres.headers)) lines.push(k + ': ' + v)
          socket.write(lines.join('\r\n') + '\r\n\r\n')
          pres.pipe(socket)
          pres.on('end', () => { try { socket.end() } catch (e) {} })
        })
        preq.on('error', () => socket.destroy())
        preq.end()
      })
    }
    srv.listen(PORT, () => console.log('listening on ' + PORT))
    startCron()
  })
  .catch(err => {
    console.error('schema init failed', err)
    process.exit(1)
  })

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log('shutting down', signal)
    pool.end().finally(() => process.exit(0))
  })
}
