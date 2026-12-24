// Where plans are kept. The address comes from the shell, then .env, then the MongoDB on this computer.
import { readFileSync } from 'node:fs'
import dns from 'node:dns/promises'
import { parseEnv } from 'node:util'

export interface Where { uri: string; name: string; local: boolean }

export function databaseFrom(file = '.env', shell: NodeJS.ProcessEnv = process.env): Where {
  let env: NodeJS.Dict<string> = {}
  try { env = parseEnv(readFileSync(file, 'utf8')) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  const get = (k: string) => shell[k]?.trim() || env[k]?.trim()
  const uri = get('MONGODB_URI') || 'mongodb://127.0.0.1:27017'
  const hosts = uri.replace(/^[a-z+]+:\/\//, '').replace(/^[^/]*@/, '').split(/[/?]/)[0].split(',')
  return { uri, name: get('MONGODB_DB') || 'firetwin', local: hosts.every((h) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h)) }
}

type Lookup = Pick<typeof dns, 'resolveSrv' | 'resolveTxt'>

/**
 * An Atlas address (mongodb+srv) needs two DNS lookups: one for the servers and one, of type TXT, for two settings.
 * Some networks drop the second, and then the driver can never connect. In that case this writes the servers and settings out in full.
 */
export async function reachable(uri: string, look: Lookup = dns, wait = 2500): Promise<string> {
  if (!uri.startsWith('mongodb+srv://')) return uri
  const u = new URL(uri), [servers, settings] = await Promise.all([
    look.resolveSrv(`_mongodb._tcp.${u.hostname}`).catch(() => []),
    Promise.race([look.resolveTxt(u.hostname).then(() => true, (e) => e.code === 'ENODATA' || e.code === 'ENOTFOUND'), new Promise<boolean>((r) => setTimeout(r, wait, false).unref())]),
  ])
  // Only servers under the address's own domain, as the driver itself insists.
  const home = `.${u.hostname.split('.').slice(1).join('.')}`
  if (settings || !servers.length || !servers.every((s) => s.name.endsWith(home))) return uri
  if (!u.searchParams.has('tls') && !u.searchParams.has('ssl')) u.searchParams.set('tls', 'true')
  if (u.username && !u.searchParams.has('authSource')) u.searchParams.set('authSource', 'admin')
  return `mongodb://${u.username ? `${u.username}:${u.password}@` : ''}${servers.map((s) => `${s.name}:${s.port}`).join(',')}${u.pathname || '/'}?${u.searchParams}`
}
