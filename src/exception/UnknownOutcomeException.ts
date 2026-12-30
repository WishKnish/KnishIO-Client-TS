/*
                               (
                              (/(
                              (//(
                              (///(
                             (/////(
                             (//////(                          )
                            (////////(                        (/)
                            (////////(                       (///)
                           (//////////(                      (////)
                           (//////////(                     (//////)
                          (////////////(                    (///////)
                         (/////////////(                   (/////////)
                        (//////////////(                  (///////////)
                        (///////////////(                (/////////////)
                       (////////////////(               (//////////////)
                      (((((((((((((((((((              (((((((((((((((
                     (((((((((((((((((((              ((((((((((((((
                     (((((((((((((((((((            ((((((((((((((
                    ((((((((((((((((((((           (((((((((((((
                    ((((((((((((((((((((          ((((((((((((
                    (((((((((((((((((((         ((((((((((((
                    (((((((((((((((((((        ((((((((((
                    ((((((((((((((((((/      (((((((((
                    ((((((((((((((((((     ((((((((
                    (((((((((((((((((    (((((((
                   ((((((((((((((((((  (((((
                   #################  ##
                   ################  #
                  ################# ##
                 %################  ###
                 ###############(   ####
                ###############      ####
               ###############       ######
              %#############(        (#######
             %#############           #########
            ############(              ##########
           ###########                  #############
          #########                      ##############
        %######

        Powered by Knish.IO: Connecting a Decentralized World

Please visit https://github.com/WishKnish/KnishIO-Client-TS for information.

License: https://github.com/WishKnish/KnishIO-Client-TS/blob/master/LICENSE
*/

import BaseException from './BaseException'
import { attachRecovery, type RecoveryHandle } from '@/libraries/recovery'

/** What is known about a signed molecule that the ledger has not accepted */
export type AttemptState = 'signed' | 'unknown' | 'refused' | 'rejected'

const DESCRIPTIONS: Record<AttemptState, string> = {
  signed: 'Molecule HASH was signed but not sent. Its signing position can sign nothing else: send it with resubmit()',
  unknown: 'The outcome of molecule HASH is unknown; it may have been stored',
  refused: 'Molecule HASH was refused by the node before execution. Its signing position can sign nothing else: send it again with resubmit()',
  rejected: 'Molecule HASH was rejected by the ledger, and the ledger still names its signing position. If the reason was temporary (the node catching up, writes stopped, an inactive cell), send it again with resubmit(); otherwise this process cannot use that position again'
}

/**
 * A signed molecule was (or may have been) sent and the ledger is not known to have accepted it.
 * Thrown when a reply does not say what the ledger did, and when something else would be signed at
 * the position of such a molecule. Settle it with `KnishIOClient.resolveOutcome` or
 * `KnishIOClient.resubmit`; never sign a replacement at the same position.
 */
export default class UnknownOutcomeException extends BaseException {
  /** Hash of the molecule, computed locally before it was sent */
  public readonly molecularHash: string

  /** Anything but `unknown` appears only when a later signature is prevented */
  public readonly attemptState: AttemptState

  /** Everything needed to settle this attempt. Not enumerable, so it stays out of logs. */
  declare public readonly recovery: RecoveryHandle

  constructor(recovery: RecoveryHandle, cause?: unknown, attemptState: AttemptState = 'unknown') {
    super('UNKNOWN_OUTCOME_ERROR', DESCRIPTIONS[attemptState].replace('HASH', recovery.molecularHash), {
      cause,
      code: 'UNKNOWN_OUTCOME',
      details: { molecularHash: recovery.molecularHash, attemptState }
    })
    this.molecularHash = recovery.molecularHash
    this.attemptState = attemptState
    attachRecovery(this, recovery)
  }
}
