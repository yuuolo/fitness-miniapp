// 炼体宗 · 统一静态资源加载器（优先级限并发队列 + 超时退避重试 + 本地磁盘 LRU 持久化缓存 + JSON 清单离线兜底）
//
// 解决痛点：
// 1. 以前进秘境/山门一次性并发发出 45+ 张 PNG + 80 个音频请求，塞爆微信同域名连接池，排队中的图片触发 8s 硬超时直接变 null；
// 2. 现在所有下载进入优先级队列（默认最大并发 5；计时从真正开始下载才算），失败自动退避重试 2 次；
// 3. 下载成功的贴图与音效落盘到 wx.env.USER_DATA_PATH/xiu_cache（上限 45MB LRU 自动清理），二次进图 0ms 本地直读，彻底免疫弱网。

const IDX_KEY = 'xiuAssetIdx_v1'
const JSON_PREFIX = 'xiuJson_v3:'
const CACHE_DIR_NAME = 'xiu_cache'
const MAX_CACHE_BYTES = 45 * 1024 * 1024 // 45 MB，远低于小程序 200MB 本地文件上限
const IMG_CONCURRENCY = 5

let fs = null
let cacheDir = ''
let dirReady = false
let idxMap = null
let totalBytes = 0
let saveTimer = null

function initFs () {
  if (fs !== null) return fs
  try {
    if (wx.getFileSystemManager && wx.env && wx.env.USER_DATA_PATH) {
      fs = wx.getFileSystemManager()
      cacheDir = wx.env.USER_DATA_PATH + '/' + CACHE_DIR_NAME
    } else {
      fs = false
    }
  } catch (e) {
    fs = false
  }
  return fs
}

function ensureDir () {
  if (dirReady) return true
  if (!initFs()) return false
  try {
    fs.accessSync(cacheDir)
    dirReady = true
    return true
  } catch (e) {
    try {
      fs.mkdirSync(cacheDir, true)
      dirReady = true
      return true
    } catch (e2) {
      return false
    }
  }
}

function loadIndex () {
  if (idxMap) return idxMap
  idxMap = {}
  totalBytes = 0
  try {
    const raw = wx.getStorageSync(IDX_KEY)
    if (raw && typeof raw === 'object') {
      idxMap = raw
      Object.keys(idxMap).forEach(k => {
        totalBytes += Number(idxMap[k] && idxMap[k].s) || 0
      })
    }
  } catch (e) {
    idxMap = {}
    totalBytes = 0
  }
  return idxMap
}

function scheduleSaveIndex () {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    if (!idxMap) return
    try { wx.setStorage({ key: IDX_KEY, data: idxMap }) } catch (e) {}
  }, 1200)
}

function fnv1a (str) {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0
  }
  return ('0000000' + h.toString(16)).slice(-8)
}

