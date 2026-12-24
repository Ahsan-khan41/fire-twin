export type Use = 'shop' | 'office' | 'school' | 'apartment' | 'factory'

export interface Settings {
  use: Use
  storeys: number
  /** Which floor the drawing shows. Outside doors only count as exits on the ground floor; stairs only on upper floors. */
  floor: 'ground' | 'upper'
  /** Ceiling height, metres */
  height: number
  /** Replaces the calculated number of people when set */
  people?: number
  /** Riser height in mm. A plan does not show it, so it stays unknown until entered. */
  riser?: number
  sprinklers: boolean
  alarm: boolean
}

export interface Exit {
  id: string
  kind: 'door' | 'stair'
  /** Metres from the grid origin: x to the right, y down the page */
  x: number
  y: number
  /** Clear width in metres */
  width: number
  /** Off means a window, or a door people cannot use */
  open: boolean
  /** True when the user or a fix added it rather than the drawing */
  added?: boolean
  /** Cells that count as "out" */
  cells: number[]
  /** Wall cells removed to make the opening */
  cut?: number[]
  /** Stairs only: footprint and tread depth in metres */
  rect?: { x: number; y: number; w: number; h: number }
  tread?: number
  risers?: number
}

export type EquipmentType = 'extinguisher' | 'light' | 'sign' | 'callpoint' | 'detector' | 'sprinkler'
export interface Equipment { type: EquipmentType; x: number; y: number }

export interface Room {
  /** Where its name is written on the drawing */
  at?: { x: number; y: number }
  id: number; name: string; area: number; x: number; y: number; perimeter: number }
/** Opening between two rooms */
export interface Door { a: number; b: number; x: number; y: number; width: number }

export interface Grid {
  w: number
  h: number
  /** Metres per cell */
  cell: number
  /** Position of the grid origin in image pixels, and the drawing scale */
  px0: number
  py0: number
  mPerPx: number
  wall: Uint8Array
  /** 1 = floor inside the building */
  inside: Uint8Array
  /** Room id per cell, -1 when not floor */
  room: Int16Array
}

export interface Model {
  grid: Grid
  rooms: Room[]
  doors: Door[]
  exits: Exit[]
  equipment: Equipment[]
  area: number
  /** Named spaces that are open to the sky, for labels only */
  outside?: { name: string; x: number; y: number }[]
}

export interface Patch {
  addExits?: Exit[]
  widen?: { id: string; width: number }[]
  /** Widens every inside door narrower than this, metres */
  minDoor?: number
  addEquipment?: Equipment[]
  tread?: { id: string; tread: number }[]
  sprinklers?: boolean
  alarm?: boolean
  riser?: number
}

export interface Finding {
  id: string
  level: 'critical' | 'fix' | 'ok' | 'unknown'
  title: string
  detail: string
  clause: string
  at?: { x: number; y: number }
  fix?: { label: string; patch: Patch }
}
