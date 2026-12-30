// Real SQLite indexes in a disposable directory. Never connect to a studio database.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { listProducts, catalogRead } from '../desktop/lib/sku-catalog.mjs'
const count = Number(process.argv[2] || 100000)
if (!Number.isSafeInteger(count) || count < 1000 || count > 10000000) throw Error('指定 1000 至 10000000 条')
const root = mkdtempSync(join(tmpdir(), 'sku-benchmark-'))
const store = createStudioDatabases(root)
const db = store.coreDb
try {
  const ws = 'catalog-test'
  const insert = db.prepare("INSERT INTO workspaces (id,slug,name,created_at,updated_at) VALUES(?,?,?,'','')")
  insert.run(ws, ws, ws)
  insert.run('other', 'other', 'other')
  const start = performance.now()
  const seed = db.prepare(`WITH RECURSIVE seq(i) AS (SELECT ? UNION ALL SELECT i+1 FROM seq WHERE i<?)
    INSERT INTO product_catalog(workspace_id,sku_key,sku,name,category,color,feature,state,updated_at)
    SELECT ?,printf('sku-%08d',i),printf('SKU-%08d',i),'跑鞋','shoes','黑','轻量',CASE WHEN i%5=0 THEN 'paused' ELSE 'active' END,0 FROM seq`)
  for (let i = 1; i <= count; i += 10000) {
    const fs = statfsSync(root)
    if (fs.bavail * fs.bsize < 3 * 1024 ** 3) throw Error('保留至少 3 GiB 空间，停止测试')
    seed.run(i, Math.min(i + 9999, count), ws)
  }
  seed.run(1, 1, 'other')
  const built = performance.now()
  const code = (i) => 'sku-' + String(i).padStart(8, '0')
  const a = listProducts(db, ws, { prefix: 'sku-', state: 'active' })
  const b = listProducts(db, ws, { prefix: 'sku-', state: 'active', after: a.next })
  assert.equal(new Set([...a.rows, ...b.rows].map((p) => p.id)).size, 40)
  assert.equal(listProducts(db, 'other', {}).rows.length, 1)
  // 50 independent loopback readers with one synchronous SQLite connection, as in the app.
  // Excludes the auth gateway, artwork and UI. Use scattered keys rather than one hot page.
  const server = createServer((req, res) => {
    const n = Number(req.url.slice(1))
    if (!Number.isInteger(n) || n < 0 || n >= 1000) {
      res.writeHead(400)
      res.end()
      return
    }
    const sku = code(1 + ((n * 79013) % (count - 100)))
    const body = catalogRead(db, ws, n % 2 ? { prefix: 'sku-', state: 'active', after: sku } : { prefix: sku }, false)
    res.end(JSON.stringify(body.rows.map((row) => row.cursor)))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const latencies = [[], []]
  try {
    await Promise.all(
      Array.from({ length: 50 }, async (_, id) => {
        for (let i = 0; i < 20; i++) {
          const n = i * 50 + id,
            t = performance.now()
          const result = await (await fetch(`http://127.0.0.1:${server.address().port}/${n}`)).json()
          latencies[n % 2].push(performance.now() - t)
          assert.equal(result.length, n % 2 ? 20 : 1)
          const sku = code(1 + ((n * 79013) % (count - 100)))
          assert.ok(n % 2 ? result.every((v) => v > sku) : result[0] === sku)
        }
      }),
    )
  } finally {
    server.close()
  }
  const stats = latencies.map((times) => {
    times.sort((a, b) => a - b)
    return { p95ms: +times[474].toFixed(2), p99ms: +times[494].toFixed(2) }
  })
  console.log({
    scope:
      'Synthetic SQLite metadata + indexes. 50 loopback readers/1000 requests; no app auth, event history, writes, images or UI.',
    count,
    buildSeconds: +((built - start) / 1000).toFixed(2),
    lookup: stats[0],
    deepPage: stats[1],
    dbMiB: Math.round(
      (db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size) / 1024 ** 2,
    ),
  })
} finally {
  store.close()
  rmSync(root, { recursive: true, force: true })
}
