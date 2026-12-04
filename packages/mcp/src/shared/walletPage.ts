/** Render consent for the MCP client that requested this wallet connection. */
export function walletPage(clientName: string, destination: string): string {
  const name = escapeText(clientName)
  const host = escapeText(destination)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to Vane</title><link rel="stylesheet" href="/wallet.css"><script src="/wallet.js" defer></script></head>
<body><main><h1>Connect to Vane</h1><p>Authorize ${name} to use Vane with your wallet. The client callback is ${host}.</p>
<label for="role">Role</label><select id="role"><option value="buyer">Buyer</option><option value="underwriter">Underwriter</option></select>
<button type="button" id="connect">Connect and sign</button>
<p id="status" role="status"></p></main></body></html>`
}

function escapeText(value: string) {
  return value
    .slice(0, 120)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

/** Browser wallet bridge for a single OAuth consent request. */
export const walletScript = `
const button = document.querySelector('#connect')
const status = document.querySelector('#status')
const selectedRole = document.querySelector('#role')
const request = new URL(location.href).searchParams.get('request')
async function post(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error('Wallet authorization failed. Start a new connection and try again.')
  return response.json()
}
button.addEventListener('click', async () => {
  button.disabled = true
  selectedRole.disabled = true
  status.textContent = 'Waiting for your wallet.'
  try {
    if (!window.ethereum) throw new Error('Open this page in a browser with an EVM wallet.')
    const [address] = await ethereum.request({ method: 'eth_requestAccounts' })
    const role = selectedRole.value
    const { message } = await post('/wallet/challenge', { request, address, role })
    const hex = Array.from(new TextEncoder().encode(message), b => b.toString(16).padStart(2, '0')).join('')
    const signature = await ethereum.request({ method: 'personal_sign', params: ['0x' + hex, address] })
    const { redirect } = await post('/wallet/approve', { request, address, role, signature })
    location.assign(redirect)
  } catch (error) {
    status.textContent = error.code === 4001 ? 'Wallet request declined.' : error.message
    button.disabled = false
    selectedRole.disabled = false
  }
})
`

/** Styles for the browser wallet consent page. */
export const walletCss = `
body { margin: 0; background: #fafafa; color: #181818; font: 16px system-ui, sans-serif; }
main { margin: 12vh auto; max-width: 28rem; padding: 0 1.5rem; }
label, select, button { display: block; margin: .75rem 0; }
button, select { font: inherit; padding: .5rem .75rem; }
button { background: #2144d6; color: white; border: 0; cursor: pointer; }
button:disabled { opacity: .65; }
`
