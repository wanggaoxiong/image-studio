export const industrySceneOptions = [
  {
    value: 'general', label: '通用场景', description: '不限定行业，适合日常素材、通用宣传和创意探索。',
    guidance: {
      cutout: '适配人物、物品、动植物和一般素材，优先保证主体完整、边缘自然与真实信息不变。',
      redesign: '根据素材本身选择自然、专业且不过度装饰的视觉语言，兼顾展示、宣传与内容配图用途。',
      retouch: '只修复明确问题，不擅自改变主体身份、结构、文字信息与整体语义。',
      generate: '画面应具有明确主题和真实可用的视觉逻辑，避免无意义装饰、错误文字和结构异常。',
    },
  },
  {
    value: 'ecommerce', label: '电商零售', description: '商品主图、详情页、上新视觉与促销广告。',
    guidance: {
      cutout: '完整保留商品、包装、品牌文字、logo、标签版式、配件数量和 SKU 颜色，不改变商品卖点。',
      redesign: '突出商品本体与核心卖点，适配商品主图、详情页或促销广告，构图干净并预留文案空间。',
      retouch: '精准修复商品瑕疵与背景问题，不改变包装、品牌、标签、规格、配件和真实颜色。',
      generate: '采用可用于电商展示或品牌传播的商业摄影语言，主体清楚，卖点集中，并预留必要的排版空间。',
    },
  },
  {
    value: 'food', label: '餐饮食品', description: '菜品、饮品、食品包装、菜单与门店宣传。',
    guidance: {
      cutout: '保留食物或饮品的真实形态、分量、器皿与包装信息，边缘细腻，不损失蒸汽、酱汁等关键细节。',
      redesign: '突出新鲜感、质感与食欲，保持菜品真实可实现，适合菜单、外卖平台或餐饮宣传。',
      retouch: '自然修复污渍、碎屑、反光或局部摆盘问题，不虚构配料、分量和包装文字。',
      generate: '使用真实食物摄影逻辑，食材、器皿、光线和用餐环境协调，避免不可食用质感与夸张失真。',
    },
  },
  {
    value: 'real-estate', label: '地产空间', description: '住宅、商业空间、建筑与室内设计展示。',
    guidance: {
      cutout: '准确保留建筑、家具或空间元素的结构、比例、透视和材质边缘。',
      redesign: '保持空间结构与透视真实，优化采光、陈设和氛围，用于房源展示、建筑提案或空间宣传。',
      retouch: '仅清理杂物、污渍或局部陈设问题，不改变户型、门窗位置、建筑结构和空间尺度。',
      generate: '遵循合理建筑结构、室内尺度、透视与光照逻辑，呈现可落地的空间设计效果。',
    },
  },
  {
    value: 'branding', label: '品牌营销', description: '品牌主视觉、活动海报、社媒内容与广告创意。',
    guidance: {
      cutout: '完整保留品牌资产、人物或活动主体，尤其确保 logo、文字与识别元素准确。',
      redesign: '强化品牌调性、视觉焦点和信息层级，预留标题、卖点与行动按钮区域，适合多渠道投放。',
      retouch: '局部优化画面品质与品牌一致性，不擅自改写 logo、口号、人物身份和活动信息。',
      generate: '构建具有明确创意概念、品牌感与传播焦点的广告视觉，并提供清晰可排版的负空间。',
    },
  },
  {
    value: 'education', label: '教育培训', description: '课程封面、知识配图、校园与培训宣传。',
    guidance: {
      cutout: '保留人物、教具、书本、图表和文字内容的完整性，避免破坏知识信息。',
      redesign: '画面亲和、清晰、有秩序，适合课程封面、招生宣传或知识内容配图，并预留标题区域。',
      retouch: '只修复指定区域，保持人物身份、教学内容、公式、图表和文字准确。',
      generate: '围绕明确学习主题构建易理解的教育视觉，场景积极真实，避免生成错误公式、乱码和误导信息。',
    },
  },
  {
    value: 'healthcare', label: '医疗健康', description: '健康科普、医疗服务、器械与专业机构视觉。',
    guidance: {
      cutout: '精确保留人物、器械、药品包装和专业标识，不改变关键结构与文字信息。',
      redesign: '采用可信、克制、洁净的专业视觉，适合健康科普与机构宣传，不制造疗效承诺。',
      retouch: '仅修复画面问题，不改变医疗器械结构、操作步骤、药品文字或人物身份。',
      generate: '呈现专业、洁净、可信的医疗健康场景，避免血腥夸张、错误操作、虚假疗效和不准确文字。',
    },
  },
  {
    value: 'travel', label: '文旅出行', description: '目的地宣传、酒店民宿、攻略封面与旅行内容。',
    guidance: {
      cutout: '保留人物、地标、交通工具或文旅物件的真实轮廓与地域识别信息。',
      redesign: '突出目的地特色、空间氛围与旅行体验，适合攻略封面、酒店宣传或文旅海报。',
      retouch: '自然清理游客、杂物或天气瑕疵，不篡改地标结构、地域文化和安全信息。',
      generate: '构建具有真实地域特征、自然光线和旅行叙事感的画面，避免混合错误地标与文化符号。',
    },
  },
  {
    value: 'portrait', label: '人物肖像', description: '职业形象、社交头像、人物海报与生活方式内容。',
    guidance: {
      cutout: '准确保留人物身份、脸部特征、发丝、服饰、姿态和手部结构，边缘自然。',
      redesign: '保持人物身份与真实五官，优化背景、光线和构图，用于职业形象、社交头像或人物海报。',
      retouch: '自然修复皮肤、衣物或背景瑕疵，不过度磨皮，不改变五官、体型、年龄与人物身份。',
      generate: '人物五官、手部、姿态、服饰与环境应自然可信，摄影风格统一，避免塑料皮肤与身份漂移。',
    },
  },
  {
    value: 'industrial', label: '工业制造', description: '设备产品、工厂环境、技术方案与 B2B 宣传。',
    guidance: {
      cutout: '保留设备结构、接口、零部件、铭牌、警示标识和真实材质，不遗漏关键组件。',
      redesign: '突出设备结构、工艺与专业可靠感，适合产品手册、方案汇报或 B2B 宣传。',
      retouch: '只清理指定瑕疵与环境干扰，不改变机械结构、接口、刻度、铭牌和安全标识。',
      generate: '遵循合理工业结构、工艺流程与安全规范，画面专业可信，避免悬空零件和错误连接。',
    },
  },
]

