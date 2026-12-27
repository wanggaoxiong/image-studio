// Only release formats published by Studio. Ignore unrecognized tags rather than guessing.
function version(value) {
  const m = /^v?(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})(?:-(beta|rc)\.(0|[1-9]\d{0,7}))?$/.exec(value)
  return m && [+m[1],+m[2],+m[3],m[4] === 'beta' ? 0 : m[4] === 'rc' ? 1 : 2,Number(m[5] || 0)]
}
function compare(a,b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}
export function availableReleases(list, current, channel = 'stable') {
  const installed = version(current)
  if (!installed) return []
  return list.filter(r => {
    const v = version(r.tag)
    return v && r.tag.startsWith('v') && !r.draft && (channel === 'beta' || (!r.prerelease && v[3] === 2)) && compare(v,installed) > 0
  }).sort((a,b) => compare(version(b.tag),version(a.tag)))
}
