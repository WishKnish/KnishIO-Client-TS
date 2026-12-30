/**
 * One write at a time per identity, one dispatch per signed molecule, and an honest answer when
 * its outcome is not known, over a real loopback connection to a stateful fake node.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inspect } from 'node:util'
import KnishIOClient from '../../src/KnishIOClient'
import AuthToken from '../../src/AuthToken'
import Molecule from '../../src/core/Molecule'
import Wallet from '../../src/core/Wallet'
import QueryBalance from '../../src/query/QueryBalance'
import QueryToken from '../../src/query/QueryToken'
import MutationCreateMeta from '../../src/mutation/MutationCreateMeta'
import MutationProposeMolecule from '../../src/mutation/MutationProposeMolecule'
import type ResponseProposeMolecule from '../../src/response/ResponseProposeMolecule'
import { acceptPosition } from '../../src/libraries/identityLane'
import { AtomsMissingException, AuthorizationRejectedException, UnauthenticatedException, UnknownOutcomeException } from '../../src/exception'
import { generateSecret } from '../../src/libraries/crypto'
import { isProtectedUri, neverConnected, recoveryDigest, type RecoveryHandle } from '../../src/libraries/recovery'
import { fakeNode, until, type FakeNode } from '../helpers/fakeNode'

let node: FakeNode
let client: KnishIOClient
let sign: ReturnType<typeof vi.spyOn>
const extraNodes: FakeNode[] = []
/** Every signature made through the SDK's signer, sent or not */
let signatures: { position: string, hash: string }[]

/** Signs as code outside this SDK would, unseen by the count of signatures */
const originalSign = Molecule.prototype.sign
const signOutside = (molecule: Molecule, options: Parameters<Molecule['sign']>[0] = {}) => originalSign.call(molecule, options)
const reusedSigners = (): string[] => signatures
  .filter(({ position, hash }) => signatures.some(other => other.position === position && other.hash !== hash))
  .map(({ position }) => position)

const newClient = (uri = node.uri): KnishIOClient => new KnishIOClient({ uri, cellSlug: 'cell', logging: false, otsVersion: 1 })
const meta = (metaId: string) => ({ metaType: 'Probe', metaId, meta: { k: 'v' } })
const failureOf = (work: Promise<unknown>): Promise<any> => work.then(() => { throw new Error('expected a rejection') }, error => error)

const expireToken = (target: KnishIOClient): void => target.setAuthToken(AuthToken.create(
  { token: 'expired', expiresAt: Math.floor(Date.now() / 1000) - 60, pubkey: node.serverWallet.pubkey!, encrypt: false },
  target.getAuthToken()!.getWallet()!
))

beforeEach(async () => {
  node = await fakeNode()
  client = newClient()
  client.setSecret(generateSecret())
  signatures = []
  sign = vi.spyOn(Molecule.prototype, 'sign').mockImplementation(function (this: Molecule, options) {
    const result = signOutside(this, options)
    signatures.push({ position: BigInt(`0x${this.atoms[0]!.position!}`).toString(16).padStart(64, '0'), hash: this.molecularHash! })
    return result
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  // Holds for every test here, whatever else it is about
  expect([node, ...extraNodes].flatMap(each => each.reusedPositions())).toEqual([])
  expect(reusedSigners()).toEqual([])
  await Promise.all([node, ...extraNodes.splice(0)].map(each => each.close()))
})

describe('head reads', () => {
  const nullHead = { data: { ContinuId: null } }
  const wallet = (change: object) => ({ data: { ContinuId: { address: 'a'.repeat(64), position: 'b'.repeat(64), tokenSlug: 'USER', bundleHash: 'BUNDLE', ...change } } })
  const failures: [string, any][] = [
    ['HTTP 500 with a clean-looking null', { status: 500, body: nullHead }],
    ['HTTP 404 with a clean-looking null', { status: 404, body: nullHead }],
    ['errors with a null field', { body: { ...nullHead, errors: [{ message: 'Internal database error' }] } }],
    ['a missing field', { body: { data: {} } }],
    ['the wrong field', { body: { data: { Balance: null } } }],
    ['no data', { body: { data: null } }],
    ['false instead of a wallet', { body: { data: { ContinuId: false } } }],
    ['an empty string instead of a wallet', { body: { data: { ContinuId: '' } } }],
    ['another bundle', { body: wallet({ bundleHash: 'c'.repeat(64) }) }],
    ['another token', { body: wallet({ tokenSlug: 'AUTH' }) }],
    ['an empty position', { body: wallet({ position: '' }) }],
    ['a short position', { body: wallet({ position: 'abc' }) }],
    ['no address', { body: wallet({ address: null }) }],
    ['malformed JSON', { raw: '{"data":{"Continu' }],
    ['a dropped connection', { drop: true }]
  ]
  const reply = (failure: any) => JSON.parse(JSON.stringify(failure).replaceAll('BUNDLE', client.getBundle()))

  it.each(failures)('%s: a write is neither signed nor sent, twice in a row', async (_label, failure) => {
    node.headReply = reply(failure)
    await expect(client.createMeta(meta('one'))).rejects.toThrow()
    await expect(client.createMeta(meta('two'))).rejects.toThrow()
    expect(sign).not.toHaveBeenCalled()
    expect(node.ops('ProposeMolecule')).toHaveLength(0)
  })

  it.each(failures)('%s: a login is neither signed nor sent', async (_label, failure) => {
    node.headReply = reply(failure)
    await expect(client.requestAuthToken({ secret: client.getSecret() })).rejects.toThrow()
    expect(sign).not.toHaveBeenCalled()
    expect(node.ops('ProposeMolecule')).toHaveLength(0)
  })

  it('a failed read stops a write in another token that needs the USER head', async () => {
    node.headReply = { status: 500, body: nullHead }
    const sourceWallet = Wallet.create({ secret: client.getSecret(), token: 'TEST' })
    sourceWallet.balance = '10'
    await expect(client.burnTokens({ token: 'TEST', amount: 1, sourceWallet })).rejects.toThrow()
    expect(sign).not.toHaveBeenCalled()
    expect(node.ops('ProposeMolecule')).toHaveLength(0)
  })

  it('an explicit null is a new identity, at a fresh position each time', async () => {
    const other = newClient()
    other.setSecret(client.getSecret())
    node.propose = ['reject', 'reject']
    await client.createMeta(meta('one'))
    await other.createMeta(meta('two'))
    const [one, two] = node.writes()
    expect(one!.position).toMatch(/^[0-9a-f]{64}$/)
    expect(two!.position).not.toBe(one!.position)
  })
})

describe('one write at a time per identity', () => {
  it('two simultaneous first writes are both accepted, at different positions', async () => {
    const replies = await Promise.all([client.createMeta(meta('A')), client.createMeta(meta('B'))])
    expect(replies.map(reply => reply.success())).toEqual([true, true])
    const [a, b] = node.writes()
    expect([a!.metaId, b!.metaId]).toEqual(['A', 'B'])
    expect(a!.position).not.toBe(b!.position)
  })

  it('two simultaneous writes after a login are both accepted', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    const replies = await Promise.all([client.createMeta(meta('A')), client.createMeta(meta('B'))])
    expect(replies.map(reply => reply.success())).toEqual([true, true])
  })

  it('the write after a rejected first write reads the head again and is accepted', async () => {
    node.propose = ['reject']
    const [first, second] = await Promise.all([client.createMeta(meta('A')), client.createMeta(meta('B'))])
    expect([first.success(), second.success()]).toEqual([false, true])
    expect(node.ops('ContinuId')).toHaveLength(2)
  })

  it('does not sign the next write from the remainder of a molecule that was never sent', async () => {
    await client.createMeta(meta('A'))
    await expect(client.replenishToken({ token: 'TEST', amount: -1 })).rejects.toThrow()
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
  })

  it('overlapping writes and reads on an expired token share one login', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    expireToken(client)
    const [a, b] = await Promise.all([
      client.createMeta(meta('A')),
      client.createMeta(meta('B')),
      client.queryToken({ token: 'T1' }),
      client.queryToken({ token: 'T2' })
    ])
    expect([a.success(), b.success()]).toEqual([true, true])
    expect(node.logins()).toHaveLength(2)
    expect(new Set(node.ops('ProposeMolecule').map(entry => entry.position)).size).toBe(4)
    expect(node.writes().map(entry => entry.token)).toEqual(['token-2', 'token-2'])
  })

  it('claims several shadow wallets, and logs in, without waiting for itself', async () => {
    const shadows = ['b1', 'b2'].map(batchId => Wallet.create({ bundle: client.getBundle(), token: 'CLM', batchId }))
    vi.spyOn(client, 'queryWallets').mockResolvedValue(shadows)
    const replies = await client.claimShadowWallets({ token: 'CLM' })
    expect(replies.map(reply => reply.success())).toEqual([true, true])
  })

  it('independent identities do not wait for each other, and keep their own session and cell', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    node.propose = ['hold']
    const held = client.createMeta(meta('A'))
    await until(() => node.writes().length === 1, 'the held write')
    const queued = client.createMeta(meta('A2'))
    const bundleA = client.getBundle()

    node.head = null
    client.setCellSlug('other')
    await client.requestAuthToken({ secret: generateSecret() })
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
    expect(node.writes().map(entry => entry.metaId)).toEqual(['A', 'B'])

    node.head = null
    node.release()
    expect((await held).success()).toBe(true)
    expect((await queued).success()).toBe(true)
    const [, b, a2] = node.writes()
    expect([b!.token, a2!.token]).toEqual(['token-2', 'token-1'])
    expect([b!.body.variables.molecule.cellSlug, a2!.body.variables.molecule.cellSlug]).toEqual(['other', 'cell'])
    expect(a2!.body.variables.molecule.bundle).toBe(bundleA)
    expect(client.getAuthToken()!.getToken()).toBe('token-2')
  })

  it('a node change does not redirect a write already under way', async () => {
    const other = await fakeNode()
    extraNodes.push(other)
    node.propose = ['hold']
    const held = client.createMeta(meta('A'))
    await until(() => node.writes().length === 1, 'the held write')
    const queued = client.createMeta(meta('B'))
    client.setUri(other.uri)
    node.release()
    await Promise.all([held, queued])
    expect(node.writes().map(entry => entry.metaId)).toEqual(['A', 'B'])
    await client.createMeta(meta('C'))
    expect(other.writes().map(entry => entry.metaId)).toEqual(['C'])
  })

  it('sends a molecule the caller built unchanged, in turn, without a login that would reuse its position', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    const molecule = await client.createMolecule()
    molecule.initMeta({ metaType: 'Probe', metaId: 'own', meta: { k: 'v' }, policy: null } as any)
    molecule.sign({})
    const bytes = JSON.stringify(molecule.toJSON())
    const mutation = await client.createMoleculeMutation({ mutationClass: MutationProposeMolecule, molecule })
    const session = client.getAuthToken()!
    expireToken(client)

    await expect(client.executeQuery(mutation)).rejects.toBeInstanceOf(UnauthenticatedException)
    expect(node.ops('ProposeMolecule')).toHaveLength(1)

    client.setAuthToken(session)
    expect((await client.executeQuery(mutation))!.success()).toBe(true)
    const sent = node.writes()[0]!.body.variables.molecule
    expect(sent.atoms).toEqual(JSON.parse(bytes).atoms)
    expect(sent.molecularHash).toBe(JSON.parse(bytes).molecularHash)
  })

  it('runExclusive holds the turn for a custom molecule', async () => {
    const custom = client.runExclusive(async owner => {
      const molecule = await owner.createMolecule()
      molecule.initMeta({ metaType: 'Probe', metaId: 'custom', meta: { k: 'v' }, policy: null } as any)
      molecule.sign({})
      return await owner.executeQuery(await owner.createMoleculeMutation({ mutationClass: MutationProposeMolecule, molecule }))
    })
    const [one, two] = await Promise.all([custom, client.createMeta(meta('B'))])
    expect([one!.success(), two.success()]).toEqual([true, true])
    expect(node.writes().map(entry => entry.metaId)).toEqual(['custom', 'B'])
  })
})

