import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { FRAME, type Result } from './core/sim'
import type { EquipmentType, Exit, Model, Settings } from './core/types'

export interface Scene3D { model: Model; settings: Settings; walls: Uint8Array; imgW: number; imgH: number; plan: HTMLCanvasElement }

const LAYERS = 18
const PEOPLE = [0x5b8def, 0xffb020, 0x22c55e, 0xef4444].map((c) => new THREE.Color(c))
const EQUIPMENT: Record<EquipmentType, { geo: () => THREE.BufferGeometry; color: number; y: (H: number) => number; glow?: number }> = {
  extinguisher: { geo: () => new THREE.CylinderGeometry(0.13, 0.13, 0.6, 12), color: 0xe02020, y: () => 0.9, glow: 0x600000 },
  light: { geo: () => new THREE.BoxGeometry(0.45, 0.12, 0.16), color: 0xfff3b0, y: (H) => H - 0.45, glow: 0xffe066 },
  sign: { geo: () => new THREE.BoxGeometry(0.75, 0.3, 0.12), color: 0x12b45a, y: () => 2.35, glow: 0x0a8f45 },
  callpoint: { geo: () => new THREE.BoxGeometry(0.2, 0.2, 0.12), color: 0xff3b30, y: () => 1.3, glow: 0x700000 },
  detector: { geo: () => new THREE.CylinderGeometry(0.14, 0.1, 0.09, 16), color: 0xffffff, y: (H) => H - 0.05 },
  sprinkler: { geo: () => new THREE.ConeGeometry(0.08, 0.14, 8), color: 0x7cc7ff, y: (H) => H - 0.08 },
}

