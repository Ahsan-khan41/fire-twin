// What the API accepts and what MongoDB holds. The web app imports the types from here.
import { z } from 'zod'
import type { Attempt } from './engineer'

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
  /** 0 means the walls are drawn as two thin lines */
  thick: z.number().int().min(0).max(16),
  edits: z.array(z.strictObject({ type: z.enum(['erase', 'wall', 'stair', 'space']), ...line.shape })).max(2000),
  scale: line,
  metres: n.positive().max(10000).nullable(),
  /** How lengths are typed and shown. Everything is stored in metres. */
  unit: z.enum(['m', 'ft']).optional(),
  /** Room names, each at a spot on the drawing in pixels. Two in one open space split it. `open` means open to the sky. */
  names: z.array(z.strictObject({ x: n, y: n, text: z.string().min(1).max(40), open: z.boolean().optional() })).max(500).optional(),
  /** Set once the writing has been read: by what, and whether that gave the scale */
  read: z.strictObject({ by: z.enum(['app', 'claude']), scale: z.boolean() }).optional(),
  toggles: z.record(shortId, z.boolean()),
  /** Claude's check of the exits: what it took out by itself, and what a person has to decide */
  checked: z.strictObject({
    removed: z.array(z.strictObject({ id: shortId, why: z.string().max(200) })).max(300),
    asks: z.array(z.strictObject({ id: shortId.optional(), kind: z.enum(['door', 'stair']), ...at, why: z.string().max(200) })).max(300),
  }).optional(),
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
  /** People who do not get out in the worst fire, for the design as it stands; missing until it is burned */
  lost: n.nonnegative().nullable().optional(),
})

const time = n.nonnegative().nullable()
const seed = z.number().int().positive().optional()
const riskMap = z.strictObject({ rooms: z.array(z.strictObject({ room: z.number().int().nonnegative(), ...at, lost: n.nonnegative(), down: n.nonnegative().optional(), clear: time, seed })).min(1).max(2000), worst: z.number().int().nonnegative(), average: n.nonnegative() })
/** The latest risk map of a plan, with every fix measured */
export const risk = z.strictObject({
  key: z.string().max(20), people: n.nonnegative(), before: riskMap, after: riskMap,
  base: z.strictObject({ lost: n.nonnegative(), down: n.nonnegative().optional(), clear: time, seed }),
  fixes: z.array(z.strictObject({ label: z.string().max(300), required: z.boolean(), lost: n.nonnegative(), down: n.nonnegative().optional(), clear: time, seed })).max(100),
  unmeasured: z.array(z.string().max(300)).max(100),
  patches: z.array(patch).max(200),
})
const count = z.number().int().nonnegative()
export const newBurn = z.strictObject({
  label: z.string().min(1).max(60),
  settings, size: fireSize, fire: z.strictObject(at), people: count,
  runs: z.array(z.strictObject({ people: count, out: count, overcome: count, inside: count, clear: time, exitLost: time, detected: time, sprinkler: time })).min(1).max(50),
  /** Packed recording, base64 */
  recording: z.base64(),
})

export const engineerRequest = z.strictObject({
  /** The building as drawn, packed, and a picture of it with room numbers. Both base64. */
  design: z.base64(), image: z.base64().max(12_000_000), size: fireSize,
})
/** A picture of the plan for Claude to read, base64 PNG */
export const readRequest = z.strictObject({ image: z.base64().max(10_000_000), w: z.number().int().min(1).max(2000), h: z.number().int().min(1).max(2000) })
/** The drawing with every possible way out labelled, for Claude to check */
export const verifyRequest = z.strictObject({
  image: z.base64().max(10_000_000), w: z.number().int().min(1).max(2000), h: z.number().int().min(1).max(2000), floor: z.enum(['ground', 'upper']),
  marks: z.array(z.strictObject({ id: shortId, kind: z.enum(['door', 'stair']), width: n.positive(), open: z.boolean() })).max(300),
})
export type VerifyRequest = z.infer<typeof verifyRequest>
export interface EngineerRun { key: string; attempts: Attempt[]; summary: string; best: number | null; cost: number; createdAt: string }

export type Work = z.infer<typeof work>
export type Setup = z.infer<typeof setup>
export type NewBurn = z.infer<typeof newBurn>

export interface PlanSummary { id: string; name: string; use: Work['settings']['use'] | null; toFix: number | null; lost: number | null; burns: number; createdAt: string; updatedAt: string }
export interface PlanDetail { id: string; name: string; work: Work | null; burns: number; createdAt: string; updatedAt: string }
export interface BurnSummary extends Omit<NewBurn, 'recording'> { id: string; planId: string; n: number; createdAt: string }
