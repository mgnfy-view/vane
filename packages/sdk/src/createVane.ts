import {
  buildRegisterAgentIdentity,
  buildUpdateAgentIdentity,
} from './actions/build/agentIdentity.js'
import { buildReportPrice } from './actions/build/buildReportPrice.js'
import { buildPauseOffer, buildPostPrice } from './actions/build/offers.js'
import {
  buildSettleBatch,
  buildSettlePosition,
} from './actions/build/settlement.js'
import {
  buildTransferHbar,
  buildTransferUsdc,
} from './actions/build/transfers.js'
import {
  buildClaimPayout,
  buildCreateVault,
  buildSetPricer,
  buildSetRiskLimits,
  buildSetSalesPaused,
  buildSetupVault,
  buildWithdrawUnlocked,
} from './actions/build/vault.js'
import {
  buildBuyCover,
  buildClearCoverCaps,
  buildCreateWallet,
  buildSetAgent,
  buildSetCoverCaps,
  buildSetLimits,
  buildSetupWallet,
  buildWithdraw,
} from './actions/build/wallet.js'
import { readFeeds } from './actions/read/feeds.js'
import { readPosition } from './actions/read/positions.js'
import { readBoard } from './actions/read/readBoard.js'
import { readEpoch } from './actions/read/readEpoch.js'
import { readEpochAverages } from './actions/read/readEpochAverages.js'
import { readEventSources } from './actions/read/readEventSources.js'
import { readQuote } from './actions/read/readQuote.js'
import { readVault } from './actions/read/readVault.js'
import { readVaultOffers } from './actions/read/readVaultOffers.js'
import { readWallet } from './actions/read/readWallet.js'
import { writePauseOffer, writePostPrice } from './actions/write/offers.js'
import {
  writeSettleBatch,
  writeSettlePosition,
} from './actions/write/settlement.js'
import {
  writeTransferHbar,
  writeTransferUsdc,
} from './actions/write/transfers.js'
import {
  writeClaimPayout,
  writeCreateVault,
  writeSetPricer,
  writeSetRiskLimits,
  writeSetSalesPaused,
  writeWithdrawUnlocked,
} from './actions/write/vault.js'
import {
  writeBuyCover,
  writeClearCoverCaps,
  writeCreateWallet,
  writeSetAgent,
  writeSetCoverCaps,
  writeSetLimits,
  writeWithdraw,
} from './actions/write/wallet.js'
import { writeCall } from './actions/write/writeCall.js'
import { writeReportPrice } from './actions/write/writeReportPrice.js'
import { units } from './constants/units.js'
import {
  createVaneClient,
  type VaneClient,
  type VaneConfig,
} from './createVaneClient.js'
import { explain } from './explain.js'
import { makeDescribe } from './makeDescribe.js'
import { makeLinks } from './makeLinks.js'
import { makeTargets } from './makeTargets.js'
import { watchEvents } from './watchEvents.js'

// ==================== Types ====================

/** Client and its bound read, build, write, and event actions. */
export type Vane = ReturnType<typeof bindActions>

// ==================== Action ====================

/**
 * Create the SDK convenience API around a Hedera client.
 * @example createVane({ network: 'testnet', deployment })
 */
export function createVane(config: VaneConfig): Vane {
  return bindActions(createVaneClient(config))
}

// ==================== Internal helpers ====================

function bindActions(client: VaneClient) {
  const { deployment, mirror, network, publicClient } = client
  const bind =
    <Parameters, Result>(
      action: (client: VaneClient, parameters: Parameters) => Result,
    ) =>
    (parameters: Parameters): Result =>
      action(client, parameters)
  const targets = makeTargets(publicClient, deployment)

  return {
    client,
    read: {
      epoch: () => readEpoch(client),
      epochAverages: bind(readEpochAverages),
      feeds: () => readFeeds(client),
      vaultOffers: bind(readVaultOffers),
      board: bind(readBoard),
      wallet: bind(readWallet),
      vault: bind(readVault),
      quote: bind(readQuote),
      position: bind(readPosition),
    },
    build: {
      buyCover: bind(buildBuyCover),
      postPrice: bind(buildPostPrice),
      pauseOffer: bind(buildPauseOffer),
      setSalesPaused: bind(buildSetSalesPaused),
      createWallet: bind(buildCreateWallet),
      createVault: bind(buildCreateVault),
      registerAgentIdentity: bind(buildRegisterAgentIdentity),
      updateAgentIdentity: bind(buildUpdateAgentIdentity),
      setLimits: bind(buildSetLimits),
      setCoverCaps: bind(buildSetCoverCaps),
      clearCoverCaps: bind(buildClearCoverCaps),
      setAgent: bind(buildSetAgent),
      setPricer: bind(buildSetPricer),
      setRiskLimits: bind(buildSetRiskLimits),
      settleBatch: bind(buildSettleBatch),
      settlePosition: bind(buildSettlePosition),
      claimPayout: bind(buildClaimPayout),
      withdraw: bind(buildWithdraw),
      withdrawUnlocked: bind(buildWithdrawUnlocked),
      transferUsdc: bind(buildTransferUsdc),
      transferHbar: bind(buildTransferHbar),
      reportPrice: bind(buildReportPrice),
      setupWallet: bind(buildSetupWallet),
      setupVault: bind(buildSetupVault),
    },
    write: {
      buyCover: bind(writeBuyCover),
      postPrice: bind(writePostPrice),
      pauseOffer: bind(writePauseOffer),
      setSalesPaused: bind(writeSetSalesPaused),
      createWallet: bind(writeCreateWallet),
      createVault: bind(writeCreateVault),
      setLimits: bind(writeSetLimits),
      setCoverCaps: bind(writeSetCoverCaps),
      clearCoverCaps: bind(writeClearCoverCaps),
      setAgent: bind(writeSetAgent),
      setPricer: bind(writeSetPricer),
      setRiskLimits: bind(writeSetRiskLimits),
      settleBatch: bind(writeSettleBatch),
      settlePosition: bind(writeSettlePosition),
      claimPayout: bind(writeClaimPayout),
      withdraw: bind(writeWithdraw),
      withdrawUnlocked: bind(writeWithdrawUnlocked),
      transferUsdc: bind(writeTransferUsdc),
      transferHbar: bind(writeTransferHbar),
      reportPrice: bind(writeReportPrice),
      send: bind(writeCall),
    },
    explain,
    describe: makeDescribe(targets, client.chain.id),
    isKnownTarget: targets.isKnownTarget,
    events: { discover: bind(readEventSources), watch: bind(watchEvents) },
    mirror,
    links: network === 'testnet' ? makeLinks() : undefined,
    units,
  }
}