describe('a session belongs to the node that issued it', () => {
  let other: FakeNode

  beforeEach(async () => {
    other = await fakeNode()
    extraNodes.push(other)
  })

  it('a node change sends neither the token nor the key of the earlier node; going back reuses the session', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    client.setUri(other.uri)
    expect(client.getAuthToken()).toBeNull()
    await client.queryToken({ token: 'T' })
    await client.createMeta(meta('B'))
    expect(other.log.length).toBeGreaterThan(2)
    expect(other.log.map(entry => entry.token)).toEqual(other.log.map(() => undefined))

    client.setUri(node.uri)
    expect((await client.createMeta(meta('A'))).success()).toBe(true)
    expect(node.writes().map(entry => entry.token)).toEqual(['token-1'])
    expect(node.logins()).toHaveLength(1)
  })

  it('an encrypted session is not used for another node, nor replaced by plaintext', async () => {
    await client.requestAuthToken({ secret: client.getSecret(), encrypt: true })
    const fetched = vi.spyOn(globalThis, 'fetch')
    client.setUri(other.uri)
    await expect(client.queryToken({ token: 'T' })).rejects.toThrow('Authorized wallet missing')
    expect(fetched).not.toHaveBeenCalled()

    await client.requestAuthToken({ secret: client.getSecret(), encrypt: false })
    await client.queryToken({ token: 'T' })
    expect(other.ops('Token').map(entry => entry.encrypted)).toEqual([false])

    client.setUri(node.uri)
    await client.queryToken({ token: 'T' })
    expect(node.ops('Token').map(entry => entry.encrypted)).toEqual([true])
  })

  it('a login still running at the earlier node does not give its token to the new one', async () => {
    node.propose = ['hold']
    const login = client.requestAuthToken({ secret: client.getSecret() })
    await until(() => node.logins().length === 1, 'the held login')
    client.setUri(other.uri)
    node.release()
    await login
    await client.queryToken({ token: 'T' })
    expect(other.ops('Token').map(entry => entry.token)).toEqual([undefined])

    client.setUri(node.uri)
    await client.queryToken({ token: 'T' })
    expect(node.ops('Token').map(entry => entry.token)).toEqual(['token-1'])
  })

  it('a write queued before the change keeps the session of its own node', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    node.propose = ['hold']
    const held = client.createMeta(meta('A'))
    await until(() => node.writes().length === 1, 'the held write')
    const queued = client.createMeta(meta('A2'))
    client.setUri(other.uri)
    const elsewhere = client.createMeta(meta('B'))
    node.release()
    await Promise.all([held, queued, elsewhere])
    expect(node.writes().map(entry => entry.token)).toEqual(['token-1', 'token-1'])
    expect(other.writes().map(entry => entry.token)).toEqual([undefined])
  })

  it('a lost write is resubmitted and looked up with the session of the node it went to', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    node.propose = ['dropBeforeStoring']
    const { recovery } = await failureOf(client.createMeta(meta('lost')))
    client.setUri(other.uri)
    expect((await client.resubmit(recovery)).success()).toBe(true)
    expect(node.writes().map(entry => entry.token)).toEqual(['token-1', 'token-1'])
    expect(await client.resolveOutcome({ ...recovery, recoverySecret: 'f'.repeat(64) })).toEqual({ status: 'accepted', reason: null })
    expect(node.ops('moleculeStatus').map(entry => entry.token)).toEqual(['token-1'])
    expect(other.log).toHaveLength(0)
  })
})

describe('two clients of one identity', () => {
  let other: KnishIOClient

  beforeEach(() => {
    other = newClient()
    other.setSecret(client.getSecret())
  })

  it('write one after another, and neither continues from a head the other has moved', async () => {
    const replies = await Promise.all([client.createMeta(meta('A')), other.createMeta(meta('B')), client.createMeta(meta('C'))])
    expect(replies.map(reply => reply.success())).toEqual([true, true, true])
  })

  it('share the hold on the position of a lost molecule', async () => {
    await client.createMeta(meta('first'))
    node.propose = ['dropBeforeStoring']
    const { recovery } = await failureOf(client.createMeta(meta('lost')))
    sign.mockClear()
    expect((await failureOf(other.createMeta(meta('next')))).molecularHash).toBe(recovery.molecularHash)
    expect(sign).not.toHaveBeenCalled()
    await other.resubmit(recovery)
    expect((await client.createMeta(meta('next'))).success()).toBe(true)
  })
})

