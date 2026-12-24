// One local server for the pages and the API. Listens on this computer only.
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import express from 'express'
import { MongoClient } from 'mongodb'
import { createApi } from './api'

const PORT = Number(process.env.PORT ?? 5199)
const client = new MongoClient(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 2500, ignoreUndefined: true })
const app = express()
app.disable('x-powered-by')
const server = createServer(app)

app.use('/api', createApi(client.db(process.env.MONGODB_DB ?? 'firetwin')))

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

server.listen(PORT, '127.0.0.1', () => console.log(`FireTwin: http://localhost:${PORT}`))
client.db().command({ ping: 1 }).then(() => console.log('MongoDB connected'), () => console.error('MongoDB is not running. Pages will load, but nothing can be saved until it starts.'))

for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await client.close().catch(() => {}); process.exit(0) })
