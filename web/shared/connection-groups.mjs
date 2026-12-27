// Group saved deployments, not the catalog: a preset is never evidence of a live deployment.
export function endpointIdentity(profile) {
  const provider = profile.provider || 'azure-openai'
  const raw = String(profile.baseUrl || '').trim().replace(/\/+$/, '')
  try {
    const url = new URL(raw)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null
    const path = url.pathname.replace(/\/+$/, '')
    return { key: `${provider}:${url.origin}${path}`, label: `${url.host}${path}`, provider }
  } catch { return null }
}

export function groupConnections(profiles = []) {
  const groups = new Map()
  for (const profile of profiles) {
    const endpoint = endpointIdentity(profile) || { key:`unconfigured:${profile.id}`, label:'待配置 Endpoint', provider:profile.provider }
    if (!groups.has(endpoint.key)) groups.set(endpoint.key, { ...endpoint, profiles:[] })
    groups.get(endpoint.key).profiles.push(profile)
  }
  return [...groups.values()]
}
