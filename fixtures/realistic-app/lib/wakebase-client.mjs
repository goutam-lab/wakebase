const lastSentByToken = new Map()

export function resetActivitySuppressionForTests() {
  lastSentByToken.clear()
}

function isSupabaseSuccess(res) {
  if (!res || typeof res !== 'object') return false
  return res.error === null || res.error === undefined
    ? 'data' in res || (typeof res.status === 'number' && res.status >= 200 && res.status < 300)
    : false
}

function emitActivitySignal(options) {
  const cloudUrl = options.cloudUrl?.replace(/\/$/, '')
  const token = options.projectToken
  const allowHttp = options.allowInsecureLocalTest === true
  if (!cloudUrl || !token || (!/^https:\/\//.test(cloudUrl) && !allowHttp)) return

  const nowMs = options.now ? options.now() : Date.now()
  const suppressMs = options.suppressMs ?? 5 * 60 * 1000
  const prev = lastSentByToken.get(token) ?? 0
  if (nowMs - prev < suppressMs) return
  lastSentByToken.set(token, nowMs)

  const fetcher = options.fetcher ?? globalThis.fetch
  const p = Promise.resolve()
    .then(() =>
      fetcher(`${cloudUrl}/v1/activity`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(1500)
      })
    )
    .catch(() => {
      // Never fail an application request when WakeBase Cloud is unavailable.
    })

  if (options.waitUntil) {
    try {
      options.waitUntil(p)
    } catch {}
  }
}

function wrapBuilder(builder, options) {
  return new Proxy(builder, {
    get(target, prop, receiver) {
      if (prop === 'then') {
        const origThen = Reflect.get(target, 'then', target)
        if (typeof origThen !== 'function') return origThen
        return (onFulfilled, onRejected) =>
          origThen.call(
            target,
            res => {
              if (isSupabaseSuccess(res)) emitActivitySignal(options)
              return onFulfilled ? onFulfilled(res) : res
            },
            onRejected
          )
      }
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      return (...args) => {
        const next = value.apply(target, args)
        return next && typeof next === 'object' ? wrapBuilder(next, options) : next
      }
    }
  })
}

export function wrapSupabaseClient(client, options) {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      if (prop === 'from' || prop === 'rpc') {
        return (...args) => {
          const builder = value.apply(target, args)
          return builder && typeof builder === 'object' ? wrapBuilder(builder, options) : builder
        }
      }
      return value.bind(target)
    }
  })
}
