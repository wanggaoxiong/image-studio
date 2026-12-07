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
    browserLabel = 'Safari'
  }

  let guideKey = 'desktop-chrome'
  if (browser === 'wechat') guideKey = 'wechat'
  else if (os === 'ios') guideKey = browser === 'edge' ? 'ios-edge' : browser === 'chrome' ? 'ios-chrome' : 'ios-safari'
  else if (os === 'android') guideKey = browser === 'edge' ? 'android-edge' : 'android-chrome'
  else if (os === 'mac' && browser === 'safari') guideKey = 'mac-safari'
  else if (browser === 'edge') guideKey = 'desktop-edge'
  else guideKey = 'desktop-chrome'

  return { os, osLabel, browser, browserLabel, guideKey }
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
    'ios-safari': {
      title: 'Safari · 添加到主屏幕（全屏独立应用）',
      steps: [
        '点击 Safari 底部地址栏的「分享」图标（方框向上箭头；若为紧凑栏先点右侧「⋯」）；',
        '在弹出菜单上滑找到「添加到主屏幕」，点击右上角「添加」即可生成桌面图标。',
      ],
    },
    'ios-edge': {
      title: 'Microsoft Edge (iOS) · 添加到主屏幕',
      steps: [
        '点击右下角菜单「≡」→ 选择「共享 (Share)」图标（调起苹果系统分享面板，勿点成书签快捷方式）；',
        '在系统分享面板上滑，点击「添加到主屏幕」→ 右上角点「添加」。',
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
      title: 'macOS Safari · 添加到程序坞 (Dock)',
      steps: [
        '点击屏幕最上方菜单栏的「文件 (File)」；',
        '选择「添加到程序坞… (Add to Dock…)」并确认，即刻作为独立 Mac 应用运行。',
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
