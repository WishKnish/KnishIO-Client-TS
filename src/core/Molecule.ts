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

import Atom from './Atom'
import AtomMeta from './AtomMeta'
import Wallet from './Wallet'
import TokenUnit from './TokenUnit'
import Rule from '@/instance/rules/Rule'
import CheckMolecule from '@/libraries/CheckMolecule'
import { chunkSubstr, hexToBase64 } from '@/libraries/strings'
import { generateBundleHash, generateBatchId, generateOTSSignature, assertSignableMolecularHash } from '@/libraries/crypto'
import versions from '@/versions'
import {
  AtomsMissingException,
  BalanceInsufficientException,
  NegativeAmountException,
  SignatureMalformedException,
  StackableUnitAmountException,
  TransferBalanceException
} from '@/exception'
import type { AtomIsotope } from '@/types'

/** Keeps a one-time key from signing twice */
export interface SignatureGuard {
  /** Called with the hash set and nothing signed yet; throws to prevent the signature */
  beforeSigning(molecule: Molecule): void
  afterSigning(molecule: Molecule): void
}

/**
 * Molecule class - Transaction container for KnishIO DLT
 * Essential implementation for basic transactions
 */
export default class Molecule {
  public status: string | null
  declare private readonly $__signatureGuard?: SignatureGuard
  public molecularHash: string | null
  public createdAt: string
  public cellSlugOrigin: string | null
  public cellSlug: string | null
  public secret: string | null
  public bundle: string | null
  public sourceWallet: Wallet | null
  public remainderWallet: Wallet | null
  public atoms: Atom[]
  public version: string | null | undefined
  public continuIdPosition: string | null
  public parentHashes: string[]
  public local?: number
  public mlKemParameterSet: 1024 | 768 = 1024
  public minOtsVersion: 1 | 2 = 1

  /**
   * Create new Molecule instance
   * Matches JavaScript SDK constructor signature
   *
   * `minOtsVersion` (1 or 2, default 1) is the lowest OTS version for the wallets this molecule
   * creates for its signer; see successorOtsVersion()
   */
  constructor({
    secret = null,
    bundle = null,
    sourceWallet = null,
    remainderWallet = null,
    cellSlug = null,
    version = null,
    continuIdPosition = null,
    mlKemParameterSet = null,
    minOtsVersion = 1
  }: {
    secret?: string | null
    bundle?: string | null
    sourceWallet?: Wallet | null
    remainderWallet?: Wallet | null
    cellSlug?: string | null
    version?: string | number | null
    continuIdPosition?: string | null
    mlKemParameterSet?: 1024 | 768 | null
    minOtsVersion?: 1 | 2
  } = {}) {
    this.status = null
    this.molecularHash = null
    this.createdAt = String(+new Date())
    this.cellSlugOrigin = this.cellSlug = cellSlug
    this.secret = secret
    this.bundle = bundle
    this.sourceWallet = sourceWallet
    this.continuIdPosition = continuIdPosition
    this.atoms = []
    this.parentHashes = []
    this.mlKemParameterSet = mlKemParameterSet || sourceWallet?.mlKemParameterSet || 1024
    this.minOtsVersion = Wallet.checkedOtsVersion(minOtsVersion)

    const versionRegistry = versions as Record<string | number, any>
    if (version !== null && Object.prototype.hasOwnProperty.call(versionRegistry, version)) {
      this.version = String(version)
    }
    // Only set version if it's a recognized version in the registry (matching JS SDK).
    // When version is not recognized, this.version stays undefined.
    // JSON.stringify omits undefined properties, so the server won't see a version field.

    // Set the remainder wallet for this transaction
    if (remainderWallet || sourceWallet) {
      this.remainderWallet = remainderWallet || Wallet.create({
        secret: secret!,
        bundle,
        token: sourceWallet!.token,
        batchId: sourceWallet!.batchId,
        characters: sourceWallet!.characters,
        mlKemParameterSet: this.mlKemParameterSet,
        otsVersion: this.successorOtsVersion()
      })
    } else {
      this.remainderWallet = null
    }
  }

  /**
   * Returns the cell slug delimiter
   */
  get cellSlugDelimiter(): string {
    return '.'
  }

  /**
   * Filters atoms by isotope(s)
   * Matches JavaScript SDK getIsotopes method
   */
  getIsotopes(isotopes: AtomIsotope | AtomIsotope[]): Atom[] {
    return Molecule.isotopeFilter(isotopes, this.atoms)
  }

  /**
   * Filters the atoms array by the supplied isotope list
   * Static version matching JavaScript SDK
   */
  static isotopeFilter(isotopes: AtomIsotope | AtomIsotope[], atoms: Atom[]): Atom[] {
    if (!Array.isArray(isotopes)) {
      isotopes = [isotopes]
    }
    return atoms.filter(atom => atom.isotope !== null && isotopes.includes(atom.isotope))
  }

  /**
   * Generates the next atomic index
   */
  static generateNextAtomIndex(atoms: Atom[]): number {
    return atoms.length
  }

  /**
   * Generates the next atomic index for this molecule
   */
  generateIndex(): number {
    return Molecule.generateNextAtomIndex(this.atoms)
  }

  /**
   * Fills this molecule's properties with those of the provided object
   * Matches JavaScript SDK fill method
   */
  fill(molecule: Partial<Molecule>): void {
    for (const key of Object.keys(molecule)) {
      (this as Record<string, unknown>)[key] = (molecule as Record<string, unknown>)[key]
    }
  }