describe('the cached next source', () => {
  const callerBuilt = async (owner: KnishIOClient): Promise<MutationProposeMolecule> => {
    const secret = client.getSecret()
    const molecule = new Molecule({
      secret,
      bundle: client.getBundle(),
      sourceWallet: await client.getSourceWallet(),
      remainderWallet: Wallet.create({ secret, bundle: client.getBundle(), token: 'USER' }),
      cellSlug: 'cell'
    })
    molecule.initMeta({ metaType: 'Probe', metaId: 'own', meta: { k: 'v' }, policy: null } as any)
    molecule.sign({})
    return new MutationProposeMolecule(owner.client(), owner, molecule)
  }

  it('is dropped when the caller sends a molecule of its own', async () => {
    await client.createMeta(meta('A'))
    expect((await client.executeQuery(await callerBuilt(client)))!.success()).toBe(true)
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
  })

  it('is dropped when such a molecule is wrapped by createMoleculeMutation or sent inside runExclusive', async () => {
    await client.createMeta(meta('A'))
    const molecule = Reflect.get(await callerBuilt(client), '$__molecule') as Molecule
    await client.executeQuery(await client.createMoleculeMutation({ mutationClass: MutationProposeMolecule, molecule }))
    expect((await client.createMeta(meta('B'))).success()).toBe(true)

    await client.runExclusive(async owner => await owner.executeQuery(await callerBuilt(owner)))
    expect((await client.createMeta(meta('C'))).success()).toBe(true)
  })
})

describe('cancellation', () => {
  it('a queued write is neither signed nor sent, and the next one runs', async () => {
    node.propose = ['hold']
    const first = client.createMeta(meta('A'))
    await until(() => node.writes().length === 1, 'the held write')
    const cancel = new AbortController()
    const queued = client.runExclusive(owner => owner.createMeta(meta('B')), { signal: cancel.signal })
    const last = client.createMeta(meta('C'))
    cancel.abort()

    expect((await failureOf(queued)).name).toBe('AbortError')
    node.release()
    expect((await first).success()).toBe(true)
    expect((await last).success()).toBe(true)
    expect(node.writes().map(entry => entry.metaId)).toEqual(['A', 'C'])
    expect(sign).toHaveBeenCalledTimes(2)
  })

  it('a write cancelled while it reads the head is neither signed nor sent', async () => {
    node.stall.add('ContinuId')
    const write = client.createMeta(meta('A'))
    await until(() => node.ops('ContinuId').length === 1, 'the head read')
    client.cancelAllQueries()
    expect((await failureOf(write)).name).toBe('AbortError')
    await until(() => node.ops('ContinuId')[0]!.closedEarly, 'the closed connection')
    expect(sign).not.toHaveBeenCalled()
    expect(node.writes()).toHaveLength(0)
  })

  it('cancelAllQueries reaches both the write in flight and the queued one', async () => {
    node.propose = ['hold']
    const sent = client.createMeta(meta('A'))
    await until(() => node.writes().length === 1, 'the held write')
    const queued = client.createMeta(meta('B'))
    client.cancelAllQueries()

    expect((await failureOf(queued)).name).toBe('AbortError')
    const unknown = await failureOf(sent)
    expect(unknown).toBeInstanceOf(UnknownOutcomeException)
    expect(unknown.molecularHash).toBe(node.writes()[0]!.hash)
    await until(() => node.writes()[0]!.closedEarly, 'the closed connection')
    expect(node.writes()).toHaveLength(1)
  })

  it('a cancelled query closes its connection', async () => {
    node.stall.add('Token')
    const query = client.createQuery(QueryToken)
    const pending = client.executeQuery(query, { slug: 'T' })
    await until(() => node.ops('Token').length === 1, 'the query')
    client.cancelQuery(query, { slug: 'T' })
    expect((await failureOf(pending)).name).toBe('AbortError')
    await until(() => node.ops('Token')[0]!.closedEarly, 'the closed connection')
  })

  it('cancelling one of two identical queries leaves the other running', async () => {
    const [one, two] = [client.createQuery(QueryBalance), client.createQuery(QueryBalance)]
    const pending = [one, two].map(query => client.executeQuery(query, { token: 'T' }))
    client.cancelQuery(one, { token: 'T' })
    expect((await failureOf(pending[0]!)).name).toBe('AbortError')
    expect((await pending[1]!)!.data()).toBeNull()
  })
})

describe('outcome of a sent molecule', () => {
  const unknownReplies: any[] = ['dropAfterStoring', 'dropBeforeStoring', 'truncate', 'errorsOnly', 'wrongHash', 'noStatus', 'pending', 'redirect', { status: 408 }, { status: 500 }, { status: 503 }]

  it.each(unknownReplies)('%o: unknown, sent once, with the hash and a recovery handle', async mode => {
    node.propose = [mode]
    const error = await failureOf(client.createMeta(meta('A')))
    expect(error).toBeInstanceOf(UnknownOutcomeException)
    expect(node.writes()).toHaveLength(1)
    const [sent] = node.writes()
    expect(error.molecularHash).toBe(sent!.hash)
    expect(error.recovery).toMatchObject({ molecularHash: sent!.hash, uri: node.uri, cellSlug: 'cell', molecule: sent!.body.variables.molecule })
    expect(error.recovery.recoverySecret).toMatch(/^[0-9a-f]{64}$/)
    expect(sent!.body.extensions).toEqual({ knishioRecovery: recoveryDigest(sent!.hash!, error.recovery.recoverySecret) })
  })

  it('a write that reaches the deadline is unknown; a head read that does signs nothing', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(300))
    node.propose = ['hold']
    expect(await failureOf(client.createMeta(meta('A')))).toBeInstanceOf(UnknownOutcomeException)
    await until(() => node.writes()[0]!.closedEarly, 'the closed connection')
    expect(node.writes()).toHaveLength(1)

    sign.mockClear()
    node.stall.add('ContinuId')
    expect(await failureOf(client.createMeta(meta('B')))).not.toBeInstanceOf(UnknownOutcomeException)
    expect(sign).not.toHaveBeenCalled()
  })

  it.each([400, 401, 403, 404, 413, 429])('HTTP %i: an ordinary error that carries the handle', async status => {
    node.propose = [{ status }]
    const error = await failureOf(client.createMeta(meta('A')))
    expect(error).not.toBeInstanceOf(UnknownOutcomeException)
    const [sent] = node.writes()
    expect(node.writes()).toHaveLength(1)
    expect(error.recovery).toMatchObject({ molecularHash: sent!.hash, uri: node.uri, molecule: sent!.body.variables.molecule })
    for (const text of [String(error), JSON.stringify(error), inspect(error, { depth: 9 })]) {
      expect(text).not.toContain(error.recovery.recoverySecret)
      expect(text).not.toContain(error.recovery.molecule.atoms[0].otsFragment)
    }
  })

  it('a refused connection is an ordinary error', async () => {
    const spare = await fakeNode()
    await spare.close()
    vi.spyOn(client, 'queryContinuId').mockResolvedValue({ payload: () => null } as never)
    client.setUri(spare.uri)
    expect(await failureOf(client.createMeta(meta('A')))).not.toBeInstanceOf(UnknownOutcomeException)
  })

  it('a TLS failure is an ordinary error', async () => {
    vi.spyOn(client, 'queryContinuId').mockResolvedValue({ payload: () => null } as never)
    client.setUri(node.uri.replace('http:', 'https:'))
    expect(await failureOf(client.createMeta(meta('A')))).not.toBeInstanceOf(UnknownOutcomeException)
    expect(node.writes()).toHaveLength(0)
  })

  it.each([
    [{ code: 'ENOTFOUND', syscall: 'getaddrinfo' }, true],
    [{ code: 'EHOSTUNREACH', syscall: 'connect' }, true],
    [{ code: 'ENETUNREACH', syscall: 'connect' }, true],
    [{ code: 'ETIMEDOUT', syscall: 'connect' }, true],
    [{ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }, true],
    [{ code: 'CERT_HAS_EXPIRED' }, true],
    [{ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }, true],
    [{ code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }, true],
    [{ code: 'EHOSTUNREACH', syscall: 'read' }, false],
    [{ code: 'ECONNRESET', syscall: 'read' }, false],
    [{ code: 'ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC' }, false],
    [{ code: 'UND_ERR_SOCKET' }, false],
    [undefined, false]
  ])('fetch cause %o: never connected is %s', (cause, expected) => {
    expect(neverConnected(new TypeError('fetch failed', { cause }))).toBe(expected)
  })

  it('a decision for our hash counts even when the reply also carries errors', async () => {
    node.propose = ['withErrors']
    expect((await client.createMeta(meta('A'))).success()).toBe(true)
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
  })

  it('no request follows a redirect to another node', async () => {
    const other = await fakeNode()
    extraNodes.push(other)
    await client.requestAuthToken({ secret: client.getSecret() })
    node.propose = ['dropAfterStoring']
    const { recovery } = await failureOf(client.createMeta(meta('A')))

    node.redirectTo = other.uri
    await expect(client.queryToken({ token: 'T' })).rejects.toThrow('HTTP 307')
    await expect(client.queryContinuId({ bundle: client.getBundle() })).rejects.toThrow('HTTP 307')
    expect((await client.resolveOutcome(recovery)).status).toBe('unknown')
    await expect(client.requestAuthToken({ secret: client.getSecret() })).rejects.toThrow()
    expect(other.log).toHaveLength(0)
  })

  it('a failure to encrypt is an ordinary error, and nothing is sent', async () => {
    client.switchEncryption(true)
    expect(await failureOf(client.createMeta(meta('A')))).not.toBeInstanceOf(UnknownOutcomeException)
    expect(node.writes()).toHaveLength(0)
  })

  it('a rejection is returned as before; the duplicate answer is unknown', async () => {
    node.propose = ['reject']
    expect((await client.createMeta(meta('A'))).success()).toBe(false)

    node.propose = ['dropAfterStoring']
    const { recovery } = await failureOf(client.createMeta(meta('B')))
    expect(await failureOf(client.resubmit(recovery))).toBeInstanceOf(UnknownOutcomeException)
  })

  it('keeps the secret and the molecule out of messages and logs', async () => {
    node.propose = ['dropAfterStoring']
    const error = await failureOf(client.createMeta(meta('A')))
    const { recoverySecret, molecule } = error.recovery
    for (const text of [String(error), error.stack, error.getFullMessage(), JSON.stringify(error), inspect(error, { depth: 9 }), inspect(error.recovery, { depth: 9 }), String(error.recovery)]) {
      expect(text).not.toContain(recoverySecret)
      expect(text).not.toContain(molecule.atoms[0].otsFragment)
    }
  })
})

