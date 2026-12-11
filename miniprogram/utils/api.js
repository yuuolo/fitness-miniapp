// 小程序请求封装：所有业务请求走自建后端
//
// 两套环境：
//   正式版（release）→ https://gym.novrein.com        正式库
//   体验版/开发版      → https://test-gym.novrein.com   测试库（独立数据，不影响会员）
// 判断依据：wx.getAccountInfoSync().miniProgram.envVersion
const BASE_RELEASE = 'https://gym.novrein.com'
// 测试环境挂在老域名下用路径区分：老域名解析稳定，微信上传不会报 DNS 失败
const BASE_TEST = 'https://gym.novrein.com/test-api'

function pickBase() {
  try {
    const info = wx.getAccountInfoSync && wx.getAccountInfoSync()
    const env = info && info.miniProgram && info.miniProgram.envVersion
    // develop（开发版）/ trial（体验版）一律走测试环境
    if (env === 'release') return BASE_RELEASE
    return BASE_TEST
  } catch (e) {
    return BASE_RELEASE
  }
}

const BASE = pickBase()

const report = require('./report')

let cached = { code: '', at: 0 }
let inflight = null
const LOGIN_TIMEOUT = 10000

// code 有效期 5 分钟，提前 1 分钟就换新的。
// 同时发出的几个请求共用一次 wx.login；wx.login 10 秒没回应就报错（以前会一直等，页面一直空着）
function login() {
  if (cached.code && Date.now() - cached.at < 4 * 60e3) return Promise.resolve(cached.code)
  if (inflight) return inflight
  const t0 = Date.now()
  const p = new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      report.report('login', 'wx.login 超过 ' + LOGIN_TIMEOUT / 1000 + ' 秒没回应')
      reject(new Error('登录超时，请检查网络后重试'))
    }, LOGIN_TIMEOUT)
    wx.login({
      success: r => {
        if (done) return
        done = true
        clearTimeout(timer)
        cached = { code: r.code, at: Date.now() }
        if (Date.now() - t0 > 3000) report.crumb('wx.login 慢 ' + (Date.now() - t0) + 'ms')
        resolve(r.code)
      },
      fail: e => {
        if (done) return
        done = true
        clearTimeout(timer)
        report.report('login', 'wx.login 失败：' + ((e && e.errMsg) || ''))
        reject(new Error('登录失败：' + ((e && e.errMsg) || '请稍后重试')))
      }
    })
  })
  inflight = p
  const clear = () => { if (inflight === p) inflight = null }
  p.then(clear, clear)
  return p
}

// 登录 code 只能用一次：服务端会话失效时要重新取 code，不能一直用旧的
function resetLogin() {
  cached = { code: '', at: 0 }
  inflight = null
}

// 这些报错说明是 code 的问题，换一个新的再试
function isLoginError(msg) {
  return /code been used|登录失败|invalid code|已被使用|expired|会话/i.test(String(msg || ''))
}

// ---------- 资料门禁 ----------
// 头像 / 昵称 / 手机号三项必须齐全，否则服务端对所有业务 action 返回 code=428。
// 这里负责把用户强制送到「完善资料」页（reLaunch，页面栈只有一页，返回键跳不过去）。
let meCache = null
let gateJumping = false

// 未填完时仍可调用的 action，与服务端 PROFILE_FREE_ACTIONS 保持一致
const PROFILE_FREE = ['home', 'updateProfile', 'bindPhone', 'featureFlags', 'uploadLimits', 'clientLog']

function setMe(me) {
  if (me && typeof me === 'object' && 'profileMissing' in me) meCache = me
  return me
}

function cachedMe() {
  return meCache
}

function currentRoute() {
  try {
    const pages = getCurrentPages()
    if (!pages.length) return ''
    return '/' + pages[pages.length - 1].route
  } catch (e) {
    return ''
  }
}

// force=true：清空页面栈直达资料页；false：普通进入（可返回）
function gotoProfile(force, from) {
  const src = from || ''
  const query = (force ? 'force=1' : '') + (src ? (force ? '&' : '?') + 'from=' + encodeURIComponent(src) : '')
  const url = '/pages/profile/profile' + (query ? '?' + query : '')
  if (!force) {
    wx.navigateTo({ url })
    return
  }
  // 已经在资料页就别再 reLaunch 自己
  if (gateJumping || currentRoute().indexOf('/pages/profile/profile') === 0) return
  gateJumping = true
  wx.reLaunch({
    url,
    complete() {
      setTimeout(() => { gateJumping = false }, 600)
    }
  })
}

// 已知资料不完整时提前拦，省一次无用请求
function blockedByProfile(action) {
  if (!meCache || meCache.profileReady !== false) return false
  if (PROFILE_FREE.indexOf(action) >= 0) return false
  gotoProfile(true, currentRoute())
  return true
}

