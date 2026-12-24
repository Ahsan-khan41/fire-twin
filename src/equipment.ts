// 3D models of the safety equipment, fixed to the nearest wall or doorway.
import * as THREE from 'three'
import type { Equipment, EquipmentType, Exit } from './core/types'
import { symbolCanvas, type SymbolType } from './icons'

const texture = (c: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t }

/** Everything below faces +z, with its back at z = 0 */
function build(type: 'extinguisher' | 'light' | 'sign' | 'callpoint'): THREE.Group {
  const g = new THREE.Group()
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m }
  const mat = (color: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.4, ...o })
  const plate = (t: SymbolType, w: number, h: number, y: number, z: number) => {
    const map = texture(symbolCanvas(t, true))
    add(new THREE.BoxGeometry(w, h, 0.03), new THREE.MeshStandardMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.45 }), 0, y, z)
  }
  if (type === 'extinguisher') {
    const red = mat(0xd81e1e, { emissive: 0x4a0000 }), black = mat(0x1d1f22), steel = mat(0xb8bcc2, { metalness: 0.6 })
    add(new THREE.CylinderGeometry(0.115, 0.115, 0.52, 24), red, 0, 0.32, 0.15)
    add(new THREE.SphereGeometry(0.115, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), red, 0, 0.58, 0.15)
    add(new THREE.CylinderGeometry(0.118, 0.118, 0.17, 24), mat(0xf2f2f2), 0, 0.36, 0.15)
    add(new THREE.CylinderGeometry(0.118, 0.118, 0.05, 24), black, 0, 0.06, 0.15)
    add(new THREE.CylinderGeometry(0.035, 0.045, 0.09, 12), steel, 0, 0.72, 0.15)
    add(new THREE.BoxGeometry(0.05, 0.03, 0.24), black, 0, 0.8, 0.2).rotation.x = -0.25
    add(new THREE.BoxGeometry(0.05, 0.025, 0.2), black, 0, 0.75, 0.2)
    const hose = new THREE.CatmullRomCurve3([[0.03, 0.73, 0.15], [0.17, 0.7, 0.17], [0.19, 0.45, 0.17], [0.16, 0.2, 0.17]].map((p) => new THREE.Vector3(...p)))
    add(new THREE.TubeGeometry(hose, 20, 0.018, 8), black, 0, 0, 0)
    add(new THREE.ConeGeometry(0.035, 0.12, 12), black, 0.155, 0.16, 0.17)
    plate('extinguisher', 0.34, 0.34, 1.12, 0.03)
  } else if (type === 'light') {
    const lamp = mat(0xfff6cf, { emissive: 0xffdd66, emissiveIntensity: 1.4 })
    add(new THREE.BoxGeometry(0.42, 0.16, 0.1), mat(0xf4f4f2), 0, 0, 0.05)
    for (const x of [-0.13, 0.13]) add(new THREE.SphereGeometry(0.085, 16, 12), lamp, x, 0.13, 0.09)
  } else if (type === 'sign') {
    add(new THREE.BoxGeometry(0.66, 0.38, 0.07), mat(0x0b7a3c), 0, 0, 0)
    plate('sign', 0.34, 0.34, 0, 0.04)
    plate('sign', 0.34, 0.34, 0, -0.04)
  } else {
    add(new THREE.BoxGeometry(0.2, 0.2, 0.07), mat(0xe02020, { emissive: 0x500000 }), 0, 0, 0.035)
    add(new THREE.BoxGeometry(0.12, 0.12, 0.02), mat(0xffffff), 0, 0, 0.075)
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 12), mat(0x222222), 0, 0, 0.09).rotation.x = Math.PI / 2
  }
  return g
}

interface Place { equipment: Equipment[]; exits: Exit[]; H: number; top: number; /** Larger than life in a big building, or they could not be seen */ scale: number; /** Is there wall at this point? */ wall: (x: number, y: number) => boolean; across: (e: Exit) => boolean }

