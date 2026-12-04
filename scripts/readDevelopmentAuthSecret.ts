import { randomBytes } from 'node:crypto'
import { link, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Keep the development secret stable so Better Auth can decrypt its Postgres signing keys after restart. */
export async function readDevelopmentAuthSecret(root: string): Promise<string> {
  const path = join(root, '.env.vane-auth')
  try {
    return await readSecret(path)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      throw error
  }

  const temporary = `${path}.${randomBytes(8).toString('hex')}`
  await writeFile(temporary, `${randomBytes(32).toString('hex')}\n`, {
    mode: 0o600,
    flag: 'wx',
  })
  try {
    // Publish the complete file without replacing a secret another runner created.
    await link(temporary, path).catch((error: unknown) => {
      if (
        !(error instanceof Error && 'code' in error && error.code === 'EEXIST')
      )
        throw error
    })
    return await readSecret(path)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function readSecret(path: string) {
  const secret = (await readFile(path, 'utf8')).trim()
  if (!/^[a-f0-9]{64}$/.test(secret))
    throw new Error(
      'Check the generated .env.vane-auth file or set BETTER_AUTH_SECRET.',
    )
  return secret
}