export const promptReferenceOptions = [
  { value: 'faithful', label: '精准保真', workflows: ['cutout', 'retouch'], instruction: '优先保证主体身份和真实信息稳定；任何未明确要求修改的区域都保持不变。' },
  { value: 'batch-consistent', label: '批量统一', workflows: ['cutout'], instruction: '统一主体占比、留白、边缘洁净度和输出规范，适合一组素材连续处理。' },
  { value: 'cleanup', label: '自然清理', workflows: ['retouch'], instruction: '修复痕迹自然融入周围纹理、光影和透视，不留下重复纹理、涂抹感或明显接缝。' },
  { value: 'clean-layout', label: '简洁专业', workflows: ['redesign', 'generate'], instruction: '采用简洁专业的构图与自然光影，主体清晰，背景克制，并保留适量负空间。' },
  { value: 'editorial', label: '杂志质感', workflows: ['redesign', 'generate'], instruction: '采用高级编辑摄影质感，强化层次、材质和叙事氛围，但保持主体真实可信。' },
  { value: 'social', label: '社媒传播', workflows: ['redesign', 'generate'], instruction: '强化第一眼视觉焦点与情绪感染力，构图适合社交媒体封面，并为短标题预留空间。' },
  { value: 'commerce-main', scene: 'ecommerce', label: '平台主图', workflows: ['redesign', 'generate'], instruction: '采用平台主图式构图，商品占比明确、背景干净、卖点集中，完整展示包装与配件。' },
  { value: 'food-menu', scene: 'food', label: '菜单主视觉', workflows: ['redesign', 'generate'], instruction: '采用近距离美食摄影与自然侧光，突出新鲜度、温度感、层次和真实分量。' },
  { value: 'space-listing', scene: 'real-estate', label: '房源展示', workflows: ['redesign', 'generate'], instruction: '采用真实广角空间摄影，光线通透、垂直线端正，准确表现空间尺度与动线。' },
  { value: 'brand-kv', scene: 'branding', label: '品牌 KV', workflows: ['redesign', 'generate'], instruction: '围绕一个清晰创意概念构建品牌主视觉，焦点明确，并为品牌标识、标题与卖点留出排版区域。' },
  { value: 'course-cover', scene: 'education', label: '课程封面', workflows: ['redesign', 'generate'], instruction: '用清晰友好的视觉表达课程主题，层级明确，并为课程名、讲师和栏目标签预留位置。' },
  { value: 'health-popularization', scene: 'healthcare', label: '健康科普', workflows: ['redesign', 'generate'], instruction: '采用温和可信的科普视觉，信息表达清楚，不暗示未经证实的疗效。' },
  { value: 'travel-cover', scene: 'travel', label: '攻略封面', workflows: ['redesign', 'generate'], instruction: '突出目的地最具识别度的景观与旅行氛围，构图适合攻略或短视频封面。' },
  { value: 'business-portrait', scene: 'portrait', label: '职业形象', workflows: ['redesign', 'generate'], instruction: '采用自然专业的肖像摄影，保持人物身份，姿态自信，背景简洁，光线柔和有层次。' },
  { value: 'industrial-catalog', scene: 'industrial', label: '产品手册', workflows: ['redesign', 'generate'], instruction: '采用清晰严谨的工业产品展示构图，突出设备结构、材质与关键功能。' },
]
