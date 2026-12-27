export function detectBrowserEnvironment(uaString = '', maxTouchPoints = 0) {
  const ua = String(uaString || '')
  const isIpadDesktopUa = /Macintosh/i.test(ua) && Number(maxTouchPoints) > 1
  const os = (/iPhone|iPad|iPod/i.test(ua) || isIpadDesktopUa)
    ? 'ios'
    : /Android/i.test(ua)
      ? 'android'
      : /Mac OS X|Macintosh/i.test(ua)
        ? 'mac'
        : /Windows/i.test(ua)
          ? 'win'
          : 'linux'

  const osLabel = os === 'ios'
    ? 'iPhone / iPad'
    : os === 'android'
      ? 'Android'
      : os === 'mac'
        ? 'macOS'
        : os === 'win'
          ? 'Windows'
          : 'Linux'

  const verMatch = /Version\/(\d+)/i.exec(ua)
  const iosOsMatch = /OS (\d+)_/i.exec(ua)
  const safariMajor = verMatch ? Number(verMatch[1]) : (iosOsMatch ? Number(iosOsMatch[1]) : 0)

  let browser = 'other'
  let browserLabel = '当前浏览器'
  if (/MicroMessenger/i.test(ua)) {
    browser = 'wechat'
    browserLabel = '微信内置浏览器'
  } else if (/EdgiOS|EdgA|Edg\//i.test(ua)) {
    browser = 'edge'
    browserLabel = 'Microsoft Edge'
  } else if (/CriOS|Chrome|Chromium/i.test(ua) && !/OPR\//i.test(ua)) {
    browser = 'chrome'
    browserLabel = 'Chrome'
  } else if (/Safari/i.test(ua) && !/Chrome|CriOS|Edg|OPR|FxiOS/i.test(ua)) {
    browser = 'safari'
    browserLabel = safariMajor >= 19
      ? `Safari ${safariMajor}`
      : safariMajor > 0
        ? `Safari ${safariMajor}`
        : 'Safari'
  }

  let guideKey = 'desktop-chrome'
  if (browser === 'wechat') guideKey = 'wechat'
  else if (os === 'ios') {
    if (browser === 'edge') guideKey = 'ios-edge'
    else if (browser === 'chrome') guideKey = 'ios-chrome'
    else if (safariMajor > 0 && safariMajor <= 18) guideKey = 'ios-safari-classic'
    else guideKey = 'ios-safari-compact'
  } else if (os === 'android') {
    guideKey = browser === 'edge' ? 'android-edge' : 'android-chrome'
  } else if (os === 'mac' && browser === 'safari') {
    guideKey = safariMajor > 0 && safariMajor < 17 ? 'mac-safari-legacy' : 'mac-safari'
  } else if (browser === 'edge') {
    guideKey = 'desktop-edge'
  } else {
    guideKey = 'desktop-chrome'
  }

  return { os, osLabel, browser, browserLabel, safariMajor, guideKey }
}

export function getBrowserInstallGuide(guideKey) {
  const guides = {
    wechat: {
      title: '微信内打开 · 需先切至系统浏览器',
      steps: [
        '点击右上角「⋯」→ 选择「在默认浏览器中打开」；',
        '跳转至系统浏览器（Safari / Edge / Chrome）后，按页面指引添加到主屏幕。',
      ],
    },
    'ios-safari-compact': {
      title: 'Safari（iOS 26 新版胶囊栏）· 添加到主屏幕',
      steps: [
        '点底部地址栏右侧「⋯」（或左侧菜单按钮）→ 点「分享」（方框向上箭头）；',
        '点「查看更多」展开菜单 → 点「添加到主屏幕」，保持「作为网页 App 打开」开启并点右上角「添加」。',
      ],
    },
    'ios-safari-classic': {
      title: 'Safari（iOS 18 及经典底栏）· 添加到主屏幕',
      steps: [
        '直接点击 Safari 底部正中的「分享」图标（方框向上箭头）；',
        '上滑菜单找到「添加到主屏幕」，点击右上角「添加」即可生成独立桌面图标。',
      ],
    },
    'ios-safari': {
      title: 'Safari · 添加到主屏幕（全屏独立应用）',
      steps: [
        '点底部「分享」图标（iOS 26 胶囊栏先点右侧「⋯」再点「分享」→「查看更多」）；',
        '选择「添加到主屏幕」，保持「作为网页 App 打开」开启并点右上角「添加」。',
      ],
    },
    'ios-edge': {
      title: 'Microsoft Edge (iOS) · 添加到主屏幕',
      steps: [
        '点击右下角菜单「≡」→ 选择「共享 (Share)」图标（调起系统分享面板，勿点成添加书签）；',
        '在系统分享面板点「查看更多 / 上滑」→ 选择「添加到主屏幕」→ 右上角点「添加」。',
      ],
    },
    'ios-chrome': {
      title: 'Chrome (iOS) · 添加到主屏幕',
      steps: [
        '点击地址栏右上角的「分享」图标（方框向上箭头）；',
        '下滑列表点击「添加到主屏幕」→ 右上角点「添加」。',
      ],
    },
    'android-edge': {
      title: 'Microsoft Edge (Android) · 添加到手机桌面',
      steps: [
        '点击底部菜单栏「≡」；',
        '点击「添加到手机 / 添加至主屏幕」并确认安装。',
      ],
    },
    'android-chrome': {
      title: 'Chrome (Android) · 安装为独立应用',
      steps: [
        '点击右上角菜单「⋮」；',
        '选择「安装应用 (Install app)」或「添加到主屏幕」即可无地址栏全屏运行。',
      ],
    },
    'mac-safari': {
      title: 'macOS Safari 17+ · 添加到程序坞 (Dock)',
      steps: [
        '点击屏幕最上方菜单栏的「文件 (File)」；',
        '选择「添加到程序坞… (Add to Dock…)」并确认，即刻作为独立 Mac 应用运行。',
      ],
    },
    'mac-safari-legacy': {
      title: '旧版 macOS Safari（< 17）· 建议下载客户端',
      steps: [
        'Safari 16 及更早版本暂不支持「添加到程序坞」；',
        '请切换至上方「电脑安装包」下载原生 macOS 客户端 (.dmg)，或使用 Edge / Chrome 一键安装。',
      ],
    },
    'desktop-edge': {
      title: 'Microsoft Edge · 将站点安装为应用',
      steps: [
        '点击地址栏右侧「应用可用」图标，或点右上角菜单「⋯」；',
        '依次点击「应用 (Apps)」→「将此站点作为应用安装」。',
      ],
    },
    'desktop-chrome': {
      title: 'Google Chrome · 安装页面为应用',
      steps: [
        '点击地址栏右侧「安装」图标，或点右上角菜单「⋮」；',
        '依次点击「投放、保存和分享」→「安装页面为应用…」。',
      ],
    },
  }
  return guides[guideKey] || guides['desktop-chrome']
}
