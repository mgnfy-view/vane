import assert from 'node:assert/strict'

/** Open a short approval ID through the same wallet revalidation endpoint as the web page. */
export async function reviewSmokeApproval(
  url: string,
  signer: string,
): Promise<Response> {
  const link = new URL(url)
  assert.match(link.pathname, /^\/sign\/[A-Za-z0-9_-]{22}$/)
  assert.equal(link.search, '')
  const approvalId = link.pathname.slice('/sign/'.length)
  return fetch(new URL('/api/approvals', link), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approvalId, signer }),
    signal: AbortSignal.timeout(20_000),
  })
}
