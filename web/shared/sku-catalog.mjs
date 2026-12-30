import { categories, skuProblem } from './commerce.mjs'

export const catalogStates = { active: '在用', paused: '停售', archived: '已归档' }
export const catalogKey = (sku) => sku.trim().normalize().toLowerCase()
export const importLimit = 5000
export const catalogHeader = 'SKU,商品名,类目,颜色,卖点'

export function productFields(row) {
  const clean = (key, max) => {
    const value = row?.[key] ?? ''
    if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value))
      throw Error(`商品字段 ${key} 格式错误或超过 ${max} 字`)
    return value.trim()
  }
  const sku = clean('sku', 60)
  const problem = skuProblem([], { sku })
  if (problem) throw Error(problem)
  const kind = clean('category', 16) || 'goods'
  const category = Object.keys(categories).find((key) => key === kind || categories[key] === kind)
  if (!category) throw Error('类目请填家居日用、鞋靴或服装')
  return { sku, name: clean('name', 80), category, color: clean('color', 40), feature: clean('feature', 48) }
}

export function importRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > importLimit)
    throw Error(`每批请导入 1–${importLimit} 款商品`)
  const seen = new Set()
  return rows.map((item, i) => {
    try {
      const row = productFields(item)
      const key = catalogKey(row.sku)
      if (seen.has(key)) throw Error(`重复 SKU：${row.sku}`)
      seen.add(key)
      return row
    } catch (e) {
      throw Error(`第 ${i + 1} 款：${e.message}`)
    }
  })
}

// Single-line fields. Support quoted commas and doubled quotes, but no silent column shifts.
export function parseProducts(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  if (lines.shift()?.trim() !== catalogHeader) throw Error(`首行应为：${catalogHeader}`)
  if (lines.length > importLimit) throw Error(`每个文件最多 ${importLimit} 款，请拆分导入`)
  return importRows(
    lines
      .filter((line) => line.trim())
      .map((line, i) => {
        const fields = []
        const token = /(?:"((?:[^"\r\n]|"")*)"|([^",\r\n]*)),/y
        const csv = line + ','
        while (token.lastIndex < csv.length) {
          const field = token.exec(csv)
          if (!field || fields.length === 5) throw Error(`第 ${i + 2} 行引号或列数有误`)
          fields.push(field[1]?.replaceAll('""', '"') ?? field[2])
        }
        if (fields.length !== 5) throw Error(`第 ${i + 2} 行应有 5 列`)
        const [sku, name, category, color, feature] = fields
        return { sku, name, category, color, feature }
      }),
  )
}