// 用相对路径 + 版本号做缓存键（避免体验服/正式服域名切换影响本地命中）
function cacheKeyOf (url) {
  const s = String(url || '')
  const m = s.match(/(\/xiu\/[^#]+)$/)
  return m ? m[1] : s
}

function fileNameOf (key) {
  const clean = key.split('?')[0]
  const extMatch = clean.match(/\.(png|jpg|jpeg|webp|mp3|wav|ogg)$/i)
  const ext = extMatch ? extMatch[0].toLowerCase() : '.bin'
  const base = clean.split('/').pop().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 24) || 'asset'
  const stem = extMatch ? base.slice(0, Math.max(1, base.length - ext.length)) : base
  return fnv1a(key) + '_' + stem + ext
}

function getCachedPath (url) {
  if (!ensureDir()) return ''
  const map = loadIndex()
  const key = cacheKeyOf(url)
  const hit = map[key]
  if (!hit || !hit.f) return ''
  const full = cacheDir + '/' + hit.f
  try {
    fs.accessSync(full)
    hit.t = Date.now()
    scheduleSaveIndex()
    return full
  } catch (e) {
    totalBytes = Math.max(0, totalBytes - (Number(hit.s) || 0))
    delete map[key]
    scheduleSaveIndex()
    return ''
  }
}

function removeCached (url) {
  if (!ensureDir()) return
  const map = loadIndex()
  const key = cacheKeyOf(url)
  const hit = map[key]
  if (!hit) return
  totalBytes = Math.max(0, totalBytes - (Number(hit.s) || 0))
  delete map[key]
  try { fs.unlinkSync(cacheDir + '/' + hit.f) } catch (e) {}
  scheduleSaveIndex()
}

function evictIfNeeded (incomingBytes) {
  if (!ensureDir()) return
  const map = loadIndex()
  if (totalBytes + incomingBytes <= MAX_CACHE_BYTES) return
  const keys = Object.keys(map)
  keys.sort((a, b) => ((map[a] && map[a].t) || 0) - ((map[b] && map[b].t) || 0))
  const target = MAX_CACHE_BYTES * 0.82
  for (let i = 0; i < keys.length && totalBytes + incomingBytes > target; i++) {
    const k = keys[i]
    const entry = map[k]
    if (!entry) continue
    try { fs.unlinkSync(cacheDir + '/' + entry.f) } catch (e) {}
    totalBytes = Math.max(0, totalBytes - (Number(entry.s) || 0))
    delete map[k]
  }
  scheduleSaveIndex()
}

function saveToCachePromised (url, tempFilePath) {
  if (!tempFilePath || !ensureDir()) return Promise.resolve('')
  const key = cacheKeyOf(url)
  const fname = fileNameOf(key)
  const dest = cacheDir + '/' + fname
  return new Promise(resolve => {
    fs.getFileInfo({
      filePath: tempFilePath,
      success: info => {
        const sz = Number(info && info.size) || 0
        if (sz <= 0 || sz > 8 * 1024 * 1024) return resolve('')
        evictIfNeeded(sz)
        fs.copyFile({
          srcPath: tempFilePath,
          destPath: dest,
          success: () => {
            const map = loadIndex()
            const prev = map[key]
            if (prev && prev.s) totalBytes = Math.max(0, totalBytes - Number(prev.s))
            map[key] = { f: fname, s: sz, t: Date.now() }
            totalBytes += sz
            scheduleSaveIndex()
            resolve(dest)
          },
          fail: () => resolve('')
        })
      },
      fail: () => resolve('')
    })
  })
}

// ---------- 优先级限并发调度器 ----------
function createQueue (maxConc) {
  let active = 0
  const pending = [] // { pri, seq, run }
  let seqGen = 0

  function pump () {
    while (active < maxConc && pending.length > 0) {
      pending.sort((a, b) => (a.pri - b.pri) || (a.seq - b.seq))
      const job = pending.shift()
      active++
      job.run().then(
        () => { active--; pump() },
        () => { active--; pump() }
      )
    }
  }

  return function enqueue (pri, fn) {
    return new Promise((resolve, reject) => {
      pending.push({
        pri: pri || 2,
        seq: ++seqGen,
        run: () => Promise.resolve().then(fn).then(resolve, reject)
      })
      pump()
    })
  }
}

const imgQueue = createQueue(IMG_CONCURRENCY)
const inflightFiles = {} // url -> Promise<localOrTempPath>

// 下载文件到临时/缓存路径（计时从真正出队开始算，带自动退避重试）
function fetchFile (url, opts) {
  opts = opts || {}
  const hit = getCachedPath(url)
  if (hit) return Promise.resolve({ path: hit, fromCache: true })

  const pri = opts.priority || 2
  const retries = opts.retries !== undefined ? opts.retries : 2
  const timeout = opts.timeout || 12000

  if (inflightFiles[url]) return inflightFiles[url]

  const attempt = left => imgQueue(pri, () => {
    const againHit = getCachedPath(url)
    if (againHit) return Promise.resolve({ path: againHit, fromCache: true })

    return new Promise((resolve, reject) => {
      if (!wx.downloadFile) return reject(new Error('no_downloadFile'))
      let settled = false
      let task = null
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { if (task && task.abort) task.abort() } catch (e) {}
        reject(new Error('download_timeout'))
      }, timeout)

      task = wx.downloadFile({
        url,
        timeout,
        success: res => {
          if (settled) return
          clearTimeout(timer)
          settled = true
          if (res && res.statusCode === 200 && res.tempFilePath) {
            // 先完成落盘并用持久化路径返回，彻底避免战斗打到第4/5层时 wx 临时文件路径失效导致贴图延迟或丢失
            saveToCachePromised(url, res.tempFilePath).then(saved => {
              resolve({ path: saved || res.tempFilePath, fromCache: !!saved })
            })
          } else {
            reject(new Error('http_' + (res && res.statusCode)))
          }
        },
        fail: err => {
          if (settled) return
          clearTimeout(timer)
          settled = true
          reject(err || new Error('download_fail'))
        }
      })
    })
  }).catch(err => {
    if (left <= 0) throw err
    const backoff = (retries - left + 1) * 450
    return new Promise(r => setTimeout(r, backoff)).then(() => attempt(left - 1))
  })

  const p = attempt(retries).then(
    res => { delete inflightFiles[url]; return res },
    err => { delete inflightFiles[url]; throw err }
  )
  inflightFiles[url] = p
  return p
}

