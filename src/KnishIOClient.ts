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

import Decimal from '@/libraries/Decimal'
import GraphQLClient from '@/libraries/GraphQLClient'
import {
  generateBundleHash,
  generateSecret,
  generateBatchId
} from '@/libraries/crypto'
import { base64ToHex } from '@/libraries/strings'
import { abortable } from '@/libraries/abort'
import { acceptPosition, assertPositionFree, attemptOf, inIdentityLane, reservePosition, unresolvedLogin, wroteLast } from '@/libraries/identityLane'
import { attachRecovery, createRecoveryHandle, generateRecoverySecret, isProtectedUri, withRecovery, type MoleculeOutcome, type RecoveryHandle } from '@/libraries/recovery'
import JsSHA from 'jssha'
import { Thumbmark } from '@thumbmarkjs/thumbmarkjs'
import Molecule from '@/core/Molecule'
import Wallet from '@/core/Wallet'
import TokenUnit from '@/core/TokenUnit'
import AuthToken from '@/AuthToken'
import Query from '@/query/Query'
import Mutation from '@/mutation/Mutation'
import Response from '@/response/Response'
import ResponseRequestAuthorization from '@/response/ResponseRequestAuthorization'

// 2025 TypeScript: Zod validation integration
import {
  validateClientConfig
} from '@/validation/ValidationService'

// Enhanced configuration validation (Phase 2)
import { ConfigValidator } from '@/validation/UNIVERSAL_CONFIGURATION_INTERFACES'

// Query imports
import QueryBalance from '@/query/QueryBalance'
import QueryWalletList from '@/query/QueryWalletList'
import QueryWalletBundle from '@/query/QueryWalletBundle'
import QueryContinuId from '@/query/QueryContinuId'
// QueryMeta is not needed - using QueryMetaType instead
import QueryMetaType from '@/query/QueryMetaType'
import QueryBatch from '@/query/QueryBatch'
import QueryBatchHistory from '@/query/QueryBatchHistory'
import QueryAtom from '@/query/QueryAtom'
import QueryPolicy from '@/query/QueryPolicy'
import QueryActiveSession from '@/query/QueryActiveSession'
import QueryToken from '@/query/QueryToken'
import QueryMetaTypeViaAtom from '@/query/QueryMetaTypeViaAtom'
import QueryMetaTypeViaMolecule from '@/query/QueryMetaTypeViaMolecule'
import QueryEmbeddingStatus from '@/query/QueryEmbeddingStatus'

// Mutation imports
import MutationCreateToken from '@/mutation/MutationCreateToken'
import MutationRequestTokens from '@/mutation/MutationRequestTokens'
import MutationTransferTokens from '@/mutation/MutationTransferTokens'
import MutationCreateWallet from '@/mutation/MutationCreateWallet'
import MutationClaimShadowWallet from '@/mutation/MutationClaimShadowWallet'
import MutationCreateMeta from '@/mutation/MutationCreateMeta'
import MutationCreateRule from '@/mutation/MutationCreateRule'
import MutationCreateIdentifier from '@/mutation/MutationCreateIdentifier'
import MutationActiveSession from '@/mutation/MutationActiveSession'
import MutationDepositBufferToken from '@/mutation/MutationDepositBufferToken'
import MutationWithdrawBufferToken from '@/mutation/MutationWithdrawBufferToken'
import MutationRequestAuthorization from '@/mutation/MutationRequestAuthorization'
import MutationRequestAuthorizationGuest from '@/mutation/MutationRequestAuthorizationGuest'
import MutationLinkIdentifier from '@/mutation/MutationLinkIdentifier'
import MutationPeering from '@/mutation/MutationPeering'
import MutationAppendRequest from '@/mutation/MutationAppendRequest'
import MutationProposeMolecule from '@/mutation/MutationProposeMolecule'
import MutationReplenishToken from '@/mutation/MutationReplenishToken'

// Response imports
import ResponseProposeMolecule from '@/response/ResponseProposeMolecule'
import ResponseRequestAuthorizationGuest from '@/response/ResponseRequestAuthorizationGuest'

// Subscribe imports
import CreateMoleculeSubscribe from '@/subscribe/CreateMoleculeSubscribe'
import WalletStatusSubscribe from '@/subscribe/WalletStatusSubscribe'
import ActiveWalletSubscribe from '@/subscribe/ActiveWalletSubscribe'
import ActiveSessionSubscribe from '@/subscribe/ActiveSessionSubscribe'
import type { SubscriptionHandle } from '@/subscribe/Subscribe'

// Exception imports
import {
  BaseException,
  CodeException,
  UnauthenticatedException,
  TransferBalanceException,
  WalletShadowException,
  StackableUnitAmountException,
  StackableUnitDecimalsException,
  AuthorizationRejectedException,
  MolecularHashMismatchException,
  SignatureMismatchException,
  AtomIndexException,
  WalletCredentialException,
  BatchIdException,
  UnknownOutcomeException
} from '@/exception'
import type { ISecretStorageProvider } from '@/types/storage'
import MemorySecretStorageProvider from '@/storage/MemorySecretStorageProvider'

// Type imports
import type {
  WalletAddress,
  BundleHash,
  TokenSlug,
  CellSlug,
  MetaType,
  MetaId,
  BatchId,
  MetaFilter,
  RequestPolicy,
  TransferRecipientInput
} from '@/types'

/** What this client keeps per signing identity (bundle) */
interface IdentityState {
  remainderWallet: Wallet | null
  lastMoleculeQuery: Mutation | null
  /** Sessions by the node that issued them: a token is never sent to another node */
  sessions: Map<string, NodeSession>
}

interface NodeSession {
  authToken: AuthToken | null
  encrypt: boolean | null
}

/** One executeQuery call or write that cancelQuery / cancelAllQueries can reach */
interface PendingCall {
  query: Query | Mutation | null
  variables: Record<string, any> | null
  controller: AbortController
}

/** A write's turn: held by the client view its work runs on */
interface WriteOwner {
  client: KnishIOClient
  signal: AbortSignal
  active: boolean
  /** The molecule signed last during this turn */
  signed: UnknownOutcomeException | null
}

const RECOVER_MOLECULE = 'mutation($molecularHash:String!,$recoverySecret:String!){RecoverMolecule(molecularHash:$molecularHash,recoverySecret:$recoverySecret){molecularHash status reason}}'
const MOLECULE_STATUS = 'query($hash:String!){moleculeStatus(hash:$hash){molecularHash status reason}}'

/** Standard base64 with padding: the only encoding the validator uses for its ML-KEM key. */
const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

/**
 * Lowercase hex SHA-256 of the raw bytes of a base64 ML-KEM public key (the validator's
 * `kem_fingerprint` rule), or null when the value is not strict standard base64.
 */
function kemFingerprint(pubkey: string): string | null {
  if (!STRICT_BASE64.test(pubkey)) {
    return null
  }
  const sha = new JsSHA('SHA-256', 'HEX')
  sha.update(base64ToHex(pubkey))
  return sha.getHash('HEX').toLowerCase()
}

/**
 * Base client class providing a powerful but user-friendly wrapper
 * around complex Knish.IO ledger transactions.
 */
export default class KnishIOClient {
  private $__secret: string = ''
  private $__bundle: string = ''
  private $__secretStorage: ISecretStorageProvider | null = null
  private $__cellSlug: string | null = null
  private $__encrypt: boolean = false
  private $__uris: string[] = []
  private $__client!: GraphQLClient
  private $__serverSdkVersion: number = 3
  private $__logging: boolean = false
  // Default urql request policy applied to reads when the caller doesn't pass
  // one. null = urql's default (cache-first). Server/sync clients set this to
  // 'network-only' so a long-lived client never serves a stale cached read.
  private $__defaultRequestPolicy: RequestPolicy | null = null
  private $__authToken: AuthToken | null = null
  private $__mlKemParameterSet: 1024 | 768 = 1024
  // Lowercase hex SHA-256 of the validator's ML-KEM key; null = no pin
  private $__validatorKeyFingerprint: string | null = null
  private $__otsVersion: 1 | 2 = 2
  private $__identities: Map<string, IdentityState> = new Map()
  private $__pendingCalls: Set<PendingCall> = new Set()
  private $__writer: symbol = Symbol('KnishIOClient')
  // Set only on the view of this client that a write runs on (withMoleculeLock)
  private $__owner: WriteOwner | null = null
  private $__capabilityCache: Record<string, boolean> = {}
  /**
   * Enhanced constructor with standardized configuration validation (Phase 2 Enhancement)
   */
  constructor(config: {
    uri: string | string[]
    cellSlug?: string | null
    client?: GraphQLClient | null
    socket?: { socketUri: string | null; appKey?: string } | null
    serverSdkVersion?: number
    logging?: boolean
    defaultRequestPolicy?: RequestPolicy | null
    secretStorage?: ISecretStorageProvider | null
    mlKemParameterSet?: 1024 | 768
    validatorKeyFingerprint?: string
    allowPlaintextSubscriptions?: boolean
    otsVersion?: 1 | 2
  }) {
    // Phase 2 Enhancement: Use standardized configuration validation
    const standardValidationResult = ConfigValidator.validateClientConfig(config)
    
    if (!standardValidationResult.isValid) {
      const errorDetails = standardValidationResult.errors.join(', ')
      throw new Error(`Invalid KnishIOClient configuration: ${errorDetails}`)
    }
    
    // Enhanced validation with warnings (Phase 2 improvement)
    if (standardValidationResult.warnings.length > 0 && config.logging) {
      console.warn('KnishIOClient Configuration Warnings:', standardValidationResult.warnings)
    }
    
    // Legacy validation for backward compatibility
    const legacyValidationResult = validateClientConfig(config)
    
    if (!legacyValidationResult.success) {
      const errorDetails = legacyValidationResult.error.details
        ?.map(issue => `${issue.path.join('.')}: ${issue.message}`)
        .join(', ') || legacyValidationResult.error.message
      
      throw new Error(`KnishIOClient configuration validation failed: ${errorDetails}`)
    }
    
    // Use enhanced configuration with backward compatibility
    const validatedConfig = legacyValidationResult.data
    
    // Extract validated values (maintaining existing pattern)
    const {
      uri,
      cellSlug = null,
      client = null,
      socket = null,
      serverSdkVersion = 3,
      logging = false
    } = validatedConfig
    // Read from the RAW config: defaultRequestPolicy is an optional add-on the
    // strict schema now permits, but the validated/inferred shape may not carry
    // it depending on the parser, so take it straight from the caller's config.
    const defaultRequestPolicy = (config.defaultRequestPolicy ?? null) as RequestPolicy | null

    this.initialize({
      uri: uri as string | string[],
      cellSlug: cellSlug as string | null,
      socket: socket as { socketUri: string | null; appKey?: string } | null,
      client: client as GraphQLClient | null,
      serverSdkVersion,
      logging,
      defaultRequestPolicy,
      mlKemParameterSet: config.mlKemParameterSet ?? 1024,
      validatorKeyFingerprint: config.validatorKeyFingerprint ?? null,
      allowPlaintextSubscriptions: config.allowPlaintextSubscriptions ?? false,
      otsVersion: config.otsVersion ?? 2
    })

    if (config.secretStorage) {
      this.$__secretStorage = config.secretStorage
    }
  }

  /**
   * Initializes a new Knish.IO client session
   */
  initialize({
    uri,
    cellSlug = null,
    socket = null,
    client = null,
    serverSdkVersion = 3,
    logging = false,
    defaultRequestPolicy = null,
    mlKemParameterSet = 1024,
    validatorKeyFingerprint = null,
    allowPlaintextSubscriptions = false,
    otsVersion = 2
  }: {
    uri: string | string[]
    cellSlug?: string | null
    socket?: { socketUri: string | null; appKey?: string } | null
    client?: GraphQLClient | null
    serverSdkVersion?: number
    logging?: boolean
    defaultRequestPolicy?: RequestPolicy | null
    mlKemParameterSet?: 1024 | 768
    validatorKeyFingerprint?: string | null
    allowPlaintextSubscriptions?: boolean
    otsVersion?: 1 | 2
  }): void {
    this.reset()

    this.$__logging = logging
    this.setMlKemParameterSet(mlKemParameterSet)
    this.setValidatorKeyFingerprint(validatorKeyFingerprint)
    this.setOtsVersion(otsVersion)

    this.setUri(uri)

    if (cellSlug) {
      this.setCellSlug(cellSlug)
    }

    this.log('info', `KnishIOClient::initialize() - Initializing new Knish.IO client session for SDK version ${serverSdkVersion}...`)

    this.$__client = client || new GraphQLClient({
      socket: {
        socketUri: socket?.socketUri || null,
        appKey: socket?.appKey || 'knishio'
      },
      serverUri: this.getRandomUri(),
      encrypt: this.$__encrypt,
      allowPlaintextSubscriptions
    })

    this.$__serverSdkVersion = serverSdkVersion
    // Config (not session state) — set here, NOT cleared in reset(), mirroring
    // serverSdkVersion. A re-initialize updates it.
    this.$__defaultRequestPolicy = defaultRequestPolicy
  }
  getMlKemParameterSet(): 1024 | 768 {
    return this.$__mlKemParameterSet || 1024
  }

  setMlKemParameterSet(parameterSet: 1024 | 768): this {
    const paramNum = Number(parameterSet) as 1024 | 768
    if (![1024, 768].includes(paramNum)) {
      throw new Error(`KnishIO: unsupported ML-KEM parameter set ${parameterSet}; expected 1024 or 768.`)
    }
    this.$__mlKemParameterSet = paramNum
    return this
  }

