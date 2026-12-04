import { webRuntime } from '../../../lib/webRuntime'

export const dynamic = 'force-dynamic'

/** Report readiness only after the selected deployment has been verified. */
export async function GET(): Promise<Response> {
  const runtime = await webRuntime()
  if (runtime.status !== 'ready') return Response.json(runtime, { status: 503 })

  return Response.json(
    {
      status: 'ready',
      environment: runtime.sdk.client.network,
      chainId: runtime.sdk.client.chain.id,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
