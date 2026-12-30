import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { transaction } from './license-orders.mjs'
import { subscription } from './entitlements.mjs'
const packed = new URL('../shared/sku-catalog.mjs', import.meta.url)
const { productFields, catalogStates, catalogKey, importRows } = await import(
  existsSync(packed) ? packed : '../../web/shared/sku-catalog.mjs'
)

export function installCatalog(db) {
  db.exec(`CREATE TABLE product_catalog (
    id INTEGER PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), sku_key TEXT NOT NULL,
    sku TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, color TEXT NOT NULL, feature TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','archived')),
    revision INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, UNIQUE(workspace_id,sku_key));
    CREATE INDEX catalog_state ON product_catalog(workspace_id,state,sku_key);
    CREATE TABLE catalog_events (
      product INTEGER NOT NULL REFERENCES product_catalog(id), revision INTEGER NOT NULL, actor TEXT NOT NULL,
      at INTEGER NOT NULL, change TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(product,revision)) WITHOUT ROWID;
    CREATE TABLE catalog_imports (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id), id TEXT NOT NULL, actor TEXT NOT NULL,
      digest TEXT NOT NULL, state TEXT NOT NULL, total INTEGER NOT NULL, processed INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(workspace_id,id));
    CREATE INDEX catalog_jobs ON catalog_imports(workspace_id,(state IN ('queued','paused')) DESC,updated_at DESC);
    CREATE INDEX catalog_queue ON catalog_imports(state,updated_at);
    CREATE TABLE catalog_parts (workspace_id TEXT NOT NULL, job TEXT NOT NULL, start INTEGER NOT NULL,
      payload TEXT NOT NULL, PRIMARY KEY(workspace_id,job,start),
      FOREIGN KEY(workspace_id,job) REFERENCES catalog_imports(workspace_id,id) ON DELETE CASCADE) WITHOUT ROWID;`)
}
const chunk = 100
const fields = 'id,sku,name,category,color,feature,state,revision,updated_at AS updatedAt'
function fail(message, status = 400) {
  throw Object.assign(Error(message), { status })
}
function clean(fn, value) {
  try {
    return fn(value)
  } catch (e) {
    fail(e.message)
  }
}
function lookup(db, ws, id) {
  if (!Number.isSafeInteger(id)) fail('商品编号无效')
  const row = db.prepare(`SELECT ${fields} FROM product_catalog WHERE workspace_id=? AND id=?`).get(ws, id)
  if (!row) fail('商品不存在', 404)
  return row
}
function writer(db, ws, actor) {
  const insert =
    db.prepare(`INSERT INTO product_catalog(workspace_id,sku_key,sku,name,category,color,feature,updated_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,sku_key) DO NOTHING`)
  const event = db.prepare('INSERT INTO catalog_events VALUES(?,?,?,?,?,?)')
  function record(row, action) {
    event.run(row.id, row.revision, actor, row.updatedAt, action, JSON.stringify(row))
  }
  return {
    record,
    add(row, action) {
      const now = Date.now()
      const r = insert.run(ws, catalogKey(row.sku), row.sku, row.name, row.category, row.color, row.feature, now)
      if (!r.changes) return false
      record({ ...row, id: r.lastInsertRowid, state: 'active', revision: 1, updatedAt: now }, action)
      return true
    },
  }
}
export function listProducts(db, ws, { prefix = '', after = '', state = '' } = {}) {
  if (
    !ws ||
    typeof prefix !== 'string' ||
    typeof after !== 'string' ||
    prefix.length > 80 ||
    after.length > 180 ||
    (state !== '' && !Object.hasOwn(catalogStates, state))
  )
    fail('查询条件不正确')
  const key = catalogKey(prefix)
  const next = after && after.startsWith(key)
  const rows = db
    .prepare(
      `SELECT ${fields},sku_key AS cursor FROM product_catalog
    WHERE workspace_id=? ${state ? 'AND state=?' : ''} AND sku_key${next ? '>' : '>='}? AND sku_key<?
    ORDER BY sku_key LIMIT 21`,
    )
    .all(ws, ...(state ? [state] : []), next ? after : key, key + '\u{10ffff}')
  return { rows: rows.slice(0, 20), next: rows.length > 20 ? rows[19].cursor : null }
}
function recentJobs(db, ws) {
  return db
    .prepare(
      `SELECT id,state,total,processed,created,reason,updated_at AS updatedAt FROM catalog_imports WHERE workspace_id=?
    ORDER BY state IN ('queued','paused') DESC, updated_at DESC LIMIT 12`,
    )
    .all(ws)
}
export function catalogRead(db, ws, query, manager) {
  if (!ws) fail('请选择空间', 403)
  if (query.product) {
    const current = lookup(db, ws, Number(query.product))
    const events = db
      .prepare(
        'SELECT revision,at,actor,change,snapshot FROM catalog_events WHERE product=? ORDER BY revision DESC LIMIT 30',
      )
      .all(current.id)
    return { current, events: events.map((e) => ({ ...e, snapshot: JSON.parse(e.snapshot) })) }
  }
  return { ...listProducts(db, ws, query), jobs: recentJobs(db, ws), manager }
}
function preview(db, ws, rows) {
  const find = db.prepare('SELECT 1 FROM product_catalog WHERE workspace_id=? AND sku_key=?')
  const existing = rows.filter((row) => find.get(ws, catalogKey(row.sku))).map((r) => r.sku)
  return { total: rows.length, existing, add: rows.length - existing.length }
}
export function assertProductCurrent(db, ws, ref) {
  if (!ws || ref?.workspaceId !== ws) fail('商品库所属空间已改变', 409)
  const row = lookup(db, ws, ref.id)
  if (row.state !== 'active') fail(`${row.sku} 已停售或归档，不能继续生产或交付`, 409)
  if (row.revision !== ref.revision || row.sku !== ref.sku) fail(`${row.sku} 的商品资料已变更，请在商品库重新同步`, 409)
}
export function catalogCommand(db, { workspaceId: ws, userId, manager }, input) {
  if (!ws || !userId || !input || input.workspaceId !== ws) fail('空间已切换，请重新打开商品库', 409)
  const { action, id } = input
  if (action === 'check') {
    if (!Array.isArray(input.refs) || !input.refs.length || input.refs.length > 50) fail('请核对此次商品范围')
    for (const ref of input.refs) assertProductCurrent(db, ws, ref)
    return { ok: true }
  }
  if (action === 'match') {
    if (!Array.isArray(input.skus) || !input.skus.length || input.skus.length > 50) fail('每批最多匹配 50 款')
    const find = db.prepare(
      `SELECT ${fields} FROM product_catalog WHERE workspace_id=? AND sku_key=? AND state='active'`,
    )
    const rows = input.skus.map((sku) => {
      if (typeof sku !== 'string' || sku.length > 60) fail('SKU 无效')
      const item = find.get(ws, catalogKey(sku))
      if (!item) fail(`${sku} 未建档、已停售或已归档。本批未加入任务单。`, 409)
      return item
    })
    return { rows }
  }
  if (!manager) fail('仅空间管理员可维护商品库', 403)
  if (action === 'preview') return preview(db, ws, clean(importRows, input.rows))
  return transaction(db, () => {
    if (action === 'import') {
      if (typeof id !== 'string' || !/^[-\w]{8,80}$/.test(id)) fail('缺少导入批次号')
      const rows = clean(importRows, input.rows)
      const digest = createHash('sha256').update(JSON.stringify(rows)).digest('hex')
      const prior = db.prepare('SELECT digest FROM catalog_imports WHERE workspace_id=? AND id=?').get(ws, id)
      if (prior) {
        if (prior.digest !== digest) fail('导入批次内容已变更', 409)
        return { id, duplicate: true }
      }
      if (
        db
          .prepare("SELECT count(*) AS n FROM catalog_imports WHERE workspace_id=? AND state IN ('queued','paused')")
          .get(ws).n >= 5
      )
        fail('请先完成或取消已有的导入任务', 409)
      db.prepare(
        `INSERT INTO catalog_imports(workspace_id,id,actor,digest,state,total,updated_at) VALUES(?,?,?,?,'queued',?,?)`,
      ).run(ws, id, userId, digest, rows.length, Date.now())
      const part = db.prepare('INSERT INTO catalog_parts VALUES(?,?,?,?)')
      for (let i = 0; i < rows.length; i += chunk) part.run(ws, id, i, JSON.stringify(rows.slice(i, i + chunk)))
      return { id }
    }
    if (['pause', 'resume', 'cancel'].includes(action)) {
      if (typeof id !== 'string') fail('请选择导入任务')
      const state = { pause: 'paused', resume: 'queued', cancel: 'cancelled' }[action]
      const changed = db
        .prepare(
          `UPDATE catalog_imports SET state=?,updated_at=?,reason='',actor=? WHERE workspace_id=? AND id=? AND state IN ('queued','paused')`,
        )
        .run(state, Date.now(), userId, ws, id)
      if (!changed.changes) fail('任务已经结束或不存在', 409)
      if (action === 'cancel') db.prepare('DELETE FROM catalog_parts WHERE workspace_id=? AND job=?').run(ws, id)
      return { id, state }
    }
    if (!['create', 'edit', 'state'].includes(action)) fail('未知商品操作')
    const write = writer(db, ws, userId)
    if (action === 'create') {
      if (!write.add(clean(productFields, input.row), 'create')) fail('SKU 已存在，请编辑已有商品', 409)
      return { ok: true }
    }
    const targets =
      action === 'state' && input.targets !== undefined ? input.targets : [{ id, revision: input.revision }]
    if (
      !Array.isArray(targets) ||
      !targets.length ||
      targets.length > 20 ||
      new Set(targets.map((t) => t?.id)).size !== targets.length
    )
      fail('请选择本页 1–20 款不同的商品')
    let changed = 0
    for (const target of targets) {
      const old = lookup(db, ws, target?.id)
      if (old.revision !== target.revision) fail(`${old.sku} 已更新，本次修改已取消，请刷新后再试`, 409)
      const state = action === 'state' ? input.state : old.state
      if (typeof state !== 'string' || !Object.hasOwn(catalogStates, state)) fail('商品状态无效')
      const row = action === 'edit' ? clean(productFields, input.row) : old
      if (row.sku !== old.sku) fail('SKU 不可改名，请单独建档')
      if (state === old.state && ['name', 'category', 'color', 'feature'].every((k) => row[k] === old[k])) continue
      db.prepare(
        `UPDATE product_catalog SET name=?,category=?,color=?,feature=?,state=?,revision=revision+1,updated_at=? WHERE id=? AND workspace_id=?`,
      ).run(row.name, row.category, row.color, row.feature, state, Date.now(), old.id, ws)
      write.record(lookup(db, ws, old.id), action)
      changed++
    }
    return { changed }
  })
}

