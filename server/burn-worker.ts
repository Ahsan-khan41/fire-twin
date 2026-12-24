import { parentPort } from 'node:worker_threads'
import { simulate } from '../src/core/sim'

parentPort!.on('message', (job) => parentPort!.postMessage(simulate({ ...job, record: false }).summary))