export class Viewer {
  onFloor?: (x: number, y: number) => void
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 600)
  private controls: OrbitControls
  private building = new THREE.Group()
  private effects = new THREE.Group()
  private marker = new THREE.Group()
  private pin: THREE.Group
  private data?: Scene3D
  private result?: Result
  private people?: THREE.InstancedMesh
  private smokeTex?: THREE.DataTexture
  private smokeMat?: THREE.ShaderMaterial
  private flames: THREE.Sprite[] = []
  private glow = new THREE.PointLight(0xff7a2a, 0, 40, 1.4)
  private spray?: THREE.Points
  private wallMat = new THREE.MeshStandardMaterial({ color: 0xdfe4ea, roughness: 0.9 })
  private floor?: THREE.Mesh
  private raf = 0
  private time = 0
  private observer: ResizeObserver
  private shape = ''

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.appendChild(this.renderer.domElement)
    this.scene.background = new THREE.Color(0xe9ebee)
    this.scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x8a94a3, 2.4))
    const sun = new THREE.DirectionalLight(0xffffff, 1.7)
    sun.name = 'sun'
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    this.scene.add(sun, sun.target, this.building, this.effects, this.marker)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.47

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
      this.camera.updateProjectionMatrix()
    })
    this.observer.observe(host)
    const loop = () => {
      this.raf = requestAnimationFrame(loop)
      this.controls.update()
      this.animate()
      this.renderer.render(this.scene, this.camera)
    }
    loop()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.observer.disconnect()
    this.controls.dispose()
    clear(this.building); clear(this.effects); clear(this.marker)
    this.renderer.dispose()
    this.renderer.forceContextLoss() // each page has its own viewer, and browsers allow only a few at once
    this.renderer.domElement.remove()
  }

  setScene(d: Scene3D) {
    this.data = d
    clear(this.building)
    const g = d.model.grid, H = d.settings.height
    const W = g.w * g.cell, D = g.h * g.cell

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W * 6, D * 6), new THREE.MeshStandardMaterial({ color: 0xc3c7cd, roughness: 1 }))
    ground.rotation.x = -Math.PI / 2; ground.position.set(W / 2, -0.06, D / 2); ground.receiveShadow = true
    this.building.add(ground)

    // The drawing itself is the floor, so the model can always be compared with what was uploaded.
    const tex = new THREE.CanvasTexture(d.plan)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const mw = d.imgW * g.mPerPx, mh = d.imgH * g.mPerPx
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(mw, mh), new THREE.MeshStandardMaterial({ map: tex, roughness: 1, color: 0xd9dde3 }))
    sheet.rotation.x = -Math.PI / 2
    sheet.position.set(mw / 2 - g.px0 * g.mPerPx, 0, mh / 2 - g.py0 * g.mPerPx)
    sheet.receiveShadow = true
    this.building.add(sheet)
    this.floor = sheet

    // Walls, with any new doorways cut out
    const cut = new Set(d.model.exits.flatMap((e) => e.cut ?? []))
    const solid = (x: number, y: number) => {
      if (!d.walls[y * d.imgW + x]) return false
      if (!cut.size) return true
      return !cut.has(Math.floor(((y + 0.5 - g.py0) * g.mPerPx) / g.cell) * g.w + Math.floor(((x + 0.5 - g.px0) * g.mPerPx) / g.cell))
    }
    let boxes = rectangles(solid, d.imgW, d.imgH).map(([x, y, w, h]) => [(x - g.px0) * g.mPerPx, (y - g.py0) * g.mPerPx, w * g.mPerPx, h * g.mPerPx])
    if (boxes.length > 9000) boxes = rectangles((x, y) => g.wall[y * g.w + x] === 1 && !cut.has(y * g.w + x), g.w, g.h).map((b) => b.map((v) => v * g.cell))
    const cap = new THREE.MeshStandardMaterial({ color: 0x55606e, roughness: 0.9 })
    const side = this.wallMat
    const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), [side, side, cap, cap, side, side], boxes.length)
    const M = new THREE.Matrix4()
    boxes.forEach(([x, y, w, h], i) => walls.setMatrixAt(i, M.makeScale(w, H, h).setPosition(x + w / 2, H / 2, y + h / 2)))
    walls.castShadow = walls.receiveShadow = true
    this.building.add(walls)

    const block = (x: number, y: number, z: number, w: number, h: number, dp: number, mat: THREE.Material) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dp), mat)
      b.position.set(x, y, z)
      this.building.add(b)
      return b
    }
    const glass = new THREE.MeshStandardMaterial({ color: 0x9ed0f5, transparent: true, opacity: 0.35, roughness: 0.1 })
    const green = new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x0b6b30 })
    const newGreen = new THREE.MeshStandardMaterial({ color: 0x34e07a, emissive: 0x12a04c })
    for (const e of d.model.exits) {
      if (e.kind === 'stair' && e.rect) { this.addStair(e, H); continue }
      const across = this.runsAlongX(e, d.model)
      const w = across ? e.width : 0.2, dp = across ? 0.2 : e.width
      if (!e.open) {
        block(e.x, 0.45, e.y, w, 0.9, dp, side)
        block(e.x, 1.5, e.y, across ? w : 0.05, 1.2, across ? 0.05 : dp, glass)
        if (H > 2.15) block(e.x, (H + 2.1) / 2, e.y, w, H - 2.1, dp, side)
        continue
      }
      const mat = e.added ? newGreen : green
      if (H > 2.2) block(e.x, (H + 2.2) / 2, e.y, w, H - 2.2, dp, side)
      block(e.x, 2.16, e.y, across ? w : 0.3, 0.1, across ? 0.3 : dp, mat)
      for (const k of [-1, 1]) block(e.x + (across ? (k * e.width) / 2 : 0), 1.08, e.y + (across ? 0 : (k * e.width) / 2), across ? 0.08 : 0.3, 2.16, across ? 0.3 : 0.08, mat)
      if (e.kind === 'stair') this.addOutsideStair(e, across, d.model, newGreen)
      this.building.add(label(e.id, e.x, H + 0.7, e.y, e.added ? '#0f9d4a' : '#166534'))
    }
    for (const q of d.model.doors) {
      const across = this.runsAlongX(q, d.model)
      if (q.width < 3 && H > 2.15) block(q.x, (H + 2.1) / 2, q.y, across ? q.width : 0.14, H - 2.1, across ? 0.14 : q.width, side)
    }

    for (const type of Object.keys(EQUIPMENT) as EquipmentType[]) {
      const list = d.model.equipment.filter((e) => e.type === type)
      if (!list.length) continue
      const k = EQUIPMENT[type]
      const mesh = new THREE.InstancedMesh(k.geo(), new THREE.MeshStandardMaterial({ color: k.color, emissive: k.glow ?? 0x000000 }), list.length)
      list.forEach((e, i) => mesh.setMatrixAt(i, M.makeTranslation(e.x, k.y(H), e.y)))
      this.building.add(mesh)
    }

    const sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight
    const span = Math.max(W, D)
    sun.position.set(W * 0.2, span * 1.1, -D * 0.2); sun.target.position.set(W / 2, 0, D / 2)
    Object.assign(sun.shadow.camera, { left: -span * 0.8, right: span * 0.8, top: span * 0.8, bottom: -span * 0.8, far: span * 3 })
    sun.shadow.camera.updateProjectionMatrix()

    const shape = `${d.plan.width}|${W.toFixed(1)}|${D.toFixed(1)}`
    if (shape !== this.shape) { this.shape = shape; this.frameAll() }
  }

  frameAll() {
    if (!this.data) return
    const g = this.data.model.grid, W = g.w * g.cell, D = g.h * g.cell
    const span = Math.max(W / Math.min(1.7, this.camera.aspect), D)
    this.controls.target.set(W / 2, 0, D / 2 + D * 0.03)
    this.camera.position.set(W / 2 - span * 0.1, span * 0.84, D / 2 + span * 0.6)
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
    this.building.add(label(e.id, e.x, H + 0.7, e.y, e.open ? '#166534' : '#475569'))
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

  setFire(p: { x: number; y: number } | null) {
    this.pin.visible = !!p && !this.result
    if (p) this.pin.position.set(p.x, 0, p.y)
  }

  /** Points at the place a finding is about */
  setMarker(p: { x: number; y: number } | null) {
    clear(this.marker)
    if (!p) return
    const H = this.data?.settings.height ?? 3
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd60a, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthTest: false })
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.05, 48), mat)
    ring.rotation.x = -Math.PI / 2; ring.position.set(p.x, 0.1, p.y); ring.renderOrder = 20
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, H + 2, 8), mat)
    beam.position.set(p.x, (H + 2) / 2, p.y); beam.renderOrder = 20
    this.marker.add(ring, beam)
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
      this.spray = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)), new THREE.PointsMaterial({ color: 0xa8dcff, size: 0.07, transparent: true, opacity: 0.75 }))
      this.effects.add(this.spray)
    }
    this.setTime(0)
  }

  /** Shows the burn at time t, blending between saved frames */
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
    }
    mesh.instanceMatrix.needsUpdate = true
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

function label(text: string, x: number, y: number, z: number, color: string) {
  const c = document.createElement('canvas')
  c.width = 128; c.height = 64
  const q = c.getContext('2d')!
  q.fillStyle = color
  q.beginPath(); q.roundRect(8, 6, 112, 52, 12); q.fill()
  q.fillStyle = '#fff'; q.font = '600 34px system-ui'; q.textAlign = 'center'; q.textBaseline = 'middle'
  q.fillText(text, 64, 34)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false }))
  s.scale.set(1.9, 0.95, 1); s.position.set(x, y, z); s.renderOrder = 30
  return s
}
