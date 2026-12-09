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

import {
  createClient,
  Client,
  subscriptionExchange,
  cacheExchange,
  fetchExchange
} from '@urql/core'
import { createClient as createWSClient } from 'graphql-ws'
import { pipe, subscribe } from 'wonka'
import { CodeException } from '@/exception'
import type {
  GraphQLClient as IGraphQLClient,
  GraphQLRequest,
  GraphQLResponse
} from '@/types'
import type Wallet from '@/core/Wallet'

const CIPHER_HASH_QUERY = 'query ( $Hash: String! ) { CipherHash ( Hash: $Hash ) { hash } }'

/**
 * Light parse of a GraphQL request body's operation type + root field name, for the CipherHash
 * bypass decision (no full GraphQL parse needed). Operation type = the first query/mutation/
 * subscription keyword (default 'query' for an anonymous `{ ... }`); root field = the first
 * identifier inside the top-level selection set.
 */
function parseOperation(query: string): { type: string; name: string } {
  const typeMatch = (query || '').match(/\b(query|mutation|subscription)\b/i)
  const type = typeMatch?.[1]?.toLowerCase() ?? 'query'
  const braceIdx = (query || '').indexOf('{')
  const nameMatch = braceIdx >= 0 ? query.slice(braceIdx + 1).match(/[A-Za-z_][A-Za-z0-9_]*/) : null
  return { type, name: nameMatch?.[0] ?? '' }
}

/**
 * GraphQL client wrapper for KnishIO SDK
 * Provides a unified interface for GraphQL operations
 */
export default class GraphQLClient implements IGraphQLClient {
  private $__client: Client
  private $__authToken: string = ''
  private $__pubkey: string | null = null
  private $__wallet: Wallet | null = null
  private serverUri: string
  private socketUri: string | null = null
  private cipherLink: boolean
  private allowPlaintextSubscriptions: boolean
  private $__subscriptionManager: Map<string, { unsubscribe: () => void }> = new Map()

  constructor({
    serverUri,
    socket = null,
    encrypt = false,
    allowPlaintextSubscriptions = false
  }: {
    serverUri: string
    socket?: { socketUri: string | null; appKey?: string } | null
    encrypt?: boolean
    allowPlaintextSubscriptions?: boolean
  }) {
    this.serverUri = serverUri
    this.socketUri = socket?.socketUri || null
    this.cipherLink = !!encrypt
    this.allowPlaintextSubscriptions = !!allowPlaintextSubscriptions
    this.$__client = this.createUrqlClient({ serverUri, socket, encrypt })
  }

