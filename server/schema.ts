// What the API accepts and what MongoDB holds. The web app imports the types from here.
import { z } from 'zod'

const n = z.number().finite()
const at = { x: n, y: n }
const line = z.strictObject({ x0: n, y0: n, x1: n, y1: n })
const shortId = z.string().regex(/^[A-Z]\d{1,4}$/)
const cells = z.array(z.number().int().nonnegative()).max(20000)

export const settings = z.strictObject({
  use: z.enum(['shop', 'office', 'school', 'apartment', 'factory']),
  storeys: z.number().int().min(1).max(200),
  floor: z.enum(['ground', 'upper']),
  height: n.min(2).max(12),
  people: n.positive().max(100000).optional(),
  riser: n.positive().max(1000).optional(),
  sprinklers: z.boolean(),
  alarm: z.boolean(),
})

/** How the drawing was read, including manual corrections */
export const setup = z.strictObject({
  thick: z.number().int().min(1).max(16),
  edits: z.array(z.strictObject({ type: z.enum(['erase', 'wall', 'stair']), ...line.shape })).max(2000),
  scale: line,
  metres: n.positive().max(10000).nullable(),
  toggles: z.record(shortId, z.boolean()),
})

const exit = z.strictObject({
  id: shortId, kind: z.enum(['door', 'stair']), ...at, width: n.positive(), open: z.boolean(), added: z.boolean().optional(),
  cells, cut: cells.optional(), rect: z.strictObject({ ...at, w: n, h: n }).optional(), tread: n.optional(), risers: n.optional(),
})

/** One accepted fix. A design is the drawing plus its fixes in order. */
const patch = z.strictObject({
  addExits: z.array(exit).max(20).optional(),
  widen: z.array(z.strictObject({ id: shortId, width: n.positive() })).max(200).optional(),
  minDoor: n.positive().optional(),
  addEquipment: z.array(z.strictObject({ type: z.enum(['extinguisher', 'light', 'sign', 'callpoint', 'detector', 'sprinkler']), ...at })).max(20000).optional(),
  tread: z.array(z.strictObject({ id: shortId, tread: n.positive() })).max(200).optional(),
  sprinklers: z.boolean().optional(),
  alarm: z.boolean().optional(),
  riser: n.positive().optional(),
})

const fireSize = z.enum(['medium', 'fast', 'ultra'])

/** Everything about a plan that a person can change */
export const work = z.strictObject({
  setup, settings,
  patches: z.array(patch).max(200),
  fire: z.strictObject(at).nullable(),
  size: fireSize,
  /** Problems left at the last check; null when the design has not been checked since it changed */
  toFix: z.number().int().nonnegative().nullable(),
})

const time = n.nonnegative().nullable()
const count = z.number().int().nonnegative()
export const newBurn = z.strictObject({
  label: z.string().min(1).max(60),
  settings, size: fireSize, fire: z.strictObject(at), people: count,
  runs: z.array(z.strictObject({ people: count, out: count, overcome: count, inside: count, clear: time, exitLost: time, detected: time, sprinkler: time })).min(1).max(50),
  /** Packed recording, base64 */
  recording: z.base64(),
})

export type Work = z.infer<typeof work>
export type Setup = z.infer<typeof setup>
export type NewBurn = z.infer<typeof newBurn>

export interface PlanSummary { id: string; name: string; use: Work['settings']['use'] | null; toFix: number | null; burns: number; createdAt: string; updatedAt: string }
export interface PlanDetail { id: string; name: string; work: Work | null; burns: number; createdAt: string; updatedAt: string }
export interface BurnSummary extends Omit<NewBurn, 'recording'> { id: string; planId: string; n: number; createdAt: string }
