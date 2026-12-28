import React, { useEffect, useState, useRef } from 'react'
import { prepareSubject } from './imaging.js'
import { readImage } from '../imageDelivery.js'
import { alignProduct, comparePatch, referenceGrid, resultGrid } from '../../shared/commerce-inspection.mjs'

function samples(canvas, size) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')
  ctx.drawImage(canvas, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size).data
}
async function compare(p, result, reference) {
  const ref = await prepareSubject({ ...p, alphaBlend: 'local' }, 'alpha', reference),
    out = await readImage(result.src)
  const box = ref.bounds,
    size = Math.max(box.width, box.height) / 0.9
  const cut = document.createElement('canvas')
  cut.width = cut.height = 512
  cut
    .getContext('2d')
    .drawImage(
      ref.canvas,
      box.x + box.width / 2 - size / 2,
      box.y + box.height / 2 - size / 2,
      size,
      size,
      0,
      0,
      512,
      512,
    )
  const fit = alignProduct(samples(cut, referenceGrid), samples(out.canvas, resultGrid))
  if (!fit) return null
  const aligned = document.createElement('canvas')
  aligned.width = aligned.height = 512
  aligned
    .getContext('2d')
    .drawImage(
      out.canvas,
      fit.left * out.width,
      fit.top * out.height,
      fit.size * out.width,
      fit.size * out.height,
      0,
      0,
      512,
      512,
    )
  return { cut, aligned, fit }
}
export default function Inspection({ item, result, reference }) {
  const [data, setData] = useState(),
    [at, point] = useState([256, 256]),
    [patch, setPatch] = useState(null)
  const map = useRef(),
    left = useRef(),
    right = useRef()
  useEffect(() => {
    let live = true
    compare(item, result, reference)
      .catch(() => null)
      .then((value) => {
        if (live) setData(value)
      })
    return () => {
      live = false
    }
  }, [result.src, reference, item.photos, item.tolerance, item.protectLight, item.removeShadow, item.category])
  useEffect(() => {
    if (!data) return
    const [x, y] = at,
      ctx = map.current.getContext('2d')
    ctx.clearRect(0, 0, 512, 512)
    ctx.drawImage(data.cut, 0, 0)
    ctx.strokeStyle = '#ed682f'
    ctx.lineWidth = 6
    ctx.strokeRect(x - 48, y - 48, 96, 96)
    const crop = (el, source) => {
      const c = el.getContext('2d')
      c.clearRect(0, 0, 96, 96)
      c.drawImage(source, x - 48, y - 48, 96, 96, 0, 0, 96, 96)
      return c.getImageData(0, 0, 96, 96).data
    }
    setPatch(comparePatch(crop(left.current, data.cut), crop(right.current, data.aligned)))
  }, [data, at])
  const clamp = (v) => Math.max(48, Math.min(464, Math.round(v)))
  return (
    <section className="cm-inspection">
      <h3>
        商品保真检查 <small>本地比对 · 不调用模型</small>
      </h3>
      {data === undefined ? (
        <p>正在定位商品…</p>
      ) : data === null ? (
        <p>未能可靠对齐商品。请放大检查颜色、轮廓与商标，不要仅凭外观定稿。</p>
      ) : (
        <>
          <p>
            主体色差 {Math.round(data.fit.color)} / 255 ·{' '}
            {data.fit.color > 24 ? '色彩变化较大，请重点复核' : '请核实光线与实物色差'} ·{' '}
            {data.fit.contrast < 0.5 ? '轮廓对齐较弱，检查结构变化' : '已定位近似轮廓'}
          </p>
          <div className="cm-patches">
            <button
              type="button"
              aria-label="选择商标或细节位置"
              onClick={(e) => {
                if (!e.detail) return
                const r = map.current.getBoundingClientRect()
                point([clamp(((e.clientX - r.left) * 512) / r.width), clamp(((e.clientY - r.top) * 512) / r.height)])
              }}
              onKeyDown={(e) => {
                if (!e.key.startsWith('Arrow')) return
                e.preventDefault()
                point(([x, y]) => [
                  clamp(x + (e.key === 'ArrowLeft' ? -12 : e.key === 'ArrowRight' ? 12 : 0)),
                  clamp(y + (e.key === 'ArrowUp' ? -12 : e.key === 'ArrowDown' ? 12 : 0)),
                ])
              }}
            >
              <canvas width="512" height="512" ref={map} />
              点击原图选区
            </button>
            <div>
              <canvas width="96" height="96" ref={left} />
              原图局部
            </div>
            <div>
              <canvas width="96" height="96" ref={right} />
              成图局部
            </div>
          </div>
          <p>
            {patch
              ? `选区明显变化像素 ${patch.changed}%${patch.changed >= 25 ? ' · 请重点复核标志与纹理' : ''}`
              : '请将方框移至商品上'}
            。只估算颜色和轮廓，视角与光线会影响结果，不识别商标真伪。
          </p>
        </>
      )}
    </section>
  )
}
