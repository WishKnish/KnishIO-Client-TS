/**
 * ML-DSA-87 cross-SDK vectors (docs/ML_DSA_SPECIFICATION.md): seed key generation, deterministic,
 * fixed-rnd and context signatures, verification (including NIST ACVP samples) and the wallet
 * identity derived under the `KnishIO-ML-DSA-87|` tag.
 *
 * The suite reads tests/fixtures/mldsa-vectors.json, vendored from the shared master
 * (scripts/sync-cross-sdk-fixtures.sh; produced by scripts/gen-mldsa-vectors.mjs); a missing or
 * unparsable fixture fails the file. With `KNISHIO_KCORE_MLDSA=require` (set only where a kcore 0.3.0+
 * binding is loaded, e.g. through `KNISHIO_KCORE_MODULE`) kcore must run ML-DSA; `KNISHIO_KCORE=require`
 * alone does not demand it, because kcore 0.2.x has no ML-DSA and the SDK then uses @noble/post-quantum.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import Wallet from '../../src/core/Wallet'
import * as kcore from '../../src/libraries/kcore'
import * as mldsa from '../../src/libraries/mldsa'

type Named = { name: string }
type MlDsaVectors = {
  keygen: { tests: Array<Named & { seed: string, expectedPublicKey: string, expectedSecretKey: string }> }
  sign_deterministic: { tests: Array<Named & { seed: string, message: string, expectedSignature: string }> }
  sign_rnd: { tests: Array<Named & { seed: string, message: string, rnd: string, expectedSignature: string }> }
  verify: { tests: Array<Named & { publicKey: string, message: string, signature: string, expectedValid: boolean }> }
  wallet_identity: { tests: Array<Named & { secret: string, token: string, position: string, otsVersion: 1 | 2, expectedSeed: string, expectedPublicKey: string }> }
  sign_context: { tests: Array<Named & { seed: string, message: string, context: string, expectedSignature: string }> }
  verify_context: { tests: Array<Named & { publicKey: string, message: string, context: string, signature: string, expectedValid: boolean }> }
  acvp_keygen: { tests: Array<Named & { seed: string, expectedPublicKey: string }> }
  acvp_sigver: { tests: Array<Named & { publicKey: string, message: string, context: string, signature: string, expectedValid: boolean, reason: string }> }
}

const fixture: { vectors: MlDsaVectors } = JSON.parse(readFileSync(resolve(__dirname, '../fixtures/mldsa-vectors.json'), 'utf8'))
const vectors = fixture.vectors

const hex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'hex'))
const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const names = (section: keyof MlDsaVectors): string[] => vectors[section].tests.map(t => t.name)
const kcoreMlDsaRequired = process.env.KNISHIO_KCORE_MLDSA === 'require'

describe('ML-DSA-87 vector sections', () => {
  it('hold exactly the expected cases, in order', () => {
    expect(names('keygen')).toEqual(['seed_counting', 'seed_zero', 'seed_ff'])
    expect(names('sign_deterministic')).toEqual(['empty_message', 'ascii_probe', 'kilobyte'])
    expect(names('sign_rnd')).toEqual(['ascii_probe_rnd07', 'kilobyte_rnd_counting'])
    expect(names('verify')).toEqual([
      'valid', 'message_changed', 'signature_first_byte', 'signature_middle_byte', 'signature_last_byte',
      'signature_truncated', 'signature_extended', 'signature_empty', 'wrong_public_key', 'public_key_truncated'
    ])
    expect(names('wallet_identity')).toEqual([
      'hex_secret_user_v1', 'hex_secret_user_v2', 'nonhex_secret_test_v1', 'nonhex_secret_test_v2',
      'hex_secret_empty_token_v1', 'hex_secret_empty_token_v2'
    ])
    expect(names('sign_context')).toEqual(['context_ascii', 'context_255', 'context_one_byte_empty_message'])
    expect(names('verify_context')).toEqual([
      'valid', 'context_missing', 'context_changed', 'context_too_long', 'empty_context_signature_with_context'
    ])
    expect(names('acvp_keygen')).toEqual([
      'tc51', 'tc52', 'tc53', 'tc54', 'tc55', 'tc56', 'tc57', 'tc58', 'tc59', 'tc60', 'tc61', 'tc62', 'tc63',
      'tc64', 'tc65', 'tc66', 'tc67', 'tc68', 'tc69', 'tc70', 'tc71', 'tc72', 'tc73', 'tc74', 'tc75'
    ])
    expect(names('acvp_sigver')).toEqual([
      'tc61', 'tc62', 'tc63', 'tc64', 'tc65', 'tc66', 'tc67', 'tc68', 'tc69', 'tc70', 'tc71', 'tc72', 'tc73',
      'tc74', 'tc75'
    ])
  })

  it('kcore runs ML-DSA when required', () => {
    if (!kcoreMlDsaRequired) {
      return
    }
    expect(kcore.backend()).not.toBeNull()
    expect(kcore.mldsa87Keypair(hex(vectors.keygen.tests[0].seed))).not.toBeNull()
  })
})

describe('ML-DSA-87 keygen', () => {
  it.each(vectors.keygen.tests)('$name', (vector) => {
    const seed = hex(vector.seed)
    expect(toHex(mldsa.publicKeyFromSeed(seed))).toBe(vector.expectedPublicKey)
    const noble = ml_dsa87.keygen(seed)
    expect(toHex(noble.publicKey)).toBe(vector.expectedPublicKey)
    expect(toHex(noble.secretKey)).toBe(vector.expectedSecretKey)
    const viaKcore = kcore.mldsa87Keypair(seed)
    if (viaKcore !== null) {
      expect(toHex(viaKcore.secretKey)).toBe(vector.expectedSecretKey)
    }
  })

  it.each(vectors.acvp_keygen.tests)('ACVP $name', (vector) => {
    expect(toHex(mldsa.publicKeyFromSeed(hex(vector.seed)))).toBe(vector.expectedPublicKey)
  })
})

describe('ML-DSA-87 deterministic signatures', () => {
  const cases: Array<Named & { seed: string, message: string, context?: string, expectedSignature: string }> =
    [...vectors.sign_deterministic.tests, ...vectors.sign_context.tests]
  it.each(cases)('$name', (vector) => {
    const signature = mldsa.signDeterministic(hex(vector.seed), hex(vector.message), hex(vector.context ?? ''))
    expect(toHex(signature)).toBe(vector.expectedSignature)
  })
})

describe('ML-DSA-87 fixed-rnd signatures', () => {
  it.each(vectors.sign_rnd.tests)('$name', (vector) => {
    const message = hex(vector.message)
    const rnd = hex(vector.rnd)
    const { secretKey } = ml_dsa87.keygen(hex(vector.seed))
    expect(toHex(ml_dsa87.sign(message, secretKey, { extraEntropy: rnd }))).toBe(vector.expectedSignature)
    const viaKcore = kcore.mldsa87Sign(secretKey, message, rnd, null)
    if (kcoreMlDsaRequired) {
      expect(viaKcore).not.toBeNull()
    }
    if (viaKcore !== null) {
      expect(toHex(viaKcore)).toBe(vector.expectedSignature)
    }
  })
})

describe('ML-DSA-87 hedged signatures', () => {
  const seed = hex(vectors.keygen.tests[0].seed)
  const publicKey = hex(vectors.keygen.tests[0].expectedPublicKey)
  const message = new TextEncoder().encode('KnishIO ML-DSA hedged')
  const contexts: Array<[string, Uint8Array]> = [
    ['empty', new Uint8Array(0)],
    ['ascii', new TextEncoder().encode('KnishIO-ML-DSA-test')]
  ]

  it.each(contexts)('%s context', (_, context) => {
    const hedged = mldsa.sign(seed, message, context)
    expect(hedged).toHaveLength(mldsa.SIGNATURE_BYTES)
    expect(mldsa.verify(publicKey, message, hedged, context)).toBe(true)
    expect(mldsa.verify(publicKey, message, hedged, new TextEncoder().encode('another context'))).toBe(false)
    expect(toHex(hedged)).not.toBe(toHex(mldsa.signDeterministic(seed, message, context)))
  })

  it('a context over 255 bytes is rejected', () => {
    const tooLong = new Uint8Array(mldsa.CONTEXT_MAX_BYTES + 1)
    expect(() => mldsa.sign(seed, message, tooLong)).toThrow(TypeError)
    expect(() => mldsa.signDeterministic(seed, message, tooLong)).toThrow(TypeError)
    expect(mldsa.verify(publicKey, message, mldsa.signDeterministic(seed, message), tooLong)).toBe(false)
  })
})

describe('ML-DSA-87 verification', () => {
  const cases: Array<Named & { publicKey: string, message: string, context?: string, signature: string, expectedValid: boolean }> =
    [...vectors.verify.tests, ...vectors.verify_context.tests]
  it.each(cases)('$name', (vector) => {
    const valid = mldsa.verify(hex(vector.publicKey), hex(vector.message), hex(vector.signature), hex(vector.context ?? ''))
    expect(valid).toBe(vector.expectedValid)
  })

  it.each(vectors.acvp_sigver.tests)('ACVP $name', (vector) => {
    const valid = mldsa.verify(hex(vector.publicKey), hex(vector.message), hex(vector.signature), hex(vector.context))
    expect(valid).toBe(vector.expectedValid)
  })
})

describe('ML-DSA-87 wallet identity', () => {
  it.each(vectors.wallet_identity.tests)('$name', (vector) => {
    const { secret, token, position, otsVersion } = vector
    const wallet = new Wallet({ secret, token, position, otsVersion })
    const publicKeyB64 = wallet.getMlDsaPublicKey()
    expect(publicKeyB64).toBe(vector.expectedPublicKey)
    expect(Buffer.from(mldsa.publicKeyFromSeed(hex(vector.expectedSeed))).toString('base64')).toBe(vector.expectedPublicKey)
    const publicKey = new Uint8Array(Buffer.from(publicKeyB64 as string, 'base64'))
    const message = new TextEncoder().encode(`wallet ${vector.name}`)
    const first = wallet.signMlDsa(message)
    const second = wallet.signMlDsa(message)
    expect(mldsa.verify(publicKey, message, first)).toBe(true)
    expect(mldsa.verify(publicKey, message, second)).toBe(true)
    expect(toHex(first)).not.toBe(toHex(second))
  })

  it('a wallet without a key has no ML-DSA identity', () => {
    const wallet = new Wallet({ secret: null, token: 'USER', position: vectors.wallet_identity.tests[0].position })
    expect(wallet.key).toBeFalsy()
    expect(wallet.getMlDsaPublicKey()).toBeNull()
    expect(() => wallet.signMlDsa(new Uint8Array(1))).toThrow(/needs a wallet with a key/)
  })
})