  /**
   * The pinned SHA-256 fingerprint (lowercase hex) of the validator's ML-KEM key, or null
   */
  getValidatorKeyFingerprint(): string | null {
    return this.$__validatorKeyFingerprint
  }

  /**
   * Pins the validator's ML-KEM key: a sign-in whose key does not hash (SHA-256) to this
   * fingerprint is refused. Accepts 64 hex characters in either case; null removes the pin.
   */
  setValidatorKeyFingerprint(fingerprint: string | null | undefined): this {
    if (fingerprint == null) {
      this.$__validatorKeyFingerprint = null
      return this
    }
    if (typeof fingerprint !== 'string' || !/^[0-9a-fA-F]{64}$/.test(fingerprint)) {
      throw new CodeException('validatorKeyFingerprint must be 64 hex characters')
    }
    this.$__validatorKeyFingerprint = fingerprint.toLowerCase()
    return this
  }

  /**
   * OTS version of the keys this client creates from its secret (2 default, or 1)
   */
  getOtsVersion(): 1 | 2 {
    return this.$__otsVersion || 2
  }

  /**
   * Sets the OTS version of the keys this client creates from its secret. Wallets the ledger
   * returns keep the version their address was derived at.
   */
  setOtsVersion(otsVersion: 1 | 2): this {
    this.$__otsVersion = Wallet.checkedOtsVersion(otsVersion)
    return this
  }

  /**
   * Sets the OTS version of one of this client's own wallets returned by the ledger, from the
   * address it was derived at; the client's version when the wallet has no position or address.
   */
  bindOwnWalletOtsVersion(wallet: Wallet): Wallet {
    if (!wallet.position || !wallet.address) {
      return wallet.setOtsVersion(this.getOtsVersion())
    }
    const otsVersion = Wallet.detectOtsVersion({
      secret: this.getSecret(),
      token: wallet.token,
      position: wallet.position,
      address: wallet.address,
      preferred: this.getOtsVersion()
    })
    if (otsVersion === null) {
      throw new WalletCredentialException(`KnishIO: wallet ${wallet.address} is not derived from this secret at position ${wallet.position} under OTS version 1 or 2.`)
    }
    return wallet.setOtsVersion(otsVersion)
  }


  /**
   * Get random uri from specified this.$__uris
   */
  getRandomUri(): string {
    if (this.$__uris.length === 0) {
      throw new Error('No URIs configured')
    }
    const rand = Math.floor(Math.random() * this.$__uris.length)
    return this.$__uris[rand]!
  }

  /**
   * Switch encryption on/off
   */
  switchEncryption(encrypt: boolean): boolean {
    this.updateSession({ encrypt })
    if (this.$__encrypt === encrypt) {
      return false
    }
    this.log('info', `KnishIOClient::switchEncryption() - Forcing encryption ${encrypt ? 'on' : 'off'} to match node...`)

    for (const client of this.sessionHolders()) {
      client.$__encrypt = encrypt
      if ('setEncryption' in client.$__client) {
        (client.$__client as any).setEncryption(encrypt)
      }
    }
    return true
  }

  /**
   * De-initializes the Knish.IO client session so that a new session can replace it
   */
  deinitialize(): void {
    this.log('info', 'KnishIOClient::deinitialize() - Clearing the Knish.IO client session...')
    this.reset()
  }

  /**
   * Subscribes the client to the node's broadcast socket
   */
  subscribe(): GraphQLClient {
    if (!('getSocketUri' in this.$__client) || !(this.$__client as any).getSocketUri()) {
      throw new CodeException('KnishIOClient::subscribe() - Socket client not initialized!')
    }
    return this.client()
  }

  /**
   * Gets the client's SDK version
   */
  getServerSdkVersion(): number {
    return this.$__serverSdkVersion
  }

  /**
   * Gets the client's default urql request policy (null = urql default).
   */
  getDefaultRequestPolicy(): RequestPolicy | null {
    return this.$__defaultRequestPolicy
  }

  /**
   * Sets the default urql request policy applied to reads that don't specify
   * one. Pass 'network-only' on a long-lived server/sync client so it never
   * serves a stale cached read; null restores urql's default (cache-first).
   */
  setDefaultRequestPolicy(policy: RequestPolicy | null): void {
    this.$__defaultRequestPolicy = policy
  }

  /**
   * Reset common properties
   */
  reset(): void {
    this.$__secret = ''
    this.$__bundle = ''
    this.$__secretStorage = null
    this.$__encrypt = false
    this.$__authToken = null
    for (const identity of this.$__identities.values()) {
      identity.remainderWallet = null
      identity.lastMoleculeQuery = null
      identity.sessions.clear()
    }
    this.$__capabilityCache = {}
  }

  private identity(bundle: string = this.$__bundle): IdentityState {
    let identity = this.$__identities.get(bundle)
    if (!identity) {
      identity = { remainderWallet: null, lastMoleculeQuery: null, sessions: new Map() }
      this.$__identities.set(bundle, identity)
    }
    return identity
  }

  /**
   * The identity's session at a node. A token set before any secret serves whichever identity
   * follows.
   */
  private sessionAt(uri: string, bundle: string = this.$__bundle): NodeSession | null {
    return this.identity(bundle).sessions.get(uri) ?? this.$__identities.get('')?.sessions.get(uri) ?? null
  }

  /** Whether a session has expired, or its node has refused the token as unknown */
  private hasEnded(authToken: AuthToken | null): boolean {
    return !!authToken && (authToken.isExpired() || !!this.$__client.hasRefused?.(authToken.getToken()))
  }

  /** Records what is known of this identity's session at the current node */
  private updateSession(change: Partial<NodeSession>): void {
    const uri = this.$__client.getUri()
    const { sessions } = this.identity()
    sessions.set(uri, { authToken: null, encrypt: null, ...sessions.get(uri), ...change })
  }

  private get $__remainderWallet(): Wallet | null {
    return this.identity().remainderWallet
  }

  private set $__remainderWallet(wallet: Wallet | null) {
    this.identity().remainderWallet = wallet
  }

  /** The mutation whose success makes the remainder wallet the identity's next source */
  private get lastMoleculeQuery(): Mutation | null {
    return this.identity().lastMoleculeQuery
  }

  private set lastMoleculeQuery(mutation: Mutation | null) {
    this.identity().lastMoleculeQuery = mutation
  }

  /**
   * Get the GraphQL client
   */
  client(): GraphQLClient {
    return this.$__client
  }

  /**
   * Sets the Knish.IO server URIs
   */
  setUri(uri: string | string[]): void {
    if (typeof uri === 'string') {
      this.$__uris = [uri]
    } else {
      this.$__uris = uri
    }
    // Update the underlying GraphQL client's URI
    if (this.$__client && 'setUri' in this.$__client) {
      const previous = this.$__client.getUri()
      const next = this.getRandomUri();
      (this.$__client as any).setUri(next)
      if (next !== previous) {
        this.adoptSessionAt(next)
      }
    }
  }

  /** Continues with the session this identity already has at a node, or with none */
  private adoptSessionAt(uri: string): void {
    const session = this.sessionAt(uri)
    // The next write asks this node for the head
    this.lastMoleculeQuery = null
    this.$__authToken = session?.authToken ?? null
    if ('setAuthData' in this.$__client) {
      (this.$__client as any).setAuthData(this.$__authToken?.getAuthData() ?? { token: '', pubkey: '' })
    }
    // Without a session there, encryption stays as it is: requests then fail until the next login
    if (this.$__authToken && typeof session?.encrypt === 'boolean') {
      this.switchEncryption(session.encrypt)
    }
  }

  /**
   * Sets the WebSocket (subscription) endpoint for this session.
   *
   * A socket belongs to a node: `setUri` to another node stops the running subscriptions and
   * drops the socket, so call this after `setUri`. Going back to a node restores its socket.
   */
  setSocketUri(socketUri: string): void {
    if (this.$__client && 'setSocketUri' in this.$__client) {
      (this.$__client as any).setSocketUri(socketUri)
    }
  }

  /**
   * Gets the Knish.IO server URIs
   */
  getUri(): string[] {
    return this.$__uris
  }

  /**
   * Sets the Cell slug
   */
  setCellSlug(cellSlug: string | null): void {
    this.$__cellSlug = cellSlug
  }

  /**
   * Gets the Cell slug
   */
  getCellSlug(): string | null {
    return this.$__cellSlug
  }

  /**
   * Returns whether a secret is stored for this session
   */
  hasSecret(): boolean {
    return (!!this.$__secret && this.$__secret.length > 0) || (!!this.$__secretStorage && !!this.$__bundle && this.$__bundle.length > 0)
  }

  /**
   * Returns the stored secret
   */
  getSecret(): string {
    if (!this.hasSecret()) {
      throw new UnauthenticatedException('KnishIOClient::getSecret() - Unable to find a stored secret! Have you set a secret?')
    }
    return this.$__secret
  }

  /**
   * Sets the secret storage provider and optionally sets the bundle hash
   */
  setSecretStorage(storage: ISecretStorageProvider, bundleHash?: string): void {
    this.$__secretStorage = storage
    if (bundleHash) {
      this.$__bundle = bundleHash
    }
  }

  /**
   * Returns current secret storage provider
   */
  getSecretStorage(): ISecretStorageProvider | null {
    return this.$__secretStorage
  }

  /**
   * Asynchronously retrieves the secret from storage or returns in-memory secret
   */
  async retrieveSecret(options?: { passphrase?: string }): Promise<string | null> {
    if (this.$__secret && this.$__secret.length > 0) {
      return this.$__secret
    }
    if (this.$__secretStorage && this.$__bundle && this.$__bundle.length > 0) {
      return await this.$__secretStorage.retrieveSecret(this.$__bundle, options)
    }
    return null
  }

  /**
   * Returns whether a bundle hash is being stored for this session
   */
  hasBundle(): boolean {
    return !!this.$__bundle && this.$__bundle.length > 0
  }

  /**
   * Returns the stored bundle hash
   */
  getBundle(): string {
    if (!this.hasBundle()) {
      throw new UnauthenticatedException('KnishIOClient::getBundle() - Unable to find a stored bundle! Have you set a secret?')
    }
    return this.$__bundle
  }

  /**
   * Sets the remainder wallet for this session
   */
  setRemainderWallet(remainderWallet: Wallet): void {
    this.$__remainderWallet = remainderWallet
  }

  /**
   * Gets the remainder wallet for this session
   */
  getRemainderWallet(): Wallet | null {
    return this.$__remainderWallet
  }

  /**
   * The next source wallet without asking for the head: the USER remainder of the last molecule
   * this client sent, if this node accepted it and no other client has written since
   */
  private carriedWallet(): Wallet | null {
    const last = this.lastMoleculeQuery
    const wallet = this.getRemainderWallet()
    return wallet?.token === 'USER' &&
      last instanceof MutationProposeMolecule &&
      last.movedHeadTo(wallet) &&
      last.uri() === this.$__client.getUri() &&
      wroteLast(this.$__bundle, this.$__writer)
      ? wallet
      : null
  }

  /**
   * Called for every molecule about to be sent: only the latest can supply the next source
   *
   * @internal
   */
  noteProposal(mutation: MutationProposeMolecule): void {
    this.lastMoleculeQuery = mutation
  }

  /**
   * Instantiates a new Molecule and prepares this client session to operate on it
   * Matches JavaScript SDK createMolecule implementation
   */
  async createMolecule({
    secret = null,
    bundle = null,
    sourceWallet = null,
    remainderWallet = null
  }: {
    secret?: string | null
    bundle?: string | null
    sourceWallet?: Wallet | null
    remainderWallet?: Wallet | null
  } = {}): Promise<Molecule> {
    this.log('info', 'KnishIOClient::createMolecule() - Creating a new molecule...')

    if (!secret) {
      if (this.$__secret && this.$__secret.length > 0) {
        secret = this.getSecret()
      } else if (this.$__secretStorage && this.$__bundle && this.$__bundle.length > 0) {
        secret = await this.$__secretStorage.retrieveSecret(this.$__bundle)
      }
    }

    this.$__owner?.signal.throwIfAborted()
    secret = secret || this.getSecret()
    bundle = bundle || this.getBundle()

    // For non-USER source wallets (V/B isotopes), capture the current USER
    // ContinuID position BEFORE overwriting the client's remainder wallet.
    // This position is needed by addContinuIdAtom() for previousPosition metadata.
    let continuIdPosition: string | null = null
    if (sourceWallet && sourceWallet.token !== 'USER') {
      const carried = this.carriedWallet()
      if (carried) {
        // Carry-forward: use last successful USER remainder wallet position
        continuIdPosition = carried.position
        this.log('info', `KnishIOClient::createMolecule() - Captured USER ContinuID position ${continuIdPosition?.substring(0, 16)}... for non-USER source wallet`)
      } else {
        // Query server for current ContinuID position (only the position is needed here, so the
        // head wallet is not re-keyed); a bundle without a ContinuID gets a fresh position
        const continuId = await this.queryHead()
        continuIdPosition = continuId ? continuId.position : Wallet.generatePosition()
        this.log('info', `KnishIOClient::createMolecule() - Queried USER ContinuID position ${continuIdPosition?.substring(0, 16)}... for non-USER source wallet`)
      }
    }

    // Sets the source wallet as the last remainder wallet (to maintain ContinuID)
    if (!sourceWallet && (sourceWallet = this.carriedWallet())) {
      this.log('info', `KnishIOClient::createMolecule() - Using carry-forward remainder wallet at position ${sourceWallet?.position?.substring(0, 16)}...`)
    }

    // Unable to use last remainder wallet; Figure out what wallet to use:
    if (!sourceWallet) {
      sourceWallet = await this.getSourceWallet()
    }

    assertPositionFree(bundle, sourceWallet!)
    this.$__owner?.signal.throwIfAborted()

    // The new remainder belongs to a molecule nobody has accepted yet, so it is not a next source
    this.lastMoleculeQuery = null

    // Set the remainder wallet for the next transaction (always USER token for ContinuID): never
    // below the client's OTS version, so a client set to v2 moves the identity's ContinuID head to v2
    this.setRemainderWallet(remainderWallet || Wallet.create({
      secret: secret!,
      bundle,
      token: 'USER',
      batchId: sourceWallet!.batchId,
      characters: sourceWallet!.characters,
      mlKemParameterSet: this.getMlKemParameterSet(),
      otsVersion: Math.max(sourceWallet!.otsVersion, this.getOtsVersion()) as 1 | 2
    }))

    return this.guardSignatures(new Molecule({
      secret,
      bundle,
      sourceWallet,
      remainderWallet: this.getRemainderWallet()!,
      cellSlug: this.getCellSlug(),
      version: this.getServerSdkVersion(),
      continuIdPosition,
      mlKemParameterSet: this.getMlKemParameterSet(),
      minOtsVersion: this.getOtsVersion()
    }))
  }

