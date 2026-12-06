import React, { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../../api.js'

// Pause-tolerant Hybrid Voice Draft Capsule (0ms Local Web Speech + Optional Cloud gpt-4o-transcribe polish).
// Strictly writes into an editable draft buffer: NEVER overwrites prompt directly and NEVER auto-submits generation.
export default function VoiceDraftCapsule({ onInsert, disabled = false }) {
  const [open, setOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [draft, setDraft] = useState('')
  const [interim, setInterim] = useState('')
  const [sourceBadge, setSourceBadge] = useState('')
  const [hint, setHint] = useState('')
  const [undoToken, setUndoToken] = useState(null)

  const recognitionRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const audioChunksRef = useRef([])
  const keepListeningRef = useRef(false)
  const pauseTimerRef = useRef(null)
  const undoTimerRef = useRef(null)

  const stopAllHardware = () => {
    keepListeningRef.current = false
    clearTimeout(pauseTimerRef.current)
    try { recognitionRef.current?.stop() } catch {}
    recognitionRef.current = null
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop()
      }
    } catch {}
    mediaRecorderRef.current = null
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      mediaStreamRef.current = null
    }
    setRecording(false)
    setPausing(false)
    setInterim('')
  }

  useEffect(() => () => {
    stopAllHardware()
    clearTimeout(undoTimerRef.current)
  }, [])

  async function tryCloudTranscribe(blob) {
    if (!blob || blob.size < 1200) return
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const text = String(reader.result || '')
          resolve(text.includes(',') ? text.split(',')[1] : '')
        }
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
      })
      if (!base64) return
      const res = await apiFetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType: blob.type || 'audio/webm',
          language: 'zh',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.ok && data.text) {
        setDraft((prev) => {
          // If local speech produced nothing or cloud returned a richer punctuated transcript, apply cloud polish.
          if (!prev.trim()) return data.text
          return data.text.length >= prev.trim().length * 0.65 ? data.text : prev
        })
        setSourceBadge('云端 gpt-4o-transcribe 已校对')
      }
    } catch {
      // Silent fallback to local speech draft.
    }
  }

  async function startListening() {
    setHint('')
    const SpeechRec = typeof window !== 'undefined'
      ? (window.SpeechRecognition || window.webkitSpeechRecognition)
      : null

    let hasAnyChannel = false

    // Channel 1: 0ms Local Browser SpeechRecognition (continuous + pause-tolerant auto-restart)
    if (SpeechRec) {
      try {
        const rec = new SpeechRec()
        rec.lang = 'zh-CN'
        rec.continuous = true
        rec.interimResults = true
        rec.onresult = (event) => {
          setPausing(false)
          clearTimeout(pauseTimerRef.current)
          let finalChunk = ''
          let interimChunk = ''
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const piece = event.results[i][0]?.transcript || ''
            if (event.results[i].isFinal) finalChunk += piece
            else interimChunk += piece
          }
          if (finalChunk) {
            setDraft((prev) => `${prev}${prev && !/[\s，。！？,.!?]$/.test(prev) ? '，' : ''}${finalChunk.trim()}`)
            setSourceBadge((b) => b || '本机实时识别')
          }
          setInterim(interimChunk)
          // Gentle pause-and-think indicator after 2.2s of silence without cutting session!
          pauseTimerRef.current = setTimeout(() => {
            if (keepListeningRef.current) setPausing(true)
          }, 2200)
        }
        rec.onerror = (ev) => {
          if (ev.error === 'not-allowed') {
            setHint('麦克风权限未开启，请在浏览器地址栏允许麦克风访问，或直接在草稿框输入。')
            stopAllHardware()
          }
        }
        rec.onend = () => {
          // Auto-resume during creative thinking pauses until user explicitly clicks Stop!
          if (keepListeningRef.current) {
            try { rec.start() } catch {}
          }
        }
        rec.start()
        recognitionRef.current = rec
        hasAnyChannel = true
      } catch {
        // Continue to MediaRecorder fallback
      }
    }

    // Channel 2: Optional MediaRecorder for Cloud gpt-4o-transcribe refinement on stop
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        mediaStreamRef.current = stream
        audioChunksRef.current = []
        const recorder = new MediaRecorder(stream)
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data)
        }
        recorder.onstop = () => {
          const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
          audioChunksRef.current = []
          tryCloudTranscribe(blob)
        }
        recorder.start()
        mediaRecorderRef.current = recorder
        hasAnyChannel = true
      } catch {
        // Microphone denied or unavailable in headless browser
      }
    }

    if (!hasAnyChannel) {
      setHint('当前浏览器环境暂不支持语音采集，您可在此草稿盒分段整理思路后插入提示词。')
      return
    }
    keepListeningRef.current = true
    setRecording(true)
  }

  function toggleVoiceCapsule() {
    if (!open) {
      setOpen(true)
      startListening()
    } else if (recording) {
      stopAllHardware()
    } else {
      setOpen(false)
    }
  }

  function commitDraft(mode = 'append') {
    const combined = `${draft}${interim ? ` ${interim}` : ''}`.trim()
    if (!combined) return
    stopAllHardware()
    const revert = onInsert?.(combined, mode)
    setDraft('')
    setInterim('')
    setOpen(false)
    if (typeof revert === 'function') {
      clearTimeout(undoTimerRef.current)
      setUndoToken(() => revert)
      undoTimerRef.current = setTimeout(() => setUndoToken(null), 4500)
    }
  }

  return (
    <div className="voice-capsule-anchor">
      <div className="voice-trigger-group">
        {undoToken && (
          <button
            type="button"
            className="voice-undo-pill"
            onClick={() => { undoToken(); setUndoToken(null) }}
          >
            ↩ 撤回语音插入
          </button>
        )}
        <button
          type="button"
          disabled={disabled}
          aria-pressed={open}
          aria-label="语音草稿输入"
          className={`voice-trigger-btn ${recording ? 'recording' : ''}`}
          onClick={toggleVoiceCapsule}
          title="支持边想边说，停顿不会中断或自动扣费"
        >
          <span aria-hidden="true">{recording ? '●' : '🎙️'}</span>
          {recording ? (pausing ? '思考停顿中…' : '聆听中') : '语音草稿'}
        </button>
      </div>

      {open && (
        <div className="voice-draft-popover" role="region" aria-label="语音思考草稿舱">
          <div className="voice-draft-head">
            <span>
              {recording
                ? (pausing ? '⏸ 思考停顿保持中，继续口述或直接修改文字…' : '🎙️ 正在聆听 · 停顿不会抢跑提交')
                : '语音草稿（确认后才写入提示词，不会自动生图）'}
            </span>
            {sourceBadge && <small>{sourceBadge}</small>}
          </div>

          <textarea
            rows={3}
            aria-label="语音草稿内容"
            value={interim ? `${draft}${draft ? ' ' : ''}${interim}` : draft}
            onChange={(e) => { setInterim(''); setDraft(e.target.value) }}
            placeholder="口述你的画面构想、保留项或修改点；可随时停顿思考、手动改词…"
          />

          {hint && <small className="voice-draft-hint">{hint}</small>}

          <div className="voice-draft-actions">
            {recording ? (
              <button type="button" onClick={stopAllHardware}>完成口述</button>
            ) : (
              <button type="button" onClick={startListening}>继续口述</button>
            )}
            <div className="voice-draft-commit">
              <button
                type="button"
                disabled={!draft.trim() && !interim.trim()}
                onClick={() => commitDraft('cursor')}
              >
                插入光标处
              </button>
              <button
                type="button"
                className="primary-btn slim-btn"
                disabled={!draft.trim() && !interim.trim()}
                onClick={() => commitDraft('append')}
              >
                追加到提示词
              </button>
              <button
                type="button"
                onClick={() => { stopAllHardware(); setOpen(false) }}
              >
                收起
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