// At most one bounded transaction per turn. No in-memory cursor or lease to recover on restart.
export function runCatalogChunk(db) {
  const job = db.prepare("SELECT * FROM catalog_imports WHERE state='queued' ORDER BY updated_at LIMIT 1").get()
  if (!job) return false
  const { workspace_id: ws, id, actor } = job
  try {
    return transaction(db, () => {
      const live = db
        .prepare("SELECT processed FROM catalog_imports WHERE workspace_id=? AND id=? AND state='queued' AND actor=?")
        .get(ws, id, actor)
      if (!live || live.processed !== job.processed) return true
      const allowed = db
        .prepare(
          `SELECT 1 FROM workspace_members m JOIN users u ON u.id=m.user_id JOIN workspaces w ON w.id=m.workspace_id
        WHERE m.workspace_id=? AND m.user_id=? AND m.role IN ('owner','admin') AND m.status='active' AND w.status='active' AND u.status='active'`,
        )
        .get(ws, actor)
      if (!allowed || subscription(db, ws).status === 'read_only') fail('成员权限或订阅已变更，请管理员确认后继续', 403)
      const part = db
        .prepare('SELECT payload FROM catalog_parts WHERE workspace_id=? AND job=? AND start=?')
        .get(ws, id, job.processed)
      const rows = JSON.parse(part.payload)
      const write = writer(db, ws, actor)
      let added = 0
      for (const row of rows) if (write.add(row, 'import')) added++
      db.prepare('DELETE FROM catalog_parts WHERE workspace_id=? AND job=? AND start=?').run(ws, id, job.processed)
      db.prepare(
        `UPDATE catalog_imports SET processed=processed+?,created=created+?,updated_at=?,state=? WHERE workspace_id=? AND id=?`,
      ).run(rows.length, added, Date.now(), job.processed + rows.length === job.total ? 'done' : 'queued', ws, id)
      return true
    })
  } catch (e) {
    db.prepare(
      "UPDATE catalog_imports SET state='paused',reason=? WHERE workspace_id=? AND id=? AND state='queued'",
    ).run(e.status === 403 ? e.message : '写入中断，请检查存储后继续', ws, id)
    return true
  }
}