  /**
   * Has every later signature of this molecule checked against the positions already used in this
   * process, and recorded. Both happen inside the synchronous `Molecule.sign`, so nothing can come
   * between them.
   *
   * @internal
   */
  guardSignatures(molecule: Molecule): Molecule {
    return molecule.guardSignatures({
      beforeSigning: ({ secret, bundle, atoms, molecularHash }) => {
        // The key belongs to the secret, whatever bundle the molecule claims
        assertPositionFree(generateBundleHash(secret!), atoms[0]!, molecularHash)
        assertPositionFree(bundle, atoms[0]!, molecularHash)
      },
      afterSigning: signed => this.recordSignature(signed)
    })
  }

  /** The position is taken from here on, whether or not the molecule is ever sent */
  private recordSignature(molecule: Molecule): void {
    const input = molecule.toJSON()
    if (attemptOf(input)) {
      return
    }
    const attempt = new UnknownOutcomeException(createRecoveryHandle({
      molecularHash: input.molecularHash,
      recoverySecret: generateRecoverySecret(),
      uri: this.$__client.getUri(),
      cellSlug: input.cellSlug ?? null,
      molecule: input
    }), null, 'signed')
    reservePosition(attempt, generateBundleHash(molecule.secret!))
    if (this.$__owner) {
      this.$__owner.signed = attempt
    }
  }

  /**
   * Creates a new molecule mutation
   */
  async createMoleculeMutation<T extends Mutation>({
    mutationClass,
    molecule = null
  }: {
    mutationClass: new (client: GraphQLClient, knishIOClient: KnishIOClient, molecule: Molecule) => T
    molecule?: Molecule | null
  }): Promise<T> {
    this.log('info', `KnishIOClient::createMoleculeMutation() - Creating a new ${mutationClass.name} query...`)

    // If you don't supply the molecule, we'll generate one for you
    const _molecule = molecule || await this.createMolecule({})

    // Pass molecule to constructor for MutationProposeMolecule subclasses
    const mutation = new mutationClass(this.client(), this, _molecule)

    if (!(mutation instanceof Mutation)) {
      throw new CodeException(`${this.constructor.name}::createMoleculeMutation() - This method only accepts Mutation subclasses!`)
    }

    this.lastMoleculeQuery = mutation

    return mutation
  }

  /**
   * Runs `work` as the only write of this client's signing identity: it starts when the identity's
   * earlier writes have settled, and later ones wait for it. Every method that signs a molecule
   * runs through here, from choosing the source wallet to reading the reply, so two calls never
   * sign from the same position, even on different clients in this process. Other identities are
   * not held up.
   *
   * Use it for molecules you build yourself. Inside `work`, call the client it receives: calls on
   * the original client wait for `work` to finish.
   *
   * Aborting `signal` (or `cancelAllQueries`) before the molecule is sent rejects with the abort
   * reason and nothing is sent; afterwards the call rejects with UnknownOutcomeException.
   */
  runExclusive<T>(
    work: (client: KnishIOClient) => Promise<T>,
    { signal = null }: { signal?: AbortSignal | null } = {}
  ): Promise<T> {
    return this.withMoleculeLock(work, { signal })
  }

  /**
   * runExclusive for the client's own methods. Work that is already running as the identity's
   * write calls straight through.
   *
   * @param bundle - identity whose turn is taken; defaults to this client's
   * @param uri - node the work talks to; defaults to this client's
   * @param refresh - replace an expired access token first
   * @param query - lets cancelQuery find a proposal the caller built
   */
  private async withMoleculeLock<T>(work: (owner: KnishIOClient) => Promise<T>, {
    signal = null,
    bundle = this.$__bundle,
    uri = this.$__client.getUri(),
    refresh = true,
    query = null,
    variables = null
  }: {
    signal?: AbortSignal | null
    bundle?: string
    uri?: string
    refresh?: boolean
    query?: Mutation | null
    variables?: Record<string, any> | null
  } = {}): Promise<T> {
    if (this.$__owner) {
      // A view kept after its turn has ended queues like any other caller
      return this.$__owner.active
        ? await work(this)
        : await this.$__owner.client.withMoleculeLock(work, { signal, bundle, uri, refresh, query, variables })
    }

    const call = this.registerCall(query, variables)
    const cancel = (): void => call.controller.abort(signal?.reason)
    if (signal?.aborted) {
      cancel()
    } else {
      signal?.addEventListener('abort', cancel, { once: true })
    }

    // Settings as the caller sees them now, not as they are when the turn comes
    const settings = {
      $__secret: this.$__secret,
      $__bundle: this.$__bundle,
      $__secretStorage: this.$__secretStorage,
      $__cellSlug: this.$__cellSlug
    }
    const owner: WriteOwner = { client: this, signal: call.controller.signal, active: false, signed: null }
    let started = false

    // Guests have no identity to share
    const turn = inIdentityLane(bundle || this.$__writer, this.$__writer, async continued => {
      if (!continued) {
        // Another client may have moved the head
        this.identity(bundle).lastMoleculeQuery = null
      }
      owner.signal.throwIfAborted()
      started = true
      owner.active = true
      try {
        let view = this.ownedView(owner, settings, uri)
        if (refresh && this.hasEnded(view.$__authToken)) {
          // Another login would compete with one the ledger may still be deciding
          const login = unresolvedLogin(view.$__bundle)
          if (login) {
            throw login
          }
          this.log('info', 'KnishIOClient::withMoleculeLock() - Access token is expired. Getting new one...')
          await view.requestAuthToken({
            secret: view.$__secret || (await view.retrieveSecret()) || '',
            cellSlug: view.$__cellSlug,
            encrypt: view.$__encrypt
          })
          view = this.ownedView(owner, settings, uri)
        }
        return await work(view)
      } catch (error) {
        const signed = owner.signed && attemptOf(owner.signed.recovery.molecule)
        // A local failure after signing: only the handle can still use that position
        throw signed?.attemptState === 'signed' && !(error as { recovery?: unknown } | null)?.recovery
          ? withRecovery(error, signed.recovery)
          : error
      } finally {
        owner.active = false
      }
    })

    try {
      return await new Promise<T>((resolve, reject) => {
        // Once started, the work itself decides whether the cancellation came in time
        const abandon = (): void => { if (!started) reject(owner.signal.reason) }
        owner.signal.addEventListener('abort', abandon, { once: true })
        turn.then(resolve, reject)
        if (owner.signal.aborted) abandon()
      })
    } finally {
      signal?.removeEventListener('abort', cancel)
      this.$__pendingCalls.delete(call)
    }
  }

  /**
   * This client as one write sees it: identity, cell, node and session stay as they are while the
   * rest of the program switches them; everything else is shared.
   */
  private ownedView(owner: WriteOwner, settings: Record<string, unknown>, uri: string): KnishIOClient {
    const captured: Record<PropertyKey, unknown> = {
      ...settings,
      $__owner: owner,
      ...this.sessionState(uri, settings.$__bundle as string)
    }
    return new Proxy(this, {
      get: (target, property, view) => Object.hasOwn(captured, property) ? captured[property] : Reflect.get(target, property, view),
      set: (target, property, value, view) => {
        if (Object.hasOwn(captured, property)) {
          captured[property] = value
          return true
        }
        return Reflect.set(target, property, value, view)
      }
    })
  }

  /**
   * An identity's token, encryption and transport at a node, whichever identity and node this
   * client serves by now
   */
  private sessionState(uri: string, bundle: string): { $__authToken: AuthToken | null, $__encrypt: boolean, $__client: GraphQLClient } {
    const transport = this.$__client
    const session = this.sessionAt(uri, bundle)
    const here = transport.getUri() === uri
    const authToken = session?.authToken ?? (here ? this.$__authToken : null)
    const ended = this.hasEnded(authToken)
    if ((here && authToken === this.$__authToken && !ended) || !('fork' in transport)) {
      return {
        $__authToken: this.$__authToken,
        $__encrypt: this.$__encrypt,
        $__client: 'fork' in transport ? transport.fork() : transport
      }
    }
    const encrypt = session?.encrypt ?? this.$__encrypt
    // An ended token is not sent with the login that replaces it
    const authData = authToken && !ended ? authToken.getAuthData() : { token: '', pubkey: '' }
    return {
      $__authToken: authToken,
      $__encrypt: encrypt,
      $__client: transport.fork({ uri, session: { ...authData, encrypt } })
    }
  }

  /**
   * The clients a new session belongs to: this one and, on a write's view, the shared client
   * unless it has moved on to another identity or node.
   */
  private sessionHolders(): KnishIOClient[] {
    const shared = this.$__owner?.client
    return shared && (!this.$__bundle || shared.$__bundle === this.$__bundle) &&
      shared.$__client.getUri() === this.$__client.getUri()
      ? [this, shared]
      : [this]
  }

  private registerCall(query: Query | Mutation | null, variables: Record<string, any> | null): PendingCall {
    const call: PendingCall = { query, variables, controller: new AbortController() }
    this.$__pendingCalls.add(call)
    return call
  }

  /**
   * Executes a query or mutation
   */
  async executeQuery(
    query: Query | Mutation,
    variables: Record<string, any> | null = null,
    context: Record<string, any> = {}
  ): Promise<Response | null> {
    if (query instanceof MutationProposeMolecule) {
      if (!this.$__owner?.active) {
        // A proposal the caller built and signed: sent as it is, in the identity's turn. A token
        // refresh would sign a login with the USER wallet the molecule may be signed with already.
        const signer = query.signer()
        const refresh = signer?.isotope !== 'U' && signer?.token !== 'USER'
        return await this.withMoleculeLock(async owner => {
          if (!refresh && signer?.isotope !== 'U' && owner.hasEnded(owner.$__authToken)) {
            throw new UnauthenticatedException('KnishIOClient::executeQuery() - The access token expired after this molecule was signed; log in and build it again')
          }
          try {
            return await owner.executeQuery(query, variables, context)
          } finally {
            // Not built by this client, so the next write asks the ledger for the head
            owner.lastMoleculeQuery = null
          }
        }, { query, variables, refresh })
      }
      try {
        const response = await query.execute({ variables: variables || {}, context, signal: this.$__owner.signal })
        this.handlePositionDrift(response)
        return response
      } catch (error) {
        // Nothing is known to have been accepted, so the next write asks the ledger for the head
        this.$__remainderWallet = null
        this.lastMoleculeQuery = null
        throw error
      }
    }

    // Execute the query/mutation, forwarding any urql context (e.g.
    // requestPolicy) assembled by the caller (queryMeta) / createQueryContext().
    // When the caller did NOT specify a request policy, fall back to this
    // client's defaultRequestPolicy (e.g. a long-lived server/sync client set
    // to 'network-only' so it never serves a stale read from the urql cache —
    // removing the footgun of having to pass network-only on every call).
    // Precedence: per-call context.requestPolicy > client default > a query's
    // own createQueryContext() (e.g. ContinuId) > urql default.
    const effectiveContext = (this.$__defaultRequestPolicy && !(context as Record<string, any>).requestPolicy)
      ? { requestPolicy: this.$__defaultRequestPolicy, ...context }
      : context
    const run = (signal: AbortSignal): Promise<Response | null> =>
      abortable(query.execute({ variables: variables || {}, context: effectiveContext, signal }), signal)

    // Part of a write or login: its token was checked when its turn started
    if (this.$__owner?.active) {
      this.$__owner.signal.throwIfAborted()
      return await run(this.$__owner.signal)
    }

    const call = this.registerCall(query, variables)
    const { signal } = call.controller
    try {
      if (this.hasEnded(this.$__authToken)) {
        // The login signs a molecule, so it takes a turn; callers waiting here share one login
        await abortable(this.withMoleculeLock(async () => undefined), signal)
      }
      return await run(signal)
    } finally {
      this.$__pendingCalls.delete(call)
    }
  }