describe('a signing position belongs to the one molecule it signed', () => {
  const statuses = [400, 401, 403, 404, 413, 429]
  /** Position of every molecule that reached the node, in order */
  const positions = () => node.ops('ProposeMolecule').map(entry => entry.position)
  const refused = async (status: number, work: () => Promise<unknown>): Promise<RecoveryHandle> => {
    node.propose = [{ status }]
    const error = await failureOf(work())
    expect(error).not.toBeInstanceOf(UnknownOutcomeException)
    return error.recovery
  }

  beforeEach(async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    await client.createMeta(meta('first'))
  })

  it.each(statuses)('after HTTP %i on a write, neither another write nor a login is signed there, on any client', async status => {
    const other = newClient()
    other.setSecret(client.getSecret())
    const handle = await refused(status, () => client.createMeta(meta('A')))
    const sent = positions()
    sign.mockClear()

    for (const work of [
      () => client.createMeta(meta('B')),
      () => client.requestAuthToken({ secret: client.getSecret() }),
      () => other.createMeta(meta('C')),
      () => other.requestAuthToken({ secret: client.getSecret() })
    ]) {
      const error = await failureOf(work())
      expect(error).toBeInstanceOf(UnknownOutcomeException)
      expect(error.recovery).toEqual(handle)
      expect(error.message).toContain('refused')
    }
    expect(sign).not.toHaveBeenCalled()
    expect(positions()).toEqual(sent)
  })

  it.each(statuses)('after HTTP %i, resubmit is the way on', async status => {
    const handle = await refused(status, () => client.createMeta(meta('A')))
    expect((await client.resubmit(handle)).success()).toBe(true)
    const { position } = handle.molecule.atoms.find((atom: any) => atom.isotope === 'I')
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
    // After a 401 the session is renewed first, from that same head
    const next = node.ops('ProposeMolecule').slice(-2).map(entry => entry.position)
    expect(next).toContain(position)
  })

  it.each(statuses)('a write already queued behind the one refused with HTTP %i is not signed there', async status => {
    const other = newClient()
    other.setSecret(client.getSecret())
    node.propose = [{ status }]
    const results = await Promise.all([client.createMeta(meta('A')), client.createMeta(meta('B')), other.createMeta(meta('C'))].map(failureOf))
    expect(new Set(results.map(error => error.recovery.molecularHash)).size).toBe(1)
    expect(results.map(error => error instanceof UnknownOutcomeException)).toEqual([false, true, true])
    expect(node.writes()).toHaveLength(2)
  })

  it('after a rejection that moved the head, the next write signs at the new head', async () => {
    node.propose = ['rejectAfterMoving']
    expect((await client.createMeta(meta('A'))).success()).toBe(false)
    const { position } = node.head!
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
    expect(positions().at(-1)).toBe(position)
  })

  it('after a rejection that did not move the head, nothing else is signed there', async () => {
    node.propose = ['reject']
    const rejection = await client.createMeta(meta('A'))
    expect([rejection.success(), rejection.reason()]).toEqual([false, 'Insufficient balance'])
    sign.mockClear()
    for (const work of [() => client.createMeta(meta('B')), () => client.requestAuthToken({ secret: client.getSecret() })]) {
      const error = await failureOf(work())
      expect(error).toBeInstanceOf(UnknownOutcomeException)
      expect(error.molecularHash).toBe(node.writes().at(-1)!.hash)
      expect(error.message).toContain('rejected')
    }
    expect(sign).not.toHaveBeenCalled()
  })

  it.each([{ status: 429 }, 'reject'] as any[])('a login from the ContinuID wallet that ends in %o is not followed by another molecule there', async mode => {
    node.propose = mode === 'reject' ? ['reject', 'reject'] : [mode]
    const error = await failureOf(client.requestAuthToken({ secret: client.getSecret() }))
    // Only a rejection is followed by the one attempt from a fresh AUTH wallet
    expect(node.logins()).toHaveLength(mode === 'reject' ? 3 : 2)
    const pointer = node.logins()[1]!
    expect(pointer.position).toBe(node.head!.position)
    const sent = positions()

    const again = await failureOf(client.requestAuthToken({ secret: client.getSecret() }))
    expect(again.molecularHash).toBe(pointer.hash)
    expect(positions()).toEqual(sent)
    if (mode !== 'reject') {
      expect((await client.resubmit(error.recovery)).success()).toBe(true)
      await client.requestAuthToken({ secret: client.getSecret() })
      expect((await client.createMeta(meta('B'))).success()).toBe(true)
    }
  })

  it('a first login refused with HTTP 429 does not block the next one, which uses another position', async () => {
    node.head = null
    const newcomer = newClient()
    const secret = generateSecret()
    node.propose = [{ status: 429 }]
    await expect(newcomer.requestAuthToken({ secret })).rejects.toThrow('HTTP 429')
    await newcomer.requestAuthToken({ secret })
    const [refusedLogin, login] = node.logins().slice(-2)
    expect([refusedLogin!.body, login!.body].map(body => body.variables.molecule.atoms[0].token)).toEqual(['AUTH', 'AUTH'])
    expect(login!.position).not.toBe(refusedLogin!.position)
  })

  describe('from the moment it is signed', () => {
    const cannotConnect = () => {
      const realFetch = globalThis.fetch
      return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (String(init?.body).includes('ProposeMolecule')) {
          throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED', syscall: 'connect' } })
        }
        return await realFetch(input, init)
      })
    }
    const refusedHere = async (work: () => Promise<unknown>, handle: RecoveryHandle, times = signatures.length) => {
      const error = await failureOf(work())
      expect(error).toBeInstanceOf(UnknownOutcomeException)
      expect(error.recovery).toEqual(handle)
      expect(error.message).toContain('signed but not sent')
      expect(signatures).toHaveLength(times)
    }

    it('a write that could not connect holds it; resubmit sends the same bytes once the node is up', async () => {
      const down = cannotConnect()
      const error = await failureOf(client.createMeta(meta('A')))
      expect(error).not.toBeInstanceOf(UnknownOutcomeException)
      const handle: RecoveryHandle = error.recovery
      expect(handle.molecularHash).toBe(signatures.at(-1)!.hash)
      expect(inspect(error, { depth: 9 })).not.toContain(handle.recoverySecret)
      const other = newClient()
      other.setSecret(client.getSecret())
      await refusedHere(() => client.createMeta(meta('B')), handle)
      await refusedHere(() => other.createMeta(meta('C')), handle)
      // Still down: the way out stays open
      expect((await failureOf(client.resubmit(handle))).recovery).toEqual(handle)

      down.mockRestore()
      expect((await client.resubmit(JSON.parse(JSON.stringify(handle)))).success()).toBe(true)
      expect(node.writes().at(-1)!.body.variables.molecule).toEqual(handle.molecule)
      const { position } = node.head!
      expect((await client.createMeta(meta('B'))).success()).toBe(true)
      expect(positions().at(-1)).toBe(position)
    })

    it('so does a write that could not be encrypted', async () => {
      client.switchEncryption(true)
      vi.spyOn(Wallet.prototype, 'encryptStringML').mockRejectedValue(new Error('no encryption today'))
      const error = await failureOf(client.createMeta(meta('A')))
      expect(error.message).toContain('no encryption today')
      await refusedHere(() => client.createMeta(meta('B')), error.recovery)
      expect(node.writes()).toHaveLength(1)
    })

    it('so does a molecule that fails the local check', async () => {
      const check = vi.spyOn(Molecule.prototype, 'check').mockImplementationOnce(() => { throw new AtomsMissingException() })
      const error = await failureOf(client.createMeta(meta('A')))
      expect(error).toBeInstanceOf(AtomsMissingException)
      check.mockRestore()
      await refusedHere(() => client.createMeta(meta('B')), error.recovery)
      expect(node.writes()).toHaveLength(1)
    })

    it('so does a write cancelled between signing and sending', async () => {
      const check = vi.spyOn(Molecule.prototype, 'check').mockImplementationOnce(() => { client.cancelAllQueries(); return true })
      const error = await failureOf(client.createMeta(meta('A')))
      expect(error.name).toBe('AbortError')
      check.mockRestore()
      await refusedHere(() => client.createMeta(meta('B')), error.recovery)
      expect(node.writes()).toHaveLength(1)
    })

    it.each<[string, (target: KnishIOClient) => Promise<unknown>]>([
      ['a rule without content', target => target.createRule({ metaType: 'Probe', metaId: 'r', rule: [] })],
      ['an append request without a target', target => target.appendRequest({ metaType: 'Probe', metaId: '', action: 'a' })]
    ])('invalid input is refused before signing: %s', async (_label, work) => {
      const signed = signatures.length
      const { position } = node.head!
      expect((await failureOf(work(client))).recovery).toBeUndefined()
      expect(signatures).toHaveLength(signed)
      expect((await client.createMeta(meta('valid'))).success()).toBe(true)
      expect(signatures.slice(signed).map(signature => signature.position)).toEqual([position])
    })

    it('a negative amount spends no position of the token wallet', async () => {
      const source = Wallet.create({ secret: client.getSecret(), token: 'TEST' })
      source.balance = '10'
      const transfer = (amount: number) => client.transferToken({ bundleHash: 'b'.repeat(64), token: 'TEST', amount, sourceWallet: source })
      const signed = signatures.length
      expect((await failureOf(transfer(-5))).recovery).toBeUndefined()
      expect((await transfer(5))!.success()).toBe(true)
      expect(signatures.slice(signed).map(signature => signature.position)).toEqual([source.position])
    })

    it('a cancellation or a failed head read before signing holds nothing', async () => {
      const cancel = new AbortController()
      cancel.abort()
      expect((await failureOf(client.runExclusive(owner => owner.createMeta(meta('A')), { signal: cancel.signal }))).recovery).toBeUndefined()
      const other = newClient()
      other.setSecret(client.getSecret())
      node.headReply = { status: 500, body: {} }
      expect((await failureOf(other.createMeta(meta('B')))).recovery).toBeUndefined()
      node.headReply = null
      expect((await other.createMeta(meta('C'))).success()).toBe(true)
    })

    it('a login from the ContinuID wallet that could not connect holds it', async () => {
      const down = cannotConnect()
      const login = () => client.requestAuthToken({ secret: client.getSecret() })
      const error = await failureOf(login())
      expect(error).not.toBeInstanceOf(UnknownOutcomeException)
      await refusedHere(login, error.recovery)
      down.mockRestore()
      await refusedHere(login, error.recovery)
      expect((await client.resubmit(error.recovery)).success()).toBe(true)
      await login()
    })

    it('a first login that could not connect is followed by one at another position', async () => {
      node.head = null
      const newcomer = newClient()
      const secret = generateSecret()
      const down = cannotConnect()
      await expect(newcomer.requestAuthToken({ secret })).rejects.toThrow('fetch failed')
      down.mockRestore()
      await newcomer.requestAuthToken({ secret })
      const [first, second] = signatures.slice(-2)
      expect(second!.position).not.toBe(first!.position)
    })

    it('a molecule from createMolecule holds it when the caller signs it', async () => {
      const [one, two] = [await client.createMolecule(), await client.createMolecule()]
      for (const [molecule, metaId] of [[one, 'one'], [two, 'two']] as const) {
        molecule.initMeta({ metaType: 'Probe', metaId, meta: { k: 'v' }, policy: null } as any)
      }
      one.sign({})
      expect(() => two.sign({})).toThrow('signed but not sent')
      const mutation = await client.createMoleculeMutation({ mutationClass: MutationProposeMolecule, molecule: one })
      expect((await client.executeQuery(mutation))!.success()).toBe(true)
    })
  })

  it('a molecule signed outside the client is known once it is submitted, and may be sent again unchanged', async () => {
    const build = async (metaId: string) => {
      const molecule = new Molecule({
        secret: client.getSecret(),
        bundle: client.getBundle(),
        sourceWallet: await client.getSourceWallet(),
        remainderWallet: Wallet.create({ secret: client.getSecret(), bundle: client.getBundle(), token: 'USER' }),
        cellSlug: 'cell'
      })
      molecule.initMeta({ metaType: 'Probe', metaId, meta: { k: 'v' }, policy: null } as any)
      signOutside(molecule)
      return await client.createMoleculeMutation({ mutationClass: MutationProposeMolecule, molecule })
    }
    const [one, two] = [await build('one'), await build('two')]
    const down = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
    const { recovery } = await failureOf(client.executeQuery(one))
    down.mockRestore()
    await expect(client.executeQuery(two)).rejects.toThrow('signed but not sent')
    await refused(429, () => client.executeQuery(one))
    expect((await failureOf(client.executeQuery(two))).molecularHash).toBe(recovery.molecularHash)
    expect((await client.executeQuery(one))!.success()).toBe(true)
    await expect(client.executeQuery(two)).rejects.toThrow('already signed')
    expect(node.writes()).toHaveLength(3)
  })

  describe('for every signature the SDK makes, as long as the process runs', () => {
    const fill = (mutation: MutationCreateMeta, metaId: string) => mutation.fillMolecule({ metaType: 'Probe', metaId, meta: { k: 'v' }, policy: null })
    const outsideMolecule = async (owner = client) => new Molecule({
      secret: owner.getSecret(),
      bundle: owner.getBundle(),
      sourceWallet: await owner.getSourceWallet(),
      remainderWallet: Wallet.create({ secret: owner.getSecret(), bundle: owner.getBundle(), token: 'USER' }),
      cellSlug: 'cell'
    })

    it.each(['one client', 'two clients'])('concurrent builds at one head end in one signature (%s)', async which => {
      const other = which === 'one client' ? client : newClient()
      other.setSecret(client.getSecret())
      // Neither build goes on before both have read the head
      let arrived = 0
      let open = (): void => {}
      const bothArrived = new Promise<void>(resolve => { open = resolve })
      for (const each of new Set([client, other])) {
        Object.assign(each, { lastMoleculeQuery: null })
        const read = each.queryContinuId.bind(each)
        vi.spyOn(each, 'queryContinuId').mockImplementation(async query => {
          const head = await read(query)
          if (++arrived === 2) open()
          await bothArrived
          return head
        })
      }
      const signed = signatures.length
      const builds = [client, other].map(async (each, i) => {
        const mutation = await each.createMoleculeMutation({ mutationClass: MutationCreateMeta })
        fill(mutation, `build-${i}`)
        return await each.executeQuery(mutation)
      })
      const results = await Promise.allSettled(builds)
      expect(arrived).toBe(2)
      expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(signatures).toHaveLength(signed + 1)
      expect(node.writes()).toHaveLength(2)
    })

    it.each(['createMoleculeMutation', 'the mutation class itself'])('a molecule the caller built and the SDK signs, through %s', async through => {
      const wrap = async (molecule: Molecule) => through === 'createMoleculeMutation'
        ? await client.createMoleculeMutation({ mutationClass: MutationCreateMeta, molecule })
        : new MutationCreateMeta(client.client(), client, molecule)
      const [one, two] = [await wrap(await outsideMolecule()), await wrap(await outsideMolecule())]
      const signed = signatures.length
      fill(one, 'one')
      expect(() => fill(two, 'two')).toThrow('signed but not sent')
      expect(signatures).toHaveLength(signed + 1)
      expect((await client.executeQuery(one))!.success()).toBe(true)
    })

    it('whatever bundle the molecule claims to belong to', async () => {
      const [one, two] = [await outsideMolecule(), await outsideMolecule()]
      two.bundle = 'c'.repeat(64)
      const signed = signatures.length
      fill(await client.createMoleculeMutation({ mutationClass: MutationCreateMeta, molecule: one }), 'one')
      const mislabelled = await client.createMoleculeMutation({ mutationClass: MutationCreateMeta, molecule: two })
      expect(() => fill(mislabelled, 'two')).toThrow('signed but not sent')
      expect(signatures).toHaveLength(signed + 1)
    })

    it('however the head spells the position', async () => {
      const handle = await refused(429, () => client.createMeta(meta('A')))
      const { address, position } = node.head!
      const signed = signatures.length
      node.head = { address, position: position.toUpperCase() }
      expect((await failureOf(client.createMeta(meta('B')))).recovery).toEqual(handle)
      expect((await failureOf(client.requestAuthToken({ secret: client.getSecret() }))).recovery).toEqual(handle)
      // Any other length is no head at all
      node.head = { address, position: `0${position}` }
      await expect(client.createMeta(meta('B'))).rejects.toThrow('not a usable USER wallet')
      expect(signatures).toHaveLength(signed)
    })

    it.each<[string, (position: string) => string]>([
      ['upper case', position => position.toUpperCase()],
      ['leading zeros', position => `00${position}`],
      ['no leading zeros', position => position.replace(/^0+/, '')]
    ])('however a source wallet from the caller spells it: %s', async (_label, spell) => {
      const secret = client.getSecret()
      const position = `00${Wallet.generatePosition().slice(2)}`
      const transfer = (at: string, amount: number) => {
        const sourceWallet = new Wallet({ secret, token: 'TEST', position: at, otsVersion: 1 })
        sourceWallet.balance = '10'
        return client.transferToken({ bundleHash: 'b'.repeat(64), token: 'TEST', amount, sourceWallet })
      }
      // The spellings are one key
      expect(new Wallet({ secret, token: 'TEST', position: spell(position), otsVersion: 1 }).address)
        .toBe(new Wallet({ secret, token: 'TEST', position, otsVersion: 1 }).address)
      const handle = await refused(429, () => transfer(position, 1))
      const signed = signatures.length
      expect((await failureOf(transfer(spell(position), 2))).recovery).toEqual(handle)
      expect(signatures).toHaveLength(signed)
    })

    it('however many molecules were decided since, when a lagging node names an early position', async () => {
      const { head } = node
      await client.createMeta(meta('early'))
      node.propose = ['rejectAfterMoving']
      const rejectedHead = node.head
      await client.createMeta(meta('rejected'))
      const decided = (i: number) => ({
        bundle: client.getBundle(), molecularHash: `h${i}`, atoms: [{ token: 'USER', isotope: 'M', position: `p${i}` }]
      })
      for (let i = 0; i < 10100; i++) acceptPosition(decided(i))
      const signed = signatures.length
      for (const early of [head, rejectedHead]) {
        node.head = early
        await expect(client.createMeta(meta('B'))).rejects.toThrow()
        await expect(client.requestAuthToken({ secret: client.getSecret() })).rejects.toThrow()
      }
      expect(signatures).toHaveLength(signed)
    })

    it('through a change of node, identity and cell, and a logout', async () => {
      const other = await fakeNode()
      extraNodes.push(other)
      const { head } = node
      const secret = client.getSecret()
      await client.createMeta(meta('A'))
      node.head = head
      other.head = head
      const signed = signatures.length
      const refusedStill = async () => {
        await expect(client.createMeta(meta('B'))).rejects.toThrow('already signed')
        expect(signatures).toHaveLength(signed)
      }
      client.setUri(other.uri)
      await refusedStill()
      client.setUri(node.uri)
      client.setSecret(generateSecret())
      client.setSecret(secret)
      await refusedStill()
      client.setCellSlug('other')
      await refusedStill()
      client.deinitialize()
      client.setSecret(secret)
      await refusedStill()
    })

    it('in both copies of the SDK when a program loads two', async () => {
      const handle = await refused(429, () => client.createMeta(meta('A')))
      vi.resetModules()
      const { default: Client } = await import('../../src/KnishIOClient')
      const second = new Client({ uri: node.uri, cellSlug: 'cell', logging: false, otsVersion: 1 })
      second.setSecret(client.getSecret())
      const sent = positions()
      const error = await failureOf(second.createMeta(meta('B')))
      expect([error.name, error.molecularHash]).toEqual(['UnknownOutcomeException', handle.molecularHash])
      expect(positions()).toEqual(sent)
    })
  })

  it('a login that was ever unknown stays unknown after a refused resubmit', async () => {
    node.propose = ['dropBeforeStoring']
    const { recovery } = await failureOf(client.requestAuthToken({ secret: client.getSecret() }))
    await refused(429, () => client.resubmit(recovery))
    expireToken(client)
    const sent = positions()
    const error = await failureOf(client.queryToken({ token: 'T' }))
    expect([error.molecularHash, error.attemptState]).toEqual([recovery.molecularHash, 'unknown'])
    expect(positions()).toEqual(sent)
  })

  it('a rejection carries the handle; resubmit is the way out when its reason has passed', async () => {
    node.propose = ['reject']
    const rejection = await client.createMeta(meta('A')) as ResponseProposeMolecule
    const recovery = rejection.recovery!
    expect(recovery.molecularHash).toBe(node.writes().at(-1)!.hash)
    expect(inspect(rejection.recovery, { depth: 9 })).not.toContain(recovery.recoverySecret)
    expect(Object.keys(rejection)).not.toContain('recovery')
    const guard = await failureOf(client.createMeta(meta('B')))
    expect(guard.recovery).toEqual(recovery)
    expect(guard.message).toContain('temporary')
    expect(guard.message).toContain('resubmit()')
    // The node has caught up and forgotten the attempt
    node.stored.delete(recovery.molecularHash)
    const again = await client.resubmit(recovery)
    expect([again.success(), again.recovery]).toEqual([true, undefined])
    expect((await client.createMeta(meta('B'))).success()).toBe(true)
  })

  it('a stale head that names an accepted position is not signed from', async () => {
    const { head } = node
    await client.createMeta(meta('A'))
    node.head = head
    const other = newClient()
    other.setSecret(client.getSecret())
    sign.mockClear()
    await expect(other.createMeta(meta('B'))).rejects.toThrow('already signed')
    expect(sign).not.toHaveBeenCalled()
  })

  it('a refused sign-in inside resubmit still hands back the handle of the write', async () => {
    const handle = await refused(401, () => client.createMeta(meta('A')))
    // The 401 ended the session, so resubmit signs in first
    expect(await refused(429, () => client.resubmit(handle))).toEqual(handle)
    expect((await client.resubmit(handle)).success()).toBe(true)
  })
})

