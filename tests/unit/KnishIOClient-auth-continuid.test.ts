/**
 * Regression: the first non-auth molecule after a profile authorization must
 * be signed from the server's ContinuID position, not from the auth
 * molecule's cached USER remainder wallet.
 *
 * From validator 0.5.0 (two-tier rejection model) an UNPROVEN re-auth — a U+I
 * molecule signed from a fresh random AUTH position for a bundle that already
 * has a ContinuID pointer — no longer executes its I-atom: no USER wallet is
 * created at the remainder position and the pointer does not move. Chaining
 * from that remainder is rejected with "Wallet not found" / "Signer address
 * mismatch". Querying ContinuID is correct against every validator version.
 *
 * Fully offline: the GraphQL transport is stubbed, while the real
 * MutationRequestAuthorization / QueryContinuId execute paths run so that
 * lastMoleculeQuery.response() is populated exactly as it is in production.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import KnishIOClient from '../../src/KnishIOClient'
import AuthToken from '../../src/AuthToken'
import Molecule from '../../src/core/Molecule'
import Wallet from '../../src/core/Wallet'
import { AuthorizationRejectedException, InvalidResponseException, WalletCredentialException, WrongTokenTypeException } from '../../src/exception'
import { generateBundleHash, generateSecret } from '../../src/libraries/crypto'

const CONTINUID_POSITION = 'c0ffee0000000000c0ffee0000000000c0ffee0000000000c0ffee0000000000'
/** The head after a molecule signed at CONTINUID_POSITION has used it */
const NEXT_POSITION = 'decaf00000000000decaf00000000000decaf00000000000decaf00000000000'

describe('KnishIOClient::requestProfileAuthToken → createMolecule source wallet', () => {
  let client: KnishIOClient
  let secret: string

  beforeEach(async () => {
    secret = generateSecret()
    const bundle = generateBundleHash(secret)
    const headAt = (position: string) => ({
      data: {
        ContinuId: {
          address: new Wallet({ secret, token: 'USER', position }).address,
          bundleHash: bundle,
          tokenSlug: 'USER',
          position,
          batchId: null,
          characters: null,
          pubkey: null,
          amount: 0
        }
      }
    })

    client = new KnishIOClient({
      uri: 'https://test.local/graphql',
      cellSlug: 'test',
      logging: false
    })

    const transport = client.client()
    vi.spyOn(transport, 'mutate').mockImplementation(answer('accepted'))
    vi.spyOn(transport, 'query')
      .mockResolvedValueOnce(headAt(CONTINUID_POSITION))
      .mockResolvedValue(headAt(NEXT_POSITION))

    await client.requestProfileAuthToken({ secret, encrypt: false })
  })

  it('drops the auth mutation as the carry-forward anchor', () => {
    // Compare by identity: printing the retained mutation would dump its whole signed molecule.
    const anchor: unknown = Reflect.get(client, 'lastMoleculeQuery')
    expect(anchor === null, 'lastMoleculeQuery must not keep the auth mutation after authorization').toBe(true)
  })

  it('signs the next molecule from the ContinuID position, not the auth remainder', async () => {
    const authRemainderPosition = client.getRemainderWallet()!.position
    expect(authRemainderPosition).not.toBe(NEXT_POSITION)

    const getSourceWalletSpy = vi.spyOn(client, 'getSourceWallet')
    const molecule = await client.createMolecule({})

    expect(getSourceWalletSpy).toHaveBeenCalledTimes(1)
    expect(molecule.sourceWallet!.position).toBe(NEXT_POSITION)
  })
})

type ProposedAtom = {
  isotope: string
  token: string
  position: string
  walletAddress: string
  meta: { key: string, value: unknown }[]
}

type ContinuIdStub = {
  address: string | null
  tokenSlug: string
  position: string | null
} | null

/** The node's decision on a proposal, for the hash it was sent */
function answer (status: 'accepted' | 'rejected') {
  return async (request: { variables?: any }): Promise<any> => ({
    data: {
      ProposeMolecule: {
        molecularHash: request.variables.molecule.molecularHash,
        status,
        reason: status === 'rejected' ? 'stub rejection' : null,
        payload: status === 'accepted'
          ? JSON.stringify({
            token: 'stub-auth-token',
            time: Math.floor(Date.now() / 1000) + 3600,
            encrypt: 'false',
            key: 'stub-server-pubkey'
          })
          : null
      }
    }
  })
}

