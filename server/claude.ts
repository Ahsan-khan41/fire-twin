// The Claude key and model come from .env, read again for each run so a new key works without a restart.
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import Anthropic from '@anthropic-ai/sdk'

export const DEFAULT_MODEL = 'claude-opus-5-6'
export interface Claude { client: Anthropic; model: string }

export function claudeFrom(file = '.env'): Claude {
  let env: NodeJS.Dict<string> = {}
  try { env = parseEnv(readFileSync(file, 'utf8')) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  const key = env.ANTHROPIC_API_KEY?.trim()
  // Without a key in .env, the SDK looks for one in the shell or an `ant auth login` sign-in.
  return { client: key ? new Anthropic({ apiKey: key }) : new Anthropic(), model: env.ANTHROPIC_MODEL?.trim() || process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL }
}
