import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { FRAME, type Result } from './core/sim'
import type { Exit, Model, Settings } from './core/types'
import { WINDOW } from './core/hollow'
import { badges, placeEquipment } from './equipment'
import { floorCanvas } from './floor'

export interface Scene3D { model: Model; settings: Settings; walls: Uint8Array; imgW: number; imgH: number; /** Cut the walls down to see into the rooms */ cutaway?: boolean; /** Show a symbol over each piece of equipment, or without `list` only over what people use by hand */ badges?: boolean; /** Keep room on the right for the list of equipment */ list?: boolean }

const LAYERS = 18
const PEOPLE = [0x5b8def, 0xffb020, 0x22c55e, 0xef4444].map((c) => new THREE.Color(c))
/** Walls are cut down to this height in design views, so rooms and equipment are not hidden behind them */
const CUT = 1.5

export class Viewer {
  /** The tool last picked, kept when a new view opens */
  static hand = true
  onFloor?: (x: number, y: number) => void
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 600)
  private controls: OrbitControls
  private building = new THREE.Group()
  private effects = new THREE.Group()
  private marker = new THREE.Group()
  private heat = new THREE.Group()
  private pin: THREE.Group
  private data?: Scene3D
  private result?: Result
  private people?: THREE.InstancedMesh
  private fallen?: THREE.InstancedMesh
  private smokeTex?: THREE.DataTexture
  private smokeMat?: THREE.ShaderMaterial
  private flames: THREE.Sprite[] = []
  private glow = new THREE.PointLight(0xff7a2a, 0, 40, 1.4)
  private spray?: THREE.Points
  private wallMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e8, roughness: 0.9 })
  private floor?: THREE.Mesh
  private raf = 0
  private time = 0
  private observer: ResizeObserver
  private shape = ''
  private frame = { x: 0, y: 0, w: 1, d: 1 }
  private unit = 1
  /** Pixels on the right kept clear for the list of equipment */
  private inset = 0

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.appendChild(this.renderer.domElement)
    this.camera.aspect = host.clientWidth / host.clientHeight || 1
    this.scene.background = new THREE.Color(0xe9ebee)
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9b9e, 2.4))
    const sun = new THREE.DirectionalLight(0xffffff, 1.7)
    sun.name = 'sun'
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    this.scene.add(sun, sun.target, this.building, this.effects, this.marker, this.heat)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.47
    this.controls.zoomToCursor = true
    this.controls.zoomSpeed = 1.6
    this.controls.screenSpacePanning = false // dragging slides the building along the ground
    this.controls.minDistance = 3
    this.controls.addEventListener('start', () => { this.fly = undefined })
    this.setHand(Viewer.hand)

    this.pin = new THREE.Group()
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1, 20), new THREE.MeshBasicMaterial({ color: 0xff5a1f }))
    cone.rotation.x = Math.PI; cone.position.y = 0.9
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.68, 40), new THREE.MeshBasicMaterial({ color: 0xff5a1f, side: THREE.DoubleSide }))
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05
    this.pin.add(cone, ring)
    this.pin.visible = false
    this.scene.add(this.pin)

    let down = { x: 0, y: 0 }
    const el = this.renderer.domElement
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY } })
    el.addEventListener('pointerup', (e) => {
      if (e.button !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || !this.floor) return
      const b = el.getBoundingClientRect()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera)
      const hit = ray.intersectObject(this.floor)[0]
      if (hit) this.onFloor?.(hit.point.x, hit.point.z)
    })
    this.observer = new ResizeObserver(() => {
      const w = host.clientWidth, h = host.clientHeight
      if (!w || !h) return
      this.renderer.setSize(w, h)
      this.camera.aspect = w / h
      this.fit()
    })
    this.observer.observe(host)
    const loop = () => {
      this.raf = requestAnimationFrame(loop)
      this.travel()
      this.controls.update()
      this.depth()
      this.animate()
      this.renderer.render(this.scene, this.camera)
    }
    loop()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.observer.disconnect()
    this.controls.dispose()
    clear(this.building); clear(this.effects); clear(this.marker); clear(this.heat)
    this.renderer.dispose()
    this.renderer.forceContextLoss() // each page has its own viewer, and browsers allow only a few at once
    this.renderer.domElement.remove()
  }

  setScene(d: Scene3D) {
    this.data = d
    clear(this.building)
    const g = d.model.grid, H = d.settings.height
    const W = g.w * g.cell, D = g.h * g.cell, top = d.cutaway ? Math.min(H, CUT) : H
    this.frame = extent(d.model)
    this.inset = d.list ? (this.host.clientWidth > 700 ? 200 : 50) : 0
    // Labels shrink with the building, or they would cover a small house.
    this.unit = Math.min(1.6, Math.max(0.3, Math.max(this.frame.w, this.frame.d) / 32))
    this.pin.scale.setScalar(Math.max(0.6, this.unit))
    const label = (t: string, x: number, y: number, z: number, c: string) => makeLabel(t, x, y, z, c, this.unit)

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W * 6, D * 6), new THREE.MeshStandardMaterial({ color: 0xc3c7cd, roughness: 1 }))
    ground.rotation.x = -Math.PI / 2; ground.position.set(W / 2, -0.06, D / 2); ground.receiveShadow = true
    this.building.add(ground)

    // The app draws its own floor. The uploaded picture is only a reference on the Plan page.
    const tex = new THREE.CanvasTexture(floorCanvas(d.model, d.walls, d.imgW, d.imgH))
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const mw = d.imgW * g.mPerPx, mh = d.imgH * g.mPerPx
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(mw, mh), new THREE.MeshStandardMaterial({ map: tex, color: 0xc6c6c6, roughness: 0.9, alphaTest: 0.5 }))
    sheet.rotation.x = -Math.PI / 2
    sheet.position.set(mw / 2 - g.px0 * g.mPerPx, 0, mh / 2 - g.py0 * g.mPerPx)
    sheet.receiveShadow = true
    this.building.add(sheet)
    for (const o of d.model.outside ?? []) this.building.add(makeLabel(o.name, o.x, 0.3, o.y, '#ffffff99', 0.8 * this.unit, '#62666d'))
    for (const r of d.model.rooms) if (r.area > 1) this.building.add(makeLabel(r.name, r.x, 0.3, r.y + 0.9 * this.unit, '#ffffffd9', 0.9 * this.unit, '#33363c'))
    this.floor = sheet

    // Walls, with any new doorways cut out
    const cut = new Set(d.model.exits.flatMap((e) => e.cut ?? []))
    const solid = (kind: number) => (x: number, y: number) => {
      if (d.walls[y * d.imgW + x] !== kind) return false
      if (!cut.size) return true
      return !cut.has(Math.floor(((y + 0.5 - g.py0) * g.mPerPx) / g.cell) * g.w + Math.floor(((x + 0.5 - g.px0) * g.mPerPx) / g.cell))
    }
    const metres = ([x, y, w, h]: number[]) => [(x - g.px0) * g.mPerPx, (y - g.py0) * g.mPerPx, w * g.mPerPx, h * g.mPerPx]
    let boxes = rectangles(solid(1), d.imgW, d.imgH).map(metres)
    if (boxes.length > 9000) boxes = rectangles((x, y) => g.wall[y * g.w + x] === 1 && !cut.has(y * g.w + x), g.w, g.h).map((b) => b.map((v) => v * g.cell))
    const cap = new THREE.MeshStandardMaterial({ color: 0x55585e, roughness: 0.9 })
    const side = this.wallMat
    const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), [side, side, cap, cap, side, side], boxes.length)
    const M = new THREE.Matrix4()
    boxes.forEach(([x, y, w, h], i) => walls.setMatrixAt(i, M.makeScale(w, top, h).setPosition(x + w / 2, top / 2, y + h / 2)))
    walls.castShadow = walls.receiveShadow = true
    this.building.add(walls)

    const block = (x: number, y: number, z: number, w: number, h: number, dp: number, mat: THREE.Material) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dp), mat)
      b.position.set(x, y, z)
      this.building.add(b)
      return b
    }
    const glass = new THREE.MeshStandardMaterial({ color: 0x9ed0f5, transparent: true, opacity: 0.35, roughness: 0.1 })
    for (const [x, y, w, h] of rectangles(solid(WINDOW), d.imgW, d.imgH).map(metres)) if (Math.max(w, h) > 0.15) {
      const X = x + w / 2, Y = y + h / 2, up = Math.min(top, 2.1)
      block(X, 0.45, Y, w, 0.9, h, side)
      block(X, (0.9 + up) / 2, Y, w > h ? w : Math.min(w, 0.05), up - 0.9, w > h ? Math.min(h, 0.05) : h, glass)
      if (top > 2.1) block(X, (top + 2.1) / 2, Y, w, top - 2.1, h, side)
    }
    const wood = new THREE.MeshStandardMaterial({ color: 0xb98a5a, roughness: 0.7 })
    const green = new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x0b6b30 })
    const newGreen = new THREE.MeshStandardMaterial({ color: 0x34e07a, emissive: 0x12a04c })
    for (const e of d.model.exits) {
      if (e.kind === 'stair' && e.rect) { this.addStair(e, H); continue }
      const across = this.runsAlongX(e, d.model)
      const w = across ? e.width : 0.2, dp = across ? 0.2 : e.width
      if (!e.open) {
        block(e.x, 0.45, e.y, w, 0.9, dp, side)
        const up = Math.min(top, 2.1)
        block(e.x, (0.9 + up) / 2, e.y, across ? w : 0.05, up - 0.9, across ? 0.05 : dp, glass)
        if (top > 2.15) block(e.x, (H + 2.1) / 2, e.y, w, H - 2.1, dp, side)
        continue
      }
      const mat = e.added ? newGreen : green
      if (top > 2.2) block(e.x, (H + 2.2) / 2, e.y, w, H - 2.2, dp, side)
      block(e.x, 2.16, e.y, across ? w : 0.3, 0.1, across ? 0.3 : dp, mat)
      for (const k of [-1, 1]) block(e.x + (across ? (k * e.width) / 2 : 0), 1.08, e.y + (across ? 0 : (k * e.width) / 2), across ? 0.08 : 0.3, 2.16, across ? 0.3 : 0.08, mat)
      if (e.kind === 'stair') this.addOutsideStair(e, across, d.model, newGreen)
      this.addArrow(e, across, d.model, e.added ? 0x22c55e : 0x15803d)
      this.building.add(label(e.added ? `New exit ${e.id}` : `Exit ${e.id}`, e.x, 3.1, e.y, e.added ? '#0f9d4a' : '#166534'))
    }
    for (const q of d.model.doors) {
      const across = this.runsAlongX(q, d.model)
      // An open door leaf, swung into the smaller room
      if (q.width < 1.3) {
        const [ra, rb] = [d.model.rooms[q.a], d.model.rooms[q.b]], into = ra.area < rb.area ? ra : rb
        const side = Math.sign(across ? into.y - q.y : into.x - q.x) || 1, tall = Math.min(2.05, top - 0.05), l = q.width * 0.94
        block(across ? q.x - q.width / 2 + 0.03 : q.x + (side * l) / 2, tall / 2, across ? q.y + (side * l) / 2 : q.y - q.width / 2 + 0.03, across ? 0.045 : l, tall, across ? l : 0.045, wood)
      }
      if (q.width < 3 && top > 2.15) block(q.x, (H + 2.1) / 2, q.y, across ? q.width : 0.14, H - 2.1, across ? 0.14 : q.width, side)
    }

    const placed = placeEquipment(this.building, {
      equipment: d.model.equipment, exits: d.model.exits, H, top, scale: 1 + 0.8 * Math.min(1, this.unit), across: (e) => this.runsAlongX(e, d.model),
      wall: (x, y) => d.walls[Math.floor(y / g.mPerPx + g.py0) * d.imgW + Math.floor(x / g.mPerPx + g.px0)] > 0,
    })
    if (d.badges) {
      const many = new Set((['detector', 'sprinkler'] as const).filter((t) => placed.filter((q) => q.type === t).length > 40))
      for (const b of badges(placed.filter((q) => (d.list ? !many.has(q.type as 'detector') : q.type === 'extinguisher' || q.type === 'callpoint')))) this.building.add(b)
    }

    const sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight
    const span = Math.max(W, D)
    sun.position.set(W * 0.2, span * 1.1, -D * 0.2); sun.target.position.set(W / 2, 0, D / 2)
    Object.assign(sun.shadow.camera, { left: -span * 0.8, right: span * 0.8, top: span * 0.8, bottom: -span * 0.8, far: span * 3 })
    sun.shadow.camera.updateProjectionMatrix()

    const shape = `${d.imgW}|${W.toFixed(1)}|${D.toFixed(1)}`
    if (shape !== this.shape) { this.shape = shape; this.frameAll() }
  }

  /** Moves the camera back just far enough to show the whole building between the panels that lie over the view. */
  frameAll() {
    if (!this.data) return
    const { x, y, w, d } = this.frame, { clientWidth: W, clientHeight: V } = this.host
    const H = Math.min(this.data.settings.height, this.data.cutaway ? CUT : 99), box: THREE.Vector3[] = []
    for (const a of [-0.5, 0.5]) for (const b of [0, H]) for (const c of [-0.5, 0.5]) box.push(new THREE.Vector3(x + a * w, b, y + c * d))
    const right = this.inset, { top, bottom } = this.margin, side = 16
    const wide = (2 * Math.max(80, W - right - side * 2)) / W, high = (2 * Math.max(80, V - top - bottom)) / V
    this.fly = undefined
    this.camera.clearViewOffset()
    this.camera.aspect = W / V || 1
    this.controls.target.set(x, 0, y)
    let near = 1, far = 4000, mid = [0, 0]
    for (let n = 0; n < 24; n++) {
      const span = Math.sqrt(near * far)
      this.camera.position.set(x - span * 0.08, span * 0.95, y + span * 0.55)
      this.camera.lookAt(this.controls.target)
      this.camera.updateMatrixWorld(); this.camera.updateProjectionMatrix()
      const p = box.map((q) => q.clone().project(this.camera)), X = p.map((q) => q.x), Y = p.map((q) => q.y)
      // A corner behind the camera projects to nonsense, and means the camera is far too close.
      const behind = box.some((q) => q.clone().applyMatrix4(this.camera.matrixWorldInverse).z > -0.5)
      const x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y)
      if (!behind && x1 - x0 <= wide && y1 - y0 <= high) { far = span; mid = [(x0 + x1) / 2, (y0 + y1) / 2] } else near = span
    }
    this.camera.position.set(x - far * 0.08, far * 0.95, y + far * 0.55)
    this.controls.maxDistance = far * 2.5
    // Where the middle of the building should be, against where it is, as a share of the view
    this.shift = [(mid[0] + right / W) / 2, -(mid[1] - (bottom - top) / V) / 2]
    this.fit()
  }

  private shift = [0, 0]
  /** Pixels covered by panels above and below. Set before the scene. */
  margin = { top: 76, bottom: 92 }

  /** Dragging moves the building with the hand on, and turns it with the hand off. The right button does the other. */
  setHand(on: boolean) {
    const { ROTATE, PAN, DOLLY } = THREE.MOUSE
    this.controls.mouseButtons = { LEFT: on ? PAN : ROTATE, MIDDLE: DOLLY, RIGHT: on ? ROTATE : PAN }
    this.controls.touches = { ONE: on ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE }
    this.renderer.domElement.style.cursor = on ? 'grab' : 'move'
  }

  private fly?: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; at: number }
  private flyTo(target: THREE.Vector3, distance: number) {
    const t0 = this.fly?.t1 ?? this.controls.target, p0 = this.fly?.p1 ?? this.camera.position
    const d = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, distance))
    this.fly = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), t1: target.clone(), p1: p0.clone().sub(t0).setLength(d).add(target), at: performance.now() }
  }
  private travel() {
    if (!this.fly) return
    const { p0, t0, p1, t1, at } = this.fly, k = Math.min(1, (performance.now() - at) / 450), e = 1 - (1 - k) ** 3
    this.camera.position.lerpVectors(p0, p1, e); this.controls.target.lerpVectors(t0, t1, e)
    if (k === 1) this.fly = undefined
  }
  /** Below 1 comes closer, above 1 goes back */
  zoom(by: number) {
    const t = this.fly?.t1 ?? this.controls.target, p = this.fly?.p1 ?? this.camera.position
    this.flyTo(t.clone(), p.distanceTo(t) * by)
  }
  /** Brings some places on the plan into the middle of the view */
  look(at: { x: number; y: number }[]) {
    if (!at.length) return
    const X = at.map((p) => p.x), Y = at.map((p) => p.y), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y)
    const wide = Math.max(12, x1 - x0, y1 - y0), { clientWidth: W, clientHeight: V } = this.host
    this.flyTo(new THREE.Vector3((x0 + x1) / 2, 0, (y0 + y1) / 2), wide * 2.1 * Math.max(1, V / Math.max(1, W - this.inset)))
  }
  /** Keeps the near and far limits close to what is in view. Too wide a range makes the floor flicker and show holes. */
  private depth() {
    const d = this.camera.position.distanceTo(this.controls.target), near = Math.max(0.1, d / 50), far = d * 4 + 500
    if (Math.abs(near / this.camera.near - 1) < 0.05) return
    this.camera.near = near; this.camera.far = far
    this.camera.updateProjectionMatrix()
  }

  private runsAlongX(e: { x: number; y: number; width: number }, m: Model) {
    const g = m.grid
    const wall = (x: number, y: number) => g.wall[Math.floor(y / g.cell) * g.w + Math.floor(x / g.cell)] ?? 0
    let ax = 0, ay = 0
    for (const r of [0.15, 0.35]) for (const k of [-1, 1]) {
      ax += wall(e.x + k * (e.width / 2 + r), e.y)
      ay += wall(e.x, e.y + k * (e.width / 2 + r))
    }
    return ax >= ay
  }

  private addStair(e: Exit, H: number) {
    const r = e.rect!
    const mat = new THREE.MeshStandardMaterial({ color: e.open ? 0x4ea874 : 0x8b97a6, roughness: 0.8 })
    const linesAlongX = [1, 2].some((k) => Math.abs(r.w - k * e.width) < 0.35 * k)
    const run = linesAlongX ? r.h : r.w, across = linesAlongX ? r.w : r.h
    const flights = across > e.width * 1.6 ? 2 : 1
    const n = Math.max(6, Math.min(16, e.risers ?? 10))
    for (let f = 0; f < flights; f++) for (let k = 0; k < n; k++) {
      const step = f === 0 ? k + 1 : 2 * n - k
      const h = (step / (flights * n)) * Math.min(H, 2.6)
      const w = across / flights - 0.06, dp = run / n
      const a = -across / 2 + (across / flights) * (f + 0.5), b = -run / 2 + dp * (k + 0.5)
      const m = new THREE.Mesh(new THREE.BoxGeometry(linesAlongX ? w : dp, h, linesAlongX ? dp : w), mat)
      m.position.set(e.x + (linesAlongX ? a : b), h / 2, e.y + (linesAlongX ? b : a))
      m.castShadow = true
      this.building.add(m)
    }
    this.building.add(makeLabel(`Stair ${e.id}`, e.x, Math.min(H, 2.6) + 0.7, e.y, e.open ? '#166534' : '#475569', this.unit))
  }

  private addOutsideStair(e: Exit, across: boolean, m: Model, mat: THREE.Material) {
    const g = m.grid
    const inside = (x: number, y: number) => g.inside[Math.floor(y / g.cell) * g.w + Math.floor(x / g.cell)] === 1
    const sign = across ? (inside(e.x, e.y + 0.8) ? -1 : 1) : inside(e.x + 0.8, e.y) ? -1 : 1
    for (let k = 0; k < 9; k++) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(across ? e.width : 0.3, 0.1, across ? 0.3 : e.width), mat)
      const out = sign * (0.4 + k * 0.3)
      s.position.set(e.x + (across ? 0 : out), -k * 0.005 + Math.max(0.06, 0.9 - k * 0.1), e.y + (across ? out : 0))
      this.building.add(s)
    }
  }

  /** A green arrow on the floor pointing out through the exit */
  private addArrow(e: Exit, across: boolean, m: Model, color: number) {
    const g = m.grid, inside = (x: number, y: number) => g.inside[Math.floor(y / g.cell) * g.w + Math.floor(x / g.cell)] === 1
    const sign = across ? (inside(e.x, e.y + 0.6) ? -1 : 1) : inside(e.x + 0.6, e.y) ? -1 : 1
    const s = new THREE.Shape()
    s.moveTo(-0.16, -0.8); s.lineTo(0.16, -0.8); s.lineTo(0.16, 0.3); s.lineTo(0.42, 0.3); s.lineTo(0, 0.85); s.lineTo(-0.42, 0.3); s.lineTo(-0.16, 0.3)
    const a = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }))
    a.rotation.x = Math.PI / 2
    a.rotation.z = across ? (sign > 0 ? 0 : Math.PI) : sign > 0 ? -Math.PI / 2 : Math.PI / 2
    a.position.set(e.x + (across ? 0 : sign * 0.35), 0.04, e.y + (across ? sign * 0.35 : 0))
    this.building.add(a)
  }

  /** Centres the building in the part of the stage that no panel covers */
  private fit() {
    const { clientWidth: w, clientHeight: h } = this.host
    if (w && h) this.camera.setViewOffset(w, h, this.shift[0] * w, this.shift[1] * h, w, h)
    this.camera.updateProjectionMatrix()
  }

  setFire(p: { x: number; y: number } | null) {
    this.pin.visible = !!p && !this.result
    if (p) this.pin.position.set(p.x, 0, p.y)
  }

  /** Points at places on the plan, with an optional name for the first and a walking route */
  setMarker(at: { x: number; y: number }[], name?: string, route?: { x: number; y: number }[]) {
    clear(this.marker)
    this.rings = []
    if (!at.length) return
    const r = Math.max(0.5, Math.min(1, this.unit)), paint = (color: number) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, transparent: true })
    if (route && route.length > 1) {
      const line = new THREE.CatmullRomCurve3(route.map((p) => new THREE.Vector3(p.x, 0.15, p.y)))
      const tube = new THREE.Mesh(new THREE.TubeGeometry(line, Math.min(400, route.length * 3), 0.2 * this.unit, 6), paint(0xe5190b))
      tube.renderOrder = 19
      this.marker.add(tube)
    }
    if (at.length > 40) {
      // Hundreds of separate rings would be slow to draw.
      const all = new THREE.InstancedMesh(new THREE.RingGeometry(0.45 * r, 0.8 * r, 24).rotateX(-Math.PI / 2), paint(0xe5190b), at.length), m = new THREE.Matrix4()
      at.forEach((p, i) => all.setMatrixAt(i, m.makeTranslation(p.x, 0.12, p.y)))
      all.renderOrder = 20; all.frustumCulled = false
      this.marker.add(all)
      return
    }
    at.forEach((p, i) => {
      const spot = new THREE.Group()
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.7, 1.45, 48), paint(0xffffff)), ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.35, 48), paint(0xe5190b))
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.4, 32), paint(0xe5190b))
      halo.renderOrder = 20; ring.renderOrder = dot.renderOrder = 21
      spot.add(halo, ring, dot)
      spot.rotation.x = -Math.PI / 2; spot.position.set(p.x, 0.12, p.y)
      this.marker.add(spot); this.rings.push(spot)
      if (name && i === 0) { const l = makeLabel(name, p.x, 3.4, p.y, '#e5190b', 1.3 * this.unit); l.renderOrder = 30; this.marker.add(l) }
    })
  }
  private rings: THREE.Group[] = []

  /** Colours each room's floor and writes a figure over it. Rooms still being worked out are left out of `rooms`. */
  setHeat(rooms: { room: number; x: number; y: number; color: string; text: string; strong?: boolean }[] | null) {
    this.heat.traverse((o) => { if (o instanceof THREE.Mesh) { (o.material as THREE.MeshBasicMaterial).map?.dispose(); (o.material as THREE.Material).dispose() } })
    clear(this.heat)
    if (!rooms || !this.data) return
    const g = this.data.model.grid, px = new Uint8Array(g.w * g.h * 4)
    const by = new Map(rooms.map((r) => [r.room, new THREE.Color(r.color).convertLinearToSRGB()]))
    for (let i = 0; i < g.room.length; i++) {
      const c = by.get(g.room[i])
      if (c) px.set([c.r * 255, c.g * 255, c.b * 255, 215], i * 4)
    }
    const tex = new THREE.DataTexture(px, g.w, g.h, THREE.RGBAFormat)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.needsUpdate = true
    const geo = new THREE.PlaneGeometry(g.w * g.cell, g.h * g.cell)
    geo.rotateX(Math.PI / 2) // facing down keeps the texture the same way round as the grid
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }))
    m.position.set((g.w * g.cell) / 2, 0.03, (g.h * g.cell) / 2)
    this.heat.add(m)
    for (const r of rooms) if (r.text) {
      const l = makeLabel(r.text, r.x, 0.3, r.y + 0.9 * this.unit, r.strong ? '#17181a' : '#3c3f45', this.unit * (r.strong ? 1.35 : 1))
      l.center.set(0.5, r.strong ? -0.3 : -0.42) // always just above the room's name on screen, from any side
      this.heat.add(l)
    }
  }

  /** Moves this view with another one */
  follow(other: Viewer) {
    const link = (a: Viewer, b: Viewer) => a.controls.addEventListener('change', () => {
      if (b.camera.position.distanceToSquared(a.camera.position) + b.controls.target.distanceToSquared(a.controls.target) < 1e-6) return
      b.camera.position.copy(a.camera.position); b.controls.target.copy(a.controls.target)
      b.controls.update()
    })
    link(this, other); link(other, this)
  }

  setResult(r: Result | null) {
    clear(this.effects)
    this.result = r ?? undefined
    this.people = undefined; this.smokeTex = undefined; this.smokeMat = undefined; this.spray = undefined
    this.flames = []
    this.wallMat.transparent = !!r
    this.wallMat.opacity = r ? 0.55 : 1
    this.wallMat.needsUpdate = true
    if (!r || !this.data) return
    this.pin.visible = false
    const g = this.data.model.grid, H = this.data.settings.height

    const body = new THREE.CapsuleGeometry(0.2, 1.1, 4, 10)
    body.translate(0, 0.75, 0)
    this.people = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.6, emissive: 0x222222 }), Math.max(1, r.nPeople))
    this.people.frustumCulled = false
    this.effects.add(this.people)
    // Anyone who collapses gets a red ring that shows through the smoke.
    this.fallen = new THREE.InstancedMesh(new THREE.RingGeometry(0.6, 0.82, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xe5190b, side: THREE.DoubleSide, depthTest: false, transparent: true }), Math.max(1, r.nPeople))
    this.fallen.frustumCulled = false; this.fallen.renderOrder = 25
    this.effects.add(this.fallen)

    // Smoke: a stack of sheets, each drawn only where it lies above that room's smoke layer
    const tex = new THREE.DataTexture(new Uint8Array(g.w * g.h * 4), g.w, g.h, THREE.RGBAFormat)
    tex.magFilter = tex.minFilter = THREE.LinearFilter
    this.smokeTex = tex
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { map: { value: tex }, time: { value: 0 }, size: { value: new THREE.Vector2(g.w * g.cell, g.h * g.cell) }, H: { value: H }, fire: { value: new THREE.Vector3(r.fire.x, r.fire.y, 0) } },
      vertexShader: `varying vec3 p; void main(){ vec4 w = modelMatrix * vec4(position,1.); p = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        uniform sampler2D map; uniform float time, H; uniform vec2 size; uniform vec3 fire; varying vec3 p;
        float hash(vec2 q){ return fract(sin(dot(q, vec2(127.1,311.7))) * 43758.5453); }
        float noise(vec2 q){ vec2 i=floor(q), f=fract(q); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
        void main(){
          vec4 s = texture2D(map, p.xz / size);
          float n = noise(p.xz*.45 + vec2(time*.16, p.y*.7)) * .6 + noise(p.xz*1.1 - vec2(time*.22, p.y*1.1)) * .4;
          float bottom = s.g * H + (n - .5) * .35;
          float a = s.r * smoothstep(bottom - .12, bottom + .22, p.y) * (.35 + 1.1 * n);
          if (a < .02) discard;
          float glow = fire.z * exp(-distance(p.xz, fire.xy) * .55);
          gl_FragColor = vec4(mix(vec3(.13,.13,.145) + n * .12, vec3(1.,.36,.08), clamp(glow, 0., .8)), min(a * .16, .16));
        }`,
    })
    for (let k = 0; k < LAYERS; k++) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(g.w * g.cell, g.h * g.cell), this.smokeMat)
      s.rotation.x = -Math.PI / 2
      s.position.set((g.w * g.cell) / 2, 0.25 + (k / (LAYERS - 1)) * (H - 0.3), (g.h * g.cell) / 2)
      s.renderOrder = 5 + k
      this.effects.add(s)
    }

    const ft = flameTexture()
    for (let k = 0; k < 46; k++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ft, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }))
      s.userData = { a: Math.random() * 6.28, r: Math.sqrt(Math.random()), o: Math.random(), v: 0.7 + Math.random() * 0.8 }
      s.renderOrder = 28
      this.flames.push(s)
      this.effects.add(s)
    }
    this.glow.position.set(r.fire.x, 1.6, r.fire.y)
    this.effects.add(this.glow)

    if (r.summary.sprinkler !== null) {
      const n = 500, pos = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.28, d = Math.sqrt(Math.random()) * 3
        pos.set([r.fire.x + Math.cos(a) * d, Math.random() * H, r.fire.y + Math.sin(a) * d], i * 3)
      }
      this.spray = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)), new THREE.PointsMaterial({ color: 0xa8dcff, size: 0.07 * Math.max(1, this.unit * 1.6), transparent: true, opacity: 0.85 }))
      this.effects.add(this.spray)
    }
    // Where the alarm was set off and where the water comes from, marked from the moment it happens
    this.alerts = []
    const { detected, sprinkler } = r.summary
    if (detected !== null) this.addAlert(detected, this.source('alarm')!, 'detector', 'Alarm set off here', 0xe5190b)
    if (sprinkler !== null) this.addAlert(sprinkler, this.source('sprinkler')!, 'sprinkler', 'Sprinkler spraying', 0x2563c9)
    this.setTime(0)
  }

  /** Shows the burn at time t, blending between saved frames */
  /** The device nearest the fire, in the same room if there is one: the first to notice it */
  source(kind: 'alarm' | 'sprinkler'): { x: number; y: number } | null {
    const r = this.result, m = this.data?.model
    if (!r || !m) return null
    const g = m.grid, near = (type: string) => m.equipment.filter((e) => e.type === type)
      .map((e) => ({ x: e.x, y: e.y, d: Math.hypot(e.x - r.fire.x, e.y - r.fire.y) + (g.room[Math.floor(e.y / g.cell) * g.w + Math.floor(e.x / g.cell)] === r.fire.room ? 0 : 1e4) })).sort((a, b) => a.d - b.d)[0]
    // Without smoke detectors it is the water flowing to a sprinkler that rings the bell.
    return (kind === 'alarm' && near('detector')) || near('sprinkler') || r.fire
  }

  private alerts: { from: number; group: THREE.Group; waves: THREE.Mesh[]; badge: THREE.Sprite; label: THREE.Sprite }[] = []
  private addAlert(from: number, at: { x: number; y: number }, type: 'detector' | 'sprinkler', text: string, color: number) {
    const group = new THREE.Group(), low = type === 'sprinkler'
    const waves = [0, 1, 2].map(() => {
      const w = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, transparent: true }))
      w.position.set(at.x, 0.2, at.y); w.renderOrder = 31
      return w
    })
    const [badge] = badges([{ type, at: new THREE.Vector3(at.x, 0.2, at.y) }])
    const label = makeLabel(text, at.x, 0.2, at.y, `#${color.toString(16).padStart(6, '0')}`)
    // The alarm is named above its symbol and the sprinkler below, so both can be read when they are close together.
    badge.center.set(0.5, low ? 1.1 : -0.1); badge.renderOrder = 33
    label.material.sizeAttenuation = false
    label.scale.multiplyScalar(0.026 / label.scale.y); label.center.set(0.5, low ? 2.1 : -1.05); label.renderOrder = 33
    group.add(...waves, badge, label)
    group.visible = false
    this.effects.add(group)
    this.alerts.push({ from, group, waves, badge, label })
  }

  setTime(t: number) {
    const r = this.result, d = this.data
    if (!r || !d) return
    this.time = t
    const f = Math.min(r.frames - 1, Math.max(0, t / FRAME)), a = Math.floor(f), b = Math.min(r.frames - 1, a + 1), k = f - a
    const M = new THREE.Matrix4(), mesh = this.people!
    for (let p = 0; p < r.nPeople; p++) {
      const i = a * r.nPeople + p, j = b * r.nPeople + p, s = r.state[i]
      const x = r.px[i] + (r.px[j] - r.px[i]) * k, y = r.py[i] + (r.py[j] - r.py[i]) * k
      if (s === 2) M.makeScale(0, 0, 0)
      else if (s === 3) M.makeRotationZ(Math.PI / 2).setPosition(x + 0.7, 0.25, y)
      else M.makeTranslation(x, 0, y)
      mesh.setMatrixAt(p, M)
      mesh.setColorAt(p, PEOPLE[s])
      const ring = s === 3 ? Math.max(0.8, this.unit) : 0
      this.fallen!.setMatrixAt(p, M.makeScale(ring, ring, ring).setPosition(x, 0.2, y))
    }
    mesh.instanceMatrix.needsUpdate = this.fallen!.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true

    const g = d.model.grid, H = d.settings.height, px = this.smokeTex!.image.data as Uint8Array
    const alpha = new Uint8Array(r.nRooms), low = new Uint8Array(r.nRooms)
    for (let q = 0; q < r.nRooms; q++) {
      const vis = r.vis[a * r.nRooms + q]
      alpha[q] = 255 * (1 - Math.exp((-3 / Math.max(0.05, vis)) * 0.45))
      low[q] = (255 * r.layer[a * r.nRooms + q]) / H
    }
    for (let i = 0; i < g.room.length; i++) {
      const q = g.room[i]
      if (q < 0) { px[i * 4] = 0; px[i * 4 + 1] = 255; continue }
      px[i * 4] = alpha[q] * Math.min(1, Math.max(0, (t - r.arrival[i]) / 4))
      px[i * 4 + 1] = low[q]
    }
    this.smokeTex!.needsUpdate = true
  }

  private animate() {
    const now = performance.now() / 1000
    if (this.pin.visible) this.pin.children[0].position.y = 1.0 + Math.sin(now * 4) * 0.15
    // Markers keep a readable size however far away the camera is, and beat so the eye finds them.
    const size = Math.max(0.6, this.camera.position.distanceTo(this.controls.target) / 45) * (1 + 0.18 * Math.sin(now * 5))
    for (const q of this.rings) q.scale.setScalar(size)
    const far = this.camera.position.distanceTo(this.controls.target)
    for (const a of this.alerts) {
      a.group.visible = this.time >= a.from
      // Slide the words sideways when they would run off the edge of the view
      const w = a.label.scale.x * this.camera.projectionMatrix.elements[0], x = a.label.position.clone().project(this.camera).x
      a.label.center.x = 0.5 + (Math.max(0, x + w / 2 - 0.97) - Math.max(0, -0.97 - (x - w / 2))) / w
      a.badge.scale.setScalar(0.034 * (1 + 0.14 * Math.sin(now * 9)))
      a.waves.forEach((w, i) => { const k = (now * 0.7 + i / a.waves.length) % 1; w.scale.setScalar(Math.max(0.5, far / 9 * k)); (w.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k) })
    }
    const r = this.result
    if (!r || !this.data) return
    const Q = r.hrr[Math.min(r.hrr.length - 1, Math.floor(this.time / FRAME))] ?? 0
    const H = this.data.settings.height
    const base = 0.3 + Math.sqrt(Q / 1000) * 0.75
    const tall = Math.min(H * 1.15, 0.4 + 0.2 * Q ** 0.4)
    for (const s of this.flames) {
      const u = s.userData, life = (now * u.v + u.o) % 1
      s.position.set(r.fire.x + Math.cos(u.a) * u.r * base * (1 - life * 0.6), 0.15 + life * tall, r.fire.y + Math.sin(u.a) * u.r * base * (1 - life * 0.6))
      s.scale.setScalar((0.35 + base * 0.85) * (1 - life * 0.7))
      s.material.opacity = Q > 1 ? 0.75 * (1 - life) : 0
    }
    this.glow.intensity = Math.min(160, Q / 18) * (0.85 + 0.15 * Math.sin(now * 17) * Math.sin(now * 7.3))
    this.smokeMat!.uniforms.time.value = now
    this.smokeMat!.uniforms.fire.value.z = Math.min(1, Q / 900)
    if (this.spray) {
      this.spray.visible = this.time >= r.summary.sprinkler!
      const p = this.spray.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) < 0.1 ? H : p.getY(i) - 0.09)
      p.needsUpdate = true
    }
  }
}

