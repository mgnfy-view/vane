import {
  type AccountId,
  AccountInfoQuery,
  type Client,
  type PrivateKey,
  PublicKey,
} from '@hiero-ledger/sdk'

import { VaneError } from '../errors/VaneError.js'

/** Read the consensus memo and verify the native account is controlled by this key. */
export async function readAgentAccountMemo(
  client: Client,
  account: AccountId,
  agentKey: PrivateKey,
): Promise<string> {
  const info = await new AccountInfoQuery()
    .setAccountId(account)
    .execute(client)
  if (
    !info.accountId.equals(account) ||
    !(info.key instanceof PublicKey) ||
    info.key.toStringDer() !== agentKey.publicKey.toStringDer()
  ) {
    throw new VaneError(
      'The configured agent key must match the account key.',
      { code: 'invalidAgentKey' },
    )
  }
  return info.accountMemo
}
