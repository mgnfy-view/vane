'use server'

import { refresh } from 'next/cache'

import { expireActivityFeed } from '../../lib/agentDecisions'
import { webRuntime } from '../../lib/webRuntime'

export async function refreshActivity(): Promise<void> {
  const runtime = await webRuntime()
  if (runtime.status === 'ready') expireActivityFeed(runtime.sdk)
  refresh()
}