function clear(g: THREE.Group) {
  g.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh && !Array.isArray(m.material)) (m.material as THREE.MeshStandardMaterial).map?.dispose()
    if (m.geometry && !(o instanceof THREE.Sprite)) m.geometry.dispose()
    if (o instanceof THREE.Sprite) { o.material.map?.dispose(); o.material.dispose() }
  })
  g.clear()
}

/** Merges solid pixels into as few rectangles as a simple sweep allows */
function rectangles(solid: (x: number, y: number) => boolean, w: number, h: number): number[][] {
  const out: number[][] = []
  let open = new Map<number, number[]>()
  for (let y = 0; y <= h; y++) {
    const next = new Map<number, number[]>()
    if (y < h) for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue
      const x0 = x
      while (x < w && solid(x, y)) x++
      const k = x0 * 100000 + (x - x0)
      const same = open.get(k)
      if (same) { same[3]++; next.set(k, same); open.delete(k) } else next.set(k, [x0, y, x - x0, 1])
    }
    for (const r of open.values()) out.push(r)
    open = next
  }
  return out
}

function flameTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const x = c.getContext('2d')!
  const g = x.createRadialGradient(32, 32, 2, 32, 32, 31)
  g.addColorStop(0, 'rgba(255,236,170,1)'); g.addColorStop(0.3, 'rgba(255,160,40,.8)'); g.addColorStop(0.65, 'rgba(230,60,10,.35)'); g.addColorStop(1, 'rgba(120,10,0,0)')
  x.fillStyle = g
  x.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

