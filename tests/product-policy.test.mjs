import test from 'node:test'
import assert from 'node:assert/strict'
import { productPolicy, allowAdminRoute, checkGeneration } from '../desktop/lib/product-policy.mjs'

test('local product does not confer any platform privileges, including unknown and expired licenses', () => {
  for (const [status, edition, label] of [['community', '', 'Local Free'],['invalid','enterprise','Local Free'],['expired','pro','Local Free'],['active','unknown','Local Free'],['active','pro','Local Pro'],['active','enterprise','Enterprise']]) {
    const policy = productPolicy({ mode: 'desktop', license: { status, edition } })
    assert.equal(policy.edition, label)
    assert.equal(policy.brand, label === 'Enterprise')
    assert.equal(policy.native, label !== 'Local Free')
    for (const route of ['cockpit','build-script','settings','tenants','users','upgrade']) assert.equal(allowAdminRoute(policy, `/api/admin/${route}`), false)
    assert.equal(allowAdminRoute(policy, '/api/admin/service'), true)
    checkGeneration(policy, { n: 1 }, '/api/jobs', 'images')
    for (const run of [() => checkGeneration(policy, { n: 2 }, '/api/jobs'), () => checkGeneration(policy, {}, '/api/images/compare'), () => checkGeneration(policy, {}, '/api/images/generate', 'native')]) {
      if (label === 'Local Free') assert.throws(run, { status: 403 })
      else run()
    }
  }
})

test('enterprise features require an active member, a compatible workspace and service period; ops is separate', () => {
  const policy = (planTier, memberRole, status = 'active', user = {}, managementHost = true) => productPolicy({ mode: 'saas', managementHost,
    auth: { user, activeWorkspace: { id:'test', status:'active', planTier, memberRole, whiteLabelEnabled: true } }, period: { status } })
  for (const tier of ['seed','team','pro','unknown']) {
    const plan = policy(tier,'owner')
    assert.equal(plan.brand, false)
    assert.equal(plan.sso, false)
    assert.equal(plan.platform, false)
  }
  for (const role of ['admin','owner','creator','viewer']) {
    const plan = policy('enterprise', role, 'grace')
    assert.equal(plan.brand, ['admin','owner'].includes(role))
    assert.equal(plan.service, false)
    assert.equal(policy('enterprise', role, 'read_only').brand, false)
    assert.equal(policy('enterprise', role, 'read_only').compare, false)
  }
  const founder = { isPlatformSuperadmin:true }
  assert.equal(policy('enterprise','viewer','active',founder).brand, false)
  assert.equal(policy('enterprise','owner','active',founder,false).platform, false)
  const privateOwner = productPolicy({ mode:'web', auth:{ user:{ role:'owner', ...founder } } })
  assert.equal(privateOwner.platform, false)
  assert.equal(privateOwner.service, true)
  assert.equal(privateOwner.brand, true)
  assert.equal(allowAdminRoute(privateOwner, '/api/admin/build-script'), false)
})
