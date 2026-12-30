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
  AtomIndexException,
  AtomsMissingException,
  MolecularHashMismatchException,
  MolecularHashMissingException,
  PolicyInvalidException,
  SignatureMalformedException,
  SignatureMismatchException,
  TransferBalanceException,
  TransferMalformedException,
  TransferMismatchedException,
  TransferRemainderException,
  TransferToSelfException,
  TransferUnbalancedException,
  MetaMissingException,
  WrongTokenTypeException,
  BatchIdException
} from '@/exception'
import Atom from '@/core/Atom'
import Meta from '@/core/Meta'
import Wallet from '@/core/Wallet'
import Rule from '@/instance/rules/Rule'
import { base64ToHex, chunkSubstr } from '@/libraries/strings'
import { shake256, isSignableMolecularHash } from '@/libraries/crypto'
import * as kcore from '@/libraries/kcore'
import Molecule from '@/core/Molecule'

// Atom versions retried, in order, for a molecule served without any atom version
const UNSERVED_ATOM_VERSIONS = ['4', '3'] as const

// Type definitions for Molecule structure
interface MoleculeStructure {
  molecularHash: string | null
  atoms: Atom[]
  status?: string | null
  createdAt?: string
  cellSlug?: string | null
  cellSlugOrigin?: string | null
  bundle?: string | null
  
  // Methods that Molecule should have
  getIsotopes(isotope: string): Atom[]
  normalizedHash(): number[]
}

const RFC3339_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/
// Validators return createdAt as an RFC 3339 string; molecules are signed over epoch milliseconds.
function toSignedTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : null
  if (typeof value !== 'string') return null
  if (/^\d+$/.test(value)) return value
  if (RFC3339_TIMESTAMP.test(value)) return String(Date.parse(value))
  return value
}

/**
 * CheckMolecule class - Validates molecular integrity and signatures
 * Matches JavaScript SDK CheckMolecule functionality exactly
 */
export default class CheckMolecule {
  private molecule: MoleculeStructure

  /**
   * Initialize CheckMolecule with a molecule to validate
   * @param molecule - The molecule to validate
   * @throws MolecularHashMissingException if molecular hash is null
   * @throws AtomsMissingException if no atoms present
   * @throws AtomIndexException if any atom has null index
   */
  constructor(molecule: MoleculeStructure) {
    // No molecular hash?
    if (molecule.molecularHash === null) {
      throw new MolecularHashMissingException()
    }

    // No atoms?
    if (!molecule.atoms.length) {
      throw new AtomsMissingException()
    }

    // Check atom indexes
    for (const atom of molecule.atoms) {
      if (atom.index === null) {
        throw new AtomIndexException()
      }
    }

    this.molecule = molecule
  }

  /**
   * Perform complete molecular validation
   * @param senderWallet - Optional wallet for balance validation
   * @return True if all validations pass
   */
  verify(senderWallet?: Wallet | null): boolean {
    return this.molecularHash() &&
      this.ots() &&
      this.content(senderWallet)
  }

  /**
   * Everything verify() checks except the hash and the signature, so that it can run before signing
   * @param senderWallet - Optional wallet for balance validation
   */
  content(senderWallet?: Wallet | null): boolean {
    return this.batchId() &&
      this.continuId() &&
      this.isotopeM() &&
      this.isotopeT() &&
      this.isotopeC() &&
      this.isotopeU() &&
      this.isotopeI() &&
      this.isotopeR() &&
      this.isotopeP() &&
      this.isotopeA() &&
      this.isotopeB() &&
      this.isotopeF() &&
      this.isotopeV(senderWallet || null)
  }

  /**
   * Validate ContinuID requirement
   * @return True if valid
   * @throws AtomsMissingException if missing required ContinuID atom
   */
  continuId(): boolean {
    const firstAtom = this.molecule.atoms[0]

    if (firstAtom?.token === 'USER' && this.molecule.getIsotopes('I').length < 1) {
      throw new AtomsMissingException('Check::continuId() - Molecule is missing required ContinuID Atom!')
    }

    return true
  }