/** Adds the models to `group` and returns where each one ended up. */
export function placeEquipment(group: THREE.Group, p: Place): { type: EquipmentType; at: THREE.Vector3 }[] {
  const out: { type: EquipmentType; at: THREE.Vector3 }[] = []
  /** Nearest wall face: the point on it and the direction into the room */
  const mount = (x: number, y: number) => {
    let best = { x, y, dx: 0, dy: 1, d: 1.5 }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let d = 0; d < best.d; d += 0.03) if (p.wall(x + dx * d, y + dy * d)) { best = { x: x + dx * d, y: y + dy * d, dx: -dx, dy: -dy, d }; break }
    return best
  }
  for (const type of ['extinguisher', 'light', 'sign', 'callpoint'] as const) {
    const list = p.equipment.filter((e) => e.type === type)
    if (!list.length) continue
    const model = build(type)
    for (const e of list) {
      const m = model.clone()
      m.scale.setScalar(p.scale)
      const exit = type === 'sign' && p.exits.filter((q) => q.open).map((q) => ({ q, d: Math.hypot(q.x - e.x, q.y - e.y) })).sort((a, b) => a.d - b.d)[0]
      const over = exit && exit.d < 2
      if (over) {
        m.position.set(exit.q.x, 2.2 + 0.19 * p.scale, exit.q.y)
        m.rotation.y = p.across(exit.q) ? 0 : Math.PI / 2
      } else {
        const w = mount(e.x, e.y)
        const y = type === 'extinguisher' ? 0.25 : type === 'callpoint' ? 1.2 : Math.min(type === 'sign' ? 2.2 : 2.1, p.top - 0.14)
        m.position.set(w.x, y, w.y)
        m.rotation.y = Math.atan2(w.dx, w.dy)
      }
      group.add(m)
      out.push({ type, at: m.position.clone().add(new THREE.Vector3(0, type === 'extinguisher' ? 1.3 * p.scale : over ? -1.3 : 0.2, 0)) })
    }
  }
  const M = new THREE.Matrix4()
  for (const [type, geo, color] of [
    ['detector', new THREE.CylinderGeometry(0.16, 0.11, 0.1, 20), 0xffffff], ['sprinkler', new THREE.ConeGeometry(0.1, 0.17, 12), 0x3b8be8],
  ] as const) {
    const list = p.equipment.filter((e) => e.type === type)
    if (!list.length) { geo.dispose(); continue }
    geo.scale(p.scale, p.scale, p.scale)
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, emissive: type === 'sprinkler' ? 0x0b2c5c : 0x555555 }), list.length)
    list.forEach((e, i) => { mesh.setMatrixAt(i, M.makeTranslation(e.x, p.H - 0.06, e.y)); out.push({ type, at: new THREE.Vector3(e.x, p.H, e.y) }) })
    group.add(mesh)
  }
  return out
}

/** Symbols that stay the same size on screen and are never hidden behind a wall. Ones that would overlap sit side by side. */
export function badges(items: { type: SymbolType; at: THREE.Vector3 }[]): THREE.Sprite[] {
  const mats = new Map<SymbolType, THREE.SpriteMaterial>()
  const groups: { at: THREE.Vector3; items: SymbolType[] }[] = []
  for (const { type, at } of items) {
    const g = groups.find((q) => Math.hypot(q.at.x - at.x, q.at.z - at.z) < 0.9)
    if (g) g.items.push(type); else groups.push({ at, items: [type] })
  }
  return groups.flatMap((g) => g.items.map((type, i) => {
    if (!mats.has(type)) mats.set(type, new THREE.SpriteMaterial({ map: texture(symbolCanvas(type)), depthTest: false, sizeAttenuation: false }))
    const s = new THREE.Sprite(mats.get(type))
    s.scale.setScalar(0.026)
    s.center.set(0.5 + (g.items.length - 1) / 2 * 1.06 - i * 1.06, -0.25)
    s.position.copy(g.at)
    s.renderOrder = 29
    return s
  }))
}
