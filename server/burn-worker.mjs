// Node starts worker threads from plain JavaScript, so this loads the TypeScript worker.
import { tsImport } from 'tsx/esm/api'

await tsImport('./burn-worker.ts', import.meta.url)
