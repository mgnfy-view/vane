import 'server-only'

import { z } from 'zod'

import { openDatabase } from '@vane/mcp/shared'

const urlSchema = z.url({ protocol: /^postgres(?:ql)?$/ })
let pending: ReturnType<typeof openDatabase> | undefined

/** Reuse one Postgres pool for approvals and MCP authorization in the app. */
export function webDatabase(): Promise<
  Awaited<ReturnType<typeof openDatabase>> | undefined
> {
  const url = urlSchema.safeParse(process.env.DATABASE_URL)
  if (!url.success) return Promise.resolve(undefined)
  pending ??= openDatabase(url.data).catch((error: unknown) => {
    pending = undefined
    throw error
  })
  return pending
}
