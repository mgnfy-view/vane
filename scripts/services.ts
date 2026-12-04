import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

/** Start child processes with a clean Vane environment and shut down only their process groups. */
export function supervise(): Supervisor {
  const children: Service[] = []
  const cancellation = new AbortController()
  const { signal } = cancellation
  const interrupt = () => cancellation.abort()
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)

  return {
    signal,
    launch(name, command, args, cwd, options) {
      signal.throwIfAborted()
      const child = spawn(command, args, {
        cwd,
        env: { ...baseEnvironment(), ...options },
        stdio: 'inherit',
        detached: process.platform !== 'win32',
      })
      const exited = new Promise<string | undefined>((resolve) => {
        child.once('error', () =>
          resolve(
            `${name} could not start. Check that ${command} is installed.`,
          ),
        )
        child.once('exit', (code, signal) =>
          resolve(
            code === 0 ? undefined : `${name} exited with ${signal ?? code}.`,
          ),
        )
      })
      const service = {
        exited,
        stop: (reason: NodeJS.Signals) => {
          if (
            !child.pid ||
            child.exitCode !== null ||
            child.signalCode !== null
          )
            return
          try {
            if (process.platform === 'win32') child.kill(reason)
            else process.kill(-child.pid, reason)
          } catch (error) {
            if (
              !(
                error instanceof Error &&
                'code' in error &&
                error.code === 'ESRCH'
              )
            )
              throw error
          }
        },
      }
      children.push(service)
      return service
    },
    async stop() {
      cancellation.abort()
      process.removeListener('SIGINT', interrupt)
      process.removeListener('SIGTERM', interrupt)
      for (const child of [...children].reverse()) child.stop('SIGTERM')
      const exited = Promise.all(children.map((child) => child.exited))
      await Promise.race([exited, sleep(3_000, undefined, { ref: false })])
      for (const child of children) child.stop('SIGKILL')
      await exited
    },
  }
}

/** A child process and its completion status. */
export type Service = {
  readonly exited: Promise<string | undefined>
  readonly stop: (reason: NodeJS.Signals) => void
}

/** Child lifecycle control for one runner invocation. */
export type Supervisor = {
  readonly signal: AbortSignal
  readonly launch: (
    name: string,
    command: string,
    args: readonly string[],
    cwd: string,
    options?: NodeJS.ProcessEnv,
  ) => Service
  readonly stop: () => Promise<void>
}

function baseEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith('VANE_') &&
        !key.startsWith('HEDERA_') &&
        !key.startsWith('NEXT_PUBLIC_VANE_'),
    ),
  )
}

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

/** Check every service port before startup, using ephemeral ports during smoke. */
export async function reservePorts(
  requests: Readonly<Record<string, number>>,
  isSmoke: boolean,
): Promise<Record<string, number>> {
  const servers: Server[] = []
  const selected: Record<string, number> = {}
  try {
    for (const [name, port] of Object.entries(requests)) {
      const server = createServer()
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          server.listen(isSmoke ? 0 : port, '127.0.0.1', resolve)
        })
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'EADDRINUSE'
        )
          throw new Error(
            `${name} port ${port} is in use. Set a different ${name} in the selected profile.`,
          )
        throw error
      }
      servers.push(server)
      const address = server.address()
      if (!address || typeof address === 'string')
        throw new Error('Could not reserve a TCP port.')
      selected[name] = address.port
    }
    return selected
  } finally {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    )
  }
}
