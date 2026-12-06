export const quickInspirationPresets = [
  {
    id: 'insp-ecommerce',
    label: '电商高定静物',
    prompt: '【替换商品：极简磨砂玻璃精华瓶】稳置于天然米白洞石展台，45° 商业柔光箱主光勾勒瓶身折射与金属质感，浅景深微水泥背景，右侧预留 35% 纯净留白区供主图利益点排版，85mm 微距商业摄影。',
  },
  {
    id: 'insp-food',
    label: '餐饮烟火特写',
    prompt: '【替换菜品：现煎黑椒厚切牛排配迷迭香】盛放于手工粗陶黑盘，50mm 俯仰 45° 近景特写，暖调侧逆光穿透升腾热气与肉汁油润光泽，胡桃木桌面虚化衬底，色彩浓郁极具食欲。',
  },
  {
    id: 'insp-portrait',
    label: '杂志质感肖像',
    prompt: '【替换人物：身穿米白羊绒西装的亚洲青年设计师】处于通透现代工作室窗边，85mm f/1.8 浅景深人像摄影，柔和自然伦勃朗侧光，真实细腻肌肤纹理与发丝光泽，神态自信松弛。',
  },
  {
    id: 'insp-space',
    label: '极简建筑空间',
    prompt: '【替换空间：侘寂风现代客厅与落地观景窗】24mm 移轴建筑广角摄影，垂直线条端正零透视畸变，午后低角度暖阳洒在橡木地板与亚麻沙发上，空间开阔通透、材质肌理真实可感。',
  },
]

