import { spawn } from 'node:child_process'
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