describe('settling an unknown outcome', () => {
  const lose = async (mode: 'dropAfterStoring' | 'dropBeforeStoring' | 'pending'): Promise<RecoveryHandle> => {
    node.propose = [mode]
    const { recovery } = await failureOf(client.createMeta(meta('lost')))
    // As a caller would keep it
    return JSON.parse(JSON.stringify(recovery))
  }

  it('the next write proceeds when the head shows the earlier one was stored', async () => {
    await lose('dropAfterStoring')
    expect((await client.createMeta(meta('next'))).success()).toBe(true)
    const [lost, next] = node.writes()
    expect(next!.position).not.toBe(lost!.position)
  })

  it('nothing else is signed at the same position until it is settled; resubmit sends the same bytes', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    await client.createMeta(meta('first'))
    const handle = await lose('dropBeforeStoring')
    sign.mockClear()

    const refusal = await failureOf(client.createMeta(meta('next')))
    expect(refusal).toBeInstanceOf(UnknownOutcomeException)
    expect(refusal.molecularHash).toBe(handle.molecularHash)
    // A login would sign at that position too
    expect((await failureOf(client.requestAuthToken({ secret: client.getSecret() }))).molecularHash).toBe(handle.molecularHash)
    expect(sign).not.toHaveBeenCalled()
    expect(node.logins()).toHaveLength(1)

    expect(await client.resolveOutcome(handle)).toEqual({ status: 'unknown', reason: null })
    expect((await client.resubmit(handle)).success()).toBe(true)
    expect(sign).not.toHaveBeenCalled()
    const [, lost, again] = node.writes()
    expect(again!.body).toEqual(lost!.body)
    expect((await client.createMeta(meta('next'))).success()).toBe(true)
  })

  describe('with a handle restored in a new process', () => {
    // A new process: a new copy of the SDK's modules without the record the copies share
    let later: KnishIOClient

    const restored = async (mode: 'dropBeforeStoring' | 'pending'): Promise<RecoveryHandle> => {
      await client.requestAuthToken({ secret: client.getSecret() })
      const handle = await lose(mode)
      vi.resetModules()
      Reflect.deleteProperty(globalThis, Symbol.for('@wishknish/knishio-client-ts/identities/1'))
      const { default: Client } = await import('../../src/KnishIOClient')
      later = new Client({ uri: node.uri, cellSlug: 'cell', logging: false, otsVersion: 1 })
      later.setSecret(client.getSecret())
      return handle
    }

    it.each(['dropBeforeStoring', 'pending'] as const)('resolveOutcome holds the position while it is open (%s)', async mode => {
      const handle = await restored(mode)
      expect(['unknown', 'pending']).toContain((await later.resolveOutcome(handle)).status)
      expect((await failureOf(later.createMeta(meta('next')))).molecularHash).toBe(handle.molecularHash)
      expect(node.writes()).toHaveLength(1)
    })

    it.each([{ status: 401 }, { status: 503 }, 'dropBeforeStoring'] as any[])('a resubmit that ends in %o holds the position', async mode => {
      const handle = await restored('dropBeforeStoring')
      node.propose = ['normal', mode]
      await expect(later.resubmit(handle)).rejects.toThrow()
      expect((await failureOf(later.createMeta(meta('next')))).molecularHash).toBe(handle.molecularHash)
      expect(node.writes()).toHaveLength(2)
      expect((await later.resubmit(handle)).success()).toBe(true)
      expect((await later.createMeta(meta('next'))).success()).toBe(true)
    })

    it('refuses something that is not a handle', async () => {
      await expect(client.resolveOutcome({} as RecoveryHandle)).rejects.toThrow('not the recovery handle')
      await expect(client.resubmit({} as RecoveryHandle)).rejects.toThrow('not the recovery handle')
    })
  })

  describe('resubmit without a live session', () => {
    const loseWithSession = async (encrypt = false): Promise<RecoveryHandle> => {
      await client.requestAuthToken({ secret: client.getSecret(), encrypt })
      return await lose('dropBeforeStoring')
    }

    it.each([false, true])('signs in from a fresh AUTH wallet, sends the same bytes, and keeps no such session (encrypted: %s)', async encrypt => {
      const handle = await loseWithSession(encrypt)
      expireToken(client)
      const expired = client.getAuthToken()

      expect((await client.resubmit(handle)).success()).toBe(true)
      const [, login] = node.logins()
      expect(node.logins()).toHaveLength(2)
      expect(login!.body.variables.molecule.atoms[0].token).toBe('AUTH')
      expect(login!.position).not.toBe(handle.molecule.atoms[0].position)
      const [lost, again] = node.writes()
      expect(again!.body).toEqual(lost!.body)
      expect([again!.token, again!.encrypted]).toEqual(['token-2', encrypt])
      expect(client.getAuthToken()).toBe(expired)

      // The next operation signs in from the new head
      expect((await client.createMeta(meta('next'))).success()).toBe(true)
      expect(node.logins()).toHaveLength(3)
      expect(node.logins()[2]!.position).toBe(handle.molecule.atoms.find((atom: any) => atom.isotope === 'I').position)
    })

    it('needs the secret of the identity that signed it', async () => {
      const handle = await loseWithSession()
      client = newClient()
      client.setSecret(generateSecret())
      await expect(client.resubmit(handle)).rejects.toBeInstanceOf(UnauthenticatedException)
      expect(node.writes()).toHaveLength(1)
      expect(node.logins()).toHaveLength(1)
    })

    it('sends nothing when that sign-in is refused', async () => {
      const handle = await loseWithSession()
      expireToken(client)
      node.propose = ['reject']
      await expect(client.resubmit(handle)).rejects.toBeInstanceOf(AuthorizationRejectedException)
      expect(node.writes()).toHaveLength(1)
      expect((await failureOf(client.createMeta(meta('next')))).molecularHash).toBe(handle.molecularHash)
    })

    it('a login molecule is sent again without any session', async () => {
      await client.requestAuthToken({ secret: client.getSecret() })
      node.propose = ['dropBeforeStoring']
      const { recovery } = await failureOf(client.requestAuthToken({ secret: client.getSecret() }))
      expect((await client.resubmit(recovery)).success()).toBe(true)
      expect(node.logins().map(entry => entry.token)).toEqual([undefined, 'token-1', undefined])
    })
  })

  describe('when the node has forgotten a session the client believes in', () => {
    it.each([false, true])('resubmit is refused once, then signs in for the molecule and ends accepted (encrypted: %s)', async encrypt => {
      await client.requestAuthToken({ secret: client.getSecret(), encrypt })
      const handle = await lose('dropBeforeStoring')
      node.forgotten.add('token-1')

      const refusal = await failureOf(client.resubmit(handle))
      expect(refusal).not.toBeInstanceOf(UnknownOutcomeException)
      expect(refusal.message).toContain('Access token not recognized')
      expect((await failureOf(client.createMeta(meta('other')))).molecularHash).toBe(handle.molecularHash)
      expect(node.logins()).toHaveLength(1)

      expect((await client.resubmit(handle)).success()).toBe(true)
      expect((await client.createMeta(meta('next'))).success()).toBe(true)
      expect(node.logins().map(entry => entry.token)).toEqual([undefined, undefined, undefined])
      expect(node.stored.size).toBe(5)
    })

    it('the call after a refused one signs in again', async () => {
      await client.requestAuthToken({ secret: client.getSecret() })
      node.forgotten.add('token-1')
      await expect(client.queryToken({ token: 'T' })).rejects.toThrow('Access token not recognized')
      expect(node.logins()).toHaveLength(1)
      await client.queryToken({ token: 'T' })
      expect((await client.createMeta(meta('A'))).success()).toBe(true)
      expect(node.logins()).toHaveLength(2)
    })
  })

  it('no login the caller did not ask for starts while one is unresolved', async () => {
    await client.requestAuthToken({ secret: client.getSecret() })
    expireToken(client)
    node.propose = ['dropAfterStoring']
    const { recovery } = await failureOf(client.requestAuthToken({ secret: client.getSecret() }))
    for (const work of [client.queryToken({ token: 'T' }), client.createMeta(meta('A'))]) {
      expect((await failureOf(work)).molecularHash).toBe(recovery.molecularHash)
    }
    expect(node.logins()).toHaveLength(2)
    await client.resolveOutcome(recovery)
    expect((await client.createMeta(meta('A'))).success()).toBe(true)
  })

  it('resolves accepted, rejected and pending from the receipt, without a session, login or write', async () => {
    const accepted = await lose('dropAfterStoring')
    expect(await client.resolveOutcome(accepted)).toEqual({ status: 'accepted', reason: null })
    const pending = await lose('pending')
    expect(await client.resolveOutcome(pending)).toEqual({ status: 'pending', reason: null })
    node.stored.set(pending.molecularHash, { status: 'rejected', reason: 'Insufficient balance' })
    expect(await client.resolveOutcome(pending)).toEqual({ status: 'rejected', reason: 'Insufficient balance' })
    expect(node.writes()).toHaveLength(2)
    expect(node.logins()).toHaveLength(0)
    expect(node.ops('moleculeStatus')).toHaveLength(0)
    // Rejected is final, but the head has not moved: that position has signed its one molecule
    expect((await failureOf(client.createMeta(meta('next')))).molecularHash).toBe(pending.molecularHash)
    expect(node.writes()).toHaveLength(2)
  })

  it('a wrong secret falls back to the session; without either the outcome stays unknown', async () => {
    const handle = { ...await lose('dropAfterStoring'), recoverySecret: 'f'.repeat(64) }
    expect((await client.resolveOutcome(handle)).status).toBe('unknown')
    await client.requestAuthToken({ secret: client.getSecret() })
    expect((await client.resolveOutcome(handle)).status).toBe('accepted')
    expect(node.ops('moleculeStatus')).toHaveLength(1)
  })

  it('an older validator gives unknown, and causes no write or login', async () => {
    const handle = await lose('dropAfterStoring')
    node.old = true
    expect(await client.resolveOutcome(handle)).toEqual({ status: 'unknown', reason: null })
    expect(node.writes()).toHaveLength(1)
    expect(node.logins()).toHaveLength(0)
  })

  it('a lost first login is resolved, then replaced by a login from the new head', async () => {
    node.propose = ['dropAfterStoring']
    const secret = client.getSecret()
    const { recovery } = await failureOf(client.requestAuthToken({ secret }))
    expect(node.logins()).toHaveLength(1)
    expect(await client.resolveOutcome(recovery)).toEqual({ status: 'accepted', reason: null })
    await client.requestAuthToken({ secret })
    expect(node.logins()).toHaveLength(2)
    expect(node.logins()[1]!.position).toBe(recovery.molecule.atoms.find((atom: any) => atom.isotope === 'I').position)
    expect((await client.createMeta(meta('next'))).success()).toBe(true)
  })

  it('a lost pointer-signed login does not fall back to a second login', async () => {
    await client.createMeta(meta('first'))
    node.propose = ['dropBeforeStoring']
    await expect(client.requestAuthToken({ secret: client.getSecret() })).rejects.toBeInstanceOf(UnknownOutcomeException)
    expect(node.logins()).toHaveLength(1)
  })

  it('in an encrypted session the digest and the secret travel encrypted', async () => {
    await client.requestAuthToken({ secret: client.getSecret(), encrypt: true })
    const handle = await lose('dropAfterStoring')
    const [write] = node.writes()
    expect(write!.encrypted).toBe(true)
    expect(write!.body.extensions).toEqual({ knishioRecovery: recoveryDigest(handle.molecularHash, handle.recoverySecret) })
    expect((await client.resolveOutcome(handle)).status).toBe('accepted')
    expect(node.ops('RecoverMolecule').map(entry => entry.encrypted)).toEqual([true])
    expect((await client.createMeta(meta('next'))).success()).toBe(true)
  })

  it('never sends the secret over an unprotected connection', async () => {
    const handle = { ...await lose('dropAfterStoring'), uri: 'http://node.example/graphql' }
    const fetched = vi.spyOn(globalThis, 'fetch')
    expect((await client.resolveOutcome(handle)).status).toBe('unknown')
    expect(fetched).not.toHaveBeenCalled()
    expect(['https://node.example', 'wss://node.example', 'http://localhost:1', 'http://127.0.0.1:1', 'http://[::1]:1'].map(isProtectedUri)).toEqual([true, true, true, true, true])
    expect(['http://node.example', 'ws://node.example', 'http://localhost.example', 'http://127.0.0.1.example', 'nonsense'].map(isProtectedUri)).toEqual([false, false, false, false, false])
  })

  it('the digest matches the shared vector', () => {
    expect(recoveryDigest(
      '0340dad0f2eg0cb28e0ae95f218ed1c21b69c00150725da778993692cfgf70aa',
      '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
    )).toBe('18c0118e040558b2397ebf518dd0c7e26422e42749f9122cc01cd5dd1898edff')
  })
})

