function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Renders a self-contained, WeChat-friendly mobile-first read-only share HTML page (`/s/:token`).
 * Strict guarantees:
 * - Zero links (`href`) to restricted admin or internal workspace routes (Zero Dead Links!)
 * - Zero internal API keys, profile IDs, or server file paths
 * - Dynamic OpenGraph (`og:title`, `og:description`, `og:image`) for WeChat / social cards
 * - Long-press saveable comparison / result image
 */
export function renderReadOnlyShareHtml(shareRecord, originUrl = '', brandNameInput = '') {
  const brandName = escapeHtml(String(brandNameInput || 'Image Studio').trim() || 'Image Studio')
  const title = escapeHtml(shareRecord.title || `${brandName} 视觉成果分享`)
  const workflow = escapeHtml(shareRecord.workflow_label || 'AI 视觉创作')
  const excerpt = escapeHtml(shareRecord.prompt_excerpt || `由 ${brandName} 生成并分享的只读视觉作品。`)
  const token = escapeHtml(shareRecord.token)
  const ogImage = `${escapeHtml(originUrl)}/s/${token}/og.png`
  const hasBefore = Boolean(shareRecord.before_data_url && String(shareRecord.before_data_url).startsWith('data:image/'))
  const dimensions = `${Number(shareRecord.width) || 1024} × ${Number(shareRecord.height) || 1024} px`

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0" />
  <title>${title} · ${brandName}</title>
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${workflow} · ${excerpt}" />
  <meta property="og:image" content="${ogImage}" />
  <meta name="robots" content="noindex, nofollow" />
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      background: #18181B;
      color: #F4F4F5;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 16px;
    }
    .card {
      width: min(760px, 100%);
      background: #222226;
      border: 1px solid #323238;
      border-radius: 20px;
      padding: 16px;
      display: grid;
      gap: 14px;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
      flex-wrap: wrap;
    }
    h1 { margin: 0; font-size: 18px; font-weight: 700; text-wrap: balance; }
    .meta { font-size: 12px; color: #A1A1AA; }
    .stage {
      background: #121215;
      border-radius: 14px;
      overflow: hidden;
      display: grid;
      gap: 12px;
      padding: 12px;
    }
    .pair {
      display: grid;
      grid-template-columns: ${hasBefore ? 'repeat(auto-fit, minmax(240px, 1fr))' : '1fr'};
      gap: 12px;
    }
    figure { margin: 0; display: grid; gap: 6px; }
    figcaption { font-size: 11px; color: #A1A1AA; }
    img {
      width: 100%;
      max-height: 70dvh;
      object-fit: contain;
      border-radius: 10px;
      background: repeating-conic-gradient(#27272A 0% 25%, #1F1F23 0% 50%) 50% / 16px 16px;
    }
    .prompt {
      margin: 0;
      font-size: 13px;
      line-height: 1.6;
      color: #D4D4D8;
      text-wrap: pretty;
    }
    footer {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 11px;
      color: #71717A;
      border-top: 1px solid #2E2E34;
      padding-top: 10px;
    }
  </style>
</head>
<body>
  <main class="card">
    <header>
      <h1>${title}</h1>
      <span class="meta">${workflow} · ${escapeHtml(dimensions)}</span>
    </header>
    <section class="stage" aria-label="作品预览">
      <div class="pair">
        ${hasBefore ? `<figure><figcaption>原始素材</figcaption><img src="${escapeHtml(shareRecord.before_data_url)}" alt="原始素材" /></figure>` : ''}
        <figure>
          <figcaption>${hasBefore ? '生成结果（长按图片可保存或转发微信）' : '作品大图（长按图片可保存或转发微信）'}</figcaption>
          <img src="${escapeHtml(shareRecord.after_data_url)}" alt="${title}" />
        </figure>
      </div>
    </section>
    <p class="prompt">${excerpt}</p>
    <footer>
      <span>${brandName} · 只读分享快照</span>
      <span>手机端可直接长按上方结果图保存</span>
    </footer>
  </main>
</body>
</html>`
}

export function renderShareNotFoundHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>分享已失效 · Image Studio</title>
  <meta name="robots" content="noindex, nofollow" />
  <style>
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #18181B; color: #E4E4E7; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; padding: 24px; text-align: center; }
    main { max-width: 400px; background: #222226; border: 1px solid #323238; border-radius: 18px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0; font-size: 13px; color: #A1A1AA; line-height: 1.6; }
  </style>
</head>
<body>
  <main>
    <h1>此分享链接已过期或已撤回</h1>
    <p>请联系分享者重新生成新的只读分享链接。</p>
  </main>
</body>
</html>`
}