  /**
   * Asks the ledger what became of a molecule that was signed and not accepted. Never logs in, signs
   * or sends the molecule. `accepted` and `rejected` are final; `pending` means ask again;
   * `unknown` means the node could not say, which is not a rejection.
   *
   * The molecule's signing position signs nothing else in this process, also when the handle comes
   * from an earlier run of your program. The next write goes ahead once the ledger names another
   * position for the identity.
   *
   * After a lost first login, resolve it here and log in again once it is accepted.
   *
   * @param handle - `recovery` of the exception, or the same data restored from storage
   */
  async resolveOutcome(handle: RecoveryHandle): Promise<MoleculeOutcome> {
    this.assertRecoveryHandle(handle)
    const outcome = await this.recoverMolecule(handle) ?? await this.moleculeStatus(handle) ?? { status: 'unknown', reason: null }
    const { molecule } = handle
    if (outcome.status === 'accepted') {
      acceptPosition(molecule)
    } else if (outcome.status === 'rejected') {
      reservePosition(new UnknownOutcomeException(createRecoveryHandle(handle), null, 'rejected'))
    } else if (outcome.status === 'pending' || !attemptOf(molecule)) {
      reservePosition(new UnknownOutcomeException(createRecoveryHandle(handle)))
    }
    return outcome
  }

  /**
   * Sends the identical signed molecule of an unknown or refused attempt once more, to the same
   * node. Safe because it is not signed again: the ledger stores a molecule at most once.
   *
   * Without a live session at that node it signs in first, from a fresh AUTH wallet and for this
   * one request only: the ContinuID wallet may have signed the molecule already. If that sign-in
   * fails, the molecule is not sent. When the node turns out to have ended the session, this call
   * fails with the node's refusal and the next one signs in.
   *
   * @throws UnknownOutcomeException when the outcome is still unknown
   */
  async resubmit(handle: RecoveryHandle): Promise<ResponseProposeMolecule> {
    this.assertRecoveryHandle(handle)
    const { molecule, molecularHash, recoverySecret, uri } = handle

    return await this.withMoleculeLock(async owner => {
      assertPositionFree(molecule.bundle, molecule.atoms[0], molecularHash)
      // It was sent before, so its position is taken whatever happens to this request
      if (!attemptOf(molecule)) {
        reservePosition(new UnknownOutcomeException(createRecoveryHandle(handle)))
      }
      const mutation = new MutationProposeMolecule(
        molecule.atoms[0].isotope === 'U'
          ? owner.$__client.fork({ uri, session: null })
          : await owner.transportFor(handle),
        owner,
        molecule as Molecule
      ).withRecoverySecret(recoverySecret)
      return await owner.executeQuery(mutation) as ResponseProposeMolecule
    }, { bundle: molecule.bundle || this.$__bundle, uri, refresh: false })
  }

  /** A transport with a live session of the identity: the one there is, or one for a single use */
  private async transportFor(handle: RecoveryHandle): Promise<GraphQLClient> {
    const { bundle } = handle.molecule
    const session = this.sessionState(this.$__client.getUri(), bundle)
    if (session.$__authToken && !this.hasEnded(session.$__authToken)) {
      return session.$__client
    }
    if (this.$__bundle !== bundle || !this.hasSecret()) {
      throw new UnauthenticatedException('KnishIOClient::resubmit() - Signing in needs the secret of the identity that signed this molecule')
    }

    const encrypt = this.$__encrypt
    const wallet = new Wallet({
      secret: await this.retrieveSecret(),
      token: 'AUTH',
      mlKemParameterSet: this.getMlKemParameterSet(),
      otsVersion: this.getOtsVersion()
    })
    let authToken: AuthToken
    try {
      authToken = await this.signInWith(wallet, encrypt)
    } catch (error) {
      if (error instanceof BaseException && !(error instanceof UnknownOutcomeException)) {
        // The caller is settling the write; the next attempt signs in from another fresh wallet
        attachRecovery(error, handle)
      }
      throw error
    }
    return this.$__client.fork({ session: { ...authToken.getAuthData(), encrypt } })
  }

  private assertRecoveryHandle(handle: RecoveryHandle): void {
    if (!handle?.uri || !/^[0-9a-f]{64}$/.test(handle.recoverySecret) || !handle.molecularHash ||
      handle.molecule?.molecularHash !== handle.molecularHash || !handle.molecule.atoms?.[0]) {
      throw new CodeException('This is not the recovery handle of an UnknownOutcomeException')
    }
  }

  /** The node's answer for a recovery receipt; null when it has none or cannot be asked */
  private async recoverMolecule({ molecularHash, recoverySecret, uri }: RecoveryHandle): Promise<MoleculeOutcome | null> {
    // The secret travels encrypted, or over a protected connection without a session
    const transports: GraphQLClient[] = []
    if (this.$__client.getUri() === uri && this.$__client.isEncrypted()) {
      transports.push(this.$__client)
    }
    if (isProtectedUri(uri)) {
      transports.push(this.$__client.fork({ uri, session: null }))
    }
    for (const transport of transports) {
      try {
        const reply = await transport.mutate<any>({ query: RECOVER_MOLECULE, variables: { molecularHash, recoverySecret } })
        if (!reply.errors?.length) {
          return this.outcomeOf(reply.data?.RecoverMolecule, molecularHash)
        }
      } catch {
        // Unreachable, refused or unsupported: this transport cannot answer
      }
    }
    return null
  }

  /** The node's answer from an existing session; null when there is none or it cannot see the molecule */
  private async moleculeStatus({ molecularHash, uri }: RecoveryHandle): Promise<MoleculeOutcome | null> {
    const { $__authToken: authToken, $__client: transport } = this.sessionState(uri, this.$__bundle)
    if (!authToken || this.hasEnded(authToken)) {
      return null
    }
    try {
      const reply = await transport.query<any>({
        query: MOLECULE_STATUS,
        variables: { hash: molecularHash },
        context: { requestPolicy: 'network-only' }
      })
      return reply.errors?.length ? null : this.outcomeOf(reply.data?.moleculeStatus, molecularHash)
    } catch {
      return null
    }
  }

  private outcomeOf(record: any, molecularHash: string): MoleculeOutcome | null {
    return record?.molecularHash === molecularHash && ['pending', 'accepted', 'rejected'].includes(record.status)
      ? { status: record.status, reason: record.reason ?? null }
      : null
  }

  /**
   * When a ProposeMolecule submission is rejected for a position-related
   * reason (OTS reuse, ContinuID chain violation, molecular hash mismatch),
   * the cached remainder wallet and lastMoleculeQuery are stale — the
   * validator's chain has advanced past what we know. Clear them so the next
   * createMolecule call re-queries queryContinuId for the authoritative
   * position. Other failure modes (network, malformed meta, bad signature
   * bytes) don't imply drift; leave cached state alone.
   */
  private handlePositionDrift(response: Response | null): void {
    if (!(response instanceof ResponseProposeMolecule)) return
    const exc = response.toException()
    if (!exc) return
    if (
      exc instanceof MolecularHashMismatchException ||
      exc instanceof AtomIndexException ||
      (exc instanceof SignatureMismatchException && exc.code === 'OTS_VERIFICATION_FAILED')
    ) {
      this.$__remainderWallet = null
      this.lastMoleculeQuery = null
      this.log('warn', `KnishIOClient::executeQuery() - position drift detected (${exc.name}/${exc.code}); cleared cached remainder wallet`)
    }
  }

  /**
   * Sets the secret for this session
   */
  setSecret(secret: string): void {
    this.$__secret = secret
    this.$__bundle = generateBundleHash(secret)
    if (!this.$__secretStorage) {
      const memStorage = new MemorySecretStorageProvider()
      memStorage.storeSecret(this.$__bundle, secret)
      this.$__secretStorage = memStorage
    } else {
      this.$__secretStorage.storeSecret(this.$__bundle, secret)
    }
  }

  /**
   * Sets the auth token for this session
   */
  setAuthToken(authToken: AuthToken): void {
    // Check the validator's key against the pin before anything is stored
    this.assertValidatorKeyPinned(authToken.getPubkey())
    this.updateSession({ authToken })

    for (const client of this.sessionHolders()) {
      client.$__authToken = authToken
      // Set auth data on the client
      if ('setAuthData' in client.$__client) {
        (client.$__client as any).setAuthData(authToken.getAuthData())
      }
    }
  }

  /**
   * With a fingerprint pinned, refuses a validator ML-KEM key that is absent, not strict base64,
   * or does not hash to the pin. Without a pin, accepts any key.
   */
  private assertValidatorKeyPinned(pubkey: string | null | undefined): void {
    const pinned = this.$__validatorKeyFingerprint
    if (!pinned) {
      return
    }
    if (!pubkey) {
      throw new CodeException('Validator sent no ML-KEM key; a fingerprint is pinned')
    }
    if (kemFingerprint(pubkey) !== pinned) {
      throw new CodeException('Validator ML-KEM key does not match the pinned fingerprint')
    }
  }

  /**
   * This device's fingerprint (ThumbmarkJS), the seed of the guest authorization wallet
   */
  async getFingerprint(): Promise<string> {
    const { thumbmark } = await new Thumbmark().get()
    return thumbmark
  }

  /**
   * The browser components the fingerprint is computed from (ThumbmarkJS)
   */
  async getFingerprintData(): Promise<Record<string, unknown>> {
    const { components } = await new Thumbmark().get()
    return components
  }

  /**
   * The identity's USER ContinuID wallet, or null when the ledger answers that it has none. Asked
   * for USER only: without a ContinuID the validator would answer with the newest wallet of any
   * token, which cannot sign for the identity.
   */
  private async queryHead(): Promise<Wallet | null> {
    return (await this.queryContinuId({ bundle: this.getBundle(), token: 'USER' })).payload()
  }

  /**
   * Retrieves this session's wallet used for signing the next Molecule
   * Queries ContinuID from the server to get the authoritative position
   * Matches JavaScript SDK getSourceWallet implementation
   */
  async getSourceWallet(): Promise<Wallet> {
    // No try/catch: a failed read must not be taken for a new identity
    let sourceWallet = await this.queryHead()

    if (!sourceWallet) {
      sourceWallet = new Wallet({
        secret: this.getSecret(),
        mlKemParameterSet: this.getMlKemParameterSet(),
        otsVersion: this.getOtsVersion()
      })
    } else if (sourceWallet.position) {
      this.bindOwnWalletOtsVersion(sourceWallet)
      sourceWallet.key = Wallet.generateKey({
        secret: this.getSecret(),
        token: sourceWallet.token,
        position: sourceWallet.position,
        otsVersion: sourceWallet.otsVersion
      })
    }

    return sourceWallet
  }

  /**
   * Transfer tokens between wallets
   * Matches JavaScript SDK transferToken implementation exactly
   */
  async transferToken({
    bundleHash,
    token,
    amount = null,
    units = [],
    batchId = null,
    sourceWallet = null
  }: {
    bundleHash: string
    token: string
    amount?: number | null
    units?: string[]
    batchId?: string | null
    sourceWallet?: Wallet | null
  }): Promise<Response | null> {
    return this.withMoleculeLock(async owner => {
      // Calculate amount & set meta key
      if (units.length > 0) {
        // Can't move stackable units AND provide amount
        if (amount !== null && amount > 0) {
          throw new StackableUnitAmountException()
        }

        amount = units.length
      }

      // Ensure amount is set
      if (amount === null) {
        amount = 0
      }

      // Get a source wallet
      if (sourceWallet === null) {
        sourceWallet = await owner.querySourceWallet({
          token,
          amount
        })
      }

      // Do you have enough tokens?
      if (sourceWallet === null || Decimal.cmp(Number(sourceWallet.balance), amount) < 0) {
        throw new TransferBalanceException()
      }

      // Attempt to get the recipient's wallet
      const recipientWallet = Wallet.create({
        bundle: bundleHash,
        token,
        mlKemParameterSet: owner.getMlKemParameterSet()
      })

      // Compute the batch ID for the recipient (typically used by stackable tokens)
      if (batchId !== null) {
        recipientWallet.batchId = batchId
      } else {
        recipientWallet.initBatchId({
          sourceWallet
        })
      }

      // Create a remainder from the source wallet
      const remainderWallet = sourceWallet.createRemainder(owner.getSecret(), owner.getOtsVersion())

      // Token units splitting
      sourceWallet.splitUnits(
        units,
        remainderWallet,
        recipientWallet
      )

      // Build the molecule itself
      const molecule = await owner.createMolecule({
        sourceWallet,
        remainderWallet
      })

      const query = await owner.createMoleculeMutation({
        mutationClass: MutationTransferTokens,
        molecule
      })

      query.fillMolecule({
        recipientWallet,
        amount
      })

      return await owner.executeQuery(query)
    })
  }