  /**
   * Add an atom to this molecule
   * Matches JavaScript SDK addAtom method
   */
  addAtom(atom: Atom): Molecule {
    // Reset the molecular hash
    this.molecularHash = null

    // Set atom's index
    atom.index = this.generateIndex()
    atom.version = this.version ?? undefined

    // Add atom
    this.atoms.push(atom)

    // Sort atoms
    this.atoms = Atom.sortAtoms(this.atoms)

    return this
  }

  /**
   * Add user remainder atom for ContinuID
   * Matches JavaScript SDK addContinuIdAtom exactly
   */
  addContinuIdAtom(): Molecule {
    // If remainder wallet is not USER token, create a new USER remainder wallet
    if (!this.remainderWallet || this.remainderWallet.token !== 'USER') {
      this.remainderWallet = Wallet.create({
        secret: this.secret!,
        bundle: this.bundle!,
        mlKemParameterSet: this.mlKemParameterSet,
        otsVersion: this.successorOtsVersion()
      })
    }

    // ContinuID metadata for chain integrity validation
    const continuIdMeta: Record<string, any> = {}

    // previousPosition: the current USER ContinuID position being consumed.
    // For non-USER source wallets (V/B isotopes), use the explicitly passed
    // continuIdPosition from createMolecule() instead of the TOKEN wallet position.
    if (this.continuIdPosition) {
      continuIdMeta.previousPosition = this.continuIdPosition
    } else if (this.sourceWallet && this.sourceWallet.position) {
      continuIdMeta.previousPosition = this.sourceWallet.position
    }

    // pubkey: ML-KEM public key for encrypted communication
    if (this.remainderWallet.pubkey) {
      continuIdMeta.pubkey = this.remainderWallet.pubkey
    }

    // characters: encoding format for the wallet
    if (this.remainderWallet.characters) {
      continuIdMeta.characters = this.remainderWallet.characters
    }

    this.addAtom(Atom.create({
      isotope: 'I',
      wallet: this.remainderWallet!,
      metaType: 'walletBundle',
      metaId: this.remainderWallet!.bundle!,
      meta: new AtomMeta(continuIdMeta)
    }))
    return this
  }

  /**
   * Add a policy R-isotope atom (matching JS SDK)
   */
  addPolicyAtom({
    metaType,
    metaId,
    meta = {},
    policy = {}
  }: {
    metaType: string
    metaId: string
    meta?: any
    policy?: Record<string, any>
  }): Molecule {
    const atomMeta = new AtomMeta(meta)
    atomMeta.addPolicy(policy)

    // F-3 (cross-SDK parity, 2026-06-03): sign the policy (R-isotope) atom from the
    // established ContinuID source wallet, NOT a freshly-derived Wallet.create() at a
    // random position. As the signing atom in createPolicy(), a fresh-wallet position
    // is unknown to the validator → "ContinuID chain validation failed: signing
    // position … not found as wallet". Mirrors createRule(), which uses this.sourceWallet.
    this.addAtom(Atom.create({
      wallet: this.sourceWallet!,
      isotope: 'R',
      metaType,
      metaId,
      meta: atomMeta
    }))
    return this
  }