/**
 * Profile login against a stubbed transport. `statuses` answers each proposal in order; the
 * ContinuID query answers `continuId` (the validator's reply for the bundle).
 */
function stubbedClient (secret: string, continuId: ContinuIdStub, statuses: ('accepted' | 'rejected')[]) {
  const client = new KnishIOClient({
    uri: 'https://test.local/graphql',
    cellSlug: 'test',
    logging: false
  })
  const transport = client.client()
  const mutate = vi.spyOn(transport, 'mutate')
  for (const status of statuses) {
    mutate.mockImplementationOnce(answer(status))
  }
  const query = vi.spyOn(transport, 'query').mockResolvedValue({
    data: {
      ContinuId: continuId && {
        ...continuId,
        bundleHash: generateBundleHash(secret),
        batchId: null,
        characters: null,
        pubkey: null,
        amount: 0
      }
    }
  })
  return { client, mutate, query }
}

/** Atoms of the `call`-th proposal: an authorization molecule is always [U signer, I ContinuID]. */
function proposedAtoms (mutate: { mock: { calls: unknown[][] } }, call: number): [ProposedAtom, ProposedAtom] {
  const params = mutate.mock.calls[call]?.[0] as { variables: { molecule: { atoms: [ProposedAtom, ProposedAtom] } } }
  return params.variables.molecule.atoms
}

function metaValue (atom: ProposedAtom, key: string): unknown {
  return atom.meta.find(entry => entry.key === key)?.value
}

