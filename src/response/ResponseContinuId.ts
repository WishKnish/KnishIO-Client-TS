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

import type Query from '../query/Query'
import Response from './Response'
import Wallet from '../core/Wallet'
import { InvalidResponseException } from '../exception'

const HEX_64 = /^[0-9a-f]{64}$/i

/**
 * ResponseContinuId class - Response for ContinuID query
 * Matches JavaScript SDK ResponseContinuId implementation exactly
 */
export default class ResponseContinuId extends Response {
  /**
   * Class constructor
   * Matches JavaScript SDK constructor signature exactly
   */
  constructor({
    query,
    json
  }: {
    query: Query
    json: any
  }) {
    super({
      query,
      json,
      dataKey: 'data.ContinuId'
    })
  }

  /**
   * Returns the ContinuID wallet, or null when the ledger explicitly answers that there is none
   *
   * @throws InvalidResponseException when the answer is neither: it must never be taken for a new
   *   identity, nor may a wallet of another bundle or token be signed from
   */
  override payload(): Wallet | null {
    const continuId = this.data()
    if (continuId === null) {
      return null
    }

    const { bundle, token } = this.$__query.variables() ?? {}
    if (typeof continuId !== 'object' || (bundle && continuId.bundleHash !== bundle)) {
      throw new InvalidResponseException('ContinuId reply does not match the requested bundle')
    }
    // Asked for one token, the answer is a wallet to sign with
    if (token && !(continuId.tokenSlug === token && HEX_64.test(continuId.position) && HEX_64.test(continuId.address))) {
      throw new InvalidResponseException(`ContinuId reply is not a usable ${token} wallet`)
    }

    const wallet = new Wallet({
      secret: null,
      token: continuId.tokenSlug
    })
    wallet.address = continuId.address
    wallet.position = continuId.position
    wallet.bundle = continuId.bundleHash
    wallet.batchId = continuId.batchId
    wallet.characters = continuId.characters
    wallet.pubkey = continuId.pubkey
    wallet.balance = String(continuId.amount != null ? continuId.amount : 0)
    return wallet
  }
}