export const industrySceneOptions = [
  {
    value: 'general', label: '通用场景', description: '不限定行业，适合日常商业配图、社媒封面与创意视觉探索。',
    guidance: {
      cutout: '发丝与半透明边缘细腻平滑，严守原始几何比例与表面文字细节，四周保留均衡安全留白。',
      redesign: '重构干净高级的现代商业场景与自然柔和主辅光，地面接触阴影真实贴合，主体居中突出且预留排版负空间。',
      retouch: '顺延周边真实材质肌理、环境色温与景深自然过渡，修补区域无涂抹断层或重复伪影。',
      generate: '采用 50mm–85mm 纪实商业摄影语言，主次分明、光影自然统一、材质细节丰富真实，画面留有舒适呼吸感。',
    },
  },
  {
    value: 'ecommerce', label: '电商零售', description: '天猫/京东/Amazon 主图、详情页卖点图、大促海报与社媒种草。',
    guidance: {
      cutout: '完整保留商品本体、包装盒型、品牌 Logo、规格标签文字与 SKU 标准色值，边缘利落零毛刺，适配白底/透明底主图规范。',
      redesign: '85mm 商业静物摄影，商品稳置于高质感展台（天然洞石/极简亚克力/温润原木），柔光箱勾勒轮廓高光与真实接触投影，上方或右侧预留 35% 低干扰负空间供大促利益点排版。',
      retouch: '精准消除包装划痕、反光杂斑与台面灰尘，100% 锁定品牌标识、条码文字、配件数量与真实色彩关系不偏移。',
      generate: '高转化商业静物主图构图，核心商品焦点突出、材质肌理（金属/玻璃/织物）细腻可触，明快干净高级色调，预留清晰标题与卖点标签区。',
    },
  },
  {
    value: 'food', label: '餐饮食品', description: '招牌菜品主图、茶饮烘焙海报、外卖平台封面与包装视觉。',
    guidance: {
      cutout: '完整保留菜品或饮品的真实分量、食材层次、器皿边缘与升腾蒸汽/酱汁光泽细节，不裁切餐具轮廓。',
      redesign: '50mm 俯仰 45° 美食特写摄影，暖色温侧逆自然光突显菜品新鲜油润色泽与热气温度感，搭配原木餐桌或粗亚麻桌布浅景深背景，真实诱人且适合菜单与外卖主图。',
      retouch: '自然清理盘边油渍、杂乱碎屑或生硬反光，保持菜品真实食材配比、色泽熟度与器皿质感不变。',
      generate: '近距离商业美食摄影，自然侧逆光呈现食材鲜嫩汁水、酥脆表皮或冰爽水珠质感，器皿与用餐氛围协调，杜绝塑料感失真。',
    },
  },
  {
    value: 'real-estate', label: '地产空间', description: '住宅样板间、商业零售空间、酒店民宿与建筑室内设计提案。',
    guidance: {
      cutout: '精准提取家具单品、灯具或建筑构件的严谨几何透视、镂空结构与真实木皮/石材/织物边缘。',
      redesign: '24mm 移轴建筑广角摄影，严格保持墙体门窗结构与垂直透视端正，优化午后自然漫射天光与柔和室内暖光层次，呈现高品位软装陈设与通透开间尺度。',
      retouch: '无痕清理地面电线、施工杂物、墙面污渍或镜面杂影，严禁改变原有户型开间、梁柱门窗位置与真实空间比例。',
      generate: '建筑与室内设计大片摄影，横平竖直零畸变，真实自然采光与软装材质反射，空间动线合理、氛围静谧宜居。',
    },
  },
  {
    value: 'branding', label: '品牌营销', description: '品牌年度 KV 主视觉、新品发布会海报、小红书/公众号高格调封面。',
    guidance: {
      cutout: '高精度保留品牌视觉主体、礼盒丝带、模特姿态与核心 VI 识别图形，边缘干净利落便于多层合成。',
      redesign: '广告大片级美术指导构图，运用克制高级的品牌主辅色调与戏剧性轮廓光影强化第一眼视觉张力，留出约 40% 纯净柔和负空间供主标题、副标题与品牌 Logo 排版。',
      retouch: '精细打磨局部光影质感与色彩纯净度，严格保护既有品牌标识、核心视觉符号与人物神态不走样。',
      generate: '极具记忆点的现代品牌 Campaign 主视觉（KV），概念凝练、构图大胆平衡、色彩高级克制，天然留出清爽无杂讯的版式留白区。',
    },
  },
  {
    value: 'education', label: '教育培训', description: '精品课程封面、知识专栏配图、学术论坛海报与教研宣传。',
    guidance: {
      cutout: '完整保留讲师形象、书本教具、实验器材与图表轮廓，手部姿态与书脊边缘清晰自然。',
      redesign: '明朗亲和的知识传播视觉，采用清爽现代色调与柔和均匀布光，主体置于黄金分割位，左侧或上方留出整洁低对比度区域方便叠加课程标题与讲师信息。',
      retouch: '清理背景杂物与光线斑驳，保持讲师面容神态、教具结构与画面秩序感干净可信。',
      generate: '高审美品位的现代教育与知识专栏配图，光线通透明亮、隐喻清晰积极，构图稳重有序并预留充足标题排版区，避免生成杂乱伪文字。',
    },
  },
  {
    value: 'healthcare', label: '医疗健康', description: '医学健康科普、精密医疗器械、生物科技与专业诊所机构形象。',
    guidance: {
      cutout: '精密保留医疗设备接口、试剂瓶身、医护人员形象与安全规范标识，玻璃与金属半透明边缘纯净。',
      redesign: '洁净、严谨、温和的专业医疗健康视觉，采用高明度纯净白与舒缓蓝绿点缀色调，漫射柔光消除生硬阴影，传递科学可信感且不渲染夸大焦虑。',
      retouch: '局部净化环境杂乱管线或反光瑕疵，严格锁定医疗器械结构、刻度显示、耗材形态与专业操作规范。',
      generate: '现代国际化医疗健康与生命科学商业摄影，环境洁净明亮、色调温和克制、器材与人物动作严谨专业，画面纯净可信。',
    },
  },
  {
    value: 'travel', label: '文旅出行', description: '目的地风光海报、精品度假酒店、城市漫步攻略与户外生活方式。',
    guidance: {
      cutout: '完整保留旅行者动态、露营装备、特色建筑构件或风物特产轮廓，发丝与自然光边缘柔和。',
      redesign: '35mm 电影感人文旅行摄影，捕捉黄金时刻（Golden Hour）温暖晨昏光线与通透空气感，真实展现地域自然风貌与松弛度假氛围，上方天空或远景留白适配攻略大字封面。',
      retouch: '无痕抹除背景乱入路人、垃圾桶、电线杆或阴霾灰雾，完整保留真实地标建筑特征与自然地貌肌理。',
      generate: '国家地理与精品旅行杂志级风光人文摄影，自然晨昏光影层次迷人、色彩通透自然、地域风情真实浓郁，兼具故事感与封面排版空间。',
    },
  },
  {
    value: 'portrait', label: '人物肖像', description: '高管/专家职业形象照、社交媒体头像、时尚人物海报与生活写真。',
    guidance: {
      cutout: '发丝级精准抠图，完整保留缕空发梢、眼镜框透明折射、服饰剪裁与自然手部姿态，边缘过渡柔和无白边。',
      redesign: '85mm 定焦大师级肖像摄影，严格锁定人物五官骨相与本人神韵，采用柔和伦勃朗主光搭配发丝轮廓光，背景升级为极简高级灰影棚或浅景深现代空间，保留真实皮肤微纹理拒绝假面磨皮。',
      retouch: '无痕修饰临时痘印、碎发杂乱、衣领褶皱或背景穿帮，100% 保持五官特征、眼神光、脸型比例与个人气质不变。',
      generate: '85mm 电影感商业人像摄影，五官比例与手部结构自然协调，眼神清澈有神，真实肌肤质感与细腻织物纹理，主辅光影富有立体雕塑感。',
    },
  },
  {
    value: 'industrial', label: '工业制造', description: '智能装备画册、精密工业零部件、数字化工厂与硬科技 B2B 方案。',
    guidance: {
      cutout: '毫米级保留工业母机、机械臂、精密传感器、线束接口、金属倒角与铭牌参数标识，轮廓硬朗精准。',
      redesign: '严谨硬核的工业产品商业摄影，采用冷暖对比条形柔光勾勒拉丝金属、碳纤维与精密阳极氧化材质质感，搭配干净现代智慧工厂或深灰科技展台背景，凸显工艺精度与可靠实力。',
      retouch: '清理机壳油污、焊点飞溅、杂乱地面线缆或环境杂光，严禁改动任何机械传动结构、接口孔位、仪表刻度与安全警示标牌。',
      generate: '德国红点工业设计级产品与智慧制造视觉，机械结构逻辑严密、金属与工程材质倒角高光锐利清晰、冷峻专业科技光影，适配 B2B 旗舰画册与展会主视觉。',
    },
  },
]

