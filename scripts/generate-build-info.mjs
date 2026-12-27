import fs from 'node:fs'
import { createPublicKey } from 'node:crypto'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DEFAULT_REPOSITORY = 'wanggaoxiong/image-studio'

function gitOutput(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  if (result.error || result.status !== 0) return ''
  return String(result.stdout || '').trim()
}

function inferChannel(gitTag, explicitChannel) {
  if (explicitChannel) return String(explicitChannel).trim()
  if (/^v\d+\.\d+\.\d+-/.test(gitTag)) return 'prerelease'
  if (/^v\d+\.\d+\.\d+$/.test(gitTag)) return 'release'
  return 'dev'
}

export function collectBuildInfo(root, options = {}) {
  const env = options.env || process.env
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const hasGit = options.useGit !== false && fs.existsSync(path.join(root, '.git'))

  const rawTag = String(
    options.gitTag ??
    env.BUILD_GIT_TAG ??
    (env.GITHUB_REF_TYPE === 'tag' ? env.GITHUB_REF_NAME : '') ??
    (hasGit ? gitOutput(root, ['describe', '--tags', '--exact-match']) : ''),
  ).trim()

  const rawCommit = String(
    options.gitCommitSha ??
    env.BUILD_GIT_COMMIT_SHA ??
    env.GITHUB_SHA ??
    (hasGit ? gitOutput(root, ['rev-parse', 'HEAD']) : ''),
  ).trim()

  const gitCommitSha = /^[a-f0-9]{7,64}$/i.test(rawCommit) ? rawCommit : ''
  const gitShortSha = gitCommitSha ? gitCommitSha.slice(0, 7) : ''

  const rawBranch = String(
    options.branch ??
    env.BUILD_GIT_BRANCH ??
    (env.GITHUB_REF_TYPE === 'branch' ? env.GITHUB_REF_NAME : undefined) ??
    (hasGit ? gitOutput(root, ['rev-parse', '--abbrev-ref', 'HEAD']) : ''),
  ).trim()
  const branch = rawBranch && rawBranch !== 'HEAD' ? rawBranch : ''

  const buildTime = String(options.buildTime || env.BUILD_TIME || new Date().toISOString()).trim()
  const activationOrigin = env.STUDIO_ACTIVATION_ORIGIN?.trim()
  if (activationOrigin) {
    const url = new URL(activationOrigin)
    if (url.protocol !== 'https:' || url.origin !== activationOrigin) throw Error('激活地址须为 HTTPS 源，不含路径、凭据或查询参数')
  }
  const verificationKey = env.STUDIO_LICENSE_PUBLIC_KEY?.trim()
  let licensePublicKey
  if (verificationKey) {
    if (!verificationKey.startsWith('-----BEGIN PUBLIC KEY-----')) throw new Error('Expected an Ed25519 public key')
    const key = createPublicKey(verificationKey)
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Invalid license public key type')
    licensePublicKey = key.export({ type: 'spki', format: 'pem' })
  }
  const channel = inferChannel(rawTag, options.channel || env.BUILD_CHANNEL || (pkg.version?.includes('-') ? 'prerelease' : ''))
  const preview = env.STUDIO_LICENSE_PREVIEW === '1'
  if (preview && (!licensePublicKey || channel !== 'prerelease' || !pkg.version.includes('-') ||
    env.STUDIO_DISTRIBUTION === 'stable' || /^v\d+\.\d+\.\d+$/.test(rawTag))) {
    throw new Error('授权验收包必须使用独立公钥和预发布版本，不能用于正式发行。')
  }

  return {
    ...(activationOrigin ? { activationOrigin } : {}),
    ...(preview ? { licensePreview: true } : {}),
    ...(licensePublicKey ? { licensePublicKey } : {}),
    name: pkg.name || 'image-studio',
    productName: pkg.build?.productName || 'Image Studio',
    version: pkg.version || '0.0.0',
    gitTag: rawTag,
    gitCommitSha,
    gitShortSha,
    branch,
    buildTime,
    channel,
    repository: options.repository || env.BUILD_REPOSITORY || DEFAULT_REPOSITORY,
  }
}

export function writeBuildInfo(root, options = {}) {
  const info = collectBuildInfo(root, options)
  const target = path.resolve(root, options.output || 'build-info.json')
  fs.writeFileSync(target, `${JSON.stringify(info, null, 2)}\n`, 'utf8')
  return { path: target, info }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const { path: outputPath, info } = writeBuildInfo(root)
  console.log(`[build-info] Wrote ${path.relative(root, outputPath)} (${info.name}@${info.version} ${info.gitShortSha || 'no-git'} ${info.channel})`)
}
