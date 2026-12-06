/**
 * ML-DSA-87 (FIPS 204, pure variant, external interface) primitives; see docs/ML_DSA_SPECIFICATION.md.
 *
 * The private key is the 32-byte key-generation seed. Every operation takes an optional context
 * string of 0 to 255 bytes (empty by default). `sign` is hedged (32 fresh random bytes per
 * signature); `signDeterministic` is the FIPS 204 deterministic variant. kcore (KnishIO-Crypto-Core
 * 0.3.0 or later through `@wishknish/knishio-kcore`) runs when it loads and has ML-DSA; otherwise
 * `@noble/post-quantum` does, with byte-identical keys and deterministic signatures.
 */
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import * as kcore from './kcore'

export const SEED_BYTES = 32
export const PUBLIC_KEY_BYTES = 2592
export const SIGNATURE_BYTES = 4627
export const CONTEXT_MAX_BYTES = 255

const EMPTY = new Uint8Array(0)
const ZERO_RND = new Uint8Array(32)

function checkSeed(seed: Uint8Array): void {
  if (!(seed instanceof Uint8Array) || seed.length !== SEED_BYTES) {
    throw new TypeError(`ML-DSA-87 seed must be a Uint8Array of ${SEED_BYTES} bytes`)
  }
}

function checkMessage(message: Uint8Array): void {
  if (!(message instanceof Uint8Array)) {
    throw new TypeError('ML-DSA-87 message must be a Uint8Array')
  }
}

function keypair(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  return kcore.mldsa87Keypair(seed) ?? ml_dsa87.keygen(seed)
}

/** The 2592-byte public key of a 32-byte seed. */
export function publicKeyFromSeed(seed: Uint8Array): Uint8Array {
  checkSeed(seed)
  const { publicKey, secretKey } = keypair(seed)
  secretKey.fill(0)
  return publicKey
}

function signWith(seed: Uint8Array, message: Uint8Array, context: Uint8Array, deterministic: boolean): Uint8Array {
  checkSeed(seed)
  checkMessage(message)
  if (!(context instanceof Uint8Array) || context.length > CONTEXT_MAX_BYTES) {
    throw new TypeError(`ML-DSA-87 context must be a Uint8Array of at most ${CONTEXT_MAX_BYTES} bytes`)
  }
  const { secretKey } = keypair(seed)
  try {
    return kcore.mldsa87Sign(secretKey, message, deterministic ? ZERO_RND : null, context) ??
      ml_dsa87.sign(message, secretKey, deterministic ? { extraEntropy: false, context } : { context })
  } finally {
    secretKey.fill(0)
  }
}

/**
 * Hedged ML-DSA-87 signature (4627 bytes, 32 fresh random bytes per call) of `message` under
 * `context` (0 to 255 bytes). Throws `TypeError` for a wrong-length seed or a context over 255 bytes.
 */
export function sign(seed: Uint8Array, message: Uint8Array, context: Uint8Array = EMPTY): Uint8Array {
  return signWith(seed, message, context, false)
}

/**
 * FIPS 204 deterministic ML-DSA-87 signature (4627 bytes, `rnd` = 32 zero bytes): the same inputs
 * always give the same signature. FIPS 204 recommends the hedged variant (`sign`) where
 * side-channel attacks are a concern; use this one only when reproducible signatures are required.
 * Throws `TypeError` for a wrong-length seed or a context over 255 bytes.
 */
export function signDeterministic(seed: Uint8Array, message: Uint8Array, context: Uint8Array = EMPTY): Uint8Array {
  return signWith(seed, message, context, true)
}

/**
 * False for an invalid signature, a public key or signature of the wrong length, or a context
 * over 255 bytes; never throws.
 */
export function verify(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
  context: Uint8Array = EMPTY
): boolean {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== PUBLIC_KEY_BYTES ||
    !(signature instanceof Uint8Array) || signature.length !== SIGNATURE_BYTES ||
    !(message instanceof Uint8Array) || !(context instanceof Uint8Array) || context.length > CONTEXT_MAX_BYTES) {
    return false
  }
  const viaKcore = kcore.mldsa87Verify(publicKey, message, signature, context)
  if (viaKcore !== null) {
    return viaKcore
  }
  try {
    return ml_dsa87.verify(signature, message, publicKey, { context })
  } catch {
    return false
  }
}
