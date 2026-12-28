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