  /**
   * Fund N recipients from a single source in ONE molecule (multi-recipient sibling of
   * transferToken). Each recipient gets its own subset of stackable units (or a fungible
   * amount); a remainder returns the rest to the sender. Conserves:
   * -balance + Σamounts + (balance - Σ) === 0.
   *
   * @param token - token slug
   * @param recipients - destinations (bundleHash + units OR amount + optional batchId)
   * @param sourceWallet - optional pre-resolved source (defaults to the client's own wallet)
   */
  async transferTokens({
    token,
    recipients,
    sourceWallet = null
  }: {
    token: string
    recipients: TransferRecipientInput[]
    sourceWallet?: Wallet | null
  }): Promise<Response | null> {
    return this.withMoleculeLock(async owner => {
      // Per-recipient amount: stackable -> unit count; fungible -> explicit amount (never both)
      const amounts: number[] = recipients.map(recipient => {
        const unitCount = recipient.units ? recipient.units.length : 0
        if (unitCount > 0) {
          if (recipient.amount !== null && recipient.amount !== undefined && recipient.amount > 0) {
            throw new StackableUnitAmountException()
          }
          return unitCount
        }
        return recipient.amount ?? 0
      })

      const total = amounts.reduce((sum, amount) => sum + amount, 0)

      // Resolve the source (queryBalance now carries tokenUnits, so the split below sees real units)
      if (sourceWallet === null) {
        sourceWallet = await owner.querySourceWallet({
          token,
          amount: total
        })
      }

      if (sourceWallet === null || Decimal.cmp(Number(sourceWallet.balance), total) < 0) {
        throw new TransferBalanceException()
      }

      // Build a shadow recipient wallet per destination + assign a distinct batch id
      const recipientWallets: Wallet[] = recipients.map(recipient => {
        const recipientWallet = Wallet.create({
          bundle: recipient.bundleHash,
          token,
          mlKemParameterSet: owner.getMlKemParameterSet()
        })
        if (recipient.batchId !== null && recipient.batchId !== undefined) {
          recipientWallet.batchId = recipient.batchId
        } else {
          recipientWallet.initBatchId({ sourceWallet: sourceWallet as Wallet })
        }
        return recipientWallet
      })

      // Canonical remainder (carries the source's token/characters; reuses the source batch id)
      const remainderWallet = sourceWallet.createRemainder(owner.getSecret(), owner.getOtsVersion())

      // Stackable (NFT): partition the source's tokenUnits across source (SENT union), each
      // recipient (its subset), and remainder (KEPT) BEFORE the molecule is built. No-op for fungible.
      if (recipients.some(recipient => recipient.units && recipient.units.length > 0)) {
        sourceWallet.splitUnitsMulti(
          recipients.map(recipient => recipient.units ?? []),
          recipientWallets,
          remainderWallet
        )
      }

      const molecule = await owner.createMolecule({
        sourceWallet,
        remainderWallet
      })

      const query = await owner.createMoleculeMutation({
        mutationClass: MutationTransferTokens,
        molecule
      })

      query.fillMoleculeMulti({
        recipientWallets,
        amounts
      })

      return await owner.executeQuery(query)
    })
  }

  /**
   * Request authorization token (guest or profile)
   *
   * @param secret - User secret for profile auth (null for guest)
   * @param seed - Seed to generate secret (alternative to secret)
   * @param cellSlug - Cell slug for scoped access
   * @param encrypt - Whether to use encryption
   */
  async requestAuthToken({
    secret = null,
    seed = null,
    cellSlug = null,
    encrypt = false
  }: {
    secret?: string | null
    seed?: string | null
    cellSlug?: string | null
    encrypt?: boolean
  } = {}): Promise<Response | null> {
    // SDK versions 2 and below do not utilize an authorization token
    if (this.$__serverSdkVersion < 3) {
      this.log('warn', 'KnishIOClient::requestAuthToken() - Server SDK version does not require authorization...')
      return null
    }

    // Generate a secret from the seed if provided
    if (secret === null && seed) {
      secret = generateSecret(seed)
    }

    // Retrieve secret from storage provider if available
    if (secret === null && this.$__secretStorage && this.$__bundle) {
      secret = await this.$__secretStorage.retrieveSecret(this.$__bundle)
    }

    // Set cell slug if provided
    if (cellSlug) {
      this.setCellSlug(cellSlug)
    }

    // The login takes the turn of the identity it signs for
    if (secret) {
      this.adoptSecret(secret)
    }

    return this.withMoleculeLock(async owner => {
      // Profile auth with a secret, guest auth without
      const response: Response = secret
        ? await owner.requestProfileAuthToken({ secret, encrypt })
        : await owner.requestGuestAuthToken({ cellSlug: cellSlug || owner.getCellSlug(), encrypt })

      // Log success
      if (owner.$__authToken) {
        owner.log('info', `KnishIOClient::requestAuthToken() - Successfully retrieved auth token...`)
      }

      // Handle encryption if needed
      owner.switchEncryption(encrypt)

      return response
    }, { refresh: false })
  }

  /** Sets the login's secret, unless this login already runs in that identity's turn */
  private adoptSecret(secret: string): void {
    if (!this.$__owner || this.$__secret !== secret) {
      this.setSecret(secret)
    }
  }

  /**
   * Logging utility
   */
  log(level: 'info' | 'warn' | 'error', message: string): void {
    if (this.$__logging) {
      switch (level) {
        case 'info':
          console.log(`[INFO] ${message}`)
          break
        case 'warn':
          console.warn(`[WARN] ${message}`)
          break
        case 'error':
          console.error(`[ERROR] ${message}`)
          break
      }
    }
  }

  /**
   * Creates a Query instance
   */
  createQuery<T extends Query>(QueryClass: new (client: GraphQLClient, knishIOClient: KnishIOClient) => T): T {
    return new QueryClass(this.client(), this)
  }

  /**
   * Creates a Subscribe instance
   */
  createSubscribe<T>(SubscribeClass: new (client: GraphQLClient) => T): T {
    return new SubscribeClass(this.client())
  }

  /**
   * Helper to hash secret into bundle hash
   */
  hashSecret(secret: string, source: string | null = null): string {
    const bundleHash = generateBundleHash(secret, source)
    this.$__bundle = bundleHash
    return bundleHash
  }

  /**
   * Get current auth token
   */
  getAuthToken(): AuthToken | null {
    return this.$__authToken
  }

  /**
   * Cancels a pending executeQuery call made with this query object and the same variables: it
   * rejects with an AbortError and its connection is closed. A signed molecule that may already
   * have been sent rejects with UnknownOutcomeException instead.
   */
  cancelQuery(query: Query | Mutation, variables: Record<string, any> | null = null): void {
    const sent = JSON.stringify(variables || {})
    for (const call of this.$__pendingCalls) {
      if (call.query === query && JSON.stringify(call.variables || {}) === sent) {
        call.controller.abort()
      }
    }
  }

  /**
   * Cancels every pending query and write, including writes waiting for their turn, which are
   * then neither signed nor sent
   */
  cancelAllQueries(): void {
    for (const call of this.$__pendingCalls) {
      call.controller.abort()
    }
  }

  // =============================================================================
  // QUERY METHODS
  // =============================================================================

  /**
   * Query wallet balance for a specific token
   */
  async queryBalance({
    token,
    bundle = null,
    type = 'regular'
  }: {
    token: TokenSlug | string
    bundle?: BundleHash | string | null
    type?: 'regular' | 'stackable' | 'buffer'
  }): Promise<Response> {
    const query = this.createQuery(QueryBalance)
    
    return this.executeQuery(query, {
      bundleHash: bundle || this.getBundle(),
      token,
      type
    }) as Promise<Response>
  }

  /**
   * Get source wallet with sufficient balance for a transaction
   */
  async querySourceWallet({
    token,
    amount,
    type = 'regular'
  }: {
    token: TokenSlug | string
    amount: number | string
    type?: 'regular' | 'stackable' | 'buffer'
  }): Promise<Wallet> {
    const response = await this.queryBalance({
      token,
      type
    })
    
    const sourceWallet = response.payload() as Wallet | null

    // Do you have enough tokens?
    const amountNum = typeof amount === 'string' ? Number(amount) : amount
    if (sourceWallet === null || Decimal.cmp(Number(sourceWallet.balance || 0), amountNum) < 0) {
      throw new TransferBalanceException()
    }

    // Check shadow wallet
    if (!sourceWallet.position || !sourceWallet.address) {
      throw new TransferBalanceException('Source wallet cannot be a shadow wallet.')
    }

    return this.bindOwnWalletOtsVersion(sourceWallet)
  }

  /**
   * Query wallet list
   */
  async queryWallets({
    bundle = null,
    token = null,
    unspent = true
  }: {
    bundle?: BundleHash | string | null
    token?: TokenSlug | string | null
    unspent?: boolean
  } = {}): Promise<Wallet[]> {
    this.log('info', `KnishIOClient::queryWallets() - Querying wallets${bundle ? ` for ${bundle}` : ''}...`)

    const walletQuery = this.createQuery(QueryWalletList)

    const response = await this.executeQuery(walletQuery, {
      bundleHash: bundle || this.getBundle(),
      token,
      unspent
    })

    return response?.payload() || []
  }

  /**
   * Query wallet bundle metadata
   */
  async queryBundle({
    bundle = null,
    fields: _fields = null,
    raw = false
  }: {
    bundle?: BundleHash | string | string[] | null
    fields?: string[] | null
    raw?: boolean
  } = {}): Promise<any> {
    this.log('info', `KnishIOClient::queryBundle() - Querying wallet bundle metadata${bundle ? ` for ${bundle}` : ''}...`)

    // Bundle default init & to array conversion
    if (!bundle) {
      bundle = this.getBundle()
    }
    if (typeof bundle === 'string') {
      bundle = [bundle]
    }

    const query = this.createQuery(QueryWalletBundle)
    const response = await this.executeQuery(query, { bundleHashes: bundle })
    
    return raw ? response : response?.payload()
  }

  /**
   * Query next ContinuId wallet
   *
   * @param token - Restricts the lookup to wallets of this token. Without it the validator falls
   *   back to the bundle's newest wallet of ANY token when the bundle has no ContinuID pointer.
   */
  async queryContinuId({
    bundle,
    token = null
  }: {
    bundle: BundleHash | string
    token?: string | null
  }): Promise<Response> {
    const query = this.createQuery(QueryContinuId)

    return this.executeQuery(query, token ? { bundle, token } : { bundle }) as Promise<Response>
  }

  /**
   * Query metadata
   */
  async queryMeta({
    metaType,
    metaId = null,
    key = null,
    value = null,
    latest = true,
    fields: _fields = null,
    filter = null,
    queryArgs = null,
    count = null,
    countBy = null,
    throughAtom = true,
    throughMolecule = false,
    values = null,
    keys = null,
    atomValues = null,
    requestPolicy = null
  }: {
    metaType: MetaType | string
    metaId?: MetaId | string | null
    key?: string | null
    value?: string | null
    latest?: boolean | null
    fields?: string[] | null
    filter?: MetaFilter[] | null
    queryArgs?: Record<string, any> | null
    count?: number | null
    countBy?: string | null
    throughAtom?: boolean | null
    throughMolecule?: boolean | null
    values?: any[] | null
    keys?: string[] | null
    atomValues?: any[] | null
    /**
     * urql request policy for this read. Pass 'network-only' to bypass the
     * client's in-memory cache (e.g. sync engines that must see the current
     * ledger state). Default null = urql's default (cache-first).
     */
    requestPolicy?: 'cache-first' | 'cache-only' | 'network-only' | 'cache-and-network' | null
  }): Promise<Response> {
    this.log('info', `KnishIOClient::queryMeta() - Querying metaType: ${metaType}, metaId: ${metaId}...`)

    let query: Query
    let variables: Record<string, any>

    if (throughMolecule) {
      query = this.createQuery(QueryMetaTypeViaMolecule)
      variables = QueryMetaTypeViaMolecule.createVariables({
        metaType: metaType,
        metaId,
        key,
        value,
        latest,
        filter,
        queryArgs,
        countBy,
        values,
        keys,
        atomValues,
        cellSlug: this.getCellSlug()
      })
    } else if (throughAtom) {
      query = this.createQuery(QueryMetaTypeViaAtom)
      variables = QueryMetaTypeViaAtom.createVariables({
        metaType: metaType,
        metaId,
        key,
        value,
        latest,
        filter,
        queryArgs,
        countBy,
        values,
        keys,
        atomValues,
        cellSlug: this.getCellSlug()
      })
    } else {
      query = this.createQuery(QueryMetaType)
      variables = QueryMetaType.createVariables({
        metaType: metaType,
        metaId,
        key,
        value,
        latest,
        filter,
        queryArgs,
        count,
        countBy,
        cellSlug: this.getCellSlug()
      })
    }

    const context = requestPolicy ? { requestPolicy } : {}
    return this.executeQuery(query, variables, context) as Promise<Response>
  }

  /**
   * Queries meta assets and verifies cryptographic integrity of associated molecules.
   * Forces throughMolecule=true to ensure molecule data is available for verification.
   * Returns the same response as queryMeta(), with an additional `integrity` field on the payload.
   */
  async queryMetaVerified(params: {
    metaType: MetaType | string
    metaId?: MetaId | string | null
    key?: string | null
    value?: string | null
    latest?: boolean | null
    fields?: string[] | null
    filter?: MetaFilter[] | null
    queryArgs?: Record<string, any> | null
    count?: number | null
    countBy?: string | null
    values?: any[] | null
    keys?: string[] | null
    atomValues?: any[] | null
  }): Promise<Response> {
    const response = await this.queryMeta({ ...params, throughMolecule: true })
    const payload = response.payload()
    if (payload && typeof (response as any).verifyIntegrity === 'function') {
      payload.integrity = (response as any).verifyIntegrity()
    }
    return response
  }

  /**
   * Probes the connected server to check whether it supports a named root query field.
   * Result is cached per URI so the network round-trip happens at most once per URI.
   *
   * Uses GraphQL introspection which is universally supported by spec-compliant servers.
   *
   * @param fieldName - The root Query field name to check (e.g. 'embeddingStatus')
   * @returns true if the server schema includes the field, false otherwise
   */
  async hasQueryField(fieldName: string): Promise<boolean> {
    const uri = this.$__client.getUri()
    const cacheKey = `${uri}::${fieldName}`

    if (typeof this.$__capabilityCache[cacheKey] === 'boolean') {
      return this.$__capabilityCache[cacheKey]!
    }

    try {
      const result = await this.$__client.query({
        query: '{ __schema { queryType { fields { name } } } }',
        variables: {}
      })

      const data = result?.data as Record<string, any> | undefined
      const fields: Array<{ name: string }> = data?.__schema?.queryType?.fields || []
      const supported = fields.some((f: { name: string }) => f.name === fieldName)
      this.$__capabilityCache[cacheKey] = supported
      return supported
    } catch (err: any) {
      this.log('warn', `KnishIOClient::hasQueryField() - Capability probe for '${fieldName}' failed: ${err.message}`)
      this.$__capabilityCache[cacheKey] = false
      return false
    }
  }

