import { createServer, type Server } from 'node:net'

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
