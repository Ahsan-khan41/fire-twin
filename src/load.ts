import type { Text } from './core/labels'
import { rasterFromRGBA, type Raster } from './core/plan'

export interface Drawing { canvas: HTMLCanvasElement; raster: Raster; name: string; /** Text stored in the file itself */ texts?: Text[] }
const MAX = 1800

export async function loadPlan(file: Blob, name: string): Promise<Drawing> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  let texts: Text[] | undefined
  const size = (w: number, h: number, grow: boolean) => {
    const k = Math.min(grow ? 8 : 1, MAX / Math.max(w, h))
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k)
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    return k
  }
  if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) {
    const pdf = await import('pdfjs-dist')
    pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href
    const page = await (await pdf.getDocument({ data: await file.arrayBuffer() }).promise).getPage(1)
    const base = page.getViewport({ scale: 1 })
    const k = size(base.width, base.height, true)
    await page.render({ canvas, canvasContext: ctx, viewport: page.getViewport({ scale: k }) }).promise
    const view = page.getViewport({ scale: k })
    texts = (await page.getTextContent()).items.flatMap((t) => {
      if (!('str' in t) || !t.str.trim()) return []
      const [a, b, , , e, f] = t.transform as number[], n = Math.hypot(a, b) || 1
      const [x, y] = view.convertToViewportPoint(e + ((a / n) * t.width) / 2 - ((b / n) * t.height) / 2, f + ((b / n) * t.width) / 2 + ((a / n) * t.height) / 2)
      return [{ text: t.str.trim(), x, y }]
    })
  } else {
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const k = size(img.naturalWidth, img.naturalHeight, false)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, img.naturalWidth * k, img.naturalHeight * k)
      if (file.type === 'image/svg+xml' || /\.svg$/i.test(name)) texts = await svgTexts(await file.text(), canvas.width, canvas.height).catch(() => undefined)
    } finally { URL.revokeObjectURL(url) }
  }
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { canvas, raster: rasterFromRGBA(d.data, canvas.width, canvas.height), name, texts }
}

/** The writing stored in an SVG, in image pixels. It is laid out in a closed-off frame where nothing in the file can run or load. */
async function svgTexts(source: string, w: number, h: number): Promise<Text[]> {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (svg.nodeName !== 'svg') return []
  svg.querySelectorAll('script, style, image, foreignObject').forEach((e) => e.remove())
  svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h))
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.style.cssText = `position:fixed;left:-9999px;width:${w}px;height:${h}px;visibility:hidden`
  document.body.append(frame)
  try {
    const doc = frame.contentDocument!, el = doc.importNode(svg, true) as unknown as SVGSVGElement
    doc.body.style.margin = '0'; doc.body.append(el)
    const o = el.getBoundingClientRect()
    return [...el.querySelectorAll('text')].flatMap((t) => {
      const text = (t.textContent ?? '').replace(/\s+/g, ' ').trim(), b = t.getBoundingClientRect()
      return text && b.width ? [{ text, x: b.x + b.width / 2 - o.x, y: b.y + b.height / 2 - o.y }] : []
    })
  } finally { frame.remove() }
}