function decodeCanvasImage (canvas, src, timeoutMs) {
  return new Promise(resolve => {
    let done = false
    const img = canvas.createImage()
    const timer = setTimeout(() => {
      if (done) return
      done = true
      img.onload = null
      img.onerror = null
      resolve(null)
    }, timeoutMs || 8000)
    img.onload = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(null)
    }
    img.src = src
  })
}

/**
 * 加载一张 2D Canvas 图片：
 * - 命中本地缓存时直接从本地闪存解码（1~3ms，不走网络）；若本地文件损坏自动清理并回源；
 * - 未命中时进优先级限并发队列下载 + 落盘 + 重试；若 downloadFile 不可用则退回直连 img.src 重试。
 */
function loadCanvasImage (canvas, url, opts) {
  if (!canvas || !url) return Promise.resolve(null)
  opts = opts || {}
  const local = getCachedPath(url)
  if (local) {
    return decodeCanvasImage(canvas, local, 4000).then(img => {
      if (img) return img
      removeCached(url)
      return loadCanvasImage(canvas, url, opts)
    })
  }

  return fetchFile(url, opts).then(
    res => decodeCanvasImage(canvas, res.path, 6000).then(img => {
      if (img) return img
      if (res.fromCache) removeCached(url)
      return decodeCanvasImage(canvas, url, opts.timeout || 12000)
    }),
    () => imgQueue(opts.priority || 2, () => decodeCanvasImage(canvas, url, opts.timeout || 12000))
  )
}

/**
 * 读取带离线/弱网缓存兜底的 JSON 清单（如 meta.json / fx.json / mon.json / shanmen.json）。
 * - 5 分钟内缓存新鲜直返；
 * - 超过 5 分钟若有旧缓存且网络超过 3.2s 未回或失败，先立即用旧缓存开局，后台静默更新！
 */
function loadJsonCached (baseUrl, path, validate) {
  const sKey = JSON_PREFIX + path
  let cached = null
  try {
    const raw = wx.getStorageSync(sKey)
    if (raw && raw.data && (!validate || validate(raw.data))) cached = raw
  } catch (e) {}

  const now = Date.now()
  if (cached && now - (cached.at || 0) < 5 * 60 * 1000) {
    return Promise.resolve(cached.data)
  }

  const fetchRemote = () => new Promise(resolve => {
    wx.request({
      url: baseUrl + path + '?t=' + Math.floor(Date.now() / 600000),
      timeout: 10000,
      success: r => {
        if (r.statusCode === 200 && r.data && (!validate || validate(r.data))) {
          try { wx.setStorage({ key: sKey, data: { at: Date.now(), data: r.data } }) } catch (e) {}
          resolve(r.data)
        } else {
          resolve(null)
        }
      },
      fail: () => resolve(null)
    })
  })

  if (!cached) {
    // 首次无缓存：失败自动重试 1 次
    return fetchRemote().then(d => d || fetchRemote())
  }

  // 有旧缓存：最多等 3.2s 刷最新版，弱网超时立刻先用旧缓存保证秒进不丢角色！
  return new Promise(resolve => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(cached.data)
    }, 3200)
    fetchRemote().then(d => {
      if (settled) return
      clearTimeout(timer)
      settled = true
      resolve(d || cached.data)
    })
  })
}

/**
 * 加载音频二进制 ArrayBuffer（带本地磁盘缓存 + 独立低并发队列，绝不和贴图抢带宽）。
 */
const audioQueue = createQueue(2)
function loadAudioBuffer (url) {
  const local = getCachedPath(url)
  if (local && initFs()) {
    return new Promise((resolve, reject) => {
      fs.readFile({
        filePath: local,
        success: r => (r && r.data ? resolve(r.data) : reject(new Error('empty'))),
        fail: err => {
          removeCached(url)
          reject(err)
        }
      })
    }).catch(() => loadAudioBufferFromNet(url))
  }
  return loadAudioBufferFromNet(url)
}

function loadAudioBufferFromNet (url) {
  return audioQueue(3, () => new Promise((resolve, reject) => {
    if (wx.downloadFile && initFs()) {
      wx.downloadFile({
        url,
        timeout: 15000,
        success: res => {
          if (res && res.statusCode === 200 && res.tempFilePath) {
            saveToCachePromised(url, res.tempFilePath).then(saved => {
              const targetPath = saved || res.tempFilePath
              fs.readFile({
                filePath: targetPath,
                success: r => (r && r.data ? resolve(r.data) : reject(new Error('empty'))),
                fail: reject
              })
            })
          } else {
            reject(new Error('http_' + (res && res.statusCode)))
          }
        },
        fail: reject
      })
      return
    }
    wx.request({
      url,
      responseType: 'arraybuffer',
      timeout: 15000,
      success: r => (r.statusCode === 200 && r.data ? resolve(r.data) : reject(new Error('http_' + r.statusCode))),
      fail: reject
    })
  }))
}