  /**
   * Initialize a V-type molecule to transfer value
   * Essential method for basic transfers
   */
  initValue({
    recipientWallet,
    amount
  }: {
    recipientWallet: Wallet
    amount: number
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for value transfer')
    }

    if (Number(this.sourceWallet.balance) - amount < 0) {
      throw new BalanceInsufficientException()
    }

    // Initializing a new Atom to remove tokens from source (debit full balance)
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.sourceWallet,
      value: -Number(this.sourceWallet.balance)
    }))
    // Initializing a new Atom to add tokens to recipient
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: recipientWallet,
      value: amount,
      metaType: 'walletBundle',
      metaId: recipientWallet.bundle!
    }))
    // Initializing a remainder atom
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.remainderWallet!,
      value: Number(this.sourceWallet.balance) - amount,
      metaType: 'walletBundle',
      metaId: this.remainderWallet!.bundle!
    }))

    return this
  }

  /**
   * Initialize a MULTI-recipient V-type molecule: one source debits its FULL balance to fund
   * N recipients (each its own amount + stackable units) plus a remainder back to the sender.
   * Multi-recipient sibling of initValue (WP line 544: fund multiple recipients with one
   * transaction). recipientWallets is parallel to amounts.
   */
  initValues({
    recipientWallets,
    amounts
  }: {
    recipientWallets: Wallet[]
    amounts: number[]
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for value transfer')
    }

    const total = amounts.reduce((sum, amount) => sum + amount, 0)

    if (Number(this.sourceWallet.balance) - total < 0) {
      throw new BalanceInsufficientException()
    }

    // Source atom: debit the ENTIRE balance (UTXO drain); carries the SENT union of token units
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.sourceWallet,
      value: -Number(this.sourceWallet.balance)
    }))

    // One atom per recipient: +amount_i, walletBundle -> recipient bundle, its own SENT units
    recipientWallets.forEach((recipientWallet, i) => {
      this.addAtom(Atom.create({
        isotope: 'V',
        wallet: recipientWallet,
        value: amounts[i]!,
        metaType: 'walletBundle',
        metaId: recipientWallet.bundle!
      }))
    })

    // Remainder atom: +(balance - total), walletBundle -> sender bundle, KEPT units
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.remainderWallet!,
      value: Number(this.sourceWallet.balance) - total,
      metaType: 'walletBundle',
      metaId: this.remainderWallet!.bundle!
    }))

    return this
  }

  /**
   * OTS version this molecule signs with: the source wallet's, or 1 without a source wallet
   */
  signingOtsVersion(): 1 | 2 {
    return this.sourceWallet?.otsVersion ?? 1
  }

  /**
   * OTS version of the wallets this molecule creates for its signer (remainder, ContinuID,
   * buffer): the higher of the signing version and minOtsVersion
   */
  successorOtsVersion(): 1 | 2 {
    return Math.max(this.signingOtsVersion(), this.minOtsVersion) as 1 | 2
  }

  /**
   * Sign the molecule with one-time signature
   * Matches JavaScript SDK sign method
   */
  sign({
    bundle = null,
    anonymous = false,
    compressed = true
  }: {
    bundle?: string | null
    anonymous?: boolean
    compressed?: boolean
  } = {}): string | null {
    // Do we have atoms?
    if (this.atoms.length === 0 || this.atoms.filter(atom => !(atom instanceof Atom)).length !== 0) {
      throw new AtomsMissingException()
    }

    // Derive the user's bundle
    if (!anonymous && !this.bundle) {
      this.bundle = bundle || generateBundleHash(this.secret!, 'Molecule::sign')
    }

    // Hash atoms to get molecular hash
    this.molecularHash = Atom.hashAtoms({
      atoms: this.atoms
    })

    // Only a 64-symbol lowercase base17 hash can be signed
    assertSignableMolecularHash(this.molecularHash)
    this.$__signatureGuard?.beforeSigning(this)

    // Signing atom
    const signingAtom = this.atoms[0]
    if (!signingAtom) {
      throw new SignatureMalformedException('No atoms available for signing!')
    }

    // The private key comes from the first atom's own position
    const signingPosition = signingAtom.position
    if (!signingPosition) {
      throw new SignatureMalformedException('Signing wallet must have a position!')
    }

    // Generate the private signing key for this molecule
    const key = Wallet.generateKey({
      secret: this.secret!,
      token: signingAtom.token as string,
      position: signingPosition,
      otsVersion: this.signingOtsVersion()
    })

    // Use standardized WOTS+ signature generation from crypto library
    // This ensures 100% compatibility with Implementation Guide requirements
    let signatureFragments = generateOTSSignature(key, this.molecularHash)

    // Compressing the OTS
    if (compressed) {
      signatureFragments = hexToBase64(signatureFragments)
    }

    // Chunking the signature across multiple atoms
    const chunkedSignature = chunkSubstr(signatureFragments, Math.ceil(signatureFragments.length / this.atoms.length))

    let lastPosition: string | null = null

    for (let chunkCount = 0, condition = chunkedSignature.length; chunkCount < condition; chunkCount++) {
      const atom = this.atoms[chunkCount]
      const signatureChunk = chunkedSignature[chunkCount]
      if (atom && signatureChunk) {
        atom.otsFragment = signatureChunk
        lastPosition = atom.position
      }
    }
    this.$__signatureGuard?.afterSigning(this)

    return lastPosition
  }

  /**
   * Has every signature of this molecule checked and recorded by the client it was created for
   *
   * @internal
   */
  guardSignatures(guard: SignatureGuard): this {
    // Not enumerable: it is no part of the molecule
    Object.defineProperty(this, '$__signatureGuard', { value: guard, configurable: true })
    return this
  }

  /**
   * Signs a finished molecule. Its content is checked first, because a signature uses up the
   * one-time key even when the molecule turns out to be invalid; then the whole is checked.
   */
  signChecked({ bundle = null, senderWallet = null }: {
    bundle?: string | null
    senderWallet?: Wallet | null
  } = {}): void {
    // The checker wants a hash, which only signing computes; content() does not read it
    new CheckMolecule(Object.create(this, { molecularHash: { value: '' } })).content(senderWallet)
    this.sign({ bundle })
    this.check(senderWallet)
  }

  /**
   * Validate the molecular structure
   * Uses CheckMolecule for validation
   * Matches JavaScript SDK check method exactly
   */
  check(senderWallet: Wallet | null = null): boolean {
    return (new CheckMolecule(this as any)).verify(senderWallet)
  }

  /**
   * Sets the parent molecular hashes (DAG linkage) from a copy of `hashes`; anything but an array
   * clears them (Molecule.js withParentHashes)
   */
  withParentHashes(hashes: string[]): Molecule {
    this.parentHashes = Array.isArray(hashes) ? [...hashes] : []
    return this
  }

  /**
   * Synchronous signing; the JS SDK's name for sign()
   */
  signSync(options: Parameters<Molecule['sign']>[0] = {}): string | null {
    return this.sign(options)
  }

  /**
   * Convert Hm to numeric notation via EnumerateMolecule(Hm)
   * Required by CheckMolecule for OTS validation
   */
  normalizedHash(): number[] {
    if (!this.molecularHash) {
      throw new Error('Molecular hash not set')
    }
    return Molecule.normalize(Molecule.enumerate(this.molecularHash))
  }

  /**
   * Enumerate a hash string to numeric values
   * Matches JavaScript SDK Molecule.enumerate exactly
   */
  static enumerate(hash: string): number[] {
    const mapped: Record<string, number> = {
      '0': -8,
      '1': -7,
      '2': -6,
      '3': -5,
      '4': -4,
      '5': -3,
      '6': -2,
      '7': -1,
      '8': 0,
      '9': 1,
      'a': 2,
      'b': 3,
      'c': 4,
      'd': 5,
      'e': 6,
      'f': 7,
      'g': 8
    }
    const target: number[] = []
    const hashList = hash.toLowerCase().split('')

    for (let index = 0, len = hashList.length; index < len; ++index) {
      const symbol = hashList[index]

      if (symbol && typeof mapped[symbol] !== 'undefined') {
        target[index] = mapped[symbol]!
      }
    }

    return target
  }

  /**
   * Normalize enumerated string to ensure sum equals zero
   * Matches JavaScript SDK Molecule.normalize exactly
   */
  static normalize(mappedHashArray: number[]): number[] {
    let total = mappedHashArray.reduce((total, num) => total + num)

    const totalCondition = total < 0

    while (total < 0 || total > 0) {
      for (const index of Object.keys(mappedHashArray)) {
        const idx = Number(index)
        const condition = totalCondition ? (mappedHashArray[idx] ?? 0) < 8 : (mappedHashArray[idx] ?? 0) > -8

        if (condition) {
          if (totalCondition) {
            mappedHashArray[idx] = (mappedHashArray[idx] ?? 0) + 1
            total++
          } else {
            mappedHashArray[idx] = (mappedHashArray[idx] ?? 0) - 1
            total--
          }

          if (total === 0) {
            break
          }
        }
      }
    }

    return mappedHashArray
  }

  /**
   * Returns JSON-ready object for cross-SDK compatibility (2025 TS best practices)
   * 
   * Includes all necessary fields for cross-SDK validation while excluding sensitive data.
   * Follows 2025 TypeScript best practices with proper error handling and type safety.
   *
   * @param options - Serialization options
   * @param options.includeValidationContext - Include sourceWallet/remainderWallet for validation (default: true)
   * @param options.includeOtsFragments - Include OTS signature fragments (default: true)
   * @param options.secureMode - Extra security checks (default: false)
   * @return JSON-serializable object
   * @throws Error if molecule is in invalid state for serialization
   */
  toJSON(options: {
    includeValidationContext?: boolean
    includeOtsFragments?: boolean
    secureMode?: boolean
  } = {}): any {
    const {
      includeValidationContext = false,
      includeOtsFragments = true,
      secureMode = false
    } = options

    try {
      // Security check in secure mode
      if (secureMode && this.secret) {
        throw new Error('Cannot serialize molecule with secret in secure mode')
      }

      // Core molecule properties (server-compatible fields only)
      const serialized: any = {
        status: this.status,
        molecularHash: this.molecularHash,
        createdAt: this.createdAt,
        cellSlug: this.cellSlug,
        bundle: this.bundle,

        // Serialized atoms array with optional OTS fragments
        atoms: this.atoms.map(atom => atom.toJSON({
          includeOtsFragments
        }))
      }

      // Parent molecular hashes for DAG linkage (only include when non-empty
      // to maintain backward compatibility with servers that don't support it)
      if (this.parentHashes && this.parentHashes.length > 0) {
        serialized.parentHashes = this.parentHashes
      }

      // Extended context for Rust validator and local validation
      if (includeValidationContext) {
        serialized.cellSlugOrigin = this.cellSlugOrigin
        serialized.version = this.version

        if (this.sourceWallet) {
          serialized.sourceWallet = {
            address: this.sourceWallet.address,
            position: this.sourceWallet.position,
            token: this.sourceWallet.token,
            balance: this.sourceWallet.balance || '0',
            bundle: this.sourceWallet.bundle,
            batchId: this.sourceWallet.batchId || null,
            characters: this.sourceWallet.characters || 'BASE64',
            // Exclude sensitive fields like secret, key, privkey
            pubkey: this.sourceWallet.pubkey || null,
            tokenUnits: this.sourceWallet.tokenUnits || [],
            tradeRates: this.sourceWallet.tradeRates || {},
            molecules: this.sourceWallet.molecules || {}
          }
        }

        if (this.remainderWallet) {
          serialized.remainderWallet = {
            address: this.remainderWallet.address,
            position: this.remainderWallet.position,
            token: this.remainderWallet.token,
            balance: this.remainderWallet.balance || '0',
            bundle: this.remainderWallet.bundle,
            batchId: this.remainderWallet.batchId || null,
            characters: this.remainderWallet.characters || 'BASE64',
            // Exclude sensitive fields
            pubkey: this.remainderWallet.pubkey || null,
            tokenUnits: this.remainderWallet.tokenUnits || [],
            tradeRates: this.remainderWallet.tradeRates || {},
            molecules: this.remainderWallet.molecules || {}
          }
        }
      }

      return serialized

    } catch (error) {
      throw new Error(`Molecule serialization failed: ${(error as Error).message}`)
    }
  }

  /**
   * Returns the base cell slug portion
   */
  cellSlugBase(): string {
    return (this.cellSlug || '').split(this.cellSlugDelimiter)[0] || ''
  }

  // =============================================================================
  // STUB METHODS - Implement as needed (YAGNI)
  // =============================================================================

  /**
   * Initialize token creation
   * Matches JavaScript SDK initTokenCreation implementation
   */
  initTokenCreation({
    recipientWallet,
    amount,
    meta
  }: {
    recipientWallet: Wallet
    amount: number
    meta: any
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for token creation')
    }

    // Build meta using AtomMeta class (matching JavaScript SDK exactly)
    const atomMeta = new AtomMeta(meta)
    atomMeta.setMetaWallet(recipientWallet)

    // The primary atom tells the ledger that a certain amount of the new token is being issued
    this.addAtom(Atom.create({
      isotope: 'C',
      wallet: this.sourceWallet,
      value: amount,
      metaType: 'token',
      metaId: recipientWallet.token,
      meta: atomMeta,
      batchId: recipientWallet.batchId
    }))

    // Add ContinuID atom (matching JavaScript SDK)
    this.addContinuIdAtom()

    return this
  }

  /**
   * Burn tokens
   */
  burnToken({
    amount,
    walletBundle: _walletBundle = null
  }: {
    amount: number
    walletBundle?: string | null
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for token burning')
    }
    
    if (amount < 0) {
      throw new NegativeAmountException('Molecule::burnToken() - Amount to burn must be positive!')
    }

    if (Number(this.sourceWallet.balance) - amount < 0) {
      throw new BalanceInsufficientException()
    }

    // Create burn address wallet (null bundle = token destruction)
    const burnWallet = new Wallet({
      bundle: '0000000000000000000000000000000000000000000000000000000000000000',
      token: this.sourceWallet.token,
      mlKemParameterSet: this.mlKemParameterSet
    })

    // V-atom 1: Debit full balance from source
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.sourceWallet,
      value: -Number(this.sourceWallet.balance)
    }))

    // V-atom 2: Credit burn amount to burn address
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: burnWallet,
      value: amount,
      metaType: 'walletBundle',
      metaId: burnWallet.bundle!
    }))

    // V-atom 3: Remainder back to source identity
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.remainderWallet!,
      value: Number(this.sourceWallet.balance) - amount,
      metaType: 'walletBundle',
      metaId: this.remainderWallet!.bundle!
    }))

    return this
  }

  /**
   * Replenishes the supply of an existing token (contract 9.1): a C atom signed by this
   * molecule's USER source wallet (exactly like initTokenCreation), crediting `creditedWallet`,
   * followed by the ContinuID atom. The historical V(+amount) V(+balance+amount) pair is gone:
   * it minted value inside a V-only molecule, which every CheckMolecule rejects as unbalanced.
   *
   * Metas, in order: action = add; the credited wallet's address, position, pubkey; its batchId
   * only when it has one; tokenUnits (the new units as [id, name, metas] triples) only for a
   * stackable / non-fungible replenish. The atom value is the amount, or the new unit count.
   *
   * @param creditedWallet - the identity's existing wallet for the token, or a new one
   * @param amount - fungible amount; with units it must be null or equal to the unit count
   * @param units - new stackable / non-fungible units
   */
  replenishToken({
    creditedWallet,
    amount = null,
    units = []
  }: {
    creditedWallet: Wallet
    amount?: number | null
    units?: Array<[string, string, Record<string, any>?]>
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for token replenishment')
    }

    let value: number
    if (units.length) {
      if (amount !== null && amount !== units.length) {
        throw new StackableUnitAmountException()
      }
      value = units.length
    } else {
      // A wallet that holds units belongs to a stackable token: its supply is its unit list
      if (creditedWallet.tokenUnits.length) {
        throw new StackableUnitAmountException()
      }
      if (amount === null || !(amount > 0)) {
        throw new NegativeAmountException('Molecule::replenishToken() - Amount to replenish must be positive!')
      }
      value = amount
    }

    const meta: Record<string, any> = {
      action: 'add',
      address: creditedWallet.address,
      position: creditedWallet.position,
      pubkey: creditedWallet.pubkey
    }
    if (creditedWallet.batchId) {
      meta.batchId = creditedWallet.batchId
    }
    if (units.length) {
      meta.tokenUnits = JSON.stringify(Wallet.getTokenUnits(units).map(unit => unit.toData()))
    }

    this.addAtom(Atom.create({
      isotope: 'C',
      wallet: this.sourceWallet,
      value,
      metaType: 'token',
      metaId: creditedWallet.token,
      meta: new AtomMeta(meta),
      batchId: creditedWallet.batchId
    }))

    this.addContinuIdAtom()

    return this
  }

  /**
   * Fuses stackable token units (contract 9.2): the M units `fusedTokenUnitIds` (M >= 2) of this
   * molecule's source wallet S (balance B) become one new unit N delivered to `recipientWallet`.
   *
   * Atoms, in order: V S -B carrying the fused units (S order); V burn +(M-1) carrying the fused
   * units except the last (caller order); F recipient +1 carrying N, whose metas.fusedTokenUnits
   * lists every fused unit as a triple (caller order); V remainder +(B-M) carrying S's other
   * units. No ContinuID atom: like a transfer it is signed by S at its own position. When S has a
   * batch id, the burn and F atoms each get a fresh one and the remainder keeps S's.
   *
   * @param fusedTokenUnitIds - ids of S's units to fuse, caller order
   * @param newTokenUnit - the new unit N; a string is used as its id and name
   * @param recipientWallet - wallet receiving N (its batch id is the caller's to set)
   */
  fuseToken({
    fusedTokenUnitIds,
    newTokenUnit,
    recipientWallet
  }: {
    fusedTokenUnitIds: string[]
    newTokenUnit: TokenUnit | string
    recipientWallet: Wallet
  }): Molecule {
    if (!this.sourceWallet || !this.remainderWallet) {
      throw new Error('Source and remainder wallets required for token fusion')
    }
    const sourceWallet = this.sourceWallet
    const balance = Number(sourceWallet.balance)
    const count = fusedTokenUnitIds.length

    if (count < 2) {
      throw new TransferBalanceException('Token fusion requires at least two token units')
    }
    const sourceUnits = sourceWallet.tokenUnits as TokenUnit[]
    const fusedUnits = fusedTokenUnitIds.map(id => {
      const unit = sourceUnits.find(tokenUnit => tokenUnit.id === id)
      if (!unit) {
        throw new TransferBalanceException(`Fused token unit ID = ${id} does not found in the source wallet.`)
      }
      return unit
    })
    const newUnit = typeof newTokenUnit === 'string'
      ? new TokenUnit(newTokenUnit, newTokenUnit, {})
      : newTokenUnit
    if (sourceUnits.some(tokenUnit => tokenUnit.id === newUnit.id)) {
      throw new TransferBalanceException('Token fusion unit id already exists in the source wallet')
    }
    if (balance < count) {
      throw new BalanceInsufficientException()
    }

    const burnWallet = new Wallet({
      bundle: '0000000000000000000000000000000000000000000000000000000000000000',
      token: sourceWallet.token,
      mlKemParameterSet: this.mlKemParameterSet
    })
    burnWallet.initBatchId({ sourceWallet })
    burnWallet.tokenUnits = fusedUnits.slice(0, -1)

    recipientWallet.tokenUnits = [new TokenUnit(newUnit.id, newUnit.name, {
      ...newUnit.metas,
      fusedTokenUnits: fusedUnits.map(unit => unit.toData())
    })]

    // Source keeps the SENT (fused) units, the remainder the KEPT ones, both in S order
    sourceWallet.splitUnits(fusedTokenUnitIds, this.remainderWallet)

    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: sourceWallet,
      value: -balance
    }))
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: burnWallet,
      value: count - 1,
      metaType: 'walletBundle',
      metaId: burnWallet.bundle!
    }))
    this.addAtom(Atom.create({
      isotope: 'F',
      wallet: recipientWallet,
      value: 1,
      metaType: 'walletBundle',
      metaId: recipientWallet.bundle!
    }))
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.remainderWallet,
      value: balance - count,
      metaType: 'walletBundle',
      metaId: this.remainderWallet.bundle!
    }))

    return this
  }

  /**
   * Initialize authorization request
   * Creates U-isotope (authorization) atom for requesting auth token
   * Matches JavaScript SDK Molecule.initAuthorization
   */
  initAuthorization({ meta }: { meta: Record<string, any> }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for authorization')
    }

    // Create U-isotope atom for authorization (matching JS SDK)
    this.addAtom(Atom.create({
      isotope: 'U',
      wallet: this.sourceWallet,
      meta: new AtomMeta(meta)
    }))

    // Add ContinuID atom (matching JavaScript SDK)
    this.addContinuIdAtom()

    return this
  }

  /**
   * Initialize meta
   */
  initMeta({
    meta,
    metaType,
    metaId,
    policy
  }: {
    meta: any
    metaType: string
    metaId: string
    policy?: any
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for meta creation')
    }
    
    // Initializing a new Atom to hold our metadata (matching JS SDK)
    this.addAtom(Atom.create({
      isotope: 'M',
      wallet: this.sourceWallet,
      metaType,
      metaId,
      meta: new AtomMeta(meta)
    }))

    // Only add policy atom if policy is provided and not empty
    if (policy && Object.keys(policy).length > 0) {
      this.addPolicyAtom({
        metaType,
        metaId,
        meta,
        policy
      })
    }

    // User remainder atom
    this.addContinuIdAtom()

    return this
  }

  /**
   * Initialize wallet creation
   * Uses source wallet for atom properties (matching JavaScript SDK)
   * The wallet being created is stored in metadata
   */
  initWalletCreation(wallet: Wallet, atomMeta: AtomMeta | null = null): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for wallet creation')
    }

    // Matching JS SDK: use AtomMeta.setMetaWallet() for wallet metadata
    if (!atomMeta) {
      atomMeta = new AtomMeta()
    }
    atomMeta.setMetaWallet(wallet)

    const creationAtom = Atom.create({
      isotope: 'C',
      wallet: this.sourceWallet,
      metaType: 'wallet',
      metaId: wallet.address!,
      meta: atomMeta,
      batchId: wallet.batchId
    })
    this.addAtom(creationAtom)
    this.addContinuIdAtom()

    return this
  }

  /**
   * Creates atoms for rule definition
   * Matches JavaScript SDK Molecule.createRule method
   *
   * @param metaType - The meta type for the rule
   * @param metaId - The meta ID for the rule
   * @param rule - Array of Rule objects or rule data
   * @param policy - Optional policy object
   * @return This molecule instance for chaining
   */
  createRule({
    metaType,
    metaId,
    rule,
    policy = {}
  }: {
    metaType: string
    metaId: string
    rule: Rule[] | any[] | any  // Accept single object or array
    policy?: Record<string, any> | null
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for createRule')
    }

    // Normalize rule to array (accept single object or array)
    const ruleArray = Array.isArray(rule) ? rule : [rule]

    // Convert rules to objects (matching JavaScript SDK)
    const rules: Record<string, any>[] = []
    for (const r of ruleArray) {
      rules.push(r instanceof Rule ? r : Rule.toObject(r))
    }

    // Create atom meta with rules
    const atomMeta = new AtomMeta({
      rule: JSON.stringify(rules)
    })

    // JS createRule always adds the policy (its {} default still fills per-key defaults).
    atomMeta.addPolicy(policy ?? {})

    // Create R-isotope atom for rule (matching JS SDK)
    this.addAtom(Atom.create({
      isotope: 'R',
      wallet: this.sourceWallet,
      metaType,
      metaId,
      meta: atomMeta
    }))

    // Add ContinuID atom
    this.addContinuIdAtom()

    return this
  }

  /**
   * Initializes a token request molecule
   * Matches JavaScript SDK Molecule.initTokenRequest method
   *
   * @param token - Token slug to request
   * @param amount - Amount of tokens to request
   * @param metaType - Meta type (typically 'walletBundle')
   * @param metaId - Meta ID (typically recipient bundle hash)
   * @param meta - Optional additional metadata
   * @param batchId - Optional batch ID
   * @return This molecule instance for chaining
   */
  initTokenRequest({
    token,
    amount,
    metaType,
    metaId,
    meta = {},
    batchId = null
  }: {
    token: string
    amount: number
    metaType: string
    metaId: string
    meta?: Record<string, any>
    batchId?: string | null
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for initTokenRequest')
    }

    // Add token and amount to meta (matching JavaScript SDK exactly)
    const metaWithToken = { ...meta, token, amount: String(amount) }

    // Mark as local molecule
    this.local = 1

    // Create T-isotope atom for token request (matching JS SDK)
    this.addAtom(Atom.create({
      isotope: 'T',
      wallet: this.sourceWallet,
      value: amount,
      metaType,
      metaId,
      meta: new AtomMeta(metaWithToken),
      batchId
    }))

    // Add ContinuID atom
    this.addContinuIdAtom()

    return this
  }

  /**
   * Creates a Molecule instance from JSON data (2025 TS best practices)
   * 
   * Handles cross-SDK deserialization with robust error handling and validation.
   * Essential for cross-platform molecule validation and compatibility testing.
   *
   * @param json - JSON string or object to deserialize
   * @param options - Deserialization options
   * @param options.includeValidationContext - Reconstruct sourceWallet/remainderWallet (default: true)
   * @param options.validateStructure - Validate required fields (default: true)
   * @param options.strictMode - Strict validation mode (default: false)
   * @return Reconstructed molecule instance
   * @throws Error if JSON is invalid or required fields are missing
   */
  static fromJSON(json: string | any, options: {
    includeValidationContext?: boolean
    validateStructure?: boolean
    strictMode?: boolean
  } = {}): Molecule {
    const {
      includeValidationContext = true,
      validateStructure = true,
      strictMode = false
    } = options

    try {
      // Parse JSON safely
      const data = typeof json === 'string' ? JSON.parse(json) : json

      // Validate required fields in strict mode
      if (strictMode || validateStructure) {
        if (!data.molecularHash || !Array.isArray(data.atoms)) {
          throw new Error('Invalid molecule data: missing molecularHash or atoms array')
        }
      }

      // Create minimal molecule instance (never include secret from JSON)
      const molecule = new Molecule({
        secret: null,
        bundle: data.bundle || null,
        cellSlug: data.cellSlug || null,
        version: data.version || null
      })

      // Populate core properties
      molecule.status = data.status
      molecule.molecularHash = data.molecularHash
      molecule.createdAt = data.createdAt || String(+new Date())
      molecule.cellSlugOrigin = data.cellSlugOrigin

      // Reconstruct atoms array with proper Atom instances
      if (Array.isArray(data.atoms)) {
        molecule.atoms = data.atoms.map((atomData: any, index: number) => {
          try {
            return Atom.fromJSON(atomData)
          } catch (error) {
            throw new Error(`Failed to reconstruct atom ${index}: ${(error as Error).message}`)
          }
        })
      }

      // Reconstruct parent hashes for DAG linkage
      molecule.parentHashes = Array.isArray(data.parentHashes) ? [...data.parentHashes] : []

      // Reconstruct validation context if available and requested
      if (includeValidationContext) {
        if (data.sourceWallet) {
          // Create source wallet for validation (without secret for security)
          molecule.sourceWallet = new Wallet({
            secret: null,
            token: data.sourceWallet.token,
            position: data.sourceWallet.position,
            bundle: data.sourceWallet.bundle,
            batchId: data.sourceWallet.batchId,
            characters: data.sourceWallet.characters,
            mlKemParameterSet: molecule.mlKemParameterSet
          })
          
          // Set additional properties for validation context
          molecule.sourceWallet.balance = String(data.sourceWallet.balance != null ? data.sourceWallet.balance : 0)
          molecule.sourceWallet.address = data.sourceWallet.address as any
          if (data.sourceWallet.pubkey) {
            molecule.sourceWallet.pubkey = data.sourceWallet.pubkey
          }
          molecule.sourceWallet.tokenUnits = data.sourceWallet.tokenUnits || []
          molecule.sourceWallet.tradeRates = data.sourceWallet.tradeRates || {}
          molecule.sourceWallet.molecules = data.sourceWallet.molecules || {}
        }

        if (data.remainderWallet) {
          // Create remainder wallet for validation (without secret for security)
          molecule.remainderWallet = new Wallet({
            secret: null,
            token: data.remainderWallet.token,
            position: data.remainderWallet.position,
            bundle: data.remainderWallet.bundle,
            batchId: data.remainderWallet.batchId,
            characters: data.remainderWallet.characters,
            mlKemParameterSet: molecule.mlKemParameterSet
          })
          
          // Set additional properties for validation context
          molecule.remainderWallet.balance = String(data.remainderWallet.balance != null ? data.remainderWallet.balance : 0)
          molecule.remainderWallet.address = data.remainderWallet.address as any
          if (data.remainderWallet.pubkey) {
            molecule.remainderWallet.pubkey = data.remainderWallet.pubkey
          }
          molecule.remainderWallet.tokenUnits = data.remainderWallet.tokenUnits || []
          molecule.remainderWallet.tradeRates = data.remainderWallet.tradeRates || {}
          molecule.remainderWallet.molecules = data.remainderWallet.molecules || {}
        }
      }

      return molecule

    } catch (error) {
      throw new Error(`Molecule deserialization failed: ${(error as Error).message}`)
    }
  }

  /**
   * Convert JSON to Molecule instance - legacy method for compatibility
   */
  static jsonToObject(json: string): Molecule {
    return Molecule.fromJSON(json)
  }

  // =============================================================================
  // ISOTOPE INIT METHODS - MATCHING JAVASCRIPT SDK PARITY
  // =============================================================================

  /**
   * Initialize a P-type molecule for peer registration
   * Matches JavaScript SDK Molecule.initPeering implementation exactly
   *
   * @param host - The peer host URL to register
   * @return This molecule instance for chaining
   */
  initPeering({ host }: { host: string }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for peer registration')
    }

    this.addAtom(Atom.create({
      isotope: 'P',
      wallet: this.sourceWallet,
      metaType: 'walletBundle',
      metaId: this.bundle!,
      meta: new AtomMeta({ peerHost: host })
    }))

    this.addContinuIdAtom()

    return this
  }

  /**
   * Initialize an A-type molecule for an append request
   * Matches JavaScript SDK Molecule.initAppendRequest implementation exactly
   *
   * @param metaType - The target MetaType to append to
   * @param metaId - The target MetaId to append to
   * @param action - The action to perform
   * @param meta - Additional metadata
   * @return This molecule instance for chaining
   */
  initAppendRequest({
    metaType,
    metaId,
    action,
    meta = {}
  }: {
    metaType: string
    metaId: string
    action: string
    meta?: Record<string, any>
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for append request')
    }

    this.addAtom(Atom.create({
      isotope: 'A',
      wallet: this.sourceWallet,
      metaType,
      metaId,
      meta: new AtomMeta({ action, ...meta })
    }))

    this.addContinuIdAtom()

    return this
  }

  /**
   * Initialize a deposit buffer operation (B-isotope)
   * Matches JavaScript SDK Molecule.initDepositBuffer implementation exactly
   *
   * @param amount - Amount to deposit into buffer
   * @param tradeRates - Trade rates for the buffer wallet
   * @return This molecule instance for chaining
   */
  initDepositBuffer({
    amount,
    tradeRates
  }: {
    amount: number
    tradeRates?: Record<string, any>
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for buffer deposit')
    }

    if (Number(this.sourceWallet.balance) - amount < 0) {
      throw new BalanceInsufficientException()
    }

    // Create a buffer wallet
    const bufferWallet = Wallet.create({
      secret: this.secret!,
      bundle: this.bundle,
      token: this.sourceWallet.token,
      batchId: this.sourceWallet.batchId,
      mlKemParameterSet: this.mlKemParameterSet,
      otsVersion: this.successorOtsVersion()
    })
    if (tradeRates) {
      bufferWallet.tradeRates = tradeRates
    }

    // Debit full balance from source (V-isotope)
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.sourceWallet,
      value: -Number(this.sourceWallet.balance)
    }))

    // Deposit amount to buffer (B-isotope)
    this.addAtom(Atom.create({
      isotope: 'B',
      wallet: bufferWallet,
      value: amount,
      metaType: 'walletBundle',
      metaId: this.sourceWallet.bundle!
    }))

    // Remainder back to source
    this.addAtom(Atom.create({
      isotope: 'V',
      wallet: this.remainderWallet!,
      value: Number(this.sourceWallet.balance) - amount,
      metaType: 'walletBundle',
      metaId: this.sourceWallet.bundle!
    }))

    return this
  }

  /**
   * Initialize a withdraw buffer operation (B-isotope, contract 9.6)
   *
   * The source wallet must be the buffer wallet itself (Balance type `buffer`), and the remainder
   * wallet a FRESH position of it (`sourceWallet.createRemainder(secret)`): a remainder at the
   * signing position would be credited behind a consumed one-time key, which validator 0.6.1
   * rejects. The remainder B atom is emitted even when its value is 0.
   *
   * @param recipients - Map of recipientBundle → amount
   * @return This molecule instance for chaining
   */
  initWithdrawBuffer({
    recipients
  }: {
    recipients: Record<string, number>
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for buffer withdrawal')
    }

    // Calculate total from all recipients
    let amount = 0
    for (const recipientAmount of Object.values(recipients || {})) {
      amount += recipientAmount
    }

    if (Number(this.sourceWallet.balance) - amount < 0) {
      throw new BalanceInsufficientException()
    }

    // Debit full balance from source (B-isotope)
    this.addAtom(Atom.create({
      isotope: 'B',
      wallet: this.sourceWallet,
      value: -Number(this.sourceWallet.balance),
      metaType: 'walletBundle',
      metaId: this.sourceWallet.bundle!
    }))

    // Add recipient V-atoms (matching JS SDK: uses `new Atom()` with explicit token)
    for (const [recipientBundle, recipientAmount] of Object.entries(recipients || {})) {
      this.addAtom(new Atom({
        isotope: 'V',
        token: this.sourceWallet.token,
        value: recipientAmount as number,
        batchId: this.sourceWallet.batchId ? generateBatchId({}) : null,
        metaType: 'walletBundle',
        metaId: recipientBundle
      }))
    }

    // Remainder back to buffer
    this.addAtom(Atom.create({
      isotope: 'B',
      wallet: this.remainderWallet!,
      value: Number(this.sourceWallet.balance) - amount,
      metaType: 'walletBundle',
      metaId: this.remainderWallet!.bundle!
    }))

    return this
  }

  /**
   * Initialize shadow wallet claim
   * Matches JavaScript SDK Molecule.initShadowWalletClaim implementation exactly
   *
   * @param wallet - The shadow wallet to claim
   * @return This molecule instance for chaining
   */
  initShadowWalletClaim(wallet: Wallet): Molecule {
    const atomMeta = new AtomMeta()
    atomMeta.setShadowWalletClaim(true)
    return this.initWalletCreation(wallet, atomMeta)
  }

  /**
   * Initialize identifier creation
   * Matches JavaScript SDK Molecule.initIdentifierCreation implementation exactly
   *
   * @param type - Identifier type (phone or email)
   * @param contact - Phone number or email string
   * @param code - Verification code
   * @return This molecule instance for chaining
   */
  initIdentifierCreation({
    type,
    contact,
    code
  }: {
    type: string
    contact: string
    code: string
  }): Molecule {
    if (!this.sourceWallet) {
      throw new Error('Source wallet required for identifier creation')
    }

    const meta = {
      code,
      hash: generateBundleHash(contact.trim(), 'Molecule::initIdentifierCreation')
    }

    this.addAtom(Atom.create({
      isotope: 'C',
      wallet: this.sourceWallet,
      metaType: 'identifier',
      metaId: type,
      meta: new AtomMeta(meta)
    }))

    this.addContinuIdAtom()

    return this
  }
}