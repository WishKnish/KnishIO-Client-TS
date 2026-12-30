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

import { shake256 } from '@/libraries/crypto'
import { bufferToHexString } from '@/libraries/strings'

/**
 * What a caller needs to settle a proposal whose outcome is unknown. Plain data: it can be stored
 * as JSON and passed back later to `resolveOutcome` or `resubmit`. It holds a secret and a signed
 * molecule, so keep it where you keep other credentials.
 */
export interface RecoveryHandle {
  /** Hash of the molecule, computed locally before it was sent */
  molecularHash: string
  /** Single-attempt secret that authorizes asking about this molecule; never sent with it */
  recoverySecret: string
  /** Node the molecule was sent to */
  uri: string
  cellSlug: string | null
  /** The exact signed proposal input */
  molecule: Record<string, any>
}

export type OutcomeStatus = 'accepted' | 'rejected' | 'pending' | 'unknown'

/** What the ledger is known to have done with a proposal */
export interface MoleculeOutcome {
  status: OutcomeStatus
  reason: string | null
}

/**
 * How far one proposal got, as recorded by the transport. Left empty by a transport that cannot
 * tell, which has to be treated as sent.
 */
export interface DispatchRecord {
  /**
   * prepared: no byte left this client; sent: the node may have executed it; refused: the node
   * answered with an HTTP status it uses only before execution
   */
  state?: 'prepared' | 'sent' | 'refused'
}

/** HTTP statuses a node answers before it executes a request */
export const REFUSED_BEFORE_EXECUTION: ReadonlySet<number> = new Set([400, 401, 403, 404, 413, 429])

/** Error codes raised only before a request could be sent: name lookup, connecting, TLS handshake */
const NEVER_CONNECTED = new RegExp('^(' + [
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT',
  // The certificate was not accepted
  'CERT_.*', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_.*',
  'HOSTNAME_MISMATCH', 'INVALID_CA', 'INVALID_PURPOSE', 'PATH_LENGTH_EXCEEDED', 'ERR_TLS_.*',
  // The other side does not speak a TLS version we accept
  'ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_SSL_PACKET_LENGTH_TOO_LONG', 'ERR_SSL_UNSUPPORTED_PROTOCOL',
  'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION'
].join('|') + ')$')

/** Whether a fetch failure proves that nothing was sent. Browsers hide the cause, so there it never does. */
export function neverConnected(error: unknown): boolean {
  type Cause = { code?: unknown, syscall?: unknown, errors?: Cause[] }
  const cause = (error as { cause?: Cause } | null)?.cause
  // One error per address that was tried
  const attempts = Array.isArray(cause?.errors) && cause.errors.length > 0 ? cause.errors : [cause]
  return attempts.every(attempt =>
    attempt?.syscall === 'connect' || attempt?.syscall === 'getaddrinfo' || NEVER_CONNECTED.test(String(attempt?.code)))
}

/** 32 bytes from the platform's cryptographic generator, as 64 lowercase hex characters */
export function generateRecoverySecret(): string {
  return bufferToHexString(crypto.getRandomValues(new Uint8Array(32)))
}

/** The digest sent with a proposal; only the holder of the secret can later prove it is theirs */
export function recoveryDigest(molecularHash: string, recoverySecret: string): string {
  return shake256(`knishio-recovery:v1:${molecularHash}:${recoverySecret}`, 256)
}

/** Whether a recovery secret may travel to this URI without the encrypted (CipherHash) transport */
export function isProtectedUri(uri: string): boolean {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return false
  }
  return url.protocol === 'https:' || url.protocol === 'wss:' ||
    /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(url.hostname)
}

/**
 * Builds the handle from the signed proposal input. The copy keeps it independent of the caller's
 * objects; in Node, logging it shows the hash only.
 */
export function createRecoveryHandle(handle: RecoveryHandle): RecoveryHandle {
  const copy: RecoveryHandle = JSON.parse(JSON.stringify(handle))
  Object.defineProperty(copy, Symbol.for('nodejs.util.inspect.custom'), {
    value: () => `RecoveryHandle { molecularHash: '${copy.molecularHash}' }`
  })
  return copy
}

/** Gives an error or response the handle of its molecule; not enumerable, so it stays out of logs */
export function attachRecovery(target: object, recovery: RecoveryHandle): void {
  Object.defineProperty(target, 'recovery', { value: recovery, enumerable: false, configurable: true })
}

/**
 * The error to throw for a molecule that was signed and not sent: the original one with the handle.
 * An abort reason may be shared by several calls, so it is copied. Anything but an error is
 * returned as it is.
 */
export function withRecovery(error: unknown, recovery: RecoveryHandle): unknown {
  const own = error instanceof DOMException ? new DOMException(error.message, error.name) : error
  if (own instanceof Error && Object.isExtensible(own)) {
    attachRecovery(own, recovery)
  }
  return own
}
