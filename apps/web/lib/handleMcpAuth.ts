import { getMcpAuth } from './mcpAuth'

/** Serve Better Auth's endpoints and RFC 9728 discovery from their canonical paths. */
export async function handleMcpAuth(request: Request): Promise<Response> {
  const runtime = await getMcpAuth()
  if (!runtime) return new Response(null, { status: 503 })
  return runtime.auth.handler(request)
}
