import { type VaneClient } from '../createVaneClient.js'
import { VaneError } from '../errors/VaneError.js'
import { explain } from '../explain.js'

type BlockSelection = { blockNumber: bigint } | { blockTag: 'latest' }
const caches = new WeakMap<
  VaneClient,
  { blockNumber: bigint; entries: Map<string, Promise<unknown>> }
>()

/** Deduplicate reads within the same block. Failed and partial results can be retried. */
export async function readAtBlock<T>(
  client: VaneClient,
  key: string,
  load: (selection: BlockSelection) => Promise<T>,
  isComplete: (result: T) => boolean = () => true,
): Promise<T> {
  try {
    if (!client.pinReads) return await load({ blockTag: 'latest' })

    const blockNumber = await client.publicClient.getBlockNumber()
    const existing = caches.get(client)
    const state =
      existing?.blockNumber === blockNumber
        ? existing
        : { blockNumber, entries: new Map<string, Promise<unknown>>() }
    caches.set(client, state)

    const cached = state.entries.get(key)
    // Callers use a dedicated key prefix for each action and its return type.
    if (cached) return await (cached as Promise<T>)

    const pending = load({ blockNumber })
    state.entries.set(key, pending)

    const oldest = state.entries.keys().next()
    if (state.entries.size > 256 && !oldest.done)
      state.entries.delete(oldest.value)

    try {
      const result = await pending
      if (!isComplete(result)) state.entries.delete(key)
      return result
    } catch (error) {
      state.entries.delete(key)
      throw error
    }
  } catch (error) {
    const { code, sentence, data } = explain(error)
    throw new VaneError(sentence, { code, data, cause: error })
  }
}