describe('KnishIOClient::requestProfileAuthToken — proven re-login from the ContinuID pointer', () => {
  let secret: string
  let pointerAddress: string

  beforeEach(() => {
    secret = generateSecret()
    pointerAddress = new Wallet({ secret, token: 'USER', position: CONTINUID_POSITION }).address!
  })

  it('signs a returning login with the USER wallet at the pointer, in a single proposal', async () => {
    const { client, mutate } = stubbedClient(secret, {
      address: pointerAddress, tokenSlug: 'USER', position: CONTINUID_POSITION
    }, ['accepted'])

    await client.requestProfileAuthToken({ secret, encrypt: false })

    expect(mutate).toHaveBeenCalledTimes(1)
    const [signer, continuId] = proposedAtoms(mutate, 0)
    expect(signer.isotope).toBe('U')
    expect(signer.token).toBe('USER')
    expect(signer.position).toBe(CONTINUID_POSITION)
    expect(signer.walletAddress).toBe(pointerAddress)
    expect(continuId.isotope).toBe('I')
    expect(continuId.token).toBe('USER')
    expect(metaValue(continuId, 'previousPosition')).toBe(CONTINUID_POSITION)
    expect(continuId.position).not.toBe(CONTINUID_POSITION)

    // The token is bound to the pointer wallet, whose ML-KEM key the auth advertised.
    const tokenWallet = client.getAuthToken()!.getWallet()!
    expect(tokenWallet.token).toBe('USER')
    expect(tokenWallet.position).toBe(CONTINUID_POSITION)
    expect(metaValue(signer, 'walletPubkey')).toBe(tokenWallet.pubkey)
  })

  it('asks for the USER ContinuID wallet, not the newest wallet of any token', async () => {
    const { client, query } = stubbedClient(secret, {
      address: pointerAddress, tokenSlug: 'USER', position: CONTINUID_POSITION
    }, ['accepted'])

    await client.requestProfileAuthToken({ secret, encrypt: false })

    expect(query).toHaveBeenCalledTimes(1)
    const params = query.mock.calls[0]?.[0] as { variables: Record<string, unknown> }
    expect(params.variables).toEqual({ bundle: generateBundleHash(secret), token: 'USER' })
  })

  it('signs from a fresh AUTH wallet when the identity has no ContinuID wallet', async () => {
    const { client, mutate } = stubbedClient(secret, null, ['accepted'])

    await client.requestProfileAuthToken({ secret, encrypt: false })

    expect(mutate).toHaveBeenCalledTimes(1)
    const [signer] = proposedAtoms(mutate, 0)
    expect(signer.isotope).toBe('U')
    expect(signer.token).toBe('AUTH')
    expect(signer.position).not.toBe(CONTINUID_POSITION)
    expect(client.getAuthToken()!.getWallet()!.token).toBe('AUTH')
  })

  it('signs and proposes nothing when the secret does not derive the ContinuID wallet', async () => {
    const address = new Wallet({ secret: generateSecret(), token: 'USER', position: CONTINUID_POSITION }).address
    const { client, mutate } = stubbedClient(secret, { address, tokenSlug: 'USER', position: CONTINUID_POSITION }, ['accepted'])
    const sign = vi.spyOn(Molecule.prototype, 'sign')

    try {
      await expect(client.requestProfileAuthToken({ secret, encrypt: false })).rejects.toBeInstanceOf(WalletCredentialException)
      expect(sign).not.toHaveBeenCalled()
    } finally {
      sign.mockRestore()
    }
    expect(mutate).not.toHaveBeenCalled()
    expect(client.getAuthToken()).toBeNull()
  })

  for (const [headVersion, clientVersion] of [[1, 1], [1, 2], [2, 1], [2, 2]] as const) {
    it(`signs from a ContinuID wallet derived at OTS version ${headVersion} with a client at version ${clientVersion}`, async () => {
      const address = new Wallet({ secret, token: 'USER', position: CONTINUID_POSITION, otsVersion: headVersion }).address!
      const { client, mutate } = stubbedClient(secret, { address, tokenSlug: 'USER', position: CONTINUID_POSITION }, ['accepted'])
      client.setOtsVersion(clientVersion)

      await client.requestProfileAuthToken({ secret, encrypt: false })

      expect(mutate).toHaveBeenCalledTimes(1)
      const [signer] = proposedAtoms(mutate, 0)
      expect([signer.token, signer.position, signer.walletAddress]).toEqual(['USER', CONTINUID_POSITION, address])
    })
  }

  const invalidPointers: [string, () => ContinuIdStub][] = [
    ['a non-USER wallet', () => ({ address: pointerAddress, tokenSlug: 'AUTH', position: CONTINUID_POSITION })],
    ['an empty position', () => ({ address: pointerAddress, tokenSlug: 'USER', position: '' })],
    ['no address', () => ({ address: null, tokenSlug: 'USER', position: CONTINUID_POSITION })]
  ]
  for (const [label, continuId] of invalidPointers) {
    it(`signs and proposes nothing when the query returns ${label}`, async () => {
      const { client, mutate } = stubbedClient(secret, continuId(), [])

      await expect(client.requestProfileAuthToken({ secret, encrypt: false })).rejects.toBeInstanceOf(InvalidResponseException)

      expect(mutate).not.toHaveBeenCalled()
      expect(client.getAuthToken()).toBeNull()
    })
  }

  it('falls back to the AUTH login exactly once when the pointer-signed login is rejected', async () => {
    const { client, mutate } = stubbedClient(secret, {
      address: pointerAddress, tokenSlug: 'USER', position: CONTINUID_POSITION
    }, ['rejected', 'accepted'])

    await client.requestProfileAuthToken({ secret, encrypt: false })

    expect(mutate).toHaveBeenCalledTimes(2)
    expect(proposedAtoms(mutate, 0)[0].token).toBe('USER')
    expect(proposedAtoms(mutate, 1)[0].token).toBe('AUTH')
    expect(client.getAuthToken()!.getWallet()!.token).toBe('AUTH')
  })

  it('raises the authorization rejection when the fallback is rejected too, after two proposals', async () => {
    const { client, mutate } = stubbedClient(secret, {
      address: pointerAddress, tokenSlug: 'USER', position: CONTINUID_POSITION
    }, ['rejected', 'rejected'])

    await expect(client.requestProfileAuthToken({ secret, encrypt: false }))
      .rejects.toBeInstanceOf(AuthorizationRejectedException)
    expect(mutate).toHaveBeenCalledTimes(2)
    expect(proposedAtoms(mutate, 1)[0].token).toBe('AUTH')
    expect(client.getAuthToken()).toBeNull()
  })

  it('propagates a ContinuID query failure without proposing anything', async () => {
    const { client, mutate, query } = stubbedClient(secret, null, [])
    query.mockRejectedValue(new Error('network down'))

    await expect(client.requestProfileAuthToken({ secret, encrypt: false })).rejects.toThrow('network down')
    expect(mutate).not.toHaveBeenCalled()
  })
})

/** A token that `executeQuery` treats as expired, so the next request refreshes the login. */
function expiredToken (secret: string): AuthToken {
  return AuthToken.create(
    { token: 'expired', expiresAt: Math.floor(Date.now() / 1000) - 60, pubkey: 'stub-server-pubkey', encrypt: false },
    new Wallet({ secret, token: 'AUTH' })
  )
}

