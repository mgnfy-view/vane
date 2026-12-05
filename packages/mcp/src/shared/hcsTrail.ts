import {
  type Decision,
  type DecisionTrail,
  type MirrorClient,
  readDecisionTrail,
} from '@vane/sdk'

/** Use the verified private signer for publication and Mirror Node for reads. */
export function hcsTrail(
  mirror: MirrorClient,
  publish: (
    topicId: string,
    message: Decision,
  ) => ReturnType<DecisionTrail['append']>,
): DecisionTrail {
  return {
    read: (topicId, options) =>
      readDecisionTrail(mirror, { topicId, ...options }),
    append: (topicId, message) => {
      if (message.kind === 'profile')
        throw new Error('Publish profiles through identity setup.')
      return publish(topicId, message)
    },
  }
}
