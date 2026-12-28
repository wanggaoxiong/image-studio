// IDs pin the recipe used by a work order. Add new revisions rather than rewriting saved defaults.
export const plans = {
  'shoes-v1': {
    category: 'shoes',
    name: '鞋靴上新',
    brief: '外侧全貌 + 标识特写',
    kinds: ['main', 'detail', 'still', 'scene', 'wear'],
    sample: 'scene',
    style: '运动品牌商业摄影，冷灰中性调，保留外底和鞋面细节。实景采用自然晨光。',
    check: '核对鞋头弧度、侧标方向、中底小字和外底分色。字样不清请补拍，不猜型号。',
  },
  'shoes-core-v1': {
    category: 'shoes',
    name: '鞋靴精简上架',
    brief: '单鞋侧面全貌 + 可选上脚参考。白底、静物、模特上脚各一张',
    kinds: ['main', 'still', 'wear'],
    sample: 'still',
    style: '运动目录摄影，忠实配色，清晨自然侧光，突出鞋型与材质。静物和上脚采用不同景别。',
    check: '白底看鞋型，静物看质感，上脚看穿着比例。',
  },
  'apparel-v1': {
    category: 'apparel',
    name: '服装穿搭',
    brief: '平铺正背面 + 面料近景',
    kinds: ['main', 'back', 'detail', 'wear'],
    sample: 'wear',
    style: '自然光服装目录，色彩中性，完整展示版型和印花，无多余配饰。',
    check: '比对领口、衣长、印花位置、色号和面料。穿搭示意不代表实际合身度。',
  },
  'goods-v1': {
    category: 'goods',
    name: '家居陈列',
    brief: '完整商品 + 材质特写',
    kinds: ['main', 'detail', 'still', 'scene'],
    sample: 'still',
    style: '现代家居，自然侧光，简洁台面与克制陈设，维持真实比例与材质反射。',
    check: '核对尺度、材质、零部件数量及随附配件。场景道具不能误作赠品。',
  },
}

// Still life is a product portrait, not a synonym for an indoor studio.
export const designs = {
  still: {
    outdoor: { name: '户外自然光', setting: '户外细纹石面，低角度晨光扫过表面，远景化为单纯的自然色块' },
    studio: { name: '无缝影棚', setting: '无缝哑光影棚台面，侧上方大柔光箱，反侧柔和补光' },
    graphic: { name: '几何光影', setting: '建筑光影落在素色展台，斜向明暗分割仅在背景，正面柔光补足细节' },
    natural: { name: '窗边质感', setting: '窗边浅色木台，漫射侧光，背景干净，保留自然材质层次' },
  },
  scene: {
    route: { name: '户外路线', setting: '清晨公园步道，清晰的地面纹理和延伸的道路，远处有可辨的树木与天际线' },
    track: { name: '运动场地', setting: '田径场跑道边，弧形道线引导视线，远处看台轻微虚化' },
    city: { name: '城市通勤', setting: '城市街角，台阶和建筑线条交代通勤环境，清晨侧光' },
    home: { name: '居家日常', setting: '符合商品日常用途的真实室内环境，保留能说明用途和尺度的少量陈设' },
  },
}
const designId = (p, k) =>
  p[k + 'Design'] ||
  (k === 'still' ? (p.category === 'shoes' ? 'outdoor' : 'studio') : p.category === 'shoes' ? 'route' : 'home')
export const designFor = (p, k) => designs[k]?.[designId(p, k)]
export function shotPurpose(p, k) {
  if (k === 'still') return `静物近景 · ${p.category === 'shoes' ? '单鞋' : '商品'}独立展示，突出轮廓与材质`
  if (k === 'scene') return '环境中景 · 无人，能看出使用地点和尺度'
  if (k === 'wear') return p.category === 'shoes' ? '模特上脚 · 展示穿着比例与动作' : '模特上身 · 展示版型与搭配'
  return ''
}
export const coreShoePlan = (c, p) =>
  p.category === 'shoes' &&
  (p.shotKinds
    ? p.shotKinds.length === 3 && plans['shoes-core-v1'].kinds.every((k) => p.shotKinds.includes(k))
    : c.scheme === 'shoes-core-v1')
export const applicable = (p, k) => (k === 'wear' ? p.category !== 'goods' : k !== 'sole' || p.category === 'shoes')
export function planPatch(id) {
  const scheme = plans[id]
  return { scheme: id, style: scheme.style, kinds: [...scheme.kinds] }
}
export function requirement(c, p, k) {
  if (!c.scheme) return ''
  if (k === 'detail' && p.detailBlend !== 'edit' && !p.photos.some((f) => f.view === 'detail'))
    return '方案要求补充「细节」实拍，不使用中心裁切'
  return ''
}
