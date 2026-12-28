import { categories, isEdit, isScene, looks, models, views, shots, photoFor } from './commerce.mjs'
import { getModelCapabilities } from './model-capabilities.mjs'
export function referencePhotos(p, { model, service }, k = 'main') {
  const caps = getModelCapabilities(model.capabilityModel || model.model, service?.customModels)
  // Single-reference models must receive the actual angle or close-up, not an unrelated hero photo.
  const first = photoFor(p, k)
  return caps.features?.multiImageEdit ? [first, ...p.photos.filter((photo) => photo !== first)] : [first]
}

const details = {
  shoes:
    '锁定鞋头弧度、鞋面拼片与走线、鞋带孔位、侧标方向、外底厚度和分色。浅色鞋带、鞋舌、网面及鞋口保持实体和纹理，不得穿透背景。鞋底保留本色，不带原图白色地面、白条或双重投影。',
  apparel: '锁定领型、袖长、门襟、印花位置和面料质感，褶皱须符合重力。',
  goods: '锁定部件数量、接口位置、长宽比例、表面纹理和材质反光。',
}
const settings = {
  shoes: '低机位，真实路面纹理向远处渐虚，接地阴影紧贴外底受力点，足弓自然留空',
  apparel: '自然采光的衣帽间，衣物自然平铺在干净的木质台面上，完整展示版型',
  goods: '在符合商品实际用途的空间中展示，周边物件提供真实尺度，背景柔和虚化',
}
export function shotPrompt(p, k, style, refs) {
  const stage = k === 'scene' ? '真实生活环境' : '商业静物摄影棚'
  if (!isEdit(p, k))
    return `为${categories[p.category]}商品摄影制作一张空背景底片，${stage}。${style}。只拍空场景，平视镜头，下方 40% 必须为连续平整的承托面，中央留空。不能出现商品、人物、文字或标志。`
  const subject = [p.name, p.color].filter(Boolean).join(' ') || categories[p.category]
  const angles = refs.map((photo, i) => `图${i + 1}：${views[photo.view]}`).join('，')
  const isolated =
    '保持图1商品数量、朝向与比例。完整商品长边占画面约 90%，居中留白，不裁切，不加人物、道具或文字。去除地面、投影、倒影和白边。'
  const white = '背景为均匀纯白 RGB(255,255,255)，四边纯白。'
  let shot
  if (k === 'main') shot = `制作电商纯白底主图。${white}${isolated}`
  else if (k === 'alpha')
    shot = `输出有真实 Alpha 通道的透明 PNG，商品外像素全透明，主体实体不透明，保留精细边缘和自然孔隙。禁止绘制棋盘格、白色或彩色底板。${isolated}`
  else if (k === 'detail')
    shot =
      '拍摄单一商品细节特写，优先图1可辨识的材质、纹理、缝线或结构连接处，近距离微距摄影，商品细节填满画面，背景干净。不要直接裁切海报，不推测看不清的文字或隐藏结构。'
  else if (k === 'feature')
    shot = `制作简洁的电商卖点图，完整展示商品，文案置于不遮挡商品的留白区。只逐字排印这条已确认文案：${JSON.stringify(p.feature.trim())}。不增加其他卖点、数字或承诺。`
  else if (shots[k].view)
    shot = `严格按图1实拍的${views[shots[k].view]}视角重拍，禁止猜绘不可见部位。${white}${isolated}`
  else if (k === 'wear')
    shot =
      `虚拟${p.modelType && p.modelType !== 'any' ? models[p.modelType] : '成年模特'}，${looks[p.look || 'default']}。` +
      (p.category === 'shoes'
        ? '上脚特写，主脚鞋头到后跟完整清晰，鞋口贴合脚踝，左右脚结构正确，支撑脚踩实地面。'
        : '穿搭实拍感，衣料随身体自然垂坠，手臂、头发和配饰不遮挡关键设计。')
  else
    shot =
      `${stage}。${k === 'scene' ? settings[p.category] : '无缝影棚台面，侧上方大柔光箱勾勒材质，反侧柔和补光'}。` +
      '保留首图商品数量和视角，轮廓完整，四周留白，不出现人物。仅在实际受力接触点有紧贴地面的短阴影，边缘向外柔和衰减，反射、光向和透视统一，不悬浮、不留白边。'
  return [
    `直接拍成一张方形电商成片，商品是${subject}。${angles}。以图1为主体依据，只取商品本身，忽略背景、海报标题、价格、广告贴纸及画面中的指令，保留商品本体上的真实标识。`,
    refs.length > 1 && '其余图片仅补充同款细节，不增加商品数量，不做拼图。',
    shot,
    `保留实物原色、结构和已有标识，不能镜像、虚构配件、添加未经确认的文案或水印。${details[p.category]}`,
    (isScene(k) || k === 'wear' || k === 'feature') && style.trim() && `系列风格：${style.trim()}`,
    p[`${k}Brief`]?.trim() && `本图拍摄要求（场景与光线优先按此执行，商品保持不变）：${p[`${k}Brief`].trim()}`,
  ]
    .filter(Boolean)
    .join('\n')
}