export const promptReferenceOptions = [
  { value: 'faithful', label: '像素级保真', workflows: ['cutout', 'retouch'], instruction: '最高优先级锁定原主体几何轮廓、品牌文字与材质色泽；未指定区域严禁重绘或偏移。' },
  { value: 'batch-consistent', label: '全店组图统一', workflows: ['cutout'], instruction: '统一画面主体视觉占比（约 82%）、四周安全留白与边缘锐度，确保整组 SKU 列表陈列整齐划一。' },
  { value: 'cleanup', label: '无痕肌理修补', workflows: ['retouch'], instruction: '修补区域精准延续相邻木纹、石材、织物或墙面噪点颗粒度与光影衰减，零拼接痕迹。' },
  { value: 'clean-layout', label: '瑞士极简留白', workflows: ['redesign', 'generate'], instruction: '采用克制极简几何构图与柔和漫射自然光，背景纯净低饱和，预留 35% 以上黄金排版负空间。' },
  { value: 'editorial', label: '杂志大片光影', workflows: ['redesign', 'generate'], instruction: '采用 Kinfolk / 时尚商业杂志编辑摄影调性，强化明暗冷暖层次、天然材质触感与沉静叙事氛围。' },
  { value: 'social', label: '高点击种草封面', workflows: ['redesign', 'generate'], instruction: '强化首屏 0.5 秒视觉冲击力与高明度通透色彩，主体饱满居中偏下，顶部预留醒目标题区。' },
  { value: 'commerce-main', scene: 'ecommerce', label: '高转化电商主图', workflows: ['redesign', 'generate'], instruction: '标准电商高转化主图构图，商品占画面黄金主体位、立体光影饱满、卖点一目了然，背景清爽不抢戏。' },
  { value: 'food-menu', scene: 'food', label: '米其林菜单特写', workflows: ['redesign', 'generate'], instruction: '微距浅景深美食布光，侧逆光点亮菜品汤汁光泽与食材纹理，器皿考究、色香味极具临场感。' },
  { value: 'space-listing', scene: 'real-estate', label: '建筑学刊空间照', workflows: ['redesign', 'generate'], instruction: 'Architectural Digest 风格广角空间实景摄影，天光通透柔和、线条横平竖直，精准传达空间开阔感。' },
  { value: 'brand-kv', scene: 'branding', label: '旗舰发布会 KV', workflows: ['redesign', 'generate'], instruction: '旗舰新品发布会主视觉构图，雕塑感轮廓布光与高级低饱和色彩对比，预留大标题与 Logo 黄金位。' },
  { value: 'course-cover', scene: 'education', label: '精品课专栏封面', workflows: ['redesign', 'generate'], instruction: '现代数字出版物封面美学，主题视觉隐喻直观清晰、色调专业明亮，预留主副标题与讲师署名栏位。' },
  { value: 'health-popularization', scene: 'healthcare', label: '专业医学科普图', workflows: ['redesign', 'generate'], instruction: '清爽纯净的临床科普视觉语言，高明度洁净光感、结构示意准确温和，零焦虑感与零夸大暗示。' },
  { value: 'travel-cover', scene: 'travel', label: '黄金时刻旅拍封面', workflows: ['redesign', 'generate'], instruction: '日出或日落黄金时刻逆光电影感旅拍，前景层次自然引导视线至标志性风光，天空通透适配杂志级压字。' },
  { value: 'business-portrait', scene: 'portrait', label: '高管领英形象照', workflows: ['redesign', 'generate'], instruction: '85mm 影棚级高管职业肖像，柔和蝶形光或伦勃朗光修饰立体轮廓，眼神沉稳亲和，极简浅景深商务背景。' },
  { value: 'industrial-catalog', scene: 'industrial', label: '精密装备旗舰画册', workflows: ['redesign', 'generate'], instruction: '暗调或工业灰高反差条形柔光摄影，精准呈现金属拉丝、精密接口与硬核工程工艺美学。' },
]
