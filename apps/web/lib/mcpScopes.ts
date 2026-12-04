/** MCP scopes advertised to both native and hosted OAuth clients. */
export const mcpScopes = [
  'vane',
  'vane:buyer',
  'vane:underwriter',
  'offline_access',
]

/** Resolve the user's single approved Vane role from the access token scopes. */
export function mcpRole(
  scopes: readonly string[],
): 'buyer' | 'underwriter' | undefined {
  const buyer = scopes.includes('vane:buyer')
  const underwriter = scopes.includes('vane:underwriter')
  if (buyer === underwriter) return undefined
  return buyer ? 'buyer' : 'underwriter'
}
