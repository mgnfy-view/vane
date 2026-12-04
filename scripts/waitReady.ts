import { setTimeout as sleep } from 'node:timers/promises'

import { type Service } from './supervise.ts'

/** Wait for one service's own readiness probe with a bounded deadline. */
export async function waitReady(parameters: {
  readonly name: string
  readonly service: Service
  readonly signal: AbortSignal
  readonly probe: () => Promise<boolean>
}): Promise<void> {
  const { name, service, signal, probe } = parameters
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
  await Promise.race([
    poll(name, deadline, probe),
    service.exited.then((message) => {
      throw new Error(message ?? `${name} exited before it was ready.`)
    }),
  ])
}

async function poll(
  name: string,
  signal: AbortSignal,
  probe: () => Promise<boolean>,
) {
  while (!signal.aborted) {
    if (await probe().catch(() => false)) return
    await sleep(250, undefined, { signal }).catch(() => undefined)
  }
  throw new Error(`${name} did not become ready.`)
}
