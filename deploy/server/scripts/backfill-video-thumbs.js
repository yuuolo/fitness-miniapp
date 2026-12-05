#!/usr/bin/env node
// 给历史挑战视频补生成封面（升级视频封面功能后跑一次）
//
// 用法：
//   docker compose exec server node scripts/backfill-video-thumbs.js [--dry]
//   docker compose -f docker-compose.staging.yml exec server-staging node scripts/backfill-video-thumbs.js --dry
//
// 逻辑：
// - 只处理 video_thumb 为空串/NULL 的视频
// - 从 video_url 里解析出 media id，读回原视频字节，ffmpeg 抽一帧
// - 封面存进同一个 storage，然后回写 video_thumb
// - 抽帧失败的单条跳过并打印，不影响其它记录；可重复运行（已有的会跳过）
//
// 安全：只读 media 表 + 改 challenge_videos.video_thumb，不动任何其它数据。
const fs = require('fs')
const { query, pool } = require('../lib/db')
const storage = require('../lib/storage')
const video = require('../lib/video')

const DRY = process.argv.includes('--dry')
const dbUrl = process.env.DATABASE_URL || ''
const dbName = (dbUrl.match(/\/([^/?]+)(\?|$)/) || [])[1] || ''
if (['gym', 'postgres', ''].includes(dbName) && !process.argv.includes('--force')) {
  console.error('拒绝在库 "' + (dbName || '(未指定)') + '" 上执行。')
  console.error('这是数据修复脚本，默认只允许非生产库；确要对生产库补封面，显式加 --force。')
  process.exit(1)
}

function mediaIdOf(url) {
  const m = String(url || '').match(/\/api\/media\/([0-9a-f]{32})(?:\?|$)/)
  return m ? m[1] : ''
}

async function main() {
  const { rows } = await query(
    `select id, video_url from challenge_videos
     where video_thumb is null or video_thumb = ''`
  )
  const list = rows.filter(r => mediaIdOf(r.video_url))
  console.log('待补封面视频:', list.length, '条', DRY ? '(dry-run，不写入)' : '')

  let ok = 0
  let fail = 0
  for (const row of list) {
    const id = mediaIdOf(row.video_url)
    const tmp = video.tmpFile('mp4')
    try {
      const media = await query('select bytes from media where id = $1', [id])
      if (!media.rows.length) throw new Error('media 记录不存在: ' + id)
      await fs.promises.writeFile(tmp, media.rows[0].bytes)
      const thumb = await video.thumbnail(tmp)
      if (!thumb) throw new Error('ffmpeg 抽帧无结果')
      if (DRY) {
        console.log('  [dry]', row.id, '→ 可生成', thumb.length, '字节封面')
        ok++
        continue
      }
      const saved = await storage.put(thumb, { ext: 'jpg', mime: 'image/jpeg' })
      await query('update challenge_videos set video_thumb = $1 where id = $2', [saved.url, row.id])
      console.log('  ✓', row.id, '→', saved.url)
      ok++
    } catch (e) {
      fail++
      console.log('  ✗', row.id, '失败:', e.message)
    } finally {
      await fs.promises.rm(tmp, { force: true }).catch(() => {})
    }
  }

  console.log('完成: 成功', ok, '失败', fail)
  await pool.end()
  process.exit(fail ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