describe('subscriptions', () => {
  const streams = async () => {
    const socketClient = new KnishIOClient({ uri: node.uri, socket: { socketUri: node.socketUri }, logging: false })
    const events: string[] = []
    const one = await socketClient.subscribeCreateMolecule({ bundle: 'one', closure: () => events.push('one') })
    const two = await socketClient.subscribeCreateMolecule({ bundle: 'two', closure: () => events.push('two') })
    await until(() => node.streams.length === 2, 'both streams')
    const serverStream = (bundle: string) => node.streams.find(stream => stream.variables.bundle === bundle)!
    return { socketClient, events, handles: { one, two }, serverStream }
  }

  it.each([['one', 'two'], ['two', 'one']] as const)('stopping %s leaves %s running', async (first, second) => {
    const { events, handles, serverStream } = await streams()
    handles[first].unsubscribe()
    handles[first].unsubscribe()
    await until(() => !serverStream(first).active, 'the stopped stream')
    expect(serverStream(second).active).toBe(true)
    serverStream(second).push({ CreateMolecule: { molecularHash: 'h' } })
    await until(() => events.length === 1, 'the event')
    expect(events).toEqual([second])
    handles[second].unsubscribe()
    await until(() => !serverStream(second).active, 'the second stopped stream')
  })

  it('a node change leaves the earlier node\'s socket, and never gives it the new token', async () => {
    const other = await fakeNode()
    extraNodes.push(other)
    const socketClient = new KnishIOClient({ uri: node.uri, socket: { socketUri: node.socketUri }, logging: false, otsVersion: 1 })
    const secret = generateSecret()
    const subscribe = () => socketClient.subscribeCreateMolecule({ bundle: 'x', closure: () => {} })
    await socketClient.requestAuthToken({ secret })
    await subscribe()
    await until(() => node.streams.length === 1, 'the stream')

    socketClient.setUri(other.uri)
    await until(() => !node.streams[0]!.active, 'the stopped stream')
    await socketClient.requestAuthToken({ secret })
    await expect(subscribe()).rejects.toThrow('setSocketUri')
    socketClient.setSocketUri(other.socketUri)
    await subscribe()
    await until(() => other.streams.length === 1, 'the stream at the new node')
    expect([node.socketTokens.length, other.socketTokens.length]).toEqual([1, 1])
    socketClient.unsubscribeAll()

    // Back at the first node its own socket is used again
    socketClient.setUri(node.uri)
    await subscribe()
    await until(() => node.streams.length === 2, 'the second stream')
    expect(other.streams).toHaveLength(1)
    socketClient.unsubscribeAll()
  })

  it('unsubscribeAll stops every stream', async () => {
    const { socketClient, serverStream } = await streams()
    socketClient.unsubscribeAll()
    await until(() => !serverStream('one').active && !serverStream('two').active, 'both stopped streams')
  })
})
