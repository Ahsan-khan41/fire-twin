// Packs plain data that contains typed arrays into one gzipped block, for storing burn recordings.

const KINDS = { Uint8Array, Int16Array, Float32Array }
type Kind = keyof typeof KINDS
interface Ref { $array: Kind; at: number; n: number }

const gzip = async (data: Uint8Array, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)).arrayBuffer())

export async function pack(value: unknown): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let at = 0
  const head = new TextEncoder().encode(JSON.stringify(value, (_k, v) => {
    if (!ArrayBuffer.isView(v)) return v
    const kind = v.constructor.name as Kind
    if (!(kind in KINDS)) throw new Error(`Cannot pack ${kind}`)
    const ref: Ref = { $array: kind, at, n: (v as Uint8Array).length }
    parts.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
    at += v.byteLength
    return ref
  }))
  const out = new Uint8Array(4 + head.length + at)
  new DataView(out.buffer).setUint32(0, head.length, true)
  out.set(head, 4)
  let p = 4 + head.length
  for (const b of parts) { out.set(b, p); p += b.length }
  return gzip(out, new CompressionStream('gzip'))
}

export async function unpack<T>(data: Uint8Array): Promise<T> {
  const raw = await gzip(data, new DecompressionStream('gzip'))
  const head = new DataView(raw.buffer).getUint32(0, true), body = 4 + head
  return JSON.parse(new TextDecoder().decode(raw.subarray(4, body)), (_k, v) => {
    if (!v || typeof v !== 'object' || !('$array' in v)) return v
    const { $array, at, n } = v as Ref, Kind = KINDS[$array]
    return new Kind(raw.buffer.slice(body + at, body + at + n * Kind.BYTES_PER_ELEMENT))
  }) as T
}
