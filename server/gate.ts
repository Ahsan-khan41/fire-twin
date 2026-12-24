// Decides which addresses the server answers at. On this computer, only its own. Online, only its public address.
import type { RequestHandler } from 'express'

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/** The public addresses, or none on this computer. Render sets RENDER_EXTERNAL_HOSTNAME by itself; PUBLIC_HOST adds your own domains. */
export function publicHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const hosts = `${env.RENDER_EXTERNAL_HOSTNAME ?? ''},${env.PUBLIC_HOST ?? ''}`.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  if (!hosts.length && env.RENDER) throw new Error('Render did not give a public address. Set PUBLIC_HOST, such as firetwin.onrender.com.')
  if (hosts.length && env.NODE_ENV !== 'production') throw new Error('Run "pnpm build", then "pnpm start", to put FireTwin online. The development server is for this computer only.')
  return hosts
}

/** Refuses requests that arrive through someone else's domain name. */
export const gate = (hosts: string[]): RequestHandler => (req, res, next) => {
  const host = (req.headers.host ?? '').toLowerCase()
  if (hosts.length ? hosts.includes(host) : LOCAL.test(host)) return next()
  res.status(403).json({ error: hosts.length ? 'This address is not allowed.' : 'Only available on this computer.' })
}