describe('KnishIOClient token refresh', () => {
  let secret: string
  let pointer: ContinuIdStub

  beforeEach(() => {
    secret = generateSecret()
    pointer = {
      address: new Wallet({ secret, token: 'USER', position: CONTINUID_POSITION }).address!,
      tokenSlug: 'USER',
      position: CONTINUID_POSITION
    }
  })

  it('still refreshes an expired token by the next request after a rejected login', async () => {
    const { client, mutate, query } = stubbedClient(secret, pointer, ['rejected', 'rejected', 'accepted'])

    await expect(client.requestAuthToken({ secret, encrypt: false }))
      .rejects.toBeInstanceOf(AuthorizationRejectedException)
    expect(mutate).toHaveBeenCalledTimes(2)

    // The rejected login has used the old head, so the ledger names another one
    query.mockResolvedValue({
      data: {
        ContinuId: {
          address: new Wallet({ secret, token: 'USER', position: NEXT_POSITION }).address,
          bundleHash: generateBundleHash(secret),
          tokenSlug: 'USER',
          position: NEXT_POSITION
        }
      }
    })

    // The next request sees an expired token and logs in again before it runs.
    client.setAuthToken(expiredToken(secret))
    await client.queryContinuId({ bundle: generateBundleHash(secret), token: 'USER' })

    expect(mutate).toHaveBeenCalledTimes(3)
    expect(proposedAtoms(mutate, 2)[0].token).toBe('USER')
    expect(proposedAtoms(mutate, 2)[0].position).toBe(NEXT_POSITION)
    expect(client.getAuthToken()!.isExpired()).toBe(false)
  })

  it('is not started by the requests of a direct requestProfileAuthToken', async () => {
    const { client, mutate } = stubbedClient(secret, pointer, ['accepted', 'accepted'])
    client.setAuthToken(expiredToken(secret))

    await client.requestProfileAuthToken({ secret, encrypt: false })

    expect(mutate).toHaveBeenCalledTimes(1)
    expect(proposedAtoms(mutate, 0)[0].token).toBe('USER')
    expect(client.getAuthToken()!.isExpired()).toBe(false)
  })

  it('is not started by the request of a direct requestGuestAuthToken', async () => {
    const { client, mutate } = stubbedClient(secret, pointer, [])
    mutate.mockResolvedValue({
      data: {
        AccessToken: { token: 'guest', pubkey: 'stub-server-pubkey', expiresAt: Math.floor(Date.now() / 1000) + 3600 }
      }
    })
    client.setAuthToken(expiredToken(secret))

    await client.requestGuestAuthToken({ cellSlug: 'test', encrypt: false })

    expect(mutate).toHaveBeenCalledTimes(1)
  })
})

describe('Authorization molecules signed from a USER wallet', () => {
  const authMolecule = (secret: string, token: string): Molecule => {
    const molecule = new Molecule({
      secret,
      sourceWallet: new Wallet({ secret, token, position: CONTINUID_POSITION }),
      remainderWallet: Wallet.create({ secret, bundle: generateBundleHash(secret) })
    })
    molecule.initAuthorization({ meta: { encrypt: 'false' } })
    molecule.sign({})
    return molecule
  }

  it('pass the local U-isotope check for USER and AUTH, and still fail for any other token', () => {
    const secret = generateSecret()
    expect(authMolecule(secret, 'USER').check()).toBe(true)
    expect(authMolecule(secret, 'AUTH').check()).toBe(true)
    expect(() => authMolecule(secret, 'TEST').check()).toThrow(WrongTokenTypeException)
  })

  it('restore from a session snapshot with the same token, address and ML-KEM key', () => {
    const secret = generateSecret()
    const wallet = new Wallet({ secret, token: 'USER', position: CONTINUID_POSITION })
    const snapshot = AuthToken.create(
      { token: 'T', expiresAt: 9999999999, pubkey: 'stub-server-pubkey', encrypt: true },
      wallet
    ).toSnapshot()

    const restored = AuthToken.restore(snapshot, secret).getWallet()!
    expect(restored.token).toBe('USER')
    expect(restored.address).toBe(wallet.address)
    expect(restored.pubkey).toBe(wallet.pubkey)

    // A snapshot persisted before the token was recorded can only be an AUTH session.
    const { token: _token, ...legacyWallet } = snapshot.wallet!
    const legacy = AuthToken.restore({ ...snapshot, wallet: legacyWallet }, secret).getWallet()!
    expect(legacy.token).toBe('AUTH')
    expect(legacy.address).toBe(new Wallet({ secret, token: 'AUTH', position: CONTINUID_POSITION }).address)
  })
})