function request(path, options) {
  const opts = options || {}
  if (opts.loading) wx.showLoading({ title: opts.loading, mask: true })
  return new Promise((resolve, reject) => {
    wx.request({
      url: BASE + path,
      method: 'POST',
      timeout: 20000,
      header: opts.header || { 'content-type': 'application/json' },
      data: opts.data,
      success: res => {
        const r = res.data || {}
        if (r.code === 0) return resolve(r.data)
        // 资料没填完：服务端拒绝，把用户送到完善资料页
        if (r.code === 428) {
          gotoProfile(true, currentRoute())
          return reject(new Error(r.msg || '请先完善头像、昵称和手机号'))
        }
        // 业务提示类的报错（「今天已经静修过了」之类）：标一下，错误报告不当成程序问题
        const be = new Error(r.msg || '请求失败')
        be.fromApi = true
        be.code = r.code
        reject(be)
      },
      fail: err => {
        console.error(path, err)
        const ne = new Error('网络异常，请稍后重试')
        ne.fromApi = true
        ne.net = (err && err.errMsg) || ''
        reject(ne)
      },
      complete() {
        if (opts.loading) wx.hideLoading()
      }
    })
  }).catch(err => {
    if (!opts.silent) wx.showToast({ title: err.message, icon: 'none', duration: 2500 })
    throw err
  })
}

function call(action, data, options) {
  // 已知资料不完整：不再发请求，直接送用户去完善资料（避免满屏报错）
  if (blockedByProfile(action)) {
    return Promise.reject(new Error('请先完善头像、昵称和手机号'))
  }
  const send = () => login().then(code => request('/api', {
    data: { action, data: data || {}, code },
    loading: options && options.loading,
    silent: options && options.silent
  }))
  // 服务端返回的 me 顺手缓存，供资料门禁判断
  // home 包一层 { me }，updateProfile / bindPhone 直接返回 me
  const keep = r => {
    if (r && r.me) setMe(r.me)
    else if (r && r._id && 'profileMissing' in r) setMe(r)
    return r
  }
  const t0 = Date.now()
  const noCrumb = options && options.noCrumb
  return send().then(keep).catch(err => {
    if (!isLoginError(err && err.message)) throw err
    // 换一个新 code 重试一次；第二次还失败就把错误抛出去
    if (!noCrumb) report.crumb(action + ' 登录失效，换 code 重试')
    resetLogin()
    return send().then(keep)
  }).then(r => {
    if (!noCrumb) report.crumb(action + ' ok ' + (Date.now() - t0) + 'ms')
    return r
  }, err => {
    if (!noCrumb) report.crumb(action + ' ✗ ' + (Date.now() - t0) + 'ms ' + String((err && err.message) || '').slice(0, 40))
    // 服务器 500 / 网络断：记一条（业务提示不记）
    if (!noCrumb && err && (err.code === 500 || err.net)) report.report('api', action + '：' + err.message + (err.net ? '（' + err.net + '）' : ''))
    throw err
  })
}

// 上传本地文件，返回可直接放进 image/video 的 https 地址（代替云存储 fileID）
function upload(filePath, ext) {
  const suffix = String(ext || (filePath.match(/\.[a-zA-Z0-9]+$/) || ['.jpg'])[0]).replace(/^\./, '')
  return Promise.all([login(), readFile(filePath)]).then(([code, buffer]) => request(
    '/api/upload?ext=' + encodeURIComponent(suffix) + '&code=' + encodeURIComponent(code),
    {
      data: buffer,
      header: { 'content-type': 'application/octet-stream' },
      silent: true
    }
  )).then(r => r.fileID)
}

// ---------- 视频上传：完全按后台「上传与展示限制」执行 ----------
// 后台设定（管理页 → 上传与展示限制）：
//   maxRawVideoMB  原视频（裁切前）上限，超过就直接拒绝并提示裁剪
//   maxVideoMB     压缩后（裁切后）目标体积；超过就压
//   maxDuration    视频最长秒数；超过由服务端自动裁切
//   maxCount       单条最多照片/视频数量
//   maxTotalMB     单条合计大小上限
// 0 = 不限
const POLICY_TTL = 5 * 60 * 1000
let policyCache = { at: 0, value: null }

function uploadPolicy() {
  if (policyCache.value && Date.now() - policyCache.at < POLICY_TTL) {
    return Promise.resolve(policyCache.value)
  }
  return call('uploadLimits', {}, { silent: true }).then(v => {
    policyCache = { at: Date.now(), value: v || {} }
    return policyCache.value
  }, () => ({}))
}

