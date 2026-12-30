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

import Mutation from './Mutation'
import ResponseProposeMolecule from '../response/ResponseProposeMolecule'
import { gql } from '@urql/core'
import type GraphQLClient from '../libraries/GraphQLClient'
import type KnishIOClient from '../KnishIOClient'
import type Molecule from '../core/Molecule'
import type Wallet from '../core/Wallet'
import { MolecularHashMissingException, UnknownOutcomeException } from '../exception'
import { abortable } from '../libraries/abort'
import { acceptPosition, assertPositionFree, attemptOf, reservePosition } from '../libraries/identityLane'
import {
  attachRecovery,
  createRecoveryHandle,
  generateRecoverySecret,
  recoveryDigest,
  withRecovery,
  type DispatchRecord,
  type RecoveryHandle
} from '../libraries/recovery'

/** The validator's answer when it already stores this hash; its reply omits the stored status */
const DUPLICATE_REASON = 'Molecule with this hash already exists'

/**
 * MutationProposeMolecule - Foundation for all molecular proposals
 * Matches JavaScript SDK MutationProposeMolecule implementation exactly
 */
export default class MutationProposeMolecule extends Mutation {
  protected $__molecule: Molecule
  protected $__remainderWallet: any | null = null
  private $__recoverySecret: string | null = null

  /**
   * Create MutationProposeMolecule instance
   */
  constructor(graphQLClient: GraphQLClient, knishIOClient: KnishIOClient, molecule: Molecule) {
    super(graphQLClient, knishIOClient)

    // Whoever built it: what the SDK signs from here on is checked and recorded
    this.$__molecule = typeof molecule?.guardSignatures === 'function' ? knishIOClient.guardSignatures(molecule) : molecule
    this.$__remainderWallet = null
    this.$__query = gql`
      mutation($molecule: MoleculeInput!) {
        ProposeMolecule(molecule: $molecule) {
          molecularHash,
          height,
          depth,
          status,
          reason,
          payload,
          createdAt,
          receivedAt,
          processedAt,
          broadcastedAt
        }
      }
    `
  }

  /**
   * Returns an object of query variables
   * Matches JavaScript SDK compiledVariables method exactly
   */
  override compiledVariables(variables: Record<string, any> | null = null): Record<string, any> {
    const _variables = super.compiledVariables(variables)
    return { ..._variables, ...{ molecule: this.molecule() } }
  }

  /**
   * Creates a new response from a JSON object
   * Matches JavaScript SDK createResponse method signature exactly
   */
  override createResponse(json: Record<string, unknown>): ResponseProposeMolecule {
    return new ResponseProposeMolecule({
      query: this,
      json
    })
  }

  /**
   * Reuses the recovery secret of an earlier attempt, so that sending the same molecule again
   * carries the same digest
   */
  withRecoverySecret(recoverySecret: string): this {
    this.$__recoverySecret = recoverySecret
    return this
  }

  /**
   * Sends the signed molecule once and returns the ledger's decision, accepted or rejected.
   *
   * Its signing position signs nothing else in this process, whatever the outcome.
   *
   * @throws UnknownOutcomeException when it was, or may have been, sent and no decision came back
   * @throws InvalidResponseException | UnauthenticatedException with `recovery` set, when the node
   *   refused it before execution or it could not be sent
   */
  override async execute({ variables = null, context = {}, signal = null }: {
    variables?: Record<string, any> | null
    context?: Record<string, any>
    signal?: AbortSignal | null
  } = {}): Promise<ResponseProposeMolecule> {
    this.$__request = this.createQuery({ variables })
    const molecule = this.$__request.variables.molecule
    const molecularHash: string | null = molecule.molecularHash
    if (!molecularHash) {
      throw new MolecularHashMissingException()
    }
    assertPositionFree(molecule.bundle, molecule.atoms[0], molecularHash)
    this.knishIOClient.noteProposal(this)

    const recoverySecret = this.$__recoverySecret ??=
      attemptOf(molecule)?.recovery.recoverySecret ?? generateRecoverySecret()
    const handle = (): RecoveryHandle => createRecoveryHandle({
      molecularHash,
      recoverySecret,
      uri: this.uri(),
      cellSlug: molecule.cellSlug ?? null,
      molecule
    })
    if (!attemptOf(molecule)) {
      // Signed outside this client
      reservePosition(new UnknownOutcomeException(handle(), null, 'signed'))
    }
    const dispatch: DispatchRecord = {}
    let cause: unknown = null
    try {
      if (signal?.aborted) {
        dispatch.state = 'prepared'
        throw signal.reason
      }
      const reply: any = await abortable(this.client.mutate({
        ...this.$__request,
        context: { ...context, ...this.createQueryContext() },
        extensions: { knishioRecovery: recoveryDigest(molecularHash, recoverySecret) },
        signal,
        dispatch
      }), signal)
      const { molecularHash: decided, status, reason } = reply.data?.ProposeMolecule ?? {}
      if (decided === molecularHash &&
        (status === 'accepted' || (status === 'rejected' && !String(reason ?? '').startsWith(DUPLICATE_REASON)))) {
        // The decision stands even if the node also reports errors
        const response = this.createResponse({ data: reply.data })
        this.$__response = response
        if (status === 'accepted') {
          acceptPosition(molecule)
        } else {
          const recovery = handle()
          reservePosition(new UnknownOutcomeException(recovery, null, 'rejected'))
          attachRecovery(response, recovery)
        }
        return response
      }
      // Raises what the node reported instead, as the cause
      this.createResponse(reply)
    } catch (error) {
      if (dispatch.state === 'prepared') {
        // Nothing was sent, but the key has signed
        throw withRecovery(signal?.aborted ? signal.reason : error, handle())
      }
      if (dispatch.state === 'refused' && !signal?.aborted) {
        reservePosition(new UnknownOutcomeException(handle(), error, 'refused'))
        throw withRecovery(error, handle())
      }
      cause = error
    }

    const unknown = new UnknownOutcomeException(handle(), cause)
    reservePosition(unknown)
    throw unknown
  }

  /**
   * Returns the remainder wallet
   * Matches JavaScript SDK remainderWallet method exactly
   */
  remainderWallet(): any | null {
    return this.$__remainderWallet
  }

  /**
   * Returns the molecule we are proposing
   * Matches JavaScript SDK molecule method exactly
   */
  molecule(): any {
    // Convert molecule to GraphQL input format
    // This should match the JavaScript SDK's molecule serialization
    return this.$__molecule.toJSON ? this.$__molecule.toJSON() : this.$__molecule
  }

  /** Whether the ledger accepted this molecule and its ContinuID atom moved the head to `wallet` */
  movedHeadTo(wallet: Wallet): boolean {
    return !!this.$__response?.success() &&
      this.$__molecule.atoms.some(atom => (atom.isotope as string) === 'I' && atom.position === wallet.position)
  }

  /**
   * The first atom: its wallet signs the molecule
   */
  signer(): { isotope: string, token: string, position: string | null } | undefined {
    return this.$__molecule.atoms[0] as any
  }

  /**
   * Fills the molecule with specific mutation data.
   * Subclasses override to build domain-specific atoms.
   * Default implementation is a no-op for pre-assembled molecules.
   */
  fillMolecule(_params?: any): void {
    // Intentionally empty for pre-assembled molecules proposed directly
  }
}