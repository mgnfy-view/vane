import { randomUUID } from 'node:crypto'

import { type Address, type Hash, isAddressEqual } from 'viem'

import {
  agentIdentityAbi,
  agentIdentityRegistry,
  type Call,
  decodeAgentIdentityUri,
  encodeAgentIdentityUri,
  type Vane,
  VaneError,
} from '@vane/sdk'

import { type buildApproval } from '../ownerApprovals.js'
import {
  type agentIdentityStore,
  type IdentityState,
} from './agentIdentityStore.js'
import { type delegateClient } from './delegateClient.js'
import { readIdentityConfirmation } from './readIdentityConfirmation.js'

type Pending = NonNullable<IdentityState['pending']>

/** ERC-8004 bootstrap for one authenticated owner and role. */
export function createAgentIdentity(parameters: {
  readonly sdk: Vane
  readonly owner: Address
  readonly role: 'buyer' | 'underwriter'
  readonly delegate: Pick<
    Awaited<ReturnType<typeof delegateClient>>,
    'address' | 'identityTopic'
  > &
    Partial<
      Pick<Awaited<ReturnType<typeof delegateClient>>, 'sign' | 'decision'>
    >
  readonly mcpUrl: string
  readonly store: ReturnType<typeof agentIdentityStore>
  readonly readManagedAccount: () => Promise<{
    address: Address
    delegate: Address
    expiry: bigint
  }>
  readonly approve: (
    label: string,
    calls: readonly Call[],
    deadline: bigint,
  ) => ReturnType<typeof buildApproval>
}) {
  const {
    sdk,
    owner,
    role,
    delegate,
    mcpUrl,
    store,
    readManagedAccount,
    approve,
  } = parameters
  const { publicClient: client, network, chain } = sdk.client

  async function readIdentity(agentId: string): Promise<string> {
    const args = [BigInt(agentId)] as const
    const target = {
      address: agentIdentityRegistry,
      abi: agentIdentityAbi,
    } as const
    const currentOwner = await client.readContract({
      ...target,
      functionName: 'ownerOf',
      args,
    })
    if (!isAddressEqual(currentOwner, owner))
      throw new VaneError(
        'The connected wallet no longer owns this agent identity.',
        { code: 'identityOwnerChanged' },
      )
    return client.readContract({ ...target, functionName: 'tokenURI', args })
  }

  async function finishTopic(
    pending: Pending,
    agentId: string,
    previousTopic?: string,
  ) {
    const { attemptId, previousTopicClosedAt } = pending
    const profile = await delegate.identityTopic({
      attemptId,
      action: 'profile',
      profile: {
        v: 1,
        kind: 'profile',
        uaid: `eip155:${chain.id}:${agentIdentityRegistry}:${agentId}`,
        agentId,
        role,
        ...(previousTopic && previousTopicClosedAt
          ? { previousTopic, previousTopicClosedAt }
          : {}),
      },
    })
    if (profile.topicId !== pending.topicId)
      throw new VaneError('The signer returned a different decision topic.', {
        code: 'identityTopicMismatch',
      })
    const memo = await delegate.identityTopic({ attemptId, action: 'memo' })
    if (memo.topicId !== pending.topicId)
      throw new VaneError('The signer returned a different decision topic.', {
        code: 'identityTopicMismatch',
      })
  }

  function buildCall(
    agentUri: string,
    current?: IdentityState['current'],
  ): Call {
    return current
      ? sdk.build.updateAgentIdentity({
          agentId: BigInt(current.agentId),
          agentUri,
        })
      : sdk.build.registerAgentIdentity({ agentUri })
  }

  return {
    async status() {
      return identityStatus(await store.read())
    },
    async setup(transactionHash?: Hash) {
      return store.run(async (state, save) => {
        if ((await client.getChainId()) !== chain.id)
          throw new VaneError(
            'Select the configured chain for identity setup.',
            { code: 'identityNetwork' },
          )
        if (network === 'local') {
          const code = await client.getCode({ address: agentIdentityRegistry })
          if (!code || code === '0x')
            throw new VaneError(
              'The Anvil fork is missing the ERC-8004 registry.',
              { code: 'identityRegistryMissing' },
            )
        }
        const { current } = state
        const [managed, block] = await Promise.all([
          readManagedAccount(),
          client.getBlock(),
        ])
        const active =
          isAddressEqual(managed.delegate, delegate.address) &&
          managed.expiry > block.timestamp
        const currentUri = current
          ? await readIdentity(current.agentId)
          : undefined
        const currentMetadata = currentUri
          ? decodeAgentIdentityUri(currentUri)
          : undefined

        let { pending } = state
        async function savePending(value: Pending) {
          pending = value
          await save({ ...state, pending: value })
          return value
        }

        if (!pending && current) {
          if (
            !currentMetadata ||
            currentMetadata.role !== role ||
            !isAddressEqual(currentMetadata.account, managed.address) ||
            currentMetadata.topicId !== current.topicId
          )
            throw new VaneError(
              'The registry metadata no longer matches this Vane identity.',
              { code: 'identityMetadataChanged' },
            )
          if (isAddressEqual(currentMetadata.delegate, managed.delegate))
            return identityStatus(state)
        }

        if (transactionHash && !pending?.approval)
          throw new VaneError(
            'Start identity setup before confirming a transaction.',
            { code: 'identityApprovalMissing' },
          )

        if (pending?.approval && !pending.confirmation) {
          const approval = pending.approval
          const hash = transactionHash ?? approval.submittedHash
          const result = await readIdentityConfirmation({
            client,
            owner,
            call: buildCall(approval.agentUri, current),
            agentUri: approval.agentUri,
            fromBlock: BigInt(approval.fromBlock),
            latestBlock: block.number,
            ...(current ? { agentId: BigInt(current.agentId) } : {}),
            ...(hash ? { transactionHash: hash } : {}),
            ...(approval.scanFromBlock
              ? { scanFromBlock: BigInt(approval.scanFromBlock) }
              : {}),
          })
          if (result.status === 'pending') {
            if (result.transactionHash)
              await savePending({
                ...pending,
                approval: {
                  ...approval,
                  submittedHash: result.transactionHash,
                },
              })
            return {
              status: 'pending',
              ...(result.transactionHash
                ? { transactionHash: result.transactionHash }
                : {}),
            }
          }
          if (result.status === 'confirmed') {
            const { agentId, transactionHash: confirmedHash } = result
            if ((await readIdentity(agentId)) !== approval.agentUri)
              throw new VaneError(
                'The registry URI no longer matches this approval.',
                { code: 'identityMetadataChanged' },
              )
            pending = await savePending({
              ...pending,
              confirmation: { agentId, transactionHash: confirmedHash },
            })
          }
          if (result.status === 'reverted') {
            const { submittedHash: _submittedHash, ...retry } = approval
            pending = await savePending({
              ...pending,
              approval: { ...retry, deadlineSec: '0' },
            })
          }
          if (result.status === 'notSubmitted') {
            if (result.scanFromBlock)
              pending = await savePending({
                ...pending,
                approval: { ...approval, scanFromBlock: result.scanFromBlock },
              })
            const deadline = BigInt(approval.deadlineSec)
            const now =
              network === 'local'
                ? block.timestamp
                : BigInt(Math.floor(Date.now() / 1000))
            // Give recently expired links time to appear in the relay's indexed logs.
            if (
              result.searchPending ||
              (now >= deadline && now < deadline + 30n)
            )
              return { status: 'pending' }
          }
        }

        if (pending?.confirmation && pending.topicId && pending.approval) {
          const { confirmation, topicId, approval } = pending
          if ((await readIdentity(confirmation.agentId)) !== approval.agentUri)
            throw new VaneError(
              'The registry URI no longer matches this approval.',
              { code: 'identityMetadataChanged' },
            )
          if (!current) {
            if (!active) throw inactiveDelegate()
            if (
              !isAddressEqual(delegate.address, pending.delegate) ||
              !isAddressEqual(managed.address, pending.account)
            )
              throw delegateChanged()
            await finishTopic(pending, confirmation.agentId)
          }
          const completed: IdentityState = {
            current: {
              ...confirmation,
              topicId,
              delegate: pending.delegate,
              agentUri: approval.agentUri,
            },
          }
          await save(completed)
          return identityStatus(completed)
        }

        if (current && currentUri !== current.agentUri)
          throw new VaneError(
            'The registry URI was updated outside this setup.',
            { code: 'identityMetadataChanged' },
          )
        if (!active) throw inactiveDelegate()
        if (
          pending &&
          (!isAddressEqual(pending.delegate, delegate.address) ||
            !isAddressEqual(pending.account, managed.address))
        )
          throw delegateChanged()

        pending ??= await savePending({
          attemptId: randomUUID(),
          delegate: delegate.address,
          account: managed.address,
          ...(current
            ? { previousTopicClosedAt: block.timestamp.toString() }
            : {}),
        })
        if (!pending.topicId) {
          const { topicId } = await delegate.identityTopic({
            action: 'prepare',
            attemptId: pending.attemptId,
          })
          pending = await savePending({ ...pending, topicId })
        }
        const { topicId } = pending
        if (!topicId)
          throw new Error('Identity setup has no prepared decision topic.')

        if (!pending.approval && current)
          await finishTopic(pending, current.agentId, current.topicId)

        const agentUri =
          pending.approval?.agentUri ??
          encodeAgentIdentityUri({
            role,
            ...(network === 'local' ? { chainId: 31337 } : {}),
            mcpUrl,
            topicId,
            account: pending.account,
            delegate: pending.delegate,
          })
        const now =
          network === 'local'
            ? block.timestamp
            : BigInt(Math.floor(Date.now() / 1000))
        // Keep the same signed link during its validity window and its original event search boundary thereafter.
        const deadline = BigInt(pending.approval?.deadlineSec ?? '0')
        const deadlineSec = deadline > now ? deadline : now + 600n
        if (!pending.approval || deadline !== deadlineSec)
          await savePending({
            ...pending,
            approval: {
              ...pending.approval,
              agentUri,
              fromBlock: pending.approval?.fromBlock ?? block.number.toString(),
              deadlineSec: deadlineSec.toString(),
            },
          })
        return approve(
          current
            ? 'Update ERC-8004 agent identity'
            : 'Register ERC-8004 agent identity',
          [buildCall(agentUri, current)],
          deadlineSec,
        )
      })
    },
  }
}

function identityStatus({ current, pending }: IdentityState) {
  if (!current && !pending) return { status: 'unregistered' }
  return {
    status: pending ? (current ? 'updating' : 'settingUp') : 'ready',
    registry: agentIdentityRegistry,
    ...(current
      ? {
          agentId: current.agentId,
          topicId: current.topicId,
          delegate: current.delegate,
          transactionHash: current.transactionHash,
        }
      : {}),
  }
}

function delegateChanged() {
  return new VaneError(
    'The delegate changed during an incomplete identity setup. Reconcile its owner approval first.',
    {
      code: 'identityDelegateChanged',
    },
  )
}

function inactiveDelegate() {
  return new VaneError(
    'Authorize and fund this connection’s delegate before setting up its identity.',
    {
      code: 'identityDelegateInactive',
    },
  )
}
