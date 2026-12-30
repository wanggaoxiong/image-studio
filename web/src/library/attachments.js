import { apiFetch } from '../api.js'
import { saveBlob } from '../imageDelivery.js'
async function localFile(projectId, key, blob) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('studio-project-files', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('files')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction('files', blob || !key ? 'readwrite' : 'readonly'),
        store = tx.objectStore('files')
      const op = !key
        ? store.delete(IDBKeyRange.bound([projectId], [projectId, []]))
        : blob
          ? store.put(blob, [projectId, key])
          : store.get([projectId, key])
      tx.oncomplete = () => {
        db.close()
        resolve(op.result)
      }
      tx.onabort = () => {
        db.close()
        reject(Error('本机文件保存失败，请检查浏览器可用空间'))
      }
    }
  })
}
export const purgeLocalFiles = (id) => localFile(id)
async function digest(blob) {
  if (!crypto.subtle) throw Error('请使用 HTTPS 或本机环境进行完整性校验')
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
function url(context, kind) {
  return `/api/project-files?project=${encodeURIComponent(context.projectId)}&kind=${kind}`
}
export async function keepFile(context, kind, blob) {
  if (!context.projectId || !blob.size || blob.size > (kind === 'package' ? 64 : 20) * 1024 ** 2)
    throw Error('留存限制为 ZIP 64 MB / 原图 20 MB，请分批或关闭留存')
  const hash = await digest(blob)
  if (context.remote) {
    const res = await apiFetch(url(context, kind), { method: 'POST', body: blob })
    const result = await res.json()
    if (!res.ok) throw Error(result.error || '未能留存文件')
    if (result.hash !== hash || result.bytes !== blob.size) throw Error('留存文件校验不匹配')
    return result
  }
  if (context.desktop)
    return window.desktopBridge.projects.file(context.projectId, kind, hash, new Uint8Array(await blob.arrayBuffer()))
  await localFile(context.projectId, kind + ':' + hash, blob)
  return { hash, bytes: blob.size, storage: 'browser' }
}
export async function downloadFile(context, kind, ref, name) {
  let blob
  if (ref.storage === 'project' && context.remote) {
    const res = await apiFetch(url(context, kind) + '&hash=' + ref.hash)
    if (!res.ok) throw Error('原文件不可用或没有访问权限，请核对备份')
    blob = await res.blob()
  } else if (ref.storage === 'desktop' && context.desktop && !context.remote)
    blob = new Blob([await window.desktopBridge.projects.file(context.projectId, kind, ref.hash)])
  else if (ref.storage === 'browser' && !context.remote)
    blob = await localFile(context.projectId, kind + ':' + ref.hash)
  if (!blob || blob.size !== ref.bytes || (await digest(blob)) !== ref.hash)
    throw Error('原文件缺失或校验不一致，请从原设备或备份中找回')
  // Never execute a user-supplied suffix when another project member downloads an original.
  const stem =
    String(name || kind)
      .replace(/\.[^.]+$/, '')
      .replace(/[^\p{L}\p{N}_. -]/gu, '_')
      .slice(0, 150) || kind
  const signature = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  const extension = kind === 'package' ? 'zip' : signature[0] === 0x89 ? 'png' : signature[0] === 0xff ? 'jpg' : 'webp'
  saveBlob(blob, `${stem}.${extension}`)
}
