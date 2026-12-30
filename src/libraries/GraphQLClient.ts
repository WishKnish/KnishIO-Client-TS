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
  createRequest,
  Client,
  subscriptionExchange,
  cacheExchange,
  fetchExchange
} from '@urql/core'
import { createClient as createWSClient } from 'graphql-ws'
import { filter, onEnd, pipe, subscribe, take } from 'wonka'
import { CodeException } from '@/exception'
import { neverConnected, REFUSED_BEFORE_EXECUTION, type DispatchRecord } from '@/libraries/recovery'
import type {
  GraphQLClient as IGraphQLClient,
  GraphQLRequest,
  GraphQLResponse
} from '@/types'
import type { SubscriptionHandle } from '@/subscribe/Subscribe'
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
  /** Subscription sockets by the node they belong to */
  private $__sockets: Map<string, string> = new Map()
  private cipherLink: boolean
  private allowPlaintextSubscriptions: boolean
  // One entry per stream; streams may share a name
  private $__subscriptions: Set<{ operationName: string, handle: SubscriptionHandle }> = new Set()
  // Tokens a node answered with HTTP 401: it no longer knows them, whatever their expiry says.
  // Shared with forks.
  private $__refusedTokens: Set<string> = new Set()
  // A fork carries its own session through its parent's urql client, per operation
  private $__forked: boolean = false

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
    if (this.socketUri) {
      this.$__sockets.set(serverUri, this.socketUri)
    }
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
        // The token belongs to the current node: an earlier socket that reconnects gets none
        connectionParams: () => ({
          authToken: this.socketUri === socket.socketUri ? this.$__authToken : ''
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
      fetch: this.fetchWith(),
      fetchOptions: this.fetchOptions
    })
  }

  private fetchOptions = (): RequestInit => ({
    headers: {
      'X-Auth-Token': this.$__authToken
    }
  })

  /**
   * The `fetch` of one operation: applies the deadline, the caller's cancellation and the
   * encrypted transport, and refuses a reply whose HTTP status is not a success.
   */
  private fetchWith(callerSignal?: AbortSignal | null, dispatch?: DispatchRecord): typeof fetch {
    return async (input: RequestInfo | URL, init?: RequestInit) => {
      // Keep urql's own signal so teardown still aborts; AbortSignal.any needs Node >= 18.17.
      const signals = [callerSignal, init?.signal, AbortSignal.timeout(60000)].filter(signal => !!signal)
      const signal = typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : signals[0]!
      const request: RequestInit = { ...init, signal }
      const reply = this.cipherLink
        ? await this.cipherFetch(input, request, dispatch)
        : await this.send(input, request, dispatch)
      return await this.assertHttpSuccess(reply)
    }
  }

  /**
   * The only place a request leaves this client. Redirects are not followed: a token, a recovery
   * secret or a molecule must not reach a node the caller did not choose.
   */
  private async send(input: RequestInfo | URL, init: RequestInit, dispatch: DispatchRecord = {}): Promise<Response> {
    init.signal?.throwIfAborted()
    dispatch.state = 'sent'
    try {
      const token = this.$__authToken
      const response = await fetch(input, { ...init, redirect: 'manual' })
      if (response.status === 401 && token) {
        this.$__refusedTokens.add(token)
      }
      if (REFUSED_BEFORE_EXECUTION.has(response.status)) {
        dispatch.state = 'refused'
      }
      return response
    } catch (error) {
      if (neverConnected(error)) {
        dispatch.state = 'prepared'
      }
      throw error
    }
  }

  /**
   * A body that looks like a result does not make a failed HTTP reply one. GraphQL errors stay
   * visible; anything else in the body is dropped.
   */
  private async assertHttpSuccess(response: Response): Promise<Response> {
    if (response.ok) {
      return response
    }
    let errors: unknown
    try {
      errors = JSON.parse(await response.text())?.errors
    } catch {
      // Not JSON: report the status alone
    }
    if (Array.isArray(errors) && errors.length > 0) {
      return new Response(JSON.stringify({ errors }), { status: response.status, statusText: response.statusText, headers: response.headers })
    }
    throw new CodeException(`HTTP ${response.status} ${response.statusText}`.trimEnd())
  }

  /**
   * A transport over the same urql client (and cache) with a session of its own, so a login,
   * `setUri` or identity switch on this client does not change requests already under way.
   *
   * @param uri - node the fork talks to
   * @param session - session of the fork; omitted = the current one, null = none (plaintext)
   */
  fork({ uri = this.serverUri, session }: {
    uri?: string
    session?: { token: string, pubkey: string, wallet?: Wallet | undefined, encrypt: boolean } | null
  } = {}): GraphQLClient {
    const fork: GraphQLClient = Object.create(this)
    fork.$__forked = true
    fork.serverUri = uri
    fork.$__authToken = this.$__authToken
    fork.$__pubkey = this.$__pubkey
    fork.$__wallet = this.$__wallet
    fork.cipherLink = this.cipherLink
    fork.fetchOptions = () => ({ headers: { 'X-Auth-Token': fork.$__authToken } })
    if (session !== undefined) {
      fork.$__authToken = session?.token ?? ''
      fork.$__pubkey = session?.pubkey ?? null
      fork.$__wallet = session?.wallet ?? null
      fork.cipherLink = !!session?.encrypt
    }
    return fork
  }

  /** The urql context of one operation; `context` itself when nothing has to be added */
  private operationContext(
    context: Record<string, unknown> | undefined,
    signal?: AbortSignal | null,
    dispatch?: DispatchRecord
  ): Record<string, unknown> | undefined {
    if (!this.$__forked && !signal && !dispatch) {
      return context
    }
    return {
      ...context,
      fetch: this.fetchWith(signal, dispatch),
      ...(this.$__forked ? { url: this.serverUri, fetchOptions: this.fetchOptions } : {})
    }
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
  private async cipherFetch(input: any, init: any, dispatch?: DispatchRecord): Promise<Response> {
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

    const response = await this.send(input, requestInit, dispatch)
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
    if (!this.socketUri) {
      throw new CodeException('No subscription socket is set for this node; set one with setSocketUri')
    }
  }

  async query<TResult = unknown>(
    request: GraphQLRequest
  ): Promise<GraphQLResponse<TResult>> {
    const { query, variables, context, signal } = request
    // Forward the urql context (e.g. requestPolicy: 'network-only'). Without
    // this 3rd arg urql ignores requestPolicy and defaults to cache-first,
    // serving stale results from a long-lived client's in-memory cache.
    // urql shares one request between identical reads in flight. A cancelled caller therefore only
    // leaves the stream: urql closes the connection when the last one has left.
    const source = this.$__client.query(query, variables || {}, this.operationContext(context))
    if (!signal) {
      return this.formatResponse<TResult>(await source.toPromise())
    }
    signal.throwIfAborted()
    return await new Promise((resolve, reject) => {
      let stop = (): void => {}
      const abort = (): void => {
        stop()
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      const { unsubscribe } = pipe(
        source,
        filter(result => !result.stale && !result.hasNext),
        take(1),
        subscribe(result => {
          signal.removeEventListener('abort', abort)
          resolve(this.formatResponse<TResult>(result))
        })
      )
      stop = unsubscribe
    })
  }

  async mutation<TResult = unknown>(
    request: GraphQLRequest
  ): Promise<GraphQLResponse<TResult>> {
    const { query, variables, extensions, signal, dispatch } = request
    if (dispatch) {
      dispatch.state = 'prepared'
    }
    const context = this.operationContext(request.context, signal, dispatch)
    // Support both query and mutation properties for backward compatibility
    const mutationString = (request as any).mutation || query
    const source = extensions
      ? this.$__client.executeMutation(createRequest(mutationString, variables || {}, extensions), context)
      : this.$__client.mutation(mutationString, variables || {}, context)
    return this.formatResponse<TResult>(await source.toPromise())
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
  ): SubscriptionHandle {
    this.assertSubscriptionAllowed()
    const { query, variables, operationName = 'subscription' } = request

    let stopped = false
    let stream: SubscriptionHandle | null = null
    const handle: SubscriptionHandle = {
      unsubscribe: () => {
        stopped = true
        this.$__subscriptions.delete(entry)
        stream?.unsubscribe()
        stream = null
      }
    }
    const entry = { operationName, handle }
    this.$__subscriptions.add(entry)

    stream = pipe(
      this.$__client.subscription(query, variables || {}),
      onEnd(() => {
        stopped = true
        this.$__subscriptions.delete(entry)
      }),
      subscribe((result) => {
        callback(this.formatResponse(result))
      })
    )
    if (stopped) {
      // Stopped from within its own first callback
      handle.unsubscribe()
    }

    return handle
  }

  private formatResponse<T>(result: any): GraphQLResponse<T> {
    // Match JS SDK (UrqlClientWrapper) response format exactly
    return {
      data: result.data,
      errors: result.error ? [result.error] : undefined
    } as GraphQLResponse<T>
  }

  /** Stops every stream started under this operation name (`subscription` when none was given) */
  unsubscribe(operationName: string): void {
    for (const subscription of [...this.$__subscriptions]) {
      if (subscription.operationName === operationName) {
        subscription.handle.unsubscribe()
      }
    }
  }

  unsubscribeAll(): void {
    for (const { handle } of [...this.$__subscriptions]) {
      handle.unsubscribe()
    }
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

  /** Whether a node has refused this token as unknown */
  hasRefused(token: string): boolean {
    return this.$__refusedTokens.has(token)
  }

  /** Whether requests go through the encrypted (CipherHash) transport */
  isEncrypted(): boolean {
    return this.cipherLink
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

  /**
   * Points this client at another node. The subscription socket belongs to a node: running
   * subscriptions stop, and new ones need `setSocketUri` unless this node's socket is known.
   */
  setUri(uri: string): void {
    if (uri !== this.serverUri) {
      this.unsubscribeAll()
      this.socketUri = this.$__sockets.get(uri) ?? null
    }
    this.serverUri = uri
    this.$__client = this.createUrqlClient({
      serverUri: uri,
      socket: this.socketUri ? { socketUri: this.socketUri } : null,
      encrypt: this.cipherLink
    })
  }

  /**
   * Sets the GraphQL-subscription WebSocket of the current node. When changing nodes, call it
   * after `setUri`.
   */
  setSocketUri(socketUri: string): void {
    this.socketUri = socketUri
    this.$__sockets.set(this.serverUri, socketUri)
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