  /**
   * Queries embedding status for one or more meta instances (DataBraid observability).
   *
   * If the connected server does not support the embeddingStatus query,
   * returns null without throwing an error (graceful degradation).
   *
   * Single mode: queryEmbeddingStatus({ metaType: 'product', metaId: 'SKU-001' })
   * Bulk mode:   queryEmbeddingStatus({ instances: [{ metaType: 'product', metaId: 'SKU-001' }, ...] })
   *
   * @returns Response with payload(), or null if the server does not support this query
   */
  async queryEmbeddingStatus({
    metaType = null,
    metaId = null,
    instances = null
  }: {
    metaType?: string | null
    metaId?: string | null
    instances?: Array<{ metaType: string; metaId: string }> | null
  }): Promise<Response | null> {
    this.log('info', `KnishIOClient::queryEmbeddingStatus() - Checking embedding status for metaType: ${metaType || '(bulk)'}...`)

    const supported = await this.hasQueryField('embeddingStatus')

    if (!supported) {
      this.log('warn', 'KnishIOClient::queryEmbeddingStatus() - Server does not support embeddingStatus query. Returning null.')
      return null
    }

    const query = this.createQuery(QueryEmbeddingStatus)
    const variables = QueryEmbeddingStatus.createVariables({ metaType, metaId, instances })

    return this.executeQuery(query, variables)
  }

  /**
   * Query cascading meta instances for batchId
   */
  async queryBatch({
    batchId
  }: {
    batchId: BatchId | string
  }): Promise<Response> {
    this.log('info', `KnishIOClient::queryBatch() - Querying cascading meta instances for batchId: ${batchId}...`)

    const query = this.createQuery(QueryBatch)

    return this.executeQuery(query, {
      batchId
    }) as Promise<Response>
  }

  /**
   * Query batch history
   */
  async queryBatchHistory({
    batchId
  }: {
    batchId: BatchId | string
  }): Promise<Response> {
    this.log('info', `KnishIOClient::queryBatchHistory() - Querying cascading meta instances for batchId: ${batchId}...`)

    const query = this.createQuery(QueryBatchHistory)

    return this.executeQuery(query, {
      batchId
    }) as Promise<Response>
  }

  /**
   * Query atoms with comprehensive filters
   */
  async queryAtom({
    molecularHashes = null,
    molecularHash = null,
    bundleHashes = null,
    bundleHash = null,
    positions = null,
    position = null,
    walletAddresses = null,
    walletAddress = null,
    isotopes = null,
    isotope = null,
    tokenSlugs = null,
    tokenSlug = null,
    cellSlugs = null,
    cellSlug = null,
    batchIds = null,
    batchId = null,
    values = null,
    value = null,
    metaTypes = null,
    metaType = null,
    metaIds = null,
    metaId = null,
    indexes = null,
    index = null,
    filter = null,
    latest = null,
    queryArgs = null
  }: {
    molecularHashes?: string[] | null
    molecularHash?: string | null
    bundleHashes?: string[] | null
    bundleHash?: string | null
    positions?: string[] | null
    position?: string | null
    walletAddresses?: string[] | null
    walletAddress?: string | null
    isotopes?: string[] | null
    isotope?: string | null
    tokenSlugs?: string[] | null
    tokenSlug?: string | null
    cellSlugs?: string[] | null
    cellSlug?: string | null
    batchIds?: string[] | null
    batchId?: string | null
    values?: any[] | null
    value?: any | null
    metaTypes?: string[] | null
    metaType?: string | null
    metaIds?: string[] | null
    metaId?: string | null
    indexes?: number[] | null
    index?: number | null
    filter?: MetaFilter[] | null
    latest?: boolean | null
    queryArgs?: Record<string, any> | null
  } = {}): Promise<Response> {
    this.log('info', 'KnishIOClient::queryAtom() - Querying atom instances')

    const query = this.createQuery(QueryAtom)

    const variables = QueryAtom.createVariables({
      molecularHashes,
      molecularHash,
      bundleHashes,
      bundleHash,
      positions,
      position,
      walletAddresses,
      walletAddress,
      isotopes,
      isotope,
      tokenSlugs,
      tokenSlug,
      cellSlugs,
      cellSlug,
      batchIds,
      batchId,
      values,
      value,
      metaTypes,
      metaType,
      metaIds,
      metaId,
      indexes,
      index,
      filter,
      latest,
      queryArgs
    })

    return this.executeQuery(query, variables) as Promise<Response>
  }

  /**
   * Query policy
   */
  async queryPolicy({
    metaType,
    metaId
  }: {
    metaType: MetaType | string
    metaId: MetaId | string
  }): Promise<Response> {
    const query = this.createQuery(QueryPolicy)

    return this.executeQuery(query, {
      metaType,
      metaId
    }) as Promise<Response>
  }

  /**
   * Query active sessions
   */
  async queryActiveSession({
    bundleHash,
    metaType,
    metaId
  }: {
    bundleHash: BundleHash | string
    metaType: MetaType | string
    metaId: MetaId | string
  }): Promise<Response> {
    const query = this.createQuery(QueryActiveSession)

    return this.executeQuery(query, {
      bundleHash,
      metaType,
      metaId
    }) as Promise<Response>
  }

  /**
   * Query token information
   */
  async queryToken({
    token
  }: {
    token: TokenSlug | string
  }): Promise<Response> {
    const query = this.createQuery(QueryToken)

    return this.executeQuery(query, {
      slug: token
    }) as Promise<Response>
  }

  // =============================================================================
  // SUBSCRIPTION METHODS
  // =============================================================================

  /**
   * Subscribe to molecule creation events
   */
  async subscribeCreateMolecule({
    bundle,
    closure
  }: {
    bundle: BundleHash | string | null
    closure: (result: any) => void
  }): Promise<SubscriptionHandle> {
    const subscribe = this.createSubscribe(CreateMoleculeSubscribe)

    return await subscribe.execute({
      variables: {
        bundle: bundle || this.getBundle()
      },
      closure
    })
  }

  /**
   * Subscribe to wallet status updates
   */
  async subscribeWalletStatus({
    bundle,
    token,
    closure
  }: {
    bundle: BundleHash | string | null
    token: TokenSlug | string
    closure: (result: any) => void
  }): Promise<SubscriptionHandle> {
    if (!token) {
      throw new CodeException(`${this.constructor.name}::subscribeWalletStatus() - Token parameter is required!`)
    }

    const subscribe = this.createSubscribe(WalletStatusSubscribe)

    return await subscribe.execute({
      variables: {
        bundle: bundle || this.getBundle(),
        token
      },
      closure
    })
  }

  /**
   * Subscribe to active wallet updates
   */
  async subscribeActiveWallet({
    bundle,
    closure
  }: {
    bundle: BundleHash | string | null
    closure: (result: any) => void
  }): Promise<SubscriptionHandle> {
    const subscribe = this.createSubscribe(ActiveWalletSubscribe)

    return await subscribe.execute({
      variables: {
        bundle: bundle || this.getBundle()
      },
      closure
    })
  }

  /**
   * Subscribe to active session updates
   */
  async subscribeActiveSession({
    metaType,
    metaId,
    closure
  }: {
    metaType: MetaType | string
    metaId: MetaId | string
    closure: (result: any) => void
  }): Promise<SubscriptionHandle> {
    const subscribe = this.createSubscribe(ActiveSessionSubscribe)

    return await subscribe.execute({
      variables: {
        metaType,
        metaId
      },
      closure
    })
  }

  /**
   * Unsubscribe from a specific subscription
   */
  unsubscribe(operationName: string): void {
    if ('unsubscribe' in this.$__client) {
      (this.$__client as any).unsubscribe(operationName)
    }
  }

  /**
   * Unsubscribe from all subscriptions
   */
  unsubscribeAll(): void {
    if ('unsubscribeAll' in this.$__client) {
      (this.$__client as any).unsubscribeAll()
    }
  }

  // =============================================================================
  // MUTATION METHODS - TOKEN OPERATIONS
  // =============================================================================

