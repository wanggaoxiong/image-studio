import React, { useState, useRef, useEffect } from 'react'
import { StudioDialog } from '../components/StudioDialog.jsx'
import { serviceRequest } from '../components/workflow/ServiceCenter.jsx'
import { preview } from '../commerce/vision.js'
import { similar } from './intelligence.js'
export function VisionAction({ item, query, onAnswer, busy, run, disabled }) {
  const [confirm, show] = useState(false),
    tags = !!item
  const title = tags ? 'AI 建议标签' : 'AI 理解搜索'
  function ask() {
    run(async () => {
      show(false)
      const mode = tags ? 'tags' : 'search'
      const images = tags ? [await preview(item.src, false, 1400000)] : []
      const answer = await serviceRequest('/api/commerce/director', {
        mode,
        images,
        description: tags ? '仅分析此图可见内容' : query,
      })
      onAnswer(answer)
    })
  }
  return (
    <>
      <button disabled={disabled || busy} onClick={() => show(true)}>
        {title}
      </button>
      {confirm && (
        <StudioDialog
          title={title}
          close={() => show(false)}
          footer={
            <>
              <button onClick={() => show(false)}>取消</button>
              <button className="sd-primary" onClick={ask}>
                确认分析
              </button>
            </>
          }
        >
          <p>
            {tags
              ? '仅将当前图片的压缩预览发送到已配置的多模态服务。标签需手动确认，不会修改商品事实。'
              : '只发送搜索句子，不上传资产库或图片。模型提取关键词和状态，在本项目内检索。'}
            本次请求 1 次，可能单独计费。
          </p>
        </StudioDialog>
      )}
    </>
  )
}
export function SimilarAction({ item, rows, onResult, run, busy, tell }) {
  const cache = useRef(new Map()),
    controller = useRef(null),
    [progress, stage] = useState('')
  useEffect(() => () => controller.current?.abort(), [])
  function start() {
    run(async () => {
      controller.current = new AbortController()
      stage('准备中')
      try {
        const { ids, skipped } = await similar(item, rows, cache.current, controller.current.signal, stage)
        onResult(ids)
        tell(`按本地色彩与构图相近度排序 · ${ids.length} 张 · 跳过 ${skipped} 张，不代表同款`)
      } finally {
        stage('')
      }
    })
  }
  return progress ? (
    <button onClick={() => controller.current?.abort()}>{progress} · 停止</button>
  ) : (
    <button disabled={busy} onClick={start}>
      查找相似图 · 本地
    </button>
  )
}
export function BrandRules({ library, write, busy, readOnly, run }) {
  const [draft, set] = useState(library.brand || '')
  return (
    <div className="al-box">
      <h3>项目品牌规范</h3>
      <p>供本项目的 AI 视觉总监策划整套分镜时参考。仅在确认策划后发送，不改写已定稿图。</p>
      <textarea
        aria-label="项目品牌规范"
        value={draft}
        readOnly={readOnly}
        rows="3"
        maxLength={480}
        placeholder="例如：白底图固定展示完整外侧，户外静物避免模特入镜。"
        onChange={(e) => set(e.target.value)}
      />
      {!readOnly && (
        <button
          disabled={busy || draft === (library.brand || '')}
          onClick={() => run(() => write({ ...library, brand: draft.trim() }))}
        >
          保存品牌规范
        </button>
      )}
    </div>
  )
}