  /**
   * Validate batch ID consistency
   * @return True if valid
   * @throws BatchIdException if batch ID validation fails
   */
  batchId(): boolean {
    if (this.molecule.atoms.length > 0) {
      const signingAtom = this.molecule.atoms[0]

      if (signingAtom?.isotope === 'V' && signingAtom.batchId !== null) {
        const atoms = this.molecule.getIsotopes('V')
        const remainderAtom = atoms[atoms.length - 1]

        if (!remainderAtom || signingAtom.batchId !== remainderAtom.batchId) {
          throw new BatchIdException()
        }

        for (const atom of atoms) {
          if (atom.batchId === null) {
            throw new BatchIdException()
          }
        }
      }

      return true
    }

    throw new BatchIdException()
  }

  /**
   * Validate isotope I atoms
   * @return True if valid
   * @throws WrongTokenTypeException if token is not USER
   * @throws AtomIndexException if index is 0
   */
  isotopeI(): boolean {
    for (const atom of this.molecule.getIsotopes('I')) {
      if (atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeI() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      if (atom.index === 0) {
        throw new AtomIndexException(`Check::isotopeI() - Isotope "${atom.isotope}" Atoms must have a non-zero index!`)
      }
    }

    return true
  }

  /**
   * Validate isotope U atoms
   * @return True if valid
   * @throws WrongTokenTypeException if token is neither AUTH (fresh login) nor USER (re-login
   *   signed from the ContinuID pointer)
   * @throws AtomIndexException if index is not 0
   */
  isotopeU(): boolean {
    for (const atom of this.molecule.getIsotopes('U')) {
      if (atom.token !== 'AUTH' && atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeU() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      if (atom.index !== 0) {
        throw new AtomIndexException(`Check::isotopeU() - Isotope "${atom.isotope}" Atoms must have an index equal to 0!`)
      }
    }

    return true
  }

  /**
   * Validate isotope M atoms and their policies
   * @return True if valid
   * @throws MetaMissingException if meta is missing
   * @throws WrongTokenTypeException if token is not USER
   * @throws PolicyInvalidException if policy validation fails
   */
  isotopeM(): boolean {
    const policyArray = ['readPolicy', 'writePolicy']

    for (const atom of this.molecule.getIsotopes('M')) {
      if (atom.meta.length < 1) {
        throw new MetaMissingException()
      }

      if (atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeM() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      const metas = Meta.aggregateMeta(atom.meta)

      for (const key of policyArray) {
        const policyRaw = metas[key]

        if (policyRaw) {
          const policy = JSON.parse(policyRaw as string) as Record<string, any>

          for (const [policyName, policyValue] of Object.entries(policy)) {
            if (!policyArray.includes(policyName)) {
              if (!Object.keys(metas).includes(policyName)) {
                throw new PolicyInvalidException(`${policyName} is missing from the meta.`)
              }

              for (const value of policyValue as any[]) {
                if (!Wallet.isBundleHash(value) && !['all', 'self'].includes(value)) {
                  throw new PolicyInvalidException(`${value} does not correspond to the format of the policy.`)
                }
              }
            }
          }
        }
      }
    }

    return true
  }

  /**
   * Validate isotope C atoms
   * @return True if valid
   * @throws WrongTokenTypeException if token is not USER
   * @throws AtomIndexException if index is not 0
   */
  isotopeC(): boolean {
    for (const atom of this.molecule.getIsotopes('C')) {
      if (atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeC() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      if (atom.index !== 0) {
        throw new AtomIndexException(`Check::isotopeC() - Isotope "${atom.isotope}" Atoms must have an index equal to 0!`)
      }
    }

    return true
  }

  /**
   * Validate isotope T atoms
   * @return True if valid
   * @throws MetaMissingException if required meta fields are missing
   * @throws WrongTokenTypeException if token is not USER
   * @throws AtomIndexException if index is not 0
   */
  isotopeT(): boolean {
    for (const atom of this.molecule.getIsotopes('T')) {
      const meta = atom.aggregatedMeta()
      const metaType = String(atom.metaType).toLowerCase()

      if (metaType === 'wallet') {
        for (const key of ['position', 'bundle']) {
          if (!Object.prototype.hasOwnProperty.call(meta, key) || !meta[key]) {
            throw new MetaMissingException(`Check::isotopeT() - Required meta field "${key}" is missing!`)
          }
        }
      }

      for (const key of ['token']) {
        if (!Object.prototype.hasOwnProperty.call(meta, key) || !meta[key]) {
          throw new MetaMissingException(`Check::isotopeT() - Required meta field "${key}" is missing!`)
        }
      }

      if (atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeT() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      if (atom.index !== 0) {
        throw new AtomIndexException(`Check::isotopeT() - Isotope "${atom.isotope}" Atoms must have an index equal to 0!`)
      }
    }

    return true
  }

  /**
   * Validate isotope R atoms (rules)
   * @return True if valid
   * @throws MetaMissingException if rule validation fails
   */
  isotopeR(): boolean {
    for (const atom of this.molecule.getIsotopes('R')) {
      const metas = atom.aggregatedMeta()

      if (metas.policy) {
        const policy = JSON.parse(metas.policy as string)

        if (!Object.keys(policy).every(i => ['read', 'write'].includes(i))) {
          throw new MetaMissingException('Check::isotopeR() - Mixing rules with politics!')
        }
      }

      if (metas.rule) {
        const rules = JSON.parse(metas.rule as string)

        if (!Array.isArray(rules)) {
          throw new MetaMissingException('Check::isotopeR() - Incorrect rule format!')
        }

        for (const item of rules) {
          Rule.toObject(item)
        }

        if (rules.length < 1) {
          throw new MetaMissingException('Check::isotopeR() - No rules!')
        }
      }
    }

    return true
  }

  /**
   * Validate isotope P atoms (peering)
   * @return True if valid
   * @throws WrongTokenTypeException if the token slug is not USER
   * @throws MetaMissingException if the required peerHost meta field is absent
   */
  isotopeP(): boolean {
    for (const atom of this.molecule.getIsotopes('P')) {
      if (atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeP() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      const metas = atom.aggregatedMeta()

      if (!Object.prototype.hasOwnProperty.call(metas, 'peerHost') || !metas.peerHost) {
        throw new MetaMissingException('Check::isotopeP() - Required meta field "peerHost" is missing!')
      }
    }

    return true
  }

  /**
   * Validate isotope A atoms (append request)
   * @return True if valid
   * @throws WrongTokenTypeException if the token slug is not USER
   * @throws MetaMissingException if metaType, metaId or the action meta field is absent
   */
  isotopeA(): boolean {
    for (const atom of this.molecule.getIsotopes('A')) {
      if (atom.token !== 'USER') {
        throw new WrongTokenTypeException(`Check::isotopeA() - "${atom.token}" is not a valid Token slug for "${atom.isotope}" isotope Atoms!`)
      }

      if (!atom.metaType) {
        throw new MetaMissingException('Check::isotopeA() - Required field "metaType" is missing!')
      }

      if (!atom.metaId) {
        throw new MetaMissingException('Check::isotopeA() - Required field "metaId" is missing!')
      }

      const metas = atom.aggregatedMeta()

      if (!Object.prototype.hasOwnProperty.call(metas, 'action') || !metas.action) {
        throw new MetaMissingException('Check::isotopeA() - Required meta field "action" is missing!')
      }
    }

    return true
  }

  /**
   * Validate isotope B atoms (buffer/exchange)
   *
   * Buffer molecules are cross-isotope: their V atoms do not balance on their own
   * because a B atom absorbs the difference. isotopeV() therefore skips its V-only
   * conservation checks whenever B (or F) atoms are present, and conservation is
   * enforced here instead over the combined V+B set.
   *
   * @return True if valid
   * @throws MetaMissingException if metaType is not walletBundle, or metaId is absent
   * @throws TransferMalformedException if a B atom value is not a number
   * @throws TransferUnbalancedException if V+B atom values do not sum to zero
   */
  isotopeB(): boolean {
    const isotopeB = this.molecule.getIsotopes('B')

    if (isotopeB.length === 0) {
      return true
    }

    for (const atom of isotopeB) {
      // B atoms must reference a wallet bundle
      if (!atom.metaType || atom.metaType !== 'walletBundle') {
        throw new MetaMissingException('Check::isotopeB() - B-isotope atoms must have metaType "walletBundle"!')
      }

      if (!atom.metaId) {
        throw new MetaMissingException('Check::isotopeB() - B-isotope atoms must have a metaId!')
      }

      // Value must be parseable as a number
      const value = atom.value !== null ? Number(atom.value) : Number.NaN
      if (Number.isNaN(value)) {
        throw new TransferMalformedException('Check::isotopeB() - B-isotope atom value is not a valid number!')
      }
    }

    // V+B balance conservation: sum of all V and B atom values must equal zero
    const vAtoms = this.molecule.getIsotopes('V')
    if (vAtoms.length > 0) {
      let sum = 0
      for (const atom of [...vAtoms, ...isotopeB]) {
        const value = atom.value !== null ? Number(atom.value) : Number.NaN
        if (!Number.isNaN(value)) {
          sum += value
        }
      }
      if (sum !== 0) {
        throw new TransferUnbalancedException('Check::isotopeB() - V+B atom values do not balance to zero!')
      }
    }

    return true
  }

  /**
   * Validate isotope F atoms (fusion/NFT)
   *
   * Mirrors isotopeB() and additionally forbids negative values. Must stay paired
   * with the hasCrossIsotope gate in isotopeV(), which is keyed on B *or* F: without
   * this check an F-isotope molecule would skip V-only conservation with nothing
   * validating V+F conservation in its place.
   *
   * @return True if valid
   * @throws MetaMissingException if metaType is not walletBundle, or metaId is absent
   * @throws TransferMalformedException if an F atom value is not a number, or is negative
   * @throws TransferUnbalancedException if V+F atom values do not sum to zero
   */
  isotopeF(): boolean {
    const isotopeF = this.molecule.getIsotopes('F')

    if (isotopeF.length === 0) {
      return true
    }

    for (const atom of isotopeF) {
      // F atoms must reference a wallet bundle
      if (!atom.metaType || atom.metaType !== 'walletBundle') {
        throw new MetaMissingException('Check::isotopeF() - F-isotope atoms must have metaType "walletBundle"!')
      }

      if (!atom.metaId) {
        throw new MetaMissingException('Check::isotopeF() - F-isotope atoms must have a metaId!')
      }

      // Value must be parseable
      const value = atom.value !== null ? Number(atom.value) : Number.NaN
      if (Number.isNaN(value)) {
        throw new TransferMalformedException('Check::isotopeF() - F-isotope atom value is not a valid number!')
      }

      if (value < 0) {
        throw new TransferMalformedException('Check::isotopeF() - F-isotope atom value must not be negative!')
      }
    }

    // V+F balance conservation: sum of all V and F atom values must equal zero
    const vAtoms = this.molecule.getIsotopes('V')
    if (vAtoms.length > 0) {
      let sum = 0
      for (const atom of [...vAtoms, ...isotopeF]) {
        const value = atom.value !== null ? Number(atom.value) : Number.NaN
        if (!Number.isNaN(value)) {
          sum += value
        }
      }
      if (sum !== 0) {
        throw new TransferUnbalancedException('Check::isotopeF() - V+F atom values do not balance to zero!')
      }
    }

    return true
  }

  /**
   * Validate isotope V atoms (value transfers)
   * @param senderWallet - Optional wallet for balance validation
   * @return True if valid
   * @throws Various transfer exceptions for validation failures
   */
  isotopeV(senderWallet: Wallet | null = null): boolean {
    const isotopeV = this.molecule.getIsotopes('V')

    if (isotopeV.length === 0) {
      return true
    }

    // When B or F atoms are present, cross-isotope conservation is validated
    // by isotopeB()/isotopeF() — skip V-only conservation check.
    //
    // This is deliberately keyed on isotope PRESENCE, not on atom shape. A buffer
    // deposit is [V,B,V] and a withdraw is [B,V,B]; a shape-based test accepts the
    // first and rejects the second, which is exactly the defect this mirrors away.
    const hasCrossIsotope = this.molecule.getIsotopes('B').length > 0 ||
      this.molecule.getIsotopes('F').length > 0

    const firstAtom = this.molecule.atoms[0]

    if (!firstAtom) {
      throw new AtomsMissingException('Check::isotopeV() - Missing first atom')
    }

    if (!hasCrossIsotope && firstAtom.isotope === 'V' && isotopeV.length === 2) {
      const endAtom = isotopeV[isotopeV.length - 1]

      if (!endAtom) {
        throw new AtomsMissingException('Check::isotopeV() - Missing end atom')
      }

      if (firstAtom.token !== endAtom.token) {
        throw new TransferMismatchedException()
      }

      const endValue = endAtom.value !== null ? Number(endAtom.value) : 0
      if (endValue < 0) {
        throw new TransferMalformedException()
      }

      // Conservation check for 2-atom transfers. This branch returns early, so
      // without this the general sum check below is never reached and a two-atom
      // V transfer that creates or destroys value is accepted.
      const firstValueForPair = firstAtom.value !== null ? Number(firstAtom.value) : 0
      if ((firstValueForPair + endValue) !== 0) {
        throw new TransferUnbalancedException()
      }

      return true
    }

    let sum = 0
    let value = 0

    for (const index in this.molecule.atoms) {
      if (Object.prototype.hasOwnProperty.call(this.molecule.atoms, index)) {
        const vAtom = this.molecule.atoms[index]

        // Not V? Next...
        if (!vAtom || vAtom.isotope !== 'V') {
          continue
        }

        // Making sure we're in integer land
        value = vAtom.value !== null ? Number(vAtom.value) : 0

        if (Number.isNaN(value)) {
          throw new TypeError('Invalid isotope "V" values')
        }

        // Making sure all V atoms of the same token
        if (vAtom.token !== firstAtom.token) {
          throw new TransferMismatchedException()
        }

        // Checking non-primary atoms
        if (Number(index) > 0) {
          // Negative V atom in a non-primary position?
          if (value < 0) {
            throw new TransferMalformedException()
          }

          // Cannot be sending and receiving from the same address
          if (vAtom.walletAddress === firstAtom.walletAddress) {
            throw new TransferToSelfException()
          }
        }

        // Adding this Atom's value to the total sum
        sum += value
      }
    }

    // V-only conservation: all V atoms must sum to zero (skip for B/F cross-isotope,
    // where the balancing atom is a different isotope and conservation is enforced
    // by isotopeB()/isotopeF() instead)
    if (!hasCrossIsotope && sum !== 0) {
      throw new TransferUnbalancedException()
    }

    // If we're provided with a senderWallet argument, we can perform additional checks
    if (senderWallet) {
      const firstValue = firstAtom.value !== null ? Number(firstAtom.value) : 0

      if (Number.isNaN(firstValue)) {
        throw new TypeError('Invalid isotope "V" values')
      }

      const remainder = Number(senderWallet.balance) + firstValue

      // Is there enough balance to send?
      if (remainder < 0) {
        throw new TransferBalanceException()
      }

      // Does the remainder match what should be there in the source wallet, if provided?
      // Skip for cross-isotope (B/F) — conservation is validated by isotopeB()/isotopeF()
      if (!hasCrossIsotope && remainder !== sum) {
        throw new TransferRemainderException()
      }
    }
    // Without a sender wallet only V-only conservation (above) applies: the validator and
    // verifyFromServerData() check served transfers this way, and a transfer's last V atom is
    // its remainder, which is normally non-zero.

    // Looks like we passed all the tests!
    return true
  }

  /**
   * Verify molecular hash matches atom content
   * @return True if valid
   * @throws MolecularHashMismatchException if hash doesn't match
   */
  molecularHash(): boolean {
    if (this.molecule.molecularHash !== Atom.hashAtoms({
      atoms: this.molecule.atoms
    })) {
      throw new MolecularHashMismatchException()
    }

    // Looks like we passed all the tests!
    return true
  }

  /**
   * Verify one-time signature (OTS)
   * @return True if valid
   * @throws SignatureMalformedException if signature format is invalid
   * @throws SignatureMismatchException if signature doesn't match
   */
  ots(): boolean {
    // The declared hash must be exactly 64 lowercase base17 characters before any chain work
    if (!isSignableMolecularHash(this.molecule.molecularHash)) {
      throw new SignatureMalformedException()
    }

    // Convert Hm to numeric notation via EnumerateMolecule(Hm)
    const normalizedHash = this.molecule.normalizedHash()

    // Rebuilding OTS out of all the atoms
    let ots = this.molecule.atoms.map(
      atom => atom.otsFragment || ''
    ).join('')

    // OTS v1 is 2048 hex characters (16 chains), OTS v2 8192 (64 chains); anything else is
    // the compressed (base64) form, and the decoded length decides the version
    if (ots.length !== 2048 && ots.length !== 8192) {
      if (ots.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(ots)) {
        throw new SignatureMalformedException()
      }
      ots = base64ToHex(ots).toLowerCase()

      // Still neither size? That's a failure
      if (ots.length !== 2048 && ots.length !== 8192) {
        throw new SignatureMalformedException()
      }
    }

    // Subdivide the signature into segments of 128 hex characters: 16 (v1) or 64 (v2)
    const otsChunks = chunkSubstr(ots, 128)

    const keyFragments = kcore.chainsHex(ots, otsChunks.map((_, i) => 8 + (normalizedHash[i] || 0))) ?? otsChunks.map((chunk, index) => {
      let workingChunk = chunk
      const hashValue = normalizedHash[index] || 0

      for (let iterationCount = 0, condition = 8 + hashValue; iterationCount < condition; iterationCount++) {
        workingChunk = shake256(workingChunk, 512)
      }

      return workingChunk
    }).join('')

    // Absorb the hashed Kk into the sponge to receive the digest Dk
    const digest = shake256(keyFragments, 8192)

    // Squeeze the sponge to retrieve a 128 byte (64 character) string that should match the sender's wallet address
    const address = shake256(digest, 256)

    // Signing atom
    const signingAtom = this.molecule.atoms[0]
    
    if (!signingAtom) {
      throw new SignatureMismatchException()
    }

    // The recovered address must match the address the signing atom claims
    if (address !== signingAtom.walletAddress) {
      throw new SignatureMismatchException()
    }

    // Looks like we passed all the tests!
    return true
  }

  /**
   * Reconstructs a Molecule instance from server-side GraphQL data.
   * Maps server atom field names to SDK-expected format and parses metasJson.
   */
  static fromServerData({
    molecularHash,
    bundleHash,
    cellSlug = null,
    status = null,
    createdAt = null,
    atoms = []
  }: {
    molecularHash: string
    bundleHash: string
    cellSlug?: string | null
    status?: string | null
    createdAt?: string | number | null
    atoms?: any[]
  }): Molecule {
    const mappedAtoms = atoms.map((serverAtom: any) => {
      let meta: Array<{ key: string; value: string | null }> = []
      if (serverAtom.metasJson) {
        try {
          const parsed = JSON.parse(serverAtom.metasJson)
          if (Array.isArray(parsed)) {
            meta = parsed
          } else if (parsed && typeof parsed === 'object') {
            meta = Object.entries(parsed).map(([key, value]) => ({ key, value: value == null ? null : String(value) }))
          }
        } catch (e) {
          meta = []
        }
      }

      return {
        position: serverAtom.position || null,
        walletAddress: serverAtom.walletAddress || null,
        isotope: serverAtom.isotope || null,
        token: serverAtom.tokenSlug || serverAtom.token || null,
        value: serverAtom.value != null ? String(serverAtom.value) : null,
        batchId: serverAtom.batchId || null,
        metaType: serverAtom.metaType || null,
        metaId: serverAtom.metaId || null,
        meta,
        index: serverAtom.index != null ? serverAtom.index : null,
        otsFragment: serverAtom.otsFragment || null,
        createdAt: toSignedTimestamp(serverAtom.createdAt),
        version: serverAtom.version ?? null
      }
    })

    return Molecule.fromJSON({
      molecularHash,
      bundle: bundleHash,
      cellSlug,
      status,
      createdAt: toSignedTimestamp(createdAt),
      atoms: mappedAtoms
    })
  }

  /**
   * Verifies a molecule reconstructed from server-side GraphQL data.
   * Returns an object with verification result and any error details.
   */
  static verifyFromServerData(moleculeData: any): {
    molecularHash: string | null
    verified: boolean
    error: string | null
  } {
    const verify = (data: Parameters<typeof CheckMolecule.fromServerData>[0]) => {
      new CheckMolecule(CheckMolecule.fromServerData(data) as unknown as MoleculeStructure).verify()
    }
    try {
      try {
        verify(moleculeData)
      } catch (error) {
        // Molecules signed with versioned atoms were served without their version before
        // validators stored it; when none was served, retry each signed version in order.
        const atoms: Array<Record<string, unknown>> = Array.isArray(moleculeData?.atoms) ? moleculeData.atoms : []
        if (!(error instanceof MolecularHashMismatchException) || atoms.some(atom => atom?.version != null)) {
          throw error
        }
        let lastError: unknown = error
        let verified = false
        for (const version of UNSERVED_ATOM_VERSIONS) {
          try {
            verify({ ...moleculeData, atoms: atoms.map(atom => ({ ...atom, version })) })
            verified = true
            break
          } catch (retryError) {
            lastError = retryError
          }
        }
        if (!verified) {
          throw lastError
        }
      }
      return {
        molecularHash: moleculeData.molecularHash,
        verified: true,
        error: null
      }
    } catch (error) {
      return {
        molecularHash: moleculeData.molecularHash || null,
        verified: false,
        error: (error as Error).message || String(error)
      }
    }
  }
}