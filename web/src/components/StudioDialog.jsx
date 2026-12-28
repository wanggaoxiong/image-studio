import React, { useLayoutEffect, useRef, useState, createContext, useContext } from 'react'
import { createPortal } from 'react-dom'
import './studio-dialog.css'

export function StudioDialog({ title, subtitle, children, footer, close, busy }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      className="studio-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="sd-header">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button type="button" aria-label="关闭对话框" disabled={busy} onClick={close}>
          ×
        </button>
      </div>
      <div className="sd-body">{children}</div>
      <div className="sd-footer">{footer}</div>
    </dialog>,
    document.body,
  )
}
const ConfirmContext = createContext(null)
export const useConfirm = () => useContext(ConfirmContext)
export function ConfirmProvider({ children }) {
  const [request, show] = useState(null)
  const resolver = useRef(null)
  useLayoutEffect(
    () => () => {
      resolver.current?.(false)
      resolver.current = null
    },
    [],
  )
  function ask(options) {
    if (resolver.current) return Promise.resolve(false)
    return new Promise((resolve) => {
      resolver.current = resolve
      show(options)
    })
  }
  function settle(value) {
    const resolve = resolver.current
    resolver.current = null
    show(null)
    resolve?.(value)
  }
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {request && (
        <StudioDialog
          title={request.title}
          subtitle={request.subtitle}
          close={() => settle(false)}
          footer={
            <>
              <button type="button" onClick={() => settle(false)}>
                取消
              </button>
              <button type="button" className="sd-primary" onClick={() => settle(true)}>
                {request.submit || '确认继续'}
              </button>
            </>
          }
        >
          {request.content || <p className="sd-copy">{request.message}</p>}
        </StudioDialog>
      )}
    </ConfirmContext.Provider>
  )
}
