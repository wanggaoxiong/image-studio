import React, { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../../api.js'

// Zero-CLS Inline Voice Dictation Controller (0ms Local Web Speech + Optional Cloud gpt-4o-transcribe polish).
// Fixed-width trigger button + inline live bar inside the prompt container -> 0px layout shift during pauses!
export function useVoiceDictation({ onInsert, disabled = false }) {
  const [recording, setRecording] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [draft, setDraft] = useState('')
  const [interim, setInterim] = useState('')
  const [hint, setHint] = useState('')
  const [undoToken, setUndoToken] = useState(null)

  const recognitionRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const audioChunksRef = useRef([])
  const keepListeningRef = useRef(false)
  const pauseTimerRef = useRef(null)
  const undoTimerRef = useRef(null)
  const latestTextRef = useRef('')
  latestTextRef.current = `${draft}${interim ? ` ${interim}` : ''}`.trim()

  const stopHardwareOnly = () => {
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
  }

  useEffect(() => () => {
    stopHardwareOnly()
    clearTimeout(undoTimerRef.current)
  }, [])

  async function tryCloudTranscribe(blob, applyReplace) {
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
        body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm', language: 'zh' }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.ok && data.text) {
        applyReplace?.(data.text)
      }
    } catch {
      // Keep local transcript silently
    }
  }

  function finishAndCommit(mode = 'append') {
    const textToInsert = latestTextRef.current
    let replaceCommitted = null
    if (textToInsert) {
      const result = onInsert?.(textToInsert, mode)
      const revertFn = typeof result === 'function' ? result : result?.revert
      replaceCommitted = result?.replace
      if (typeof revertFn === 'function') {
        clearTimeout(undoTimerRef.current)
        setUndoToken(() => revertFn)
        undoTimerRef.current = setTimeout(() => setUndoToken(null), 5000)
      }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      const rec = mediaRecorderRef.current
      rec.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' })
        audioChunksRef.current = []
        if (replaceCommitted) tryCloudTranscribe(blob, replaceCommitted)
      }
    }
    stopHardwareOnly()
    setDraft('')
    setInterim('')
  }

  function cancelDictation() {
    audioChunksRef.current = []
    if (mediaRecorderRef.current) mediaRecorderRef.current.onstop = null
    stopHardwareOnly()
    setDraft('')
    setInterim('')
    setHint('')
  }

  async function startListening() {
    if (disabled) return
    setHint('')
    setDraft('')
    setInterim('')
    const SpeechRec = typeof window !== 'undefined'
      ? (window.SpeechRecognition || window.webkitSpeechRecognition)
      : null

    let hasAnyChannel = false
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
          }
          setInterim(interimChunk)
          pauseTimerRef.current = setTimeout(() => {
            if (keepListeningRef.current) setPausing(true)
          }, 2200)
        }
        rec.onerror = (ev) => {
          if (ev.error === 'not-allowed') {
            setHint('请允许浏览器麦克风权限后再试')
            stopHardwareOnly()
          }
        }
        rec.onend = () => {
          if (keepListeningRef.current) {
            try { rec.start() } catch {}
          }
        }
        rec.start()
        recognitionRef.current = rec
        hasAnyChannel = true
      } catch {}
    }

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        mediaStreamRef.current = stream
        audioChunksRef.current = []
        const recorder = new MediaRecorder(stream)
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data)
        }
        recorder.start()
        mediaRecorderRef.current = recorder
        hasAnyChannel = true
      } catch {}
    }

    if (!hasAnyChannel) {
      setHint('当前环境不支持语音采集')
      return
    }
    keepListeningRef.current = true
    setRecording(true)
  }

  const toggle = () => {
    if (recording) finishAndCommit('append')
    else startListening()
  }

  return {
    recording,
    pausing,
    liveText: `${draft}${interim ? `${draft ? ' ' : ''}${interim}` : ''}`,
    hint,
    undoToken,
    toggle,
    finishAndCommit,
    cancelDictation,
    triggerUndo: () => {
      if (undoToken) {
        undoToken()
        setUndoToken(null)
      }
    },
  }
}

export default function VoiceDraftCapsule({ voice, disabled = false }) {
  return (
    <div className="voice-trigger-group">
      {voice.undoToken && !voice.recording && (
        <button type="button" className="voice-undo-pill" onClick={voice.triggerUndo}>
          ↩ 撤回
        </button>
      )}
      <button
        type="button"
        disabled={disabled}
        aria-pressed={voice.recording}
        aria-label="语音输入"
        className={`voice-trigger-btn ${voice.recording ? (voice.pausing ? 'recording pausing' : 'recording') : ''}`}
        onClick={voice.toggle}
        title="支持边想边说，停顿不断句、不自动扣费；再次点击完成写入"
      >
        <span className="voice-status-dot" aria-hidden="true" />
        <span>{voice.recording ? '完成口述' : '语音输入'}</span>
      </button>
    </div>
  )
}
