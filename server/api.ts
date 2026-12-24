import { randomUUID } from 'node:crypto'
import { finished } from 'node:stream/promises'
import express, { type NextFunction, type Request, type Response } from 'express'
import { GridFSBucket, MongoError, type Db, type ObjectId } from 'mongodb'
import { z } from 'zod'
import { newBurn, work, type BurnSummary, type PlanDetail, type PlanSummary, type Work } from './schema'

interface PlanDoc { _id: string; name: string; fileId: ObjectId; fileType: string; work: Work | null; burns: number; createdAt: Date; updatedAt: Date }
interface BurnDoc extends Omit<BurnSummary, 'id' | 'createdAt'> { _id: string; recordingId: ObjectId; createdAt: Date }

const TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

class HttpError extends Error { constructor(public status: number, message: string) { super(message) } }

export function createApi(db: Db) {
  const plans = db.collection<PlanDoc>('plans'), burns = db.collection<BurnDoc>('burns')
  const files = new GridFSBucket(db, { bucketName: 'planFiles' }), recordings = new GridFSBucket(db, { bucketName: 'recordings' })

  // Built on first use, so the server can start before MongoDB does.
  let indexes: Promise<unknown> | null = null
  const ready = () => (indexes ??= Promise.all([
    plans.createIndex({ updatedAt: -1 }),
    burns.createIndex({ planId: 1, n: 1 }, { unique: true }),
  ]).catch((e) => { indexes = null; throw e }))

  const store = async (bucket: GridFSBucket, name: string, data: Buffer) => {
    const s = bucket.openUploadStream(name)
    s.end(data)
    await finished(s)
    return s.id
  }
  const getPlan = async (id: string) => {
    const p = await plans.findOne({ _id: id })
    if (!p) throw new HttpError(404, 'There is no plan with this ID.')
    return p
  }
  const detail = (p: PlanDoc): PlanDetail => ({ id: p._id, name: p.name, work: p.work, burns: p.burns, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString() })
  const burnOut = ({ _id, recordingId, createdAt, ...b }: BurnDoc): BurnSummary => ({ id: _id, ...b, createdAt: createdAt.toISOString() })

  const api = express.Router()
  api.use((req, _res, next) => {
    // Refuses requests that reach this computer through someone else's domain name.
    if (!LOCAL.test(req.headers.host ?? '')) throw new HttpError(403, 'Only available on this computer.')
    next()
  })
  api.use(async (_req, res, next) => { res.set('Cache-Control', 'no-store'); await ready(); next() })

  api.get('/plans', async (_req, res) => {
    const list = await plans.find({}, { projection: { name: 1, burns: 1, createdAt: 1, updatedAt: 1, 'work.toFix': 1, 'work.settings.use': 1 } }).sort({ updatedAt: -1 }).limit(500).toArray()
    res.json(list.map((p): PlanSummary => ({
      id: p._id, name: p.name, use: p.work?.settings.use ?? null, toFix: p.work?.toFix ?? null, burns: p.burns,
      createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    })))
  })

  api.post('/plans', express.raw({ type: TYPES, limit: '50mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(415, 'Use a PNG, JPG, SVG or PDF floor plan.')
    const name = z.string().trim().min(1).max(200).parse(req.query.name)
    const fileId = await store(files, name, req.body)
    const now = new Date()
    const doc: PlanDoc = { _id: randomUUID(), name, fileId, fileType: req.headers['content-type']!.split(';')[0], work: null, burns: 0, createdAt: now, updatedAt: now }
    try { await plans.insertOne(doc) } catch (e) { await files.delete(fileId).catch(() => {}); throw e }
    res.status(201).json(detail(doc))
  })

  api.get('/plans/:id', async (req, res) => { res.json(detail(await getPlan(req.params.id))) })

  api.get('/plans/:id/file', async (req, res) => {
    const p = await getPlan(req.params.id)
    // An uploaded SVG can hold scripts, so it must never open as a page on this site.
    res.set({ 'Content-Type': p.fileType, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox', 'Content-Disposition': 'attachment' })
    await send(files, p.fileId, res)
  })

  api.put('/plans/:id', express.json({ limit: '10mb' }), async (req, res) => {
    const r = await plans.updateOne({ _id: req.params.id }, { $set: { work: work.parse(req.body), updatedAt: new Date() } })
    if (!r.matchedCount) throw new HttpError(404, 'There is no plan with this ID.')
    res.status(204).end()
  })

  api.get('/plans/:id/burns', async (req, res) => {
    await getPlan(req.params.id)
    res.json((await burns.find({ planId: req.params.id }).sort({ n: 1 }).toArray()).map(burnOut))
  })

  api.post('/plans/:id/burns', express.json({ limit: '40mb' }), async (req, res) => {
    const { recording, ...b } = newBurn.parse(req.body)
    await getPlan(req.params.id)
    const recordingId = await store(recordings, req.params.id, Buffer.from(recording, 'base64'))
    try {
      // Taking the number from the plan keeps it unique when two burns finish together.
      const p = await plans.findOneAndUpdate({ _id: req.params.id }, { $inc: { burns: 1 }, $set: { updatedAt: new Date() } }, { returnDocument: 'after' })
      if (!p) throw new HttpError(404, 'There is no plan with this ID.')
      const doc: BurnDoc = { _id: randomUUID(), planId: p._id, n: p.burns, ...b, recordingId, createdAt: new Date() }
      await burns.insertOne(doc)
      res.status(201).json(burnOut(doc))
    } catch (e) { await recordings.delete(recordingId).catch(() => {}); throw e }
  })

  api.get('/plans/:id/burns/:burn/recording', async (req, res) => {
    const b = await burns.findOne({ _id: req.params.burn, planId: req.params.id })
    if (!b) throw new HttpError(404, 'There is no burn with this ID.')
    res.set('Content-Type', 'application/octet-stream')
    await send(recordings, b.recordingId, res)
  })

  api.use(() => { throw new HttpError(404, 'Not found.') })
  api.use((e: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(e)
    const [status, message] = e instanceof HttpError ? [e.status, e.message]
      : e instanceof z.ZodError ? [400, `Invalid data: ${e.issues[0]?.path.join('.')} ${e.issues[0]?.message}`]
      : e instanceof MongoError && /ServerSelection|Network|NotConnected|Topology/.test(e.name) ? [503, 'MongoDB is not running. Start it, then try again.']
      : typeof (e as { status?: unknown })?.status === 'number' ? [(e as { status: number }).status, 'The request could not be read. The file may be too large.']
      : [500, 'Something went wrong on the server.']
    if (status === 500) console.error(e)
    res.status(status).json({ error: message })
  })
  return api
}

function send(bucket: GridFSBucket, id: ObjectId, res: Response) {
  return new Promise<void>((done, fail) => { bucket.openDownloadStream(id).on('error', fail).pipe(res).on('finish', done).on('close', done) })
}
