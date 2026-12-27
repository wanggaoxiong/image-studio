import './lan-polyfill.js'
import React from 'react'
import ReactDOM from 'react-dom/client'
import ProjectWorkspace from './components/ProjectWorkspace.jsx'

if (import.meta.env.PROD && typeof window !== 'undefined' && !window.desktopBridge && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

ReactDOM.createRoot(document.getElementById('app')).render(
  <React.StrictMode>
    <ProjectWorkspace />
  </React.StrictMode>,
)
