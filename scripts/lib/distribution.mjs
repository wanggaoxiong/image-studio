import path from 'node:path'
import { run } from './tooling.mjs'

// Local candidates may be ad hoc. A stable tag must never silently fall back to an unsigned package.
export function distributionOptions(platform, env = process.env) {
  const stable = /^v\d+\.\d+\.\d+$/.test(env.BUILD_GIT_TAG || '') || env.STUDIO_DISTRIBUTION === 'stable'
  if (env.STUDIO_LICENSE_PREVIEW === '1') {
    if (stable || !env.STUDIO_LICENSE_PUBLIC_KEY?.trim()) throw new Error('Preview requires a test key and a non-stable build')
    return { stable, productName: 'Image Studio Preview', args: ['--config.appId=com.wanggaoxiong.imagestudio.preview', '--config.productName=Image Studio Preview'] }
  }
  if (!stable) return { stable, args: [] }
  if (!env.STUDIO_LICENSE_PUBLIC_KEY?.trim()) throw new Error('Stable distribution requires an issuer public key')
  const args = ['--config.forceCodeSigning=true']
  if (platform === 'mac') {
    const identity = env.STUDIO_MAC_IDENTITY?.trim()
    if (!identity || identity === '-') throw new Error('Stable distribution requires a Developer ID signing identity')
    args.push(`--config.mac.identity=${identity}`, '--config.mac.hardenedRuntime=true', '--config.mac.notarize=true')
  }
  return { stable, args }
}

export function verifyDistribution(output, artifacts, platform, execute = run) {
  const application = path.join(output, artifacts.application)
  if (platform === 'mac') {
    execute('/usr/bin/codesign', ['--verify','--deep','--strict',application])
    execute('/usr/bin/xcrun', ['stapler','validate',application])
    execute('/usr/sbin/spctl', ['--assess','--type','execute',application])
  } else {
    const installers = artifacts.files.filter(item => item.path.endsWith('.exe'))
    if (!installers.length) throw new Error('Stable Windows distribution requires an installer')
    for (const target of [application, ...installers.map(item => path.join(output, item.path))]) {
      execute('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
        "if ((Get-AuthenticodeSignature -LiteralPath $env:STUDIO_SIGNATURE_TARGET).Status -ne 'Valid') { exit 1 }"],
      { env: { ...process.env, STUDIO_SIGNATURE_TARGET: target } })
    }
  }
}