let warmed = false

/**
 * 洞府静置时后台低优先级预热核心清单与本尊外观/山门底图到本地磁盘缓存，
 * 让玩家随后点进「山门」或「秘境」即使首次进入也能直接命中本地缓存秒开。
 */
function warmCommonAssets (baseUrl, look) {
  if (warmed || !baseUrl) return
  warmed = true
  Promise.all([
    loadJsonCached(baseUrl, '/xiu/char/meta.json', d => !!d.bodies),
    loadJsonCached(baseUrl, '/xiu/map/shanmen.json', d => !!d.walk),
    loadJsonCached(baseUrl, '/xiu/fx/fx.json', d => !!d.fx),
    loadJsonCached(baseUrl, '/xiu/mon/mon.json', d => !!d.mon)
  ]).then(list => {
    const meta = list[0]
    const sm = list[1]
    const fxm = list[2]
    const urls = []
    if (sm && sm.img) urls.push(baseUrl + sm.img + '?v=' + (sm.v || 1))
    if (fxm && fxm.fx) {
      ;['dash', 'hit', 'hit_big', 'poof'].forEach(k => {
        if (fxm.fx[k]) urls.push(baseUrl + '/xiu/fx/' + fxm.fx[k].src + '?v=' + fxm.v)
      })
    }
    if (meta && meta.bodies) {
      const lk = Object.assign({ body: 'm' }, look)
      const body = meta.bodies[lk.body]
      const ofKey = body && (body.outfits[String(lk.outfit || 0)] ? String(lk.outfit || 0) : '0')
      const outfit = body && body.outfits[ofKey]
      if (outfit) {
        let tint = lk.q && outfit.tints && outfit.tints[String(lk.q)]
        const hc = String(lk.hair || '').split('_')[1] || ''
        if (outfit.hairTints && hc && outfit.hairTints.indexOf(hc) >= 0) tint = (tint || ofKey) + '_' + hc
        const v = '?v=' + (meta.v || 1)
        ;['idle', 'run'].forEach(n => {
          const a = outfit.anims[n]
          if (!a) return
          const src = tint ? a.src.replace('/' + ofKey + '/', '/' + tint + '/') : a.src
          urls.push(baseUrl + '/xiu/char/' + src + v)
        })
        const same = k => k && meta.hair && meta.hair[k] && (meta.hair[k].body || 'm') === lk.body
        const hk = same(lk.hair) ? lk.hair : (meta.defaultHair && meta.defaultHair[lk.body])
        const hm = same(hk) && meta.hair[hk]
        if (hm) urls.push(baseUrl + '/xiu/char/' + hm.src + v)
        const wl = lk.weapon && meta.weapons && meta.weapons[lk.weapon.type]
        const wm = wl && (wl[String(lk.weapon.q || 0)] || wl['0'])
        if (wm) urls.push(baseUrl + '/xiu/char/' + wm.src + v)
      }
    }
    urls.forEach(u => { fetchFile(u, { priority: 3, retries: 1 }).catch(() => {}) })
  }).catch(() => {})
}

/**
 * 预缓存长音频（如 bgm_boss / bgm_boss2）到本地持久路径，避免打到第 5 层切歌时突然拉取 400KB 网络流抢占渲染。
 */
function ensureCachedMedia (url) {
  if (!url) return Promise.resolve('')
  const hit = getCachedPath(url)
  if (hit) return Promise.resolve(hit)
  return audioQueue(3, () => {
    const again = getCachedPath(url)
    if (again) return Promise.resolve(again)
    return new Promise(resolve => {
      if (!wx.downloadFile) return resolve('')
      wx.downloadFile({
        url,
        timeout: 20000,
        success: res => {
          if (res && res.statusCode === 200 && res.tempFilePath) {
            saveToCachePromised(url, res.tempFilePath).then(saved => resolve(saved || ''))
          } else resolve('')
        },
        fail: () => resolve('')
      })
    })
  })
}

module.exports = {
  createQueue,
  loadCanvasImage,
  loadJsonCached,
  loadAudioBuffer,
  getCachedPath,
  ensureCachedMedia,
  warmCommonAssets
}