  /**
   * Create a new token
   *
   * @param units - initial stackable / non-fungible units: a bare id (sent as [id, id, {}]), an
   *   [id, name?, metas?] triple, or a TokenUnit; the unit count is the supply
   */
  async createToken({
    token,
    amount = null,
    meta = null,
    batchId = null,
    units = null
  }: {
    token: TokenSlug | string
    amount?: number | string | null
    meta?: Record<string, any> | null
    batchId?: BatchId | string | null
    units?: Array<string | [string, string?, Record<string, any>?] | TokenUnit> | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::createToken() - Creating token ${token}...`)

      const tokenMeta: Record<string, any> = meta || {}
      const fungibility = tokenMeta.fungibility
      let resolvedAmount: number | string = amount ?? 0

      // For a stackable token, ensure a batch ID is present (mirror JS createToken)
      if (fungibility === 'stackable') {
        tokenMeta.batchId = batchId || generateBatchId({})
      }

      // Token-unit initialization for stackable / nonfungible tokens: the unit IDs ARE the supply.
      // Meta values are sent as strings (the validator's MetaItemInput.value is a GraphQL String).
      if (
        (fungibility === 'stackable' || fungibility === 'nonfungible' || fungibility === 'non-fungible') &&
        units && units.length > 0
      ) {
        if (Number(tokenMeta.decimals ?? 0) > 0) {
          throw new StackableUnitDecimalsException()
        }
        if (Number(amount ?? 0) > 0) {
          throw new StackableUnitAmountException()
        }
        resolvedAmount = units.length
        tokenMeta.splittable = '1'
        tokenMeta.decimals = '0'
        // Compact [id, name, metas] triples, the form every other unit operation sends
        tokenMeta.tokenUnits = JSON.stringify(units.map(unit => {
          if (typeof unit === 'string') {
            return new TokenUnit(unit, unit, {}).toData()
          }
          if (Array.isArray(unit)) {
            return new TokenUnit(unit[0], unit[1] ?? unit[0], unit[2] || {}).toData()
          }
          return unit.toData()
        }))
      }

      // Create the molecule mutation
      const mutation = await owner.createMoleculeMutation({ mutationClass: MutationCreateToken })

      // Create recipient wallet for new tokens
      const recipientWallet = new Wallet({
        secret: owner.getSecret(),
        bundle: owner.getBundle(),
        token,
        batchId: batchId as any,
        mlKemParameterSet: owner.getMlKemParameterSet(),
        otsVersion: owner.getOtsVersion()
      })

      // Initialize the create token mutation
      await mutation.fillMolecule({
        recipientWallet,
        amount: resolvedAmount,
        meta: tokenMeta
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Token creation failed')
      }

      return response
    })
  }

  /**
   * Requests tokens for a recipient, or for this client's own bundle when `to` is omitted
   * (KnishIOClient.js requestTokens)
   *
   * @param token - token slug
   * @param to - recipient: a bundle hash, a secret (a new wallet of the token is derived from it)
   *   or a Wallet; omitted = this client's bundle
   * @param amount - amount to request; with `units` it must be omitted (the unit count is used)
   * @param units - stackable unit ids to request
   * @param meta - additional metadata
   * @param batchId - batch id; generated for a stackable token when null, refused for any other
   * @throws BatchIdException when a batch id is given for a non-stackable token
   * @throws StackableUnitAmountException when both units and a positive amount are given
   */
  async requestTokens({
    token,
    to = null,
    amount = null,
    units = [],
    meta = null,
    batchId = null
  }: {
    token: TokenSlug | string
    to?: WalletAddress | BundleHash | Wallet | string | null
    amount?: number | string | null
    units?: string[] | null
    meta?: Record<string, any> | null
    batchId?: BatchId | string | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::requestTokens() - Requesting ${amount || 'units'} of ${token}...`)

      let metaType: string | undefined
      let metaId: string | undefined
      const requestMeta: Record<string, any> = meta || {}
      const unitIds = units ?? []

      // Get the token to learn whether it is stackable (batch id handling)
      const tokenResponse = await owner.executeQuery(owner.createQuery(QueryToken), { slug: token })
      const tokenData = tokenResponse?.data() as Array<{ fungibility?: string }> | null | undefined
      const isStackable = Array.isArray(tokenData) && tokenData[0]?.fungibility === 'stackable'

      // NON-stackable tokens & batch ID is NOT NULL - error
      if (!isStackable && batchId !== null) {
        throw new BatchIdException('Expected Batch ID = null for non-stackable tokens.')
      }
      // Stackable tokens & batch ID is NULL - generate new one
      if (isStackable && batchId === null) {
        batchId = generateBatchId({})
      }

      // Calculate amount & set meta key
      if (unitIds.length > 0) {
        // Can't move stackable units AND provide amount
        if (amount !== null && Number(amount) > 0) {
          throw new StackableUnitAmountException()
        }

        // Calculating amount based on Unit IDs
        amount = unitIds.length
        requestMeta.tokenUnits = JSON.stringify(unitIds)
      }

      // Are we specifying a specific recipient?
      if (to) {
        let recipient: Wallet | string = to
        if (typeof recipient === 'string') {
          if (Wallet.isBundleHash(recipient)) {
            metaType = 'walletBundle'
            metaId = recipient
          } else {
            recipient = Wallet.create({
              secret: recipient,
              token,
              mlKemParameterSet: owner.getMlKemParameterSet(),
              otsVersion: owner.getOtsVersion()
            })
          }
        }

        // A Wallet recipient: help the node triangulate the transfer with position and bundle hash
        if (recipient instanceof Wallet) {
          metaType = 'wallet'
          requestMeta.position = recipient.position
          requestMeta.bundle = recipient.bundle
          metaId = recipient.address ?? undefined
        }
      } else {
        // No recipient, so request tokens for ourselves
        metaType = 'walletBundle'
        metaId = owner.getBundle()
      }

      const mutation = await owner.createMoleculeMutation({ mutationClass: MutationRequestTokens })

      mutation.fillMolecule({
        token,
        amount: amount as number | string,
        metaType: metaType as string,
        metaId: metaId as string,
        meta: requestMeta,
        batchId
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Token request failed')
      }

      return response
    })
  }

  /**
   * Builds and submits a molecule that destroys the given amount or units of a token
   * (KnishIOClient.js burnTokens)
   *
   * @param token - token slug
   * @param amount - amount to burn; with `units` it must be omitted (the unit count is used)
   * @param units - stackable unit ids to burn
   * @param sourceWallet - wallet to burn from; queried when not given
   */
  async burnTokens({
    token,
    amount = null,
    units = [],
    sourceWallet = null
  }: {
    token: TokenSlug | string
    amount?: number | string | null
    units?: string[] | null
    sourceWallet?: Wallet | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::burnTokens() - Burning ${amount || 'units'} of ${token}...`)

      const unitIds = units ?? []

      // Get a source wallet
      if (!sourceWallet) {
        sourceWallet = await owner.querySourceWallet({
          token,
          amount: amount || 0
        })
      }

      // Remainder wallet (same token, for V-isotope conservation)
      const remainderWallet = sourceWallet.createRemainder(owner.getSecret(), owner.getOtsVersion())

      // Calculate amount & split the units
      if (unitIds.length > 0) {
        // Can't burn stackable units AND provide amount
        if (amount !== null && Number(amount) > 0) {
          throw new StackableUnitAmountException()
        }

        // Calculating amount based on Unit IDs
        amount = unitIds.length

        sourceWallet.splitUnits(unitIds, remainderWallet)
      }

      const molecule = await owner.createMolecule({
        sourceWallet,
        remainderWallet
      })
      molecule.burnToken({ amount: Number(amount ?? 0) })
      molecule.signChecked({ bundle: owner.getBundle(), senderWallet: sourceWallet })

      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationProposeMolecule,
        molecule
      })

      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Token burn failed')
      }

      return response
    })
  }

  /**
   * Replenish the supply of a token this identity created (supply `infinite` or `replenishable`).
   *
   * Builds the contract 9.1 molecule — a C atom (meta action = add) signed by the USER wallet,
   * then the ContinuID atom — crediting the identity's existing wallet for the token, or a new
   * one when it holds none.
   *
   * @param token - token slug
   * @param amount - fungible amount (must be positive)
   * @param units - new stackable / non-fungible units as [id, name, metas?]
   * @param sourceWallet - the token wallet to credit; defaults to the queried Balance wallet
   */
  async replenishToken({
    token,
    amount = null,
    units = null,
    sourceWallet = null
  }: {
    token: TokenSlug | string
    amount?: number | string | null
    units?: Array<[string, string, Record<string, any>?]> | null
    sourceWallet?: Wallet | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::replenishToken() - Replenishing ${amount || 'units'} of ${token}...`)

      let creditedWallet = sourceWallet ?? (await owner.queryBalance({ token }))?.payload() as Wallet | null
      if (!sourceWallet && creditedWallet && !creditedWallet.isShadow()) {
        owner.bindOwnWalletOtsVersion(creditedWallet)
      }
      if (!creditedWallet || creditedWallet.isShadow()) {
        creditedWallet = Wallet.create({
          secret: owner.getSecret(),
          token,
          mlKemParameterSet: owner.getMlKemParameterSet(),
          otsVersion: owner.getOtsVersion()
        })
      }

      const molecule = await owner.createMolecule({})
      molecule.replenishToken({
        creditedWallet,
        amount: amount === null ? null : Number(amount),
        units: units ?? []
      })
      molecule.signChecked({ bundle: owner.getBundle() })

      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationReplenishToken,
        molecule
      })

      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Token replenishment failed')
      }

      return response
    })
  }

  /**
   * Fuse two or more units of a stackable token into one new unit (contract 9.2).
   *
   * @param bundleHash - bundle receiving the new unit (own bundle or another identity's)
   * @param tokenSlug - stackable token slug
   * @param newTokenUnit - the new unit; a string is used as its id and name
   * @param fusedTokenUnitIds - ids of the source wallet's units to fuse (at least two)
   * @param sourceWallet - wallet holding the units; defaults to the queried Balance wallet
   */
  async fuseToken({
    bundleHash,
    tokenSlug,
    newTokenUnit,
    fusedTokenUnitIds,
    sourceWallet = null
  }: {
    bundleHash: BundleHash | string
    tokenSlug: TokenSlug | string
    newTokenUnit: TokenUnit | string
    fusedTokenUnitIds: string[]
    sourceWallet?: Wallet | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::fuseToken() - Fusing token units for ${tokenSlug}...`)

      if (!sourceWallet) {
        sourceWallet = (await owner.queryBalance({ token: tokenSlug }))?.payload() as Wallet | null
        if (sourceWallet && !sourceWallet.isShadow()) {
          owner.bindOwnWalletOtsVersion(sourceWallet)
        }
      }
      if (!sourceWallet || sourceWallet.isShadow()) {
        throw new TransferBalanceException('Source wallet is missing or invalid.')
      }

      const recipientWallet = bundleHash === owner.getBundle()
        ? Wallet.create({ secret: owner.getSecret(), token: tokenSlug, mlKemParameterSet: owner.getMlKemParameterSet(), otsVersion: owner.getOtsVersion() })
        : Wallet.create({ bundle: bundleHash, token: tokenSlug, mlKemParameterSet: owner.getMlKemParameterSet() })
      recipientWallet.initBatchId({ sourceWallet })

      const molecule = await owner.createMolecule({
        sourceWallet,
        remainderWallet: sourceWallet.createRemainder(owner.getSecret(), owner.getOtsVersion())
      })
      molecule.fuseToken({ fusedTokenUnitIds, newTokenUnit, recipientWallet })
      molecule.signChecked({ bundle: owner.getBundle(), senderWallet: sourceWallet })

      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationProposeMolecule,
        molecule
      })

      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Token fusion failed')
      }

      return response
    })
  }

  // =============================================================================
  // MUTATION METHODS - WALLET OPERATIONS
  // =============================================================================

  /**
   * Create a new wallet for a token
   */
  async createWallet({
    token
  }: {
    token: TokenSlug | string
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::createWallet() - Creating wallet for token ${token}...`)

      // Create the molecule mutation
      const mutation = await owner.createMoleculeMutation({ mutationClass: MutationCreateWallet })

      // Create new wallet for this token
      const newWallet = new Wallet({
        secret: owner.getSecret(),
        bundle: owner.getBundle(),
        token,
        mlKemParameterSet: owner.getMlKemParameterSet(),
        otsVersion: owner.getOtsVersion()
      })

      // Initialize the create wallet mutation
      await mutation.fillMolecule(newWallet)

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Wallet creation failed')
      }

      return response
    })
  }

  /**
   * Claim a single shadow wallet
   */
  async claimShadowWallet({
    token,
    batchId = null,
    molecule: _molecule = null
  }: {
    token: TokenSlug | string
    batchId?: BatchId | string | null
    molecule?: Molecule | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::claimShadowWallet() - Claiming shadow wallet for token ${token}...`)

      // Only shadow wallets are claimable: queryWallets also lists the identity's regular wallets
      const shadowWallets = (await owner.queryWallets({ token })).filter(wallet => wallet.isShadow())

      if (shadowWallets.length === 0) {
        throw new WalletShadowException('No shadow wallets found')
      }

      // Find the shadow wallet with matching batchId
      const shadowWallet = batchId
        ? shadowWallets.find(w => w.batchId === batchId)
        : shadowWallets[0]

      if (!shadowWallet) {
        throw new WalletShadowException('Shadow wallet not found')
      }

      // Create the molecule mutation
      const mutation = await owner.createMoleculeMutation({ mutationClass: MutationClaimShadowWallet })

      // Initialize the claim shadow wallet mutation
      await mutation.fillMolecule({
        token: token as TokenSlug,
        batchId: shadowWallet.batchId,
        otsVersion: owner.getOtsVersion()
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Shadow wallet claim failed')
      }

      return response
    })
  }

  /**
   * Claim all shadow wallets for a token
   */
  async claimShadowWallets({
    token
  }: {
    token: TokenSlug | string
  }): Promise<Response[]> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::claimShadowWallets() - Claiming all shadow wallets for token ${token}...`)

      // Get all shadow wallets
      const shadowWallets = await owner.queryWallets({ token })
    
      if (!shadowWallets || !Array.isArray(shadowWallets)) {
        throw new WalletShadowException()
      }

      // Verify they are all shadow wallets
      shadowWallets.forEach(shadowWallet => {
        if (!shadowWallet.isShadow()) {
          throw new WalletShadowException('Found non-shadow wallet in list')
        }
      })

      // Claim each shadow wallet
      const responses: Response[] = []
      for (const shadowWallet of shadowWallets) {
        const response = await owner.claimShadowWallet({
          token,
          batchId: shadowWallet.batchId
        })
        responses.push(response)
      }

      return responses
    })
  }

  // =============================================================================
  // MUTATION METHODS - METADATA OPERATIONS
  // =============================================================================

  /**
   * Create metadata entry
   */
  async createMeta({
    metaType,
    metaId,
    meta = null,
    policy = null
  }: {
    metaType: MetaType | string
    metaId: MetaId | string
    meta?: Record<string, any> | null
    policy?: any | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::createMeta() - Creating metadata for ${metaType}:${metaId}...`)

      // Create the molecule mutation — let createMolecule() handle sourceWallet via
      // carry-forward (remainder wallet from prior mutation) or server fallback
      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationCreateMeta,
        molecule: await owner.createMolecule({
          secret: owner.getSecret()
        })
      })

      // Initialize the create meta mutation
      await mutation.fillMolecule({
        metaType,
        metaId,
        meta: meta || {},
        policy
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Metadata creation failed')
      }

      return response
    })
  }

  /**
   * Create a new rule
   */
  async createRule({
    metaType,
    metaId,
    rule,
    policy = null
  }: {
    metaType: MetaType | string
    metaId: MetaId | string
    rule: any
    policy?: any | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::createRule() - Creating rule for ${metaType}:${metaId}...`)

      // Create the molecule mutation — let createMolecule() handle sourceWallet via
      // carry-forward (remainder wallet from prior mutation) or server fallback
      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationCreateRule,
        molecule: await owner.createMolecule({
          secret: owner.getSecret()
        })
      })

      // Initialize the create rule mutation
      await mutation.fillMolecule({
        metaType: metaType as MetaType,
        metaId: metaId as MetaId,
        rule,
        policy
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Rule creation failed')
      }

      return response
    })
  }

  /**
   * Create a policy
   */
  async createPolicy({
    metaType,
    metaId,
    policy = {}
  }: {
    metaType: MetaType | string
    metaId: MetaId | string
    policy?: any | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::createPolicy() - Creating policy for ${metaType}:${metaId}...`)

      const molecule = await owner.createMolecule({})
      molecule.addPolicyAtom({
        metaType,
        metaId,
        meta: {},
        policy: policy || {}
      })
      molecule.addContinuIdAtom()
      molecule.signChecked({ bundle: owner.getBundle() })

      const query = await owner.createMoleculeMutation({
        mutationClass: MutationProposeMolecule,
        molecule
      })
      const response = await owner.executeQuery(query)

      if (!response) {
        throw new CodeException('Policy creation failed')
      }

      return response
    })
  }

  /**
   * Create an identifier
   */
  async createIdentifier({
    type,
    contact,
    code
  }: {
    type: string
    contact: string
    code: string
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::createIdentifier() - Creating identifier of type ${type}...`)

      // Create the molecule mutation
      const mutation = await owner.createMoleculeMutation({ mutationClass: MutationCreateIdentifier })

      // Initialize the create identifier mutation
      await mutation.fillMolecule({
        type,
        contact,
        code
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Identifier creation failed')
      }

      return response
    })
  }

  /**
   * Link an identifier
   */
  async linkIdentifier({
    type,
    contact
  }: {
    type: string
    contact: string
  }): Promise<Response> {
    this.log('info', `KnishIOClient::linkIdentifier() - Linking identifier of type ${type}...`)

    // Create the mutation (extends Mutation directly, not MutationProposeMolecule)
    const mutation = this.createQuery(MutationLinkIdentifier)

    // Execute with variables
    const response = await this.executeQuery(mutation, {
      bundle: this.getBundle(),
      type,
      content: contact
    })

    if (!response) {
      throw new CodeException('Identifier linking failed')
    }

    return response
  }

  // =============================================================================
  // MUTATION METHODS - SESSION & BUFFER OPERATIONS
  // =============================================================================

  /**
   * Declare an active session
   */
  async activeSession({
    bundle,
    metaType,
    metaId,
    ipAddress,
    browser,
    osCpu,
    resolution,
    timeZone,
    json = null
  }: {
    bundle: BundleHash | string
    metaType: MetaType | string
    metaId: MetaId | string
    ipAddress: string
    browser: string
    osCpu: string
    resolution: string
    timeZone: string
    json?: any | null
  }): Promise<Response> {
    this.log('info', `KnishIOClient::activeSession() - Declaring active session for ${metaType}:${metaId}...`)

    // Create the mutation (extends Mutation directly, not MutationProposeMolecule)
    const mutation = this.createQuery(MutationActiveSession)

    // Execute with variables (bundleHash matches GraphQL variable name)
    const response = await this.executeQuery(mutation, {
      bundleHash: bundle || this.getBundle(),
      metaType,
      metaId,
      ipAddress,
      browser,
      osCpu,
      resolution,
      timeZone,
      json: JSON.stringify(json ?? {})
    })

    if (!response) {
      throw new CodeException('Active session declaration failed')
    }

    return response
  }

  /**
   * Deposit buffer tokens
   */
  async depositBufferToken({
    tokenSlug,
    amount,
    tradeRates,
    sourceWallet = null
  }: {
    tokenSlug: TokenSlug | string
    amount: number | string
    tradeRates: Record<string, number>
    sourceWallet?: Wallet | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::depositBufferToken() - Depositing ${amount} of ${tokenSlug} to buffer...`)

      // Get source wallet if not provided
      if (!sourceWallet) {
        sourceWallet = await owner.querySourceWallet({
          token: tokenSlug,
          amount
        })
      }

      // Create remainder wallet from source (must be same token)
      const remainderWallet = sourceWallet.createRemainder(owner.getSecret(), owner.getOtsVersion())

      // Build the molecule with the token-specific source and remainder wallets
      const molecule = await owner.createMolecule({
        sourceWallet,
        remainderWallet
      })

      // Create the molecule mutation
      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationDepositBufferToken,
        molecule
      })

      // Initialize the deposit buffer token mutation
      await mutation.fillMolecule({
        amount: typeof amount === 'string' ? Number(amount) : amount,
        tradeRates
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Buffer token deposit failed')
      }

      return response
    })
  }

  /**
   * Withdraw buffer tokens to this identity's own bundle (contract 9.6)
   *
   * Signs from the buffer wallet itself (Balance type `buffer`) and sends the change to a fresh
   * position of it, never back to the consumed signing position.
   *
   * @param sourceWallet - the buffer wallet to debit; defaults to the queried buffer Balance wallet
   */
  async withdrawBufferToken({
    tokenSlug,
    amount,
    sourceWallet = null
  }: {
    tokenSlug: TokenSlug | string
    amount: number | string
    sourceWallet?: Wallet | null
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::withdrawBufferToken() - Withdrawing ${amount} of ${tokenSlug} from buffer...`)

      const amountNum = Number(amount)

      if (!sourceWallet) {
        sourceWallet = await owner.querySourceWallet({
          token: tokenSlug,
          amount: amountNum,
          type: 'buffer'
        })
      } else if (Decimal.cmp(Number(sourceWallet.balance), amountNum) < 0) {
        throw new TransferBalanceException()
      }

      const molecule = await owner.createMolecule({
        sourceWallet,
        remainderWallet: sourceWallet.createRemainder(owner.getSecret(), owner.getOtsVersion())
      })

      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationWithdrawBufferToken,
        molecule
      })

      await mutation.fillMolecule({ recipients: { [owner.getBundle()]: amountNum } })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Buffer token withdrawal failed')
      }

      return response
    })
  }

  // =============================================================================
  // AUTHENTICATION METHODS
  // =============================================================================

  /**
   * Requests a guest authorization token (KnishIOClient.js requestGuestAuthToken): an AUTH wallet
   * derived from this device's fingerprint sends its ML-KEM public key, and the token the ledger
   * issues is bound to that wallet.
   *
   * @param cellSlug - cell to authorize for; defaults to this client's cell slug
   * @param encrypt - whether the session uses the encrypted (CipherHash) transport
   * @throws AuthorizationRejectedException when the ledger issues no token
   */
  async requestGuestAuthToken({
    cellSlug = null,
    encrypt = false
  }: {
    cellSlug?: CellSlug | string | null
    encrypt?: boolean
  } = {}): Promise<ResponseRequestAuthorizationGuest> {
    this.log('info', 'KnishIOClient::requestGuestAuthToken() - Requesting guest auth token...')

    const slug = cellSlug || this.getCellSlug()
    this.setCellSlug(slug)

    return this.withMoleculeLock(async owner => {
      // The wallet the session's encryption is bound to
      const wallet = new Wallet({
        secret: generateSecret(await owner.getFingerprint()),
        token: 'AUTH',
        mlKemParameterSet: owner.getMlKemParameterSet(),
        otsVersion: owner.getOtsVersion()
      })

      const mutation = owner.createQuery(MutationRequestAuthorizationGuest)
      const response = await owner.executeQuery(mutation, {
        cellSlug: slug,
        pubkey: wallet.pubkey,
        encrypt
      })

      if (!(response instanceof ResponseRequestAuthorizationGuest)) {
        throw new CodeException('Guest auth token request failed')
      }
      if (!response.success()) {
        throw new AuthorizationRejectedException(`KnishIOClient::requestGuestAuthToken() - Authorization attempt rejected by ledger. Reason: ${response.reason()}`)
      }

      // Create & set an auth token from the response data
      const authToken = AuthToken.create({
        token: response.token(),
        expiresAt: response.expiresAt(),
        pubkey: response.pubKey(),
        // The mutation does not select `encrypt`; without it in the reply, the requested mode applies
        encrypt: String(response.encrypt() ?? encrypt) === 'true'
      }, wallet)
      owner.setAuthToken(authToken)

      // Handle encryption if needed
      if (encrypt) {
        owner.switchEncryption(true)
      }

      return response
    }, { refresh: false })
  }

  /**
   * Request profile authentication token
   *
   * A returning user (the bundle has a USER ContinuID pointer) signs from the USER wallet
   * registered at that pointer, so validator 0.5.0+ marks the token proven and the identity keeps
   * read/subscription access to permissioned and private cells. A first login (no pointer) signs from
   * a fresh AUTH wallet. A rejected pointer-signed login falls back to the AUTH login exactly once,
   * so one call sends at most two authorization molecules (testnet allows 3 auths/min/IP). A login
   * whose outcome is unknown is never followed by another: resolve it first (`resolveOutcome`).
   *
   * @throws WalletCredentialException when the pointer's wallet is not derived from this secret at
   *   either OTS version. Nothing is signed: a session from an AUTH wallet could not write anyway.
   * @throws InvalidResponseException when the pointer cannot be read
   */
  async requestProfileAuthToken({
    secret,
    encrypt = false
  }: {
    secret: string
    encrypt?: boolean
  }): Promise<ResponseRequestAuthorization> {
    this.log('info', 'KnishIOClient::requestProfileAuthToken() - Requesting profile auth token...')

    this.adoptSecret(secret)

    return this.withMoleculeLock(async owner => {
      const pointer = await owner.queryHead()

      let pointerWallet: Wallet | null = null
      if (pointer) {
        // At the OTS version its ledger address was derived at; throws when this secret derives neither
        owner.bindOwnWalletOtsVersion(pointer)
        pointerWallet = new Wallet({
          secret,
          token: 'USER',
          position: pointer.position,
          mlKemParameterSet: owner.getMlKemParameterSet(),
          otsVersion: pointer.otsVersion
        })
      }

      let rejection: ResponseRequestAuthorization | null = null
      if (pointerWallet) {
        const response = await owner.proposeProfileAuthorization(pointerWallet, encrypt)
        if (response.success()) {
          owner.log('info', 'KnishIOClient::requestProfileAuthToken() - Auth token signed from the ContinuID pointer (proven)')
          return owner.acceptProfileAuthorization(response, pointerWallet, encrypt)
        }
        owner.log('warn', `KnishIOClient::requestProfileAuthToken() - Pointer-signed authorization rejected (${response.reason()}); falling back once to an AUTH-wallet login`)
        rejection = response
      }

      // Generate a signing wallet with AUTH token (matching JavaScript SDK)
      const wallet = new Wallet({
        secret,
        token: 'AUTH',
        mlKemParameterSet: owner.getMlKemParameterSet(),
        otsVersion: owner.getOtsVersion()
      })
      const response = await owner.proposeProfileAuthorization(wallet, encrypt)
      // The ContinuID wallet's login is the one that blocks later signatures
      owner.assertAuthorized(response, rejection?.recovery)

      owner.log('info', `KnishIOClient::requestProfileAuthToken() - Auth token signed from a fresh AUTH wallet (${pointerWallet ? 'fallback after the pointer-signed login was rejected' : 'no ContinuID pointer'})`)
      return owner.acceptProfileAuthorization(response, wallet, encrypt)
    }, { refresh: false })
  }

  /**
   * Signs and proposes a profile authorization molecule from the given source wallet.
   */
  private async proposeProfileAuthorization(wallet: Wallet, encrypt: boolean): Promise<ResponseRequestAuthorization> {
    const molecule = await this.createMolecule({
      secret: this.getSecret(),
      sourceWallet: wallet
    })

    // Create the mutation with this specific molecule
    const mutation = await this.createMoleculeMutation({
      mutationClass: MutationRequestAuthorization,
      molecule
    })

    // Initialize the profile auth mutation.
    // PQ-transport Phase E: convey the source wallet's ML-KEM public key as a SIGNED
    // walletPubkey U-atom meta, so the validator can encrypt CipherHash responses back to THIS
    // wallet (the one that decrypts them). Signed → MITM can't swap the target. Conveyed
    // unconditionally (parity with JS/Kotlin/PHP), so even a plaintext auth primes enc_pubkey.
    const authMeta: Record<string, string> = { encrypt: encrypt ? 'true' : 'false' }
    if (wallet.pubkey) {
      authMeta.walletPubkey = wallet.pubkey
    }
    mutation.fillMolecule({
      meta: authMeta
    })

    // Execute the mutation
    const response = await this.executeQuery(mutation) as ResponseRequestAuthorization

    if (!response) {
      throw new CodeException('Profile auth token request failed')
    }

    return response
  }

  private assertAuthorized(response: ResponseRequestAuthorization, recovery = response.recovery): void {
    if (!response.success()) {
      const error = new AuthorizationRejectedException(
        `KnishIOClient::requestProfileAuthToken() - Authorization attempt rejected by ledger. Reason: ${response.reason()}`
      )
      if (recovery) {
        attachRecovery(error, recovery)
      }
      throw error
    }
  }

  /** Signs in from the given wallet and returns the token without making it this client's session */
  private async signInWith(wallet: Wallet, encrypt: boolean): Promise<AuthToken> {
    const response = await this.proposeProfileAuthorization(wallet, encrypt)
    this.assertAuthorized(response)
    const authToken = this.authTokenOf(response, wallet)
    this.assertValidatorKeyPinned(authToken.getPubkey())
    this.lastMoleculeQuery = null
    return authToken
  }

  /** Binds the accepted authorization's token to the wallet that signed it */
  private authTokenOf(response: ResponseRequestAuthorization, wallet: Wallet): AuthToken {
    return AuthToken.create({
      token: response.token(),
      expiresAt: response.expiresAt(),
      encrypt: String(response.encrypt()) === 'true',
      pubkey: response.pubKey()
    }, wallet)
  }

  /** Makes the accepted authorization this client's session */
  private acceptProfileAuthorization(
    response: ResponseRequestAuthorization,
    wallet: Wallet,
    encrypt: boolean
  ): ResponseRequestAuthorization {
    this.setAuthToken(this.authTokenOf(response, wallet))
    this.lastMoleculeQuery = null

    // Handle encryption if needed
    if (encrypt) {
      this.switchEncryption(true)
    }

    return response
  }

  // =============================================================================
  // MUTATION METHODS - PEERING & APPEND REQUEST
  // =============================================================================

  /**
   * Register a peer node via P-isotope
   * Matches JavaScript SDK registerPeer implementation exactly
   */
  async registerPeer({ host }: { host: string }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::registerPeer() - Registering peer at ${host}...`)

      // Create the molecule mutation — let createMolecule() handle sourceWallet via
      // carry-forward (remainder wallet from prior mutation) or server fallback
      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationPeering,
        molecule: await owner.createMolecule({
          secret: owner.getSecret()
        })
      })

      // Fill the molecule with peering data
      mutation.fillMolecule({ host })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Peer registration failed')
      }

      return response
    })
  }

  /**
   * Submit an append request via A-isotope
   * Matches JavaScript SDK appendRequest implementation exactly
   */
  async appendRequest({
    metaType,
    metaId,
    action,
    meta = {}
  }: {
    metaType: string
    metaId: string
    action: string
    meta?: Record<string, any>
  }): Promise<Response> {
    return this.withMoleculeLock(async owner => {
      owner.log('info', `KnishIOClient::appendRequest() - Submitting append request for ${metaType}:${metaId}...`)

      // Create the molecule mutation — let createMolecule() handle sourceWallet via
      // carry-forward (remainder wallet from prior mutation) or server fallback
      const mutation = await owner.createMoleculeMutation({
        mutationClass: MutationAppendRequest,
        molecule: await owner.createMolecule({
          secret: owner.getSecret()
        })
      })

      // Fill the molecule with append request data
      mutation.fillMolecule({
        metaType,
        metaId,
        action,
        meta
      })

      // Execute the mutation
      const response = await owner.executeQuery(mutation)

      if (!response) {
        throw new CodeException('Append request failed')
      }

      return response
    })
  }

  // =============================================================================
  // LEGACY/DEPRECATED METHODS
  // =============================================================================

  /**
   * @deprecated Use getCellSlug() instead
   */
  cellSlug(): string | null {
    return this.getCellSlug()
  }

  /**
   * @deprecated Use getUri() instead
   */
  uri(): string[] {
    return this.getUri()
  }
}