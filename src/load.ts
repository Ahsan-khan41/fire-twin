import { rasterFromRGBA, type Raster } from './core/plan'

export interface Drawing { canvas: HTMLCanvasElement; raster: Raster; name: string }
const MAX = 1800

export async function loadPlan(file: Blob, name: string): Promise<Drawing> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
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
  } else {
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const k = size(img.naturalWidth, img.naturalHeight, false)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, img.naturalWidth * k, img.naturalHeight * k)
    } finally { URL.revokeObjectURL(url) }
  }
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { canvas, raster: rasterFromRGBA(d.data, canvas.width, canvas.height), name }
}
