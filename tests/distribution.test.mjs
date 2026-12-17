import test from 'node:test'
import assert from 'node:assert/strict'
import { distributionOptions, verifyDistribution } from '../scripts/lib/distribution.mjs'

test('stable releases refuse keyless or ad hoc distribution; candidates stay separate', () => {
  assert.equal(distributionOptions('mac', { BUILD_GIT_TAG:'v2.0.0-rc.1' }).stable, false)
  const env = { BUILD_GIT_TAG:'v2.0.0' }
  assert.throws(() => distributionOptions('win', env), /public key/)
  env.STUDIO_LICENSE_PUBLIC_KEY = 'fixture'
  assert.throws(() => distributionOptions('mac', { ...env, STUDIO_MAC_IDENTITY:'-' }), /Developer ID/)
  const args = distributionOptions('mac', { ...env, STUDIO_MAC_IDENTITY:'Example' }).args
  assert.ok(args.includes('--config.mac.notarize=true'))
  const commands = []
  const run = (cmd,args,opts) => commands.push([cmd, args, opts?.env.STUDIO_SIGNATURE_TARGET])
  verifyDistribution('output', { application:'Example.app',files:[] }, 'mac', run)
  assert.deepEqual(commands.map(c=>c[0]), ['/usr/bin/codesign','/usr/bin/xcrun','/usr/sbin/spctl'])
  verifyDistribution('output', { application:'app.exe',files:[{path:'setup.exe'}] }, 'win', run)
  assert.ok(commands[3][2].endsWith('app.exe'))
  assert.ok(commands[4][2].endsWith('setup.exe'))
  assert.throws(() => verifyDistribution('output', { application:'app.exe',files:[] }, 'win', run))
})
