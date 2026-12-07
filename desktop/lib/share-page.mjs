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
export function renderReadOnlyShareHtml(shareRecord, originUrl = '', brandNameInput = '', options = {}) {
  const overrideBrand = String(shareRecord.brand_name_override || '').trim()
  const brandName = escapeHtml(overrideBrand || String(brandNameInput || 'Image Studio').trim() || 'Image Studio')
  const title = escapeHtml(shareRecord.title || `${brandName} 商业视觉定稿`)
  const workflow = escapeHtml(shareRecord.workflow_label || '商业视觉审稿')
  const excerpt = escapeHtml(shareRecord.prompt_excerpt || `由 ${brandName} 交付的高清视觉定稿方案。`)
  const token = escapeHtml(shareRecord.token)
  const ogImage = `${escapeHtml(originUrl)}/s/${token}/og.png`
  const hasBefore = Boolean(shareRecord.before_data_url && String(shareRecord.before_data_url).startsWith('data:image/'))
  const dimensions = `${Number(shareRecord.width) || 1024} × ${Number(shareRecord.height) || 1024} px`
  const isLiveCopy = shareRecord.share_mode === 'live_copy'
  const cspNonce = escapeHtml(options.cspNonce || '')
  const isClientLocked = Boolean(shareRecord.client_locked_at)
  const lockedNote = escapeHtml(shareRecord.client_locked_note || '客户已确认定稿')

  let parsedLayers = []
  try {
    const raw = JSON.parse(shareRecord.overlay_layers_json || '[]')
    if (Array.isArray(raw)) parsedLayers = raw
  } catch { parsedLayers = [] }
  if (isLiveCopy && parsedLayers.length === 0) {
    parsedLayers = [
      { id: 'headline', text: shareRecord.title || '新品限时礼遇', xPct: 50, yPct: 16, fontSize: 42, color: '#FFFFFF', stroke: true, pill: false },
      { id: 'sub', text: '点击下方输入框可直接改字并下载高清图', xPct: 50, yPct: 86, fontSize: 24, color: '#FFFFFF', stroke: false, pill: true },
    ]
  }
  const safeLayersJson = JSON.stringify(parsedLayers).replaceAll('<', '\\u003c')

  const liveCopyScript = isLiveCopy && cspNonce ? `
  <script nonce="${cspNonce}">
    (function(){
      var layers = ${safeLayersJson};
      var baseImg = document.getElementById('live-base-img');
      var overlayRoot = document.getElementById('live-overlay-nodes');
      var inputsRoot = document.getElementById('live-copy-inputs');
      var dlBtn = document.getElementById('live-download-btn');

      function renderOverlay() {
        overlayRoot.innerHTML = '';
        layers.forEach(function(l) {
          if (!l.text) return;
          var span = document.createElement('div');
          span.className = 'live-node' + (l.pill ? ' pill' : '') + (l.stroke ? ' stroke' : '');
          span.style.left = l.xPct + '%';
          span.style.top = l.yPct + '%';
          span.style.color = l.color || '#FFFFFF';
          span.style.fontSize = Math.max(13, Math.round((l.fontSize || 32) * 0.48)) + 'px';
          span.textContent = l.text;
          overlayRoot.appendChild(span);
        });
      }

      layers.forEach(function(l, idx) {
        var row = document.createElement('label');
        row.className = 'copy-field';
        var tag = document.createElement('span');
        tag.textContent = '文案层 ' + (idx + 1);
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.maxLength = 120;
        inp.value = l.text || '';
        inp.addEventListener('input', function(e) {
          l.text = e.target.value;
          renderOverlay();
        });
        row.appendChild(tag);
        row.appendChild(inp);
        inputsRoot.appendChild(row);
      });

      dlBtn.addEventListener('click', function() {
        var w = baseImg.naturalWidth || 1024;
        var h = baseImg.naturalHeight || 1024;
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var ctx = c.getContext('2d');
        ctx.drawImage(baseImg, 0, 0, w, h);
        layers.forEach(function(l) {
          if (!l.text) return;
          var px = Math.round(((l.fontSize || 32) / 1024) * Math.min(w, h));
          ctx.font = '700 ' + px + 'px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          var x = (l.xPct / 100) * w;
          var y = (l.yPct / 100) * h;
          if (l.pill) {
            var m = ctx.measureText(l.text);
            var pw = m.width + px * 0.9;
            var ph = px * 1.45;
            ctx.fillStyle = 'rgba(18, 20, 26, 0.76)';
            ctx.beginPath();
            ctx.roundRect(x - pw / 2, y - ph / 2, pw, ph, ph / 2);
            ctx.fill();
          }
          if (l.stroke) {
            ctx.lineWidth = Math.max(2, px * 0.12);
            ctx.strokeStyle = 'rgba(0,0,0,0.72)';
            ctx.strokeText(l.text, x, y);
          }
          ctx.fillStyle = l.color || '#FFFFFF';
          ctx.fillText(l.text, x, y);
        });
        c.toBlob(function(blob) {
          if (!blob) return;
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = ${JSON.stringify(`${shareRecord.title || 'poster'}-改字定稿.png`)};
          a.click();
          setTimeout(function(){ URL.revokeObjectURL(url); }, 600);
        }, 'image/png');
      });

      renderOverlay();
    })();
  </script>` : ''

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
      background: #14161B;
      color: #F1F5F9;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 16px;
    }
    .card {
      width: min(780px, 100%);
      background: #1C1F27;
      border: 1px solid rgba(255,255,255,0.09);
      border-radius: 18px;
      padding: 16px;
      display: grid;
      gap: 14px;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .title-group { display: grid; gap: 4px; }
    h1 { margin: 0; font-size: 18px; font-weight: 700; text-wrap: balance; }
    .meta { font-size: 12px; color: #94A3B8; }
    .badge-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .trust-pill {
      font-size: 11px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(75, 123, 245, 0.14);
      color: #93B4FA;
      border: 1px solid rgba(75, 123, 245, 0.28);
    }
    .locked-pill {
      font-size: 11px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.15);
      color: #6EE7B7;
      border: 1px solid rgba(16, 185, 129, 0.32);
      font-weight: 600;
    }
    .stage {
      background: #0F1115;
      border-radius: 14px;
      overflow: hidden;
      display: grid;
      gap: 12px;
      padding: 12px;
    }
    .pair {
      display: grid;
      grid-template-columns: ${hasBefore && !isLiveCopy ? 'repeat(auto-fit, minmax(240px, 1fr))' : '1fr'};
      gap: 12px;
    }
    figure { margin: 0; display: grid; gap: 6px; justify-items: center; }
    figcaption { font-size: 11px; color: #94A3B8; justify-self: start; }
    .live-stage-box { position: relative; display: inline-block; max-width: 100%; }
    img {
      display: block;
      max-width: 100%;
      max-height: 70dvh;
      object-fit: contain;
      border-radius: 10px;
      background: repeating-conic-gradient(#27272A 0% 25%, #1F1F23 0% 50%) 50% / 16px 16px;
    }
    .live-overlay-layer { position: absolute; inset: 0; pointer-events: none; overflow: hidden; border-radius: 10px; }
    .live-node {
      position: absolute;
      transform: translate(-50%, -50%);
      font-weight: 700;
      text-align: center;
      white-space: nowrap;
      max-width: 92%;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .live-node.stroke { text-shadow: 0 2px 8px rgba(0,0,0,0.85), 0 0 3px rgba(0,0,0,0.9); }
    .live-node.pill { padding: 5px 14px; border-radius: 999px; background: rgba(18, 20, 26, 0.78); }
    .live-editor-panel {
      background: #232732;
      border: 1px solid rgba(255,255,255,0.09);
      border-radius: 12px;
      padding: 12px;
      display: grid;
      gap: 10px;
    }
    .live-editor-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
    .copy-inputs { display: grid; gap: 8px; }
    .copy-field { display: grid; gap: 4px; font-size: 11.5px; color: #94A3B8; }
    .copy-field input {
      width: 100%;
      padding: 8px 11px;
      border-radius: 8px;
      border: 1px solid rgba(255,255,255,0.14);
      background: #14161B;
      color: #F8FAFC;
      font-size: 16px;
    }
    .dl-btn {
      border: 0;
      border-radius: 9px;
      padding: 9px 16px;
      background: #4B7BF5;
      color: #FFFFFF;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .prompt {
      margin: 0;
      font-size: 13px;
      line-height: 1.6;
      color: #CBD5E1;
      text-wrap: pretty;
    }
    footer {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 11px;
      color: #64748B;
      border-top: 1px solid rgba(255,255,255,0.08);
      padding-top: 10px;
    }
  </style>
</head>
<body>
  <main class="card">
    <header>
      <div class="title-group">
        <h1>${title}</h1>
        <span class="meta">${brandName} · ${escapeHtml(dimensions)}</span>
      </div>
      <div class="badge-row">
        <span class="trust-pill">🛡️ 原物像素级防伪锚定 · ${isLiveCopy ? '免 PS 活字交付卡' : '印前矢量审稿台'}</span>
        ${isClientLocked ? `<span class="locked-pill">✓ ${lockedNote}</span>` : ''}
      </div>
    </header>
    <section class="stage" aria-label="作品预览">
      <div class="pair">
        ${hasBefore && !isLiveCopy ? `<figure><figcaption>实拍原图对照（双指放大核验包装细节）</figcaption><img src="${escapeHtml(shareRecord.before_data_url)}" alt="原始素材" /></figure>` : ''}
        <figure>
          <figcaption>${isLiveCopy ? '底图已像素锁死，修改下方文案即可实时预览并导出高清 PNG' : (hasBefore ? '精修定稿方案（长按图片可保存或转发微信）' : '高清定稿大图（长按图片可保存或转发微信）')}</figcaption>
          <div class="live-stage-box">
            <img id="live-base-img" src="${escapeHtml(shareRecord.after_data_url)}" alt="${title}" />
            ${isLiveCopy ? '<div id="live-overlay-nodes" class="live-overlay-layer"></div>' : ''}
          </div>
        </figure>
      </div>
    </section>
    ${isLiveCopy ? `
    <section class="live-editor-panel" aria-label="自助文案微调">
      <div class="live-editor-head">
        <strong>自助微调促销文案 / 价格签（本地无损合成）</strong>
        <button id="live-download-btn" type="button" class="dl-btn">下载改字后高清 PNG</button>
      </div>
      <div id="live-copy-inputs" class="copy-inputs"></div>
    </section>` : `<p class="prompt">${excerpt}</p>`}
    <footer>
      <span>${brandName} · 商业视觉交付凭证</span>
      <span>实物丝印与主体轮廓锚定保护</span>
    </footer>
  </main>${liveCopyScript}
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
