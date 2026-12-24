// Decides who may reach the server. On this computer nobody signs in. Online, one shared password is required.
import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import express from 'express'
import { z } from 'zod'

export interface Online { hosts: string[]; password: string }

const SHORTEST = 12
const COOKIE = '__Host-firetwin', DAYS = 30
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/** Online when a public address is set. Render sets RENDER_EXTERNAL_HOSTNAME by itself; PUBLIC_HOST adds your own domains. */
export function onlineFrom(env: NodeJS.ProcessEnv = process.env): Online | null {
  const hosts = `${env.RENDER_EXTERNAL_HOSTNAME ?? ''},${env.PUBLIC_HOST ?? ''}`.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  if (!hosts.length) {
    if (env.RENDER) throw new Error('Render did not give a public address. Set PUBLIC_HOST, such as firetwin.onrender.com.')
    return null
  }
  const password = env.APP_PASSWORD ?? ''
  if (password.length < SHORTEST) throw new Error(`Set APP_PASSWORD to at least ${SHORTEST} characters. Without it, anyone with the link could open and delete every plan.`)
  if (env.NODE_ENV !== 'production') throw new Error('Run "pnpm build", then "pnpm start", to put FireTwin online. The development server is for this computer only.')
  return { hosts, password }
}

/** Refuses unknown addresses, answers the sign-in requests, and lets nothing else past without a valid sign-in. */
export function gate(online: Online | null, slow = 1000) {
  const r = express.Router()
  r.use((req, res, next) => {
    const host = (req.headers.host ?? '').toLowerCase()
    if (online ? online.hosts.includes(host) : LOCAL.test(host)) return next()
    res.status(403).json({ error: online ? 'This address is not allowed.' : 'Only available on this computer.' })
  })
  r.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
  if (!online) {
    r.get('/session', (_req, res) => { res.json({ needed: false, in: true }) })
    return r
  }

  // Made from the password, so changing the password signs everyone out.
  const key = scryptSync(online.password, 'firetwin sign-in', 32)
  const mac = (v: string) => createHmac('sha256', key).update(v).digest()
  const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)
  const signedIn = (cookies = '') => {
    const v = cookies.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1).split('.')
    return v?.length === 2 && same(Buffer.from(v[1], 'base64url'), mac(`until ${v[0]}`)) && Number(v[0]) > Date.now()
  }
  const cookie = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const

  r.get('/session', (req, res) => { res.json({ needed: true, in: signedIn(req.headers.cookie) }) })
  let wrong = 0
  r.post('/login', express.json({ limit: '2kb' }), async (req, res) => {
    // Wrong guesses are slow and few at a time, so passwords cannot be tried by the thousand.
    if (wrong >= 5) { res.status(429).json({ error: 'Too many wrong passwords. Wait a moment, then try again.' }); return }
    const q = z.strictObject({ password: z.string().max(500) }).safeParse(req.body)
    if (!q.success || !same(mac(`password ${q.data.password}`), mac(`password ${online.password}`))) {
      wrong++
      try { await wait(slow) } finally { wrong-- }
      res.status(401).json({ error: 'That password is not right.' })
      return
    }
    const until = String(Date.now() + DAYS * 864e5)
    res.cookie(COOKIE, `${until}.${mac(`until ${until}`).toString('base64url')}`, { ...cookie, maxAge: DAYS * 864e5 }).status(204).end()
  })
  r.post('/logout', (_req, res) => { res.clearCookie(COOKIE, cookie).status(204).end() })
  r.use((req, res, next) => {
    if (signedIn(req.headers.cookie)) return next()
    res.status(401).json({ error: 'Sign in to continue.' })
  })
  return r
}
