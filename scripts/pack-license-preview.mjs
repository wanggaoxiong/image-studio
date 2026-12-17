// Build one isolated QA identity. The transient test signer never enters the child process or any file.
import fs from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import { main as runProjectTools } from './project-tools.mjs'
import path from 'node:path'
import { issueLicense } from './issue-license.mjs'
if (process.env.STUDIO_DISTRIBUTION === 'stable' || process.env.STUDIO_LICENSE_PUBLIC_KEY || process.env.BUILD_GIT_TAG || process.env.GITHUB_REF_TYPE === 'tag') {
  throw Error('请在没有正式签发配置或发布标签的本地验收环境中构建')
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pem = publicKey.export({type:'spki',format:'pem'})
process.env.STUDIO_LICENSE_PREVIEW='1'
process.env.STUDIO_LICENSE_PUBLIC_KEY=pem
const output = runProjectTools(['pack','--targets','dir','--skip-install'])
const folder = path.join(output,'preview-licenses')
fs.mkdirSync(folder)
const now=Date.now()
for (const [file, edition, days] of [['pro','pro',14],['renew','pro',28],['enterprise','enterprise',28]]) {
  const envelope = issueLicense({subject:'Image Studio Preview',orderId:`preview-${file}-${now}`,edition,
    expiresAt:new Date(now+days*86400000).toISOString()},privateKey,pem,now)
  fs.writeFileSync(path.join(folder,file+'.json'),JSON.stringify(envelope,null,2),{flag:'wx'})
}
console.log('测试授权仅适用于本次构建：',folder)
