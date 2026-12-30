// A local colour/layout comparison, not identity verification or a model request.
const edge = 12
export function distance(a, b) {
  if (!a?.length || a.length !== b?.length) throw Error('无法比较图片')
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
  return sum / a.length
}
async function vector(src) {
  if (!/^data:image\/(png|webp|jpeg|gif);base64,/i.test(src)) throw Error('请使用已保存的本地图片')
  const image = new Image()
  image.src = src
  await image.decode()
  const c = document.createElement('canvas')
  c.width = c.height = edge
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, edge, edge)
  g.imageSmoothingQuality = 'high'
  g.drawImage(image, 0, 0, edge, edge)
  return g.getImageData(0, 0, edge, edge).data
}
export async function similar(item, rows, cache, signal, report) {
  async function read(r) {
    const entry = cache.get(r.id)
    if (entry?.src === r.src) return entry.feature
    const feature = await vector(r.src)
    cache.set(r.id, { src: r.src, feature })
    return feature
  }
  const ref = await read(item),
    scores = []
  let skipped = 0
  for (const [index, row] of rows.entries()) {
    if (signal.aborted) throw Error('已停止查找')
    if (row.id === item.id || row.state === 'trash') continue
    try {
      scores.push({ id: row.id, score: distance(ref, await read(row)) })
    } catch {
      skipped++
    }
    if (index % 12 === 0) {
      report(`本地比对 ${index + 1}/${rows.length}`)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  return {
    ids: scores
      .sort((a, b) => a.score - b.score)
      .slice(0, 24)
      .map((r) => r.id),
    skipped,
  }
}