function makeLabel(text: string, x: number, y: number, z: number, color: string, size = 1, ink = '#fff') {
  const c = document.createElement('canvas'), q = c.getContext('2d')!, font = '600 34px system-ui'
  q.font = font
  c.width = Math.max(128, Math.ceil(q.measureText(text).width) + 56); c.height = 64
  q.fillStyle = color
  q.beginPath(); q.roundRect(8, 6, c.width - 16, 52, 12); q.fill()
  q.fillStyle = ink; q.font = font; q.textAlign = 'center'; q.textBaseline = 'middle'
  q.fillText(text, c.width / 2, 34)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false }))
  s.scale.set((0.95 * size * c.width) / 64, 0.95 * size, 1); s.position.set(x, y, z); s.renderOrder = 30
  return s
}

/** Middle and size of the building itself, without the empty ground around it */
function extent({ grid: g }: Model) {
  let x0 = g.w, x1 = 0, y0 = g.h, y1 = 0
  for (let i = 0; i < g.wall.length; i++) if (g.wall[i]) {
    const x = i % g.w, y = (i / g.w) | 0
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
  }
  return { x: ((x0 + x1 + 1) / 2) * g.cell, y: ((y0 + y1 + 1) / 2) * g.cell, w: (x1 - x0 + 1) * g.cell, d: (y1 - y0 + 1) * g.cell }
}