function fileSizeMB(filePath) {
  return new Promise(resolve => {
    try {
      wx.getFileInfo({
        filePath,
        success: r => resolve((r.size || 0) / 1024 / 1024),
        fail: () => resolve(0)
      })
    } catch (e) {
      resolve(0)
    }
  })
}

// 压缩视频（不支持时返回原路径）
function compressVideo(filePath, quality) {
  return new Promise(resolve => {
    if (!wx.compressVideo) return resolve({ path: filePath, compressed: false })
    wx.compressVideo({
      src: filePath,
      quality: quality || 'medium',
      success: r => resolve({ path: r.tempFilePath || filePath, compressed: !!r.tempFilePath }),
      fail: () => resolve({ path: filePath, compressed: false })
    })
  })
}

/**
 * 视频上传：先按后台策略检查/压缩，再流式上传
 * opts.duration 可选（chooseMedia 返回的时长，用来提示是否会裁切）
 * 返回 { fileID, trimmed, keptSeconds, originalDuration, compressed }
 */
function uploadVideo(filePath, opts) {
  const options = opts || {}
  return uploadPolicy().then(policy => {
    const maxRaw = Number(policy.maxRawVideoMB) || 0   // 0 = 不限
    const maxVideo = Number(policy.maxVideoMB) || 0    // 0 = 不限
    const maxDuration = Number(policy.maxDuration) || 0

    return fileSizeMB(filePath).then(sizeMB => {
      // 1) 原视频就超过「裁切前上限」→ 直接提示先裁剪（别再白传）
      if (maxRaw > 0 && sizeMB > maxRaw) {
        const err = new Error('这个视频 ' + sizeMB.toFixed(1) + 'MB，超过原视频上限 ' + maxRaw +
          'MB，请先在相册裁剪短一点再上传')
        err.tooLarge = true
        throw err
      }

      // 2) 超过「压缩后目标体积」→ 压缩（大文件用低质量，尽量一次到位）
      const needCompress = maxVideo > 0 && sizeMB > maxVideo
      if (!needCompress) return { path: filePath, compressed: false }

      const quality = sizeMB > maxVideo * 4 ? 'low' : 'medium'
      return compressVideo(filePath, quality).then(r => {
        if (!r.compressed) return r
        return fileSizeMB(r.path).then(after => {
          // 压完还超目标体积也不拦：服务端会再转码到目标体积
          return { path: r.path, compressed: true, sizeMB: after }
        })
      })
    }).then(source => {
      const finalPath = source.path
      const suffix = String((finalPath.match(/.[a-zA-Z0-9]+$/) || ['.mp4'])[0]).replace(/^./, '')
      // 超过最长秒数：告诉用户会被裁切（服务端执行）
      const willTrim = maxDuration > 0 && options.duration && options.duration > maxDuration + 1
      return login().then(code => new Promise((resolve, reject) => {
        wx.uploadFile({
          url: BASE + '/api/video?ext=' + encodeURIComponent(suffix) + '&code=' + encodeURIComponent(code),
          filePath: finalPath,
          name: 'file',
          timeout: 300000,
          success: res => {
            let r = {}
            try { r = JSON.parse(res.data || '{}') } catch (e) { r = {} }
            if (r.code === 0) {
              return resolve(Object.assign({}, r.data, {
                compressed: !!source.compressed,
                willTrim: !!willTrim
              }))
            }
            reject(new Error(r.msg || ('视频上传失败（HTTP ' + res.statusCode + '）')))
          },
          fail: err => {
            const raw = (err && err.errMsg) || '未知错误'
            console.error('uploadVideo fail:', raw)
            reject(new Error('视频上传失败（' + raw + '）'))
          }
        })
      }))
    })
  })
}

function readFile(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      success: r => resolve(r.data),
      fail: () => reject(new Error('读取文件失败'))
    })
  })
}

// 下载远程图片到本地临时路径（海报绘制需要本地路径）
function download(url) {
  if (!url) return Promise.resolve('')
  if (url.indexOf('http') !== 0) return Promise.resolve('')
  return new Promise(resolve => {
    wx.downloadFile({
      url,
      success: r => resolve(r.statusCode === 200 ? r.tempFilePath : ''),
      fail: () => resolve('')
    })
  })
}

module.exports = {
  call, upload, uploadVideo, uploadPolicy, download, readFile, resetLogin,
  // 当前环境的后端根地址（正式 / 体验），拼图片等非 /api 资源时用
  base: () => BASE,
  wsBase: () => BASE.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'),
  // 资料门禁：页面可主动查缓存的 me / 主动跳资料页 / 保存后回填缓存
  cachedMe, setMe, gotoProfile
}
