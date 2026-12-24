// One server for the pages and the API. Listens on this computer only, unless it is set up to be online (see gate.ts).
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import express from 'express'
import { MongoClient } from 'mongodb'
import { createApi } from './api'
import { databaseFrom, reachable } from './db'
import { publicHosts } from './gate'

const PORT = Number(process.env.PORT ?? 5199)
const hosts = publicHosts()
const where = databaseFrom(), place = where.local ? 'on this computer' : 'online'
const client = new MongoClient(await reachable(where.uri), { serverSelectionTimeoutMS: where.local ? 2500 : 10000, ignoreUndefined: true })
const app = express()
app.disable('x-powered-by')
const server = createServer(app)

// Lets Render see that the server is up. Says nothing about the plans.
app.get('/healthz', (_req, res) => { res.send('ok') })
app.use((_req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' }); next() })
app.use('/api', createApi(client.db(where.name), undefined, where.local, hosts))

// The offline text reader and its English word data, served from the installed packages.
const from = createRequire(import.meta.url), reader = from.resolve('tesseract.js/package.json')
const parts = { worker: join(dirname(reader), 'dist'), core: dirname(createRequire(reader).resolve('tesseract.js-core/package.json')), lang: join(dirname(from.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int') }
for (const [k, dir] of Object.entries(parts)) app.use(`/ocr/${k}`, express.static(dir, { maxAge: '1d', fallthrough: false }))

if (process.env.NODE_ENV === 'production') {
  const dist = resolve('dist')
  app.use(express.static(dist))
  app.use((_req, res) => res.sendFile('index.html', { root: dist }))
} else {
  const { createServer: createVite } = await import('vite')
  app.use((await createVite({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' })).middlewares)
}

server.listen(PORT, hosts.length ? '0.0.0.0' : '127.0.0.1', () => console.log(`FireTwin: ${hosts.length ? `https://${hosts[0]}` : `http://localhost:${PORT}`}`))
client.db(where.name).command({ ping: 1 }).then(() => console.log(`Database connected: ${where.name}, ${place}`), (e) => console.error(`The database ${place} cannot be reached (${(e as Error).name}). Pages will load, but nothing can be saved.`))

for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await client.close().catch(() => {}); process.exit(0) })
