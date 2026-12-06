let sessionPromise
export function getSessionToken() {
  sessionPromise ||= fetch('/api/session', { credentials: 'same-origin' }).then(async (response) => {
    if (!response.ok) throw new Error('本地会话初始化失败，请重新打开应用。')
    return (await response.json()).token
  }).catch((error) => { sessionPromise = null; throw error })
  return sessionPromise
}

export async function apiFetch(url, options = {}) {
  const token = await getSessionToken()
  const headers = new Headers(options.headers)
  headers.set('X-Image-Studio-Token', token)
  const response = await fetch(url, { ...options, headers, credentials: 'same-origin' })
  if (response.status === 401) sessionPromise = null
  return response
}