  private createUrqlClient({
    serverUri,
    socket
  }: {
    serverUri: string
    socket?: { socketUri: string | null } | null
    encrypt?: boolean
  }): Client {
    const exchanges = [cacheExchange, fetchExchange]

    // Add subscription support if socket is configured
    if (socket?.socketUri) {
      const wsClient = createWSClient({
        url: socket.socketUri,
        connectionParams: () => ({
          authToken: this.$__authToken
        })
      })

      exchanges.push(
        subscriptionExchange({
          forwardSubscription: (operation) => ({
            subscribe: (sink) => {
              const disposable = wsClient.subscribe(operation as any, sink as any)
              return { unsubscribe: disposable }
            }
          })
        })
      )
    }

    return createClient({
      url: serverUri,
      exchanges,
      // urql 5 had no default and always POSTed; urql 6 defaults to 'within-url-limit', which
      // URL-encodes short queries and sends NO body. That would silently disable the CipherHash
      // envelope below — cipherFetch's `typeof init.body === 'string'` guard fails on a GET, so
      // the query would leave as plaintext URL parameters with no error. Pin POST explicitly.
      preferGetMethod: false,
      // Always route through our own fetch. Two reasons: (1) PQ-transport Phase E — when
      // encryption is on, cipherFetch wraps the request body in the CipherHash envelope and
      // decrypts the response; (2) the 60s timeout. urql's makeFetchSource unconditionally
      // overwrites init.signal with its own AbortController, so a signal returned from
      // fetchOptions() is discarded and never fired. Combining it here is the only place it
      // survives.
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
        const timeoutSignal = AbortSignal.timeout(60000)
        // Keep urql's own signal so teardown still aborts; AbortSignal.any needs Node >= 18.17.
        const signal = init?.signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([init.signal, timeoutSignal])
          : (init?.signal ?? timeoutSignal)
        const timedInit: RequestInit = { ...init, signal }
        return this.cipherLink ? this.cipherFetch(input, timedInit) : fetch(input, timedInit)
      }) as typeof fetch,
      fetchOptions: () => ({
        headers: {
          'X-Auth-Token': this.$__authToken
        }
      })
    })
  }

  /**
   * Whether an outgoing GraphQL request body should be wrapped in CipherHash. Bypass (plaintext):
   * introspection `__schema`, `ContinuId`, the `AccessToken` mutation, and the U-isotope
   * `ProposeMolecule` (auth bootstrap — the key exchange itself can't be encrypted). Mirrors the
   * Kotlin/PHP/validator bypass set.
   */
  private shouldEncrypt(body: string): boolean {
    let parsed: any
    try {
      parsed = JSON.parse(body)
    } catch (e) {
      return false
    }
    const { type, name } = parseOperation(parsed.query)
    if (type === 'query' && (name === '__schema' || name === 'ContinuId')) return false
    if (type === 'mutation' && name === 'AccessToken') return false
    if (type === 'mutation' && name === 'ProposeMolecule') {
      const isotope = parsed.variables?.molecule?.atoms?.[0]?.isotope
      if (isotope === 'U') return false
    }
    return true
  }

  /**
   * Custom `fetch` that wraps a GraphQL request in the ML-KEM CipherHash envelope and decrypts the
   * response (PQ-transport Phase E). Operates on the raw POST body (mirrors the JS/Kotlin transform).
   * Reads the CURRENT client wallet + validator pubkey from auth.
   */
  private async cipherFetch(input: any, init: any): Promise<Response> {
    const wallet = this.$__wallet
    const serverPubkey = this.$__pubkey
    // Non-null only on the encrypted path, so the response decrypt needs no assertion.
    let cipherWallet: Wallet | null = null
    let requestInit = init

    // Decide the bypass FIRST, then demand the keys: a bypassed operation (`__schema`,
    // `ContinuId`, `AccessToken`, U-isotope `ProposeMolecule`) must still go out in plaintext or
    // the auth bootstrap would deadlock encrypting to a server pubkey it has not learned yet.
    // Anything else on an encryption-enabled client fails closed rather than silently
    // downgrading to plaintext (matches PHP Cipher.php / Kotlin HttpClient).
    if (init && typeof init.body === 'string' && this.shouldEncrypt(init.body)) {
      if (!wallet) {
        throw new CodeException('Authorized wallet missing.')
      }
      if (!serverPubkey) {
        throw new CodeException('Server public key missing.')
      }
      const hashVar = await wallet.encryptStringML(init.body, serverPubkey)
      requestInit = { ...init, body: JSON.stringify({ query: CIPHER_HASH_QUERY, variables: { Hash: hashVar } }) }
      cipherWallet = wallet
    }

    const response = await fetch(input, requestInit)
    if (!cipherWallet) {
      return response
    }

    // Reply rule for a request this client wrapped (same as PHP Cipher.php and C client.c): the
    // reply must be a CipherHash envelope that decrypts, or carry no `data` (an errors-only reply
    // from the validator, passed through so its `errors` stay visible). Plaintext `data` on an
    // encrypted request is refused: the validator never sends it, so it can only be a downgrade.
    const text = await response.text()
    const init2 = { status: response.status, statusText: response.statusText, headers: response.headers }
    let parsed: any
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      if (response.ok) {
        throw new CodeException('CipherHash: reply is not valid JSON')
      }
      // A non-2xx non-JSON body is an HTTP error; leave it to urql's HTTP error handling.
      return new Response(text, init2)
    }
    const hash = parsed?.data?.CipherHash?.hash
    if (typeof hash === 'string') {
      let map: unknown
      try {
        map = JSON.parse(hash)
      } catch (e) {
        throw new CodeException('CipherHash: reply could not be decrypted')
      }
      if (typeof map !== 'object' || map === null || Array.isArray(map)) {
        throw new CodeException('CipherHash: reply could not be decrypted')
      }
      // Unchecked cast: decryptMyMessageML returns null for a map with no entry for this wallet.
      const envelopes = map as Record<string, { cipherText: string; encryptedMessage: string }>
      // Not wrapped: an unavailable required kcore (`KcoreUnavailable`) must keep propagating.
      const decrypted = await cipherWallet.decryptMyMessageML(envelopes)
      if (decrypted == null) {
        throw new CodeException('CipherHash: reply could not be decrypted')
      }
      return new Response(decrypted, init2)
    }
    const data = parsed && parsed.data
    if (data == null || (typeof data === 'object' && Object.keys(data).length === 0)) {
      return new Response(text, init2)
    }
    throw new CodeException('CipherHash: plaintext reply to an encrypted request')
  }

  setAuthData({
    token,
    pubkey,
    wallet
  }: {
    token: string
    pubkey: string
    wallet?: Wallet
  }): void {
    this.$__authToken = token
    this.$__pubkey = pubkey
    this.$__wallet = wallet || null

    // Recreate client with new auth data
    this.$__client = this.createUrqlClient({
      serverUri: this.serverUri,
      socket: this.socketUri ? { socketUri: this.socketUri } : null,
      encrypt: this.cipherLink
    })
  }

  /**
   * Subscriptions travel over the WebSocket without the CipherHash envelope. While encryption is
   * on they are refused unless the caller opted in, so a subscription never silently downgrades.
   */
  private assertSubscriptionAllowed(): void {
    if (this.cipherLink && !this.allowPlaintextSubscriptions) {
      throw new CodeException('Subscriptions are not encrypted; refused while encryption is on (set allowPlaintextSubscriptions to allow)')
    }
  }

  async query<TResult = unknown>(
    request: GraphQLRequest
  ): Promise<GraphQLResponse<TResult>> {
    const { query, variables, context } = request
    // Forward the urql context (e.g. requestPolicy: 'network-only'). Without
    // this 3rd arg urql ignores requestPolicy and defaults to cache-first,
    // serving stale results from a long-lived client's in-memory cache.
    const result = await this.$__client.query(query, variables || {}, context).toPromise()
    return this.formatResponse<TResult>(result)
  }

  async mutation<TResult = unknown>(
    request: GraphQLRequest
  ): Promise<GraphQLResponse<TResult>> {
    const { query, variables, context } = request
    // Support both query and mutation properties for backward compatibility
    const mutationString = (request as any).mutation || query
    const result = await this.$__client.mutation(mutationString, variables || {}, context).toPromise()
    return this.formatResponse<TResult>(result)
  }

  // Alias for mutation() to match JS SDK interface
  async mutate<TResult = unknown>(
    request: GraphQLRequest
  ): Promise<GraphQLResponse<TResult>> {
    return this.mutation<TResult>(request)
  }

  async *subscription<TResult = unknown>(
    request: GraphQLRequest
  ): AsyncIterableIterator<GraphQLResponse<TResult>> {
    this.assertSubscriptionAllowed()
    const { query, variables } = request

    // Create subscription stream
    const subscription = this.$__client.subscription(query, variables || {})

    // Convert wonka stream to async iterator
    const results: GraphQLResponse<TResult>[] = []
    const { unsubscribe } = pipe(
      subscription,
      subscribe((result) => {
        results.push(this.formatResponse<TResult>(result))
      })
    )

    try {
      while (true) {
        if (results.length > 0) {
          yield results.shift()!
        }
        // Small delay to prevent busy waiting
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    } finally {
      unsubscribe()
    }
  }

  subscribe(
    request: {
      query: string
      variables?: Record<string, any>
      operationName?: string
    },
    callback: (result: any) => void
  ): { unsubscribe: () => void } {
    this.assertSubscriptionAllowed()
    const { query, variables, operationName = 'subscription' } = request

    const { unsubscribe } = pipe(
      this.$__client.subscription(query, variables || {}),
      subscribe((result) => {
        callback(this.formatResponse(result))
      })
    )

    // Store subscription for later cleanup
    this.$__subscriptionManager.set(operationName, { unsubscribe })

    return {
      unsubscribe: () => this.unsubscribe(operationName)
    }
  }

  private formatResponse<T>(result: any): GraphQLResponse<T> {
    // Match JS SDK (UrqlClientWrapper) response format exactly
    return {
      data: result.data,
      errors: result.error ? [result.error] : undefined
    } as GraphQLResponse<T>
  }

  unsubscribe(operationName: string): void {
    const subscription = this.$__subscriptionManager.get(operationName)
    if (subscription) {
      subscription.unsubscribe()
      this.$__subscriptionManager.delete(operationName)
    }
  }

  unsubscribeAll(): void {
    this.$__subscriptionManager.forEach((_subscription, operationName) => {
      this.unsubscribe(operationName)
    })
  }

  setEncryption(encrypt: boolean = false): void {
    this.cipherLink = encrypt
    this.$__client = this.createUrqlClient({
      serverUri: this.serverUri,
      socket: this.socketUri ? { socketUri: this.socketUri } : null,
      encrypt
    })
  }

  // Getters for compatibility
  getAuthToken(): string {
    return this.$__authToken
  }

  getPubKey(): string | null {
    return this.$__pubkey
  }

  getWallet(): Wallet | null {
    return this.$__wallet
  }

  getServerUri(): string {
    return this.serverUri
  }

  getSocketUri(): string | null {
    return this.socketUri
  }

  getUri(): string {
    return this.serverUri
  }

  setUri(uri: string): void {
    this.serverUri = uri
    this.$__client = this.createUrqlClient({
      serverUri: uri,
      socket: this.socketUri ? { socketUri: this.socketUri } : null,
      encrypt: this.cipherLink
    })
  }

  /**
   * F-8a (cross-SDK parity, 2026-06-03): re-point the GraphQL-subscription WebSocket
   * without changing the HTTP endpoint. `setUri` only updates `serverUri`, leaving the
   * subscription socket pinned to whatever was passed at construction; this lets a
   * caller re-derive the socket when the endpoint changes.
   */
  setSocketUri(socketUri: string): void {
    this.socketUri = socketUri
    this.$__client = this.createUrqlClient({
      serverUri: this.serverUri,
      socket: { socketUri },
      encrypt: this.cipherLink
    })
  }

  socketDisconnect(): void {
    if (this.socketUri) {
      this.unsubscribeAll()
    }
  }
}