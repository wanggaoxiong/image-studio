// Local, synthetic SQLite regression. No requests, images, user configuration or production database.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createAuthRbacController } from '../desktop/lib/auth-rbac.mjs'
const dir = mkdtempSync(join(tmpdir(), 'studio-qa-scale-'))
const db = createStudioDatabases(dir)
const seq = (n) => `WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<${n})`
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
function check(name, fn) {
  const start = performance.now()
  const res = fn()
  console.log(name, (performance.now() - start).toFixed(1), 'ms')
  return res
}
try {
  db.coreDb.exec(`
    ${seq(5000)} INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at)
    SELECT 'id'||i,'person-'||i,'creator'||i,'','creator',${now},${now} FROM seq;
    ${seq(5000)} INSERT INTO workspaces (id,slug,name,kind,created_by,created_at,updated_at)
    SELECT 'space-'||i,'account-'||i,'account '||i,'personal','id'||i,${now},${now} FROM seq;
    ${seq(100000)} INSERT INTO usage_ledger (id,idempotency_key,trace_id,user_id,workspace_id,billing_source,status,provider,model,workflow,settled_usd_micros,created_at)
    SELECT 'l'||i,'k'||i,'tr'||i,'id'||(1+i%5000),'space-'||(1+i%5000),'platform','settled','fixture','mock','test',12345,${now} FROM seq;`)
  db.telemetryDb
    .exec(`${seq(100000)} INSERT INTO telemetry_request_traces(trace_id,workspace_id,prompt_excerpt,status_category,created_at)
    SELECT 'trace-'||i,'space-'||(i%5000+1),'单元测试摘要'||i,CASE WHEN i%2=0 THEN 'ok' ELSE 'upstream_error' END,strftime('%Y-%m-%dT%H:%M:%fZ','now','-'||(i/60)||' seconds') FROM seq;`)
  const cp = check('full summary', () => db.getFounderBusinessCockpit({ limit: 20 }))
  assert.equal(cp.ledgerSummary.totalCustomers, 5000)
  assert.equal(cp.ledgerSummary.totalConsumedMicros, 1234500000)
  assert.equal(cp.customers.length, 20)
  const members = createAuthRbacController(db)
  assert.equal(check('directory last page', () => members.listUsers({ paged: true, offset: 4980 })).length, 20)
  const customers = check('customer last page', () => db.queryBusinessCustomers({ offset: 4980 }))
  assert.equal(customers.customers.length, 20)
  assert.equal(customers.more, false)
  const found = check('customer search', () => db.queryBusinessCustomers({ search: 'person-4999' }))
  assert.equal(found.customers[0].settledCalls, 20)
  const first = check('trace first page', () => db.queryRequestTraces({ days: 7, limit: 30 }))
  assert.equal(first.stats24h.totalTraces, 100000)
  const second = check('trace second page', () =>
    db.queryRequestTraces({ days: 7, limit: 30, includeStats: false, ...first.next }),
  )
  assert.equal(new Set([...first.items, ...second.items].map((i) => i.traceId)).size, 60)
  const matches = check('trace text search', () =>
    db.queryRequestTraces({ search: '摘要99999', days: 7, limit: 30, includeStats: false }),
  )
  assert.equal(matches.items[0].traceId, 'trace-99999')
  console.log(
    'PASS: 5,000 synthetic users & workspaces; 100,000 ledger rows; 100,000 request traces; one local SQLite run, not concurrent load or a SKU benchmark.',
  )
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
