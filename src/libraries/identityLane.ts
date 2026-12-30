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

import CodeException from '@/exception/CodeException'
import UnknownOutcomeException, { type AttemptState } from '@/exception/UnknownOutcomeException'
import { positionNumber } from '@/libraries/crypto'
import type { RecoveryHandle } from '@/libraries/recovery'

interface Lane {
  /** Settles when the last admitted work has settled; never rejects */
  tail: Promise<unknown>
  waiting: number
  /** The client whose work ran last */
  writer: symbol | null
}

/** What is known about a signed molecule that the ledger has not accepted */
export interface SignedAttempt {
  attemptState: AttemptState
  recovery: RecoveryHandle
  cause: unknown
}

/** The one molecule a position has signed. The attempt is dropped once the ledger accepts it. */
interface SignedPosition {
  molecularHash: string
  attempt: SignedAttempt | null
}

/**
 * What signing identities share across all clients of this process: whose turn it is to write, and
 * which molecule each one-time position has signed.
 */
interface Identities {
  lanes: Map<string | symbol, Lane>
  /** By bundle, then by token and position. Entries are never removed. */
  positions: Map<string, Map<string, SignedPosition>>
  /** The entries that still have an attempt */
  undecided: Set<SignedPosition>
}

// Kept on the global object, because a program can load the ES and the CommonJS build side by
// side. Only plain data goes in, so that one copy can read what the other wrote.
const STORE = Symbol.for('@wishknish/knishio-client-ts/identities/1')
const shared = globalThis as { [STORE]?: Identities }
if (!shared[STORE]) {
  Object.defineProperty(shared, STORE, {
    value: { lanes: new Map(), positions: new Map(), undecided: new Set() },
    configurable: true
  })
}
const { lanes, positions, undecided } = shared[STORE]!

// Idle lanes only remember who wrote last. Forgetting one costs a head read, so the oldest are
// dropped beyond this number (the lanes are ordered by last use).
const MAX_LANES = 1000

/**
 * Runs `work` after everything admitted earlier for this identity, whichever client it came from.
 * `work` receives whether the same client also ran last.
 */
export function inIdentityLane<T>(identity: string | symbol, writer: symbol, work: (continued: boolean) => Promise<T>): Promise<T> {
  const lane = lanes.get(identity) ?? { tail: Promise.resolve(), waiting: 0, writer: null }
  lanes.delete(identity)
  lanes.set(identity, lane)
  lane.waiting++

  const turn = lane.tail.then(() => {
    const continued = lane.writer === writer
    lane.writer = writer
    return work(continued)
  })
  const settled = (): void => {
    lane.waiting--
    for (const [oldest, { waiting }] of lanes) {
      if (lanes.size <= MAX_LANES) {
        break
      }
      if (waiting === 0) {
        lanes.delete(oldest)
      }
    }
  }
  lane.tail = turn.then(settled, settled)
  return turn
}

/** Whether this client was also the last to write for the identity */
export function wroteLast(identity: string | symbol, writer: symbol): boolean {
  return lanes.get(identity)?.writer === writer
}

type Signer = { token?: string | null, position?: string | null }

/** One text per key: two spellings of a position derive the same key */
const keyText = ({ token, position }: Signer): string =>
  `${token || ''}:${position ? positionNumber(position).toString(16) : ''}`

const entryAt = (bundle: string | null | undefined, signer: Signer): SignedPosition | undefined =>
  positions.get(bundle ?? '')?.get(keyText(signer))

const setEntry = (bundle: string | null | undefined, signer: Signer, entry: SignedPosition): void => {
  let own = positions.get(bundle ?? '')
  if (!own) {
    own = new Map()
    positions.set(bundle ?? '', own)
  }
  own.set(keyText(signer), entry)
}

// What is known about a molecule only grows: sending it again and being refused, say, does not
// undo that an earlier copy may have been stored
const CERTAINTY: Record<AttemptState, number> = { signed: 0, refused: 1, unknown: 2, rejected: 3 }

/**
 * Reserves the signing position of a molecule that the ledger has not accepted. The first molecule
 * recorded for a position keeps it.
 *
 * @param signerBundle - identity whose secret signed, when known; the molecule can claim another
 */
export function reservePosition(outcome: UnknownOutcomeException, signerBundle: string | null = null): void {
  const { attemptState, recovery, cause } = outcome
  const { molecule, molecularHash } = recovery
  const [signer] = molecule.atoms
  const attempt: SignedAttempt = { attemptState, recovery, cause }

  let entry = entryAt(signerBundle ?? molecule.bundle, signer) ?? entryAt(molecule.bundle, signer)
  if (!entry) {
    entry = { molecularHash, attempt }
    undecided.add(entry)
  } else if (entry.molecularHash === molecularHash && entry.attempt &&
    CERTAINTY[entry.attempt.attemptState] <= CERTAINTY[attemptState]) {
    entry.attempt = attempt
  }
  for (const bundle of new Set([signerBundle ?? molecule.bundle, molecule.bundle])) {
    if (!entryAt(bundle, signer)) {
      setEntry(bundle, signer, entry)
    }
  }
}

/** Records that the ledger accepted a molecule. Its position stays taken; only the handle goes. */
export function acceptPosition(molecule: Record<string, any>): void {
  const [signer] = molecule.atoms
  const entry = entryAt(molecule.bundle, signer)
  if (!entry) {
    setEntry(molecule.bundle, signer, { molecularHash: molecule.molecularHash, attempt: null })
  } else if (entry.molecularHash === molecule.molecularHash) {
    entry.attempt = null
    undecided.delete(entry)
  }
}

/** The attempt recorded for a molecule that was signed and not accepted, if any */
export function attemptOf(molecule: Record<string, any>): SignedAttempt | null {
  const entry = entryAt(molecule.bundle, molecule.atoms[0])
  return entry?.molecularHash === molecule.molecularHash ? entry!.attempt : null
}

const outcomeOf = ({ attemptState, recovery, cause }: SignedAttempt): UnknownOutcomeException =>
  new UnknownOutcomeException(recovery, cause, attemptState)

/**
 * Refuses a position that has signed a different molecule. Throws an UnknownOutcomeException with
 * that molecule's recovery handle, unless the ledger has accepted it.
 */
export function assertPositionFree(
  bundle: string | null | undefined,
  signer: Signer,
  molecularHash: string | null = null
): void {
  const entry = entryAt(bundle, signer)
  if (entry && entry.molecularHash !== molecularHash) {
    throw entry.attempt
      ? outcomeOf(entry.attempt)
      : new CodeException(`This position has already signed molecule ${entry.molecularHash}, which the ledger accepted. The molecule was built from an old head, or the node lags behind`)
  }
}

/** An identity's login whose outcome is unknown, if any */
export function unresolvedLogin(bundle: string): UnknownOutcomeException | null {
  for (const { attempt } of undecided) {
    if (attempt?.attemptState === 'unknown') {
      const { molecule } = attempt.recovery
      if (molecule.bundle === bundle && molecule.atoms[0].isotope === 'U') {
        return outcomeOf(attempt)
      }
    }
  }
  return null
}
