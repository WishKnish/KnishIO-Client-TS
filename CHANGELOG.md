# Changelog

All notable changes to the KnishIO Client TS SDK are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Releases are published to npm (`@wishknish/knishio-client-ts`) from a git tag.
Conventions for tags, commits, and these entries: `docs/SDK-RELEASE-CONVENTIONS.md`
in the KnishIOClientSDK monorepo.

This file was backfilled on 2026-07-27 from the repository's own tag and commit
history. Entries at and below `0.7.8` are reconstructed from commit messages
rather than written at release time; where the history does not substantiate a
detail, the entry says so instead of guessing.

## [Unreleased]

### Added

- Validator key pin: the `KnishIOClient` option `validatorKeyFingerprint` and
  `setValidatorKeyFingerprint()` (64 hex characters, the lowercase hex SHA-256 of the validator's
  raw ML-KEM public key, as the validator computes its `kem_fingerprint`). With a pin set,
  `setAuthToken` throws `CodeException` for a validator key that is absent, not strict base64 or of
  another fingerprint, before anything is stored. Unset, any key is accepted as before.
- `UnknownOutcomeException`: thrown when a signed molecule was, or may have been, sent and the reply
  does not say what the ledger did with it (lost connection, timeout, cancellation after sending,
  HTTP 408 or 5xx, unreadable or mismatched reply, "already exists"). It carries `molecularHash` and a
  storable `recovery` handle, which `resolveOutcome(handle)` uses to ask the validator for the
  outcome and `resubmit(handle)` to send the identical molecule once more. Validators without these
  lookups answer `unknown`. Without a live session, `resubmit` signs in for that one request from a
  fresh AUTH wallet and does not keep the session.
- `recovery` on the error of a signed molecule that the node refused before execution (HTTP 400, 401,
  403, 404, 413 or 429) or that was never sent (no connection, a failure to encrypt, a failed local
  check, a cancellation after signing). The error itself is of the same type as before. A rejection by
  the ledger carries `recovery` too, on the response. Pass the handle to `resubmit`.
- `runExclusive(work, { signal })`: runs custom molecule work as the identity's only write, and
  cancels a single write.

### Changed

- Subscriptions are refused while encryption is on: they travel over the WebSocket without the
  CipherHash envelope. `GraphQLClient.subscribe` and `subscription` throw `CodeException` unless the
  client is built with `allowPlaintextSubscriptions: true`. Clients without encryption are
  unaffected.
- `randomString` throws when `crypto.getRandomValues` is unavailable instead of falling back to
  `Math.random`. Its callers include `generateSecret()` without a seed.
- While your program runs, the SDK signs only one molecule at each signing position, whether that
  molecule was accepted, rejected, refused, not sent or its outcome is unknown. All clients in the
  program share the record, it covers molecules you build and let a mutation sign, and it does not
  matter whether a position is written in upper or lower case. The next write
  goes ahead when the ledger names a new position; while it still names the old one, the write or
  login throws `UnknownOutcomeException` with the earlier molecule's `recovery` handle and says what
  happened to it (`attemptState`). When the molecule was refused or not sent, or was rejected for a
  temporary reason, call `resubmit(recovery)`. A failure before signing blocks nothing, and neither
  does a failed first login, because the next one uses another position. The client checks amounts,
  required fields and rules before it signs, so invalid input uses up no position. Other processes,
  worker threads and a restarted program do not share the record: store the handle. A molecule you
  sign yourself is known only once you submit it.
- A write whose reply is lost or carries GraphQL errors throws `UnknownOutcomeException` instead of
  `InvalidResponseException`. A signed molecule is posted once.
- No request follows an HTTP redirect any more; configure the final address of the node.
- While the outcome of a login is unknown, an expired token is not renewed automatically: the call
  that needed it throws that login's `UnknownOutcomeException`.
- A subscription socket belongs to the node it was set for. `setUri` to another node stops the
  running subscriptions; call `setSocketUri` afterwards to subscribe there. Subscribing without a
  socket throws `CodeException`.
- `subscribeCreateMolecule`, `subscribeWalletStatus`, `subscribeActiveWallet` and
  `subscribeActiveSession` are declared to return the handle they always returned
  (`SubscriptionHandle`, with `unsubscribe()`), not a string.
- `cancelQuery` cancels only the call made with the query object it is given.
- A molecule you built and signed with the USER wallet is refused if the access token has expired
  since: refreshing the token would sign a login at the same position.

### Fixed

- Overlapping writes of one identity no longer sign from the same position: a write now holds its
  turn from choosing the source wallet to reading the reply, token refresh included. Writes of
  different identities on one client run side by side, each with its own session. Clients of the same
  identity in one process take turns too.
- When a node refuses the access token as unknown (HTTP 401), the next call signs in again instead of
  failing until the token's own expiry time.
- After sending a molecule you built yourself, the next write asks the ledger where to continue
  instead of reusing a position that molecule may have consumed.
- A decision for the molecule that was sent counts even when the reply also carries GraphQL errors.
- A failed or malformed ContinuID read never counts as a new identity. Any HTTP status other than
  success is an error, whatever the body says, and a login refuses an unusable ContinuID wallet
  instead of signing with a fresh AUTH wallet.
- Logging in with a secret that does not derive the identity's current ContinuID wallet throws
  `WalletCredentialException` before anything is signed or sent. It used to return a session from a
  fresh AUTH wallet, which could not write. A wallet derived at either OTS version is accepted, and
  a rejected login from the ContinuID wallet still falls back once to an AUTH wallet.
- Cancelling a query closes its connection, and a write cancelled while waiting for its turn is
  neither signed nor sent.
- Stopping one of several unnamed subscriptions stops that one only.
- `setUri` to another node no longer sends that node the earlier node's token or encrypts to its
  key. Log in at the new node; going back continues the session there.

## [1.9.0] — 2026-12-07

### Added

- ML-DSA-87 (FIPS 204, pure variant, external interface): the `mldsa` namespace export with
  `publicKeyFromSeed(seed)`, `sign(seed, message, context?)` (hedged),
  `signDeterministic(seed, message, context?)` (FIPS 204 deterministic variant) and
  `verify(publicKey, message, signature, context?)`, with the 32-byte seed as the private key and an
  optional context string of up to `CONTEXT_MAX_BYTES` (255) bytes; a longer context makes signing
  throw `TypeError` and verification return false. Per-wallet `getMlDsaPublicKey()` (base64) and
  `signMlDsa(message)` (hedged, empty context; experimental, not a protocol commitment) derive their
  seed as `generateSecret("KnishIO-ML-DSA-87|" + key, 64)` (docs/ML_DSA_SPECIFICATION.md). kcore runs
  them when a kcore 0.3.0+ binding is loaded (the declared `^0.2.0` range does not install one yet;
  use `KNISHIO_KCORE_MODULE`); otherwise `@noble/post-quantum`.
  `bin/mldsa-cli.mjs` (needs `npm run build`) exposes them for the cross-SDK ML-DSA matrix. No
  molecule, signature-scheme or wire format changes.

## [1.8.2] — 2026-11-17

### Upgrade notes

- `TokenUnit.createFromGraphQL` now throws `SyntaxError` when a unit's `metas` string is not JSON,
  as the JS SDK does; it used to read such metas as `{}` and sign them.

### Fixed

- `TokenUnit.createFromGraphQL` no longer swallows invalid `metas` JSON (see Upgrade notes). Signed
  bytes for valid metas are unchanged; a test pins the JS SDK's key order for served metas.

## [1.8.1] — 2026-11-13

### Fixed

- `KnishIOClient.getFingerprint` and `getFingerprintData` called ThumbmarkJS's deprecated
  `getFingerprint` / `getFingerprintData` functions; they now read the `thumbmark` and
  `components` of `new Thumbmark().get()`. In the ThumbmarkJS source (1.11 and 1.12) the
  deprecated functions are wrappers that call the same `getThumbmark` pipeline with the same
  default options; the two were not compared in a browser.

## [1.8.0] — 2026-11-13

### Upgrade notes

- A reply to a request sent in the CipherHash envelope is accepted only as an encrypted envelope; a
  plaintext reply now fails (see Security).
- `requestTokens`, `burnTokens`, `Molecule.fuseToken`, `TokenUnit.createFromGraphQL`, `queryToken`
  and `queryMeta` now build and send what the JS SDK does; several of them change signed bytes or
  arguments (see Fixed).

### Added

- CI generates a CycloneDX SBOM of the published dependency graph (`.github/scripts/sbom.sh`) and scans it
  with OSV on every push and weekly. Each GitHub Release attaches it as `knishio-client-ts-<version>.cdx.json`.
- Exports the classes the JS SDK exports and this package lacked: `Decimal`, `QueryActiveSession`,
  `QueryBatchHistory`, `QueryMetaTypeViaMolecule`, `QueryPolicy`, `QueryToken`,
  `MutationActiveSession`, `MutationClaimShadowWallet`, `MutationCreateIdentifier`,
  `MutationCreateRule`, `MutationDepositBufferToken`, `MutationLinkIdentifier`,
  `MutationRequestAuthorizationGuest`, `MutationWithdrawBufferToken`, `ResponseActiveSession`,
  `ResponseAuthorizationGuest`, `ResponseClaimShadowWallet`, `ResponseCreateIdentifier`,
  `ResponseCreateRule`, `ResponseLinkIdentifier`, `ResponseMetaTypeViaMolecule`, `ResponsePolicy`,
  `ResponseQueryActiveSession`, `ResponseRequestAuthorizationGuest`.
- `Molecule.withParentHashes`, `Molecule.signSync`, `Wallet.balanceAsNumber`,
  `Wallet.balanceAsBigInt`, `Wallet.setBalanceBigInt`, `Wallet.setBalanceNumber` and
  `AuthToken.getSnapshot` (the JS name for `toSnapshot`), as in the JS SDK.
- `KnishIOClient.getFingerprint` and `getFingerprintData`.
- `tests/unit/kcore-parity-vectors.test.ts` checks the 16 cross-SDK kcore parity vectors
  (`tests/fixtures/kcore-parity-vectors.json`: metadata, value transfer, token creation and wallet
  creation molecules at OTS v1 and v2, with unique and colliding `createdAt`). Each molecule must
  verify (molecular hash and OTS) and re-sign to the same molecular hash and `otsFragment`s byte for
  byte, under `KNISHIO_KCORE=off` and under `KNISHIO_KCORE=require`. CI runs the vitest suite under
  both (`Vitest (kcore off)` now pins `KNISHIO_KCORE=off`, so the built-in path runs even though
  kcore is installed).

### Security

- `Wallet.decryptMessage` and the encrypted transport's reply decryption no longer log the ML-KEM
  shared secret, the ciphertext or the decrypted bytes when a decryption fails. Only the error and
  the wallet's public key are logged.
- A reply to a request the client sent in the CipherHash envelope is accepted only if it is an
  envelope that decrypts for this wallet, or a reply without `data` (the validator's errors-only
  reply, passed through unchanged). Plaintext `data` raises `CipherHash: plaintext reply to an
  encrypted request`, an envelope that does not decrypt raises `CipherHash: reply could not be
  decrypted`, and a non-JSON 2xx body raises `CipherHash: reply is not valid JSON`. Before, a
  plaintext reply was returned as if it had come through the encrypted transport, and an envelope
  that did not decrypt was returned still encrypted. Bypassed operations (`__schema`, `ContinuId`,
  `AccessToken`, U-isotope `ProposeMolecule`) are not affected. The PHP and C SDKs already applied
  this rule.

### Fixed

- `verifyOTSSignature` accepts the base17 molecular hash a molecule is signed over, as
  `CheckMolecule.ots()` does, and expands base64-compressed signatures. Before, it converted the hash
  to base17 a second time, so a valid signature returned `false` (always when the hash contained
  `g`), and compressed signatures were rejected. A 64-character hex hash, the form it took before,
  is still accepted. `validateMolecularHashForSignature` now applies the signing rule
  (`^[0-9a-g]{64}$`) instead of requiring hex.
- `CheckMolecule.fromServerData` keeps a `null` value in object-form `metasJson` as `null`; it was
  turned into the string `"null"`, which was hashed, so `verifyFromServerData` rejected the molecule.
- `CheckMolecule.isotopeV` without a sender wallet applies V-only conservation and nothing more: a
  balanced V-only transfer whose last (remainder) atom is non-zero verifies, as do balanced B/F
  cross-isotope molecules. Before, it rejected every cross-isotope molecule checked without a
  sender wallet. The JS SDK has dropped its no-sender remainder rule as well (it rejected ordinary
  transfers; the validator does not apply it).
- `Molecule.fill()` exists, as in the JS SDK: it copies every property of the given object.
- `requestTokens` signs the T atom the JS SDK signs: `to` omitted requests for this client's bundle
  (`metaType` `walletBundle`, `metaId` = bundle), a bundle hash gives `walletBundle`, a secret or a
  `Wallet` gives `metaType` `wallet` with `position` and `bundle` metas; `units` set the amount to the
  unit count and add the `tokenUnits` meta; a stackable token gets a generated batch id, and a batch
  id for any other token raises `BatchIdException`. Before, `metaType` and `metaId` were the raw
  `to` value (or empty), `units` were dropped and the amount was 0. **Signed bytes change**; no other
  SDK produced the old bytes.
- `burnTokens` builds the molecule with `Molecule.burnToken` (V source, V burn, V remainder) and
  splits `units` between the source and the remainder wallet, as the JS SDK does. Before, it sent a
  transfer whose burn atom carried a position and wallet address derived from the client's secret,
  and ignored `units`. **Signed bytes change**; no other SDK produced the old bytes.
- `TokenUnit.createFromGraphQL` parses the JSON string `metas` the validator serves. Before, the
  string was kept and re-encoded into the `tokenUnits` meta of later transfers and fusions.
  **Signed bytes change**; no other SDK produced the old bytes.
- `Molecule.fuseToken` accepts a `TokenUnit` as the new unit and keeps its name and metas, and no
  longer replaces the recipient wallet's batch id; `KnishIOClient.fuseToken` gives the recipient its
  batch id, as the JS SDK does. **Signed bytes change** for a `TokenUnit` with a name or metas; no
  other SDK produced the old bytes.
- `requestGuestAuthToken` derives an AUTH wallet from the device fingerprint
  (`getFingerprint`, ThumbmarkJS, as the JS SDK), sends its ML-KEM public key with `cellSlug` and
  `encrypt`, binds the issued token to that wallet with `setAuthToken`, and raises
  `AuthorizationRejectedException` when no token is issued. Before, it sent only `cellSlug` and kept
  no token, so a guest session stayed unauthenticated and `encrypt: true` broke every later query.
  New dependency: `@thumbmarkjs/thumbmarkjs` (the JS SDK's range, `^1.11.0`). The server key is
  read from `pubkey`, the field the mutation selects (the legacy `key` is the fallback), and the
  session's encrypt flag is the requested one when the reply carries none.
- `queryToken` sends the token as `slug` (it was ignored), `queryMeta` asks for the latest values by
  default (`latest = true`, as in JS), and `activeSession` sends `json` as a JSON string.
- `cancelQuery` and `cancelAllQueries` reject the pending `executeQuery` call with an `AbortError`;
  no `AbortController` was ever registered, so they did nothing. The HTTP request itself still runs
  to completion (the transport replaces the fetch signal with its own).
- `Query.createResponse` and the cancelled-request paths of `Query.execute` / `Mutation.execute`
  failed with `Cannot find module '@/response/Response'` (a runtime `require` of a path alias);
  they import `Response` statically.

## [1.7.0] — 2026-10-21

### Changed

- `KnishIOClient` defaults to OTS version 2 and ML-KEM-1024. It creates keys and signs at OTS
  version 2 (was 1); ML-KEM-1024 stays the post-quantum transport parameter set, as it has been
  by default since 1.0.0 (ML-KEM-768 remains the opt-in step-back). An identity a version-2
  client signs for moves to version 2 and stays there, so the client needs a validator that
  accepts version 2 (0.8.0 or later). Pass `otsVersion: 1` to keep version 1. Standalone
  `Wallet` construction still defaults to version 1.

## [1.6.0] — 2026-10-16

### Changed

- Node.js 22.12 or newer is required (`engines.node >=22.12.0`); Node.js 20 reached end of life
  on 2026-04-30.

## [1.5.5] — 2026-10-16

### Fixed

- `CheckMolecule.verifyFromServerData` (`verify_from_server_data`) verifies molecules whose
  atoms carry any version, hashing them the way validators do, including molecules signed with
  atom version 3 and served without their version.

## [1.5.4] — 2026-10-15

### Fixed

- `KnishIOClient` defaults `serverSdkVersion` to 3, as documented and as in the other SDKs, so
  the molecules it builds carry unversioned atoms. Pass `serverSdkVersion: 4` to keep versioned
  atom hashing.

## [1.5.3] — 2026-10-15

### Fixed

- `CheckMolecule.verifyFromServerData` (and `queryMetaVerified`) verify molecules whose atoms
  were signed with atom version 4, including molecules served without a version.

### Changed

- Through-molecule meta queries (`queryMeta({ throughMolecule: true })`, `queryMetaVerified`)
  request each atom's `version` and need validator 0.8.5 or later; an older validator rejects
  the query with an unknown-field error.

## [1.5.2] — 2026-10-14

### Fixed

- `CheckMolecule.fromServerData`, `verifyFromServerData` and `queryMetaVerified` accept the
  RFC 3339 `createdAt` that validators return, so molecules served by a meta query verify.
- `reset()` and `deinitialize()` keep the client's cell slug, as in the other SDKs.

## [1.5.1] — 2026-10-14

### Fixed

- The package root exports every exception class, including `SignatureMalformedException`, so
  callers can catch each of them with `instanceof`. 20 of the 29 classes were not exported.
- Each exception's `name` is its class name in the built package. 11 classes, including
  `SignatureMismatchException`, previously reported a `_`-prefixed name (for example
  `_SignatureMismatchException`).

## [1.5.0] — 2026-10-13

### Added

- Opt-in OTS v2 signatures: 8192-hex keys with 64 WOTS+ chains (v1 keys stay 2048 hex, 16
  chains). `Wallet.generateKey({ ..., otsVersion })`, the `Wallet` constructor and
  `Wallet.create` take `otsVersion` (`1` default, or `2`).
  Any other version throws `KnishIO: unsupported OTS version <n>; expected 1 or 2.`
- `Molecule.signingOtsVersion()`: the source wallet's OTS version, or `1` without one.
- `new Molecule({ …, minOtsVersion })` (`1` default, or `2`) and `molecule.successorOtsVersion()`:
  the remainder, ContinuID and buffer wallets a molecule creates take the higher of its signing
  version and `minOtsVersion`.
- `wallet.createRemainder(secret, minOtsVersion)`: the remainder takes the higher of the wallet's
  version and `minOtsVersion` (default 1).
- `isSignableMolecularHash(hash)` and `assertSignableMolecularHash(hash)` in the crypto library.
- **Client-level OTS version.** `new KnishIOClient({ …, otsVersion })` (1 default, or 2),
  `getOtsVersion()` and `setOtsVersion()`. Keys the client creates from its secret (the first
  source wallet, the AUTH wallet, `createWallet`, token and claim wallets) use it.
- `Wallet.detectOtsVersion({ secret, token, position, address, preferred })`: the OTS version
  whose derived address equals `address`, or `null`. `Wallet.checkedOtsVersion()`, and
  `wallet.setOtsVersion()` for a wallet that holds no key.
- `AuthToken` snapshots carry `wallet.otsVersion`; a snapshot without it restores at 1.

### Changed

- With `@wishknish/knishio-kcore` 0.2.0, OTS v2 wallet addresses are computed by kcore.
- `CheckMolecule.ots()` verifies v1 and v2 signatures (2048 or 8192 hex, or their base64
  form). A compressed signature that is not valid base64 throws `SignatureMalformedException`.
- A molecular hash that is not exactly 64 lowercase base17 characters (`^[0-9a-g]{64}$`) throws
  `SignatureMalformedException` from `Molecule.sign()`, `generateOTSSignature` and
  `CheckMolecule.ots()`; `verifyOTSSignature` returns `false` for it.
- `generateOTSSignature` and `verifyOTSSignature` accept 2048- and 8192-hex keys/signatures;
  `validateOTSSignature` accepts exactly 2048 or 8192 characters.
- Remainder, ContinuID and deposit-buffer wallets a molecule creates and `Wallet.createRemainder`
  keep at least the signing wallet's OTS version; re-deriving an existing ContinuID wallet's key
  uses that wallet's version.
- `KnishIOClient.createMolecule()` creates its default remainder wallet at the higher of the
  source wallet's and the client's OTS version.
- A client set to `otsVersion: 2` creates the ContinuID head, token remainders and deposit buffer
  of every molecule it signs at version 2, so an identity created at version 1 moves to version 2
  on its next sign-in or molecule. A client at version 1 keeps a version 2 identity at version 2.
- `ResponseWalletList.getWallets(secret)` and `ResponseBalance.toClientWallet({ data, secret })`
  key each wallet at the OTS version its address was derived at, and return it without a key when
  neither version derives that address.
- `Wallet.generateKey` throws `WalletCredentialException` for an empty secret or position, and
  treats a secret or position as hex only when it is entirely `[0-9A-Fa-f]` (a `0x` prefix is
  hashed as text, as in the other SDKs). `KnishIOClient.getSourceWallet` re-derives an existing
  ContinuID wallet's key only when that wallet has a position.
- Wallets the ledger returns for this client (the ContinuID head in `getSourceWallet()` and the
  login pointer, `querySourceWallet()`, and the balance wallets `replenishToken()` and
  `fuseToken()` sign from) are used at the OTS version their address was derived at.
  `getSourceWallet()`, `querySourceWallet()` and those balance wallets throw
  `WalletCredentialException` when neither version derives the address; the login pointer falls
  back to an AUTH wallet as before.

### Security

- Development dependencies: `ip-address`, `brace-expansion`, `@humanfs/node`, `http-cache-semantics`
  and `source-map-js` updated; `yarn.lock` now also records the existing optional
  `@wishknish/knishio-kcore` dependency. The published package's dependencies are unchanged.

## [1.4.0] — 2026-10-04

### Added

- Optional kcore backend: when the application installs `@wishknish/knishio-kcore`, the WOTS+
  wallet address, signing and verification chains (`Wallet.generateAddress`,
  `generateOTSSignature`, `verifyOTSSignature`, `CheckMolecule.ots`) and ML-KEM-1024/768 keygen,
  encapsulation and decapsulation run in kcore. `KNISHIO_KCORE` = `auto` (default) | `off` |
  `require` and `KNISHIO_KCORE_MODULE` control it. Without the package the built-in code runs,
  and inputs kcore does not take (non-lowercase-hex OTS text, wrong-length ML-KEM inputs) always
  fall back, so results are identical either way. The package entry exports `kcore`
  (`available()`, `backend()`) and `KcoreUnavailable`.
- `@wishknish/knishio-kcore` `^0.1.0` is an `optionalDependency`, so kcore is on by default
  wherever npm can install it; `--omit=optional`, unsupported platforms and browsers run the
  built-in code.
- CI: a `Tests (kcore required)` step reruns the vitest suite with `KNISHIO_KCORE=require`.
- README: "Thread safety" (calls run on the calling thread; use `worker_threads` or processes for
  multi-core throughput).

### Changed

- The CJS bundle is built with tsup `shims: true`, so `import.meta.url` works in `dist/index.cjs`.

## [1.3.2] — 2026-09-29

### Fixed

- createToken sends tokenUnits as [id, name, metas] triples (a bare id becomes [id, id, {}]), the
  form every other unit operation already uses; pinned by the create_token_units vector.

## [1.3.1] — 2026-09-28

### Added

- `queryBalance` and `querySourceWallet` accept `type: 'buffer'`.

### Changed

- `Molecule.replenishToken` takes `{ creditedWallet, amount, units }` and is signed by the
  molecule's USER source wallet. The old `{ amount, units }` form built the unbalanced 2-V
  molecule described below.

### Fixed

- `replenishToken` builds the molecule validator 0.6.0 accepts: one C atom signed by the USER
  wallet (`metaType` `token`, meta `action` = `add`, then the credited wallet's `address`,
  `position` and `pubkey`, its `batchId` when it has one, and the new `tokenUnits` for a stackable
  replenish), followed by the ContinuID atom. It credits the identity's existing wallet for the
  token, or a new one. It built `V(+amount) V(+balance+amount)`, which the SDK's own
  `CheckMolecule` refused as unbalanced, so no replenish ever reached the validator.
  `Molecule.replenishToken` now takes `{ creditedWallet, amount, units }`; an amount that is not
  positive throws `NegativeAmountException`, a unit-less replenish of a wallet that holds units
  throws `StackableUnitAmountException`. The `token_replenish` vectors are consumed by
  `tests/unit/replenish-fusion-vectors.test.ts`, which replaces `tests/unit/replenish-token.test.ts`
  (it pinned the old molecule). `tests/unit/KnishIOClient-built-molecules.test.ts` covers the
  replenish, fusion, buffer-withdraw and claim molecules the client submits, and proves the
  pre-submit check: a built operation whose molecule fails `check()` is refused with nothing
  sent, while a caller-built molecule sent through the raw `MutationProposeMolecule` goes out
  unchanged.
- `fuseToken` is implemented; it threw "Token fusion not yet implemented". The new
  `Molecule.fuseToken` builds `V(S, -B)`, `V(burn, +(M-1))`, `F(recipient, +1)`,
  `V(remainder, +(B-M))` with no ContinuID atom: atom 0 carries the fused units, the burn atom
  every fused unit but the last, the F atom the new unit whose `fusedTokenUnits` meta lists the
  fused units in caller order, and the remainder the units that stay. Fewer than two units, an
  id the source does not hold, or a new id the source already holds throw
  `TransferBalanceException`. Validated by the `stackable_fusion_conservation` vectors.
- `withdrawBufferToken` signs from the buffer wallet (`Balance` with `type: 'buffer'`) and sends
  the change to a fresh position of it. It signed from the USER ContinuID wallet and never gave
  the molecule its buffer source, so the B atoms debited the USER wallet. Validated by the
  `buffer_withdraw_fresh_remainder` vectors in `tests/unit/buffer-conservation.test.ts`; a
  string `amount` is now summed as a number.
- `claimShadowWallet` chooses among shadow wallets only, as the JS SDK does. It took the first
  wallet `queryWallets({ token })` listed and threw "Wallet is not a shadow wallet" when that was
  the identity's regular wallet; with no shadow wallet it now throws
  `WalletShadowException('No shadow wallets found')`.
- Token units reach the hashed `tokenUnits` meta as `[id, name, metas]` triples, as the JS SDK
  emits them (`Wallet.getTokenUnitsData` returns `TokenUnit.toData()`). They were serialised as
  `{id, name, metas}` objects, so every stackable molecule hashed to different bytes than JS.
- `QueryBalance` and `QueryWalletList` now always read from the network
  (`requestPolicy: 'network-only'`, as `QueryContinuId` already did), so the reads that choose the
  wallet to spend no longer come from urql's in-memory cache. `querySourceWallet` (behind
  `transferToken`, `transferTokens`, `burnTokens` and `depositBufferToken`) and `replenishToken`
  take their wallet from `Balance`, and `claimShadowWallet(s)` take the wallet to claim
  from `Wallet`. A long-lived client answered a repeated `Balance` query from the cache, so a
  second spend of a token in one session signed with the pre-transfer wallet the first spend had
  already consumed, and the validator rejected it with "OTS key reuse rejected (NIST SP 800-208)".
  `tests/unit/KnishIOClient-balance-cache.test.ts` drives the real urql client with a stubbed
  fetch.

## [1.3.0] — 2026-09-26

### Changed

- **BREAKING:** removed the `signingWallet` parameter from `KnishIOClient.withdrawBufferToken()`,
  `MutationWithdrawBufferToken.fillMolecule()` and `Molecule.initWithdrawBuffer()`, and removed
  `AtomMeta.setSigningWallet()`. Code that passes `signingWallet` or calls `setSigningWallet`
  no longer compiles. It always produced a molecule that validator 0.5.0 and later reject.

### Fixed

- `Molecule.createRule` always adds the policy meta to the R atom, as the JS reference's
  `createRule` does (`atomMeta.addPolicy(policy)`). It skipped `addPolicy` for an empty policy,
  so a rule created without one carried only the `rule` meta, and its R atom hashed to different
  bytes than JS for the same inputs. An explicit `null` policy, which `KnishIOClient.createRule`
  passes by default, is treated as `{}`. The validator accepted both forms; this is byte parity
  with JS. `tests/unit/rule-molecule-hash.test.ts` now pins the JS 1.2.1 digest.
- A returning user's login (`requestProfileAuthToken`, which `requestAuthToken` calls when it
  has a secret) is now signed from the ContinuID pointer, with the USER wallet the validator
  registered there (`queryContinuId({ bundle, token: 'USER' })`), so validator 0.5.0 and later
  issue a proven token and the user keeps read and subscription access to permissioned and
  private cells. It was signed from a fresh AUTH wallet at a random position, which the validator
  records as unproven and treats as a guest for those cells. The first login is unchanged. A
  rejected pointer-signed login falls back once to the previous unproven AUTH-wallet login, so a
  login sends at most two authorization molecules. `queryContinuId` gains an optional `token`
  filter; `CheckMolecule.isotopeU()` accepts a USER-signed U atom as well as an AUTH one; and
  `AuthToken.toSnapshot()` records the signing wallet's token (`wallet.token`), which
  `AuthToken.restore()` uses, falling back to AUTH for older snapshots, so a restored
  pointer-signed session derives the same ML-KEM key. Pinned by
  `tests/unit/KnishIOClient-auth-continuid.test.ts`.
- A rejected or failed login no longer leaves the client's auth-in-progress guard set.
  `requestAuthToken` set it and cleared it only on success, so after an
  `AuthorizationRejectedException` (or any other error) `executeQuery` never refreshed an expired
  token again. The guard is now cleared in a `finally`. `requestProfileAuthToken` and
  `requestGuestAuthToken` also hold the guard while they run and restore its previous value, so
  calling one directly with an expired token no longer starts a second, nested login from its
  own requests (with a proven re-login, both would sign at the same ContinuID pointer). Pinned by
  `tests/unit/KnishIOClient-auth-continuid.test.ts`.
- `ResponseProposeMolecule.toException()` classifies two validator 0.5.0 rejections it returned
  `null` for. "Signer address mismatch: atom declares …" returns `SignatureMismatchException`
  with code `SIGNER_ADDRESS_MISMATCH`. "No accepted origin available — origin still pending
  after timeout …" returns `AtomIndexException` with code `ORIGIN_PENDING`; the validator has
  consumed the molecule's signing key and advanced the chain, so the client's position-drift
  handler now drops the cached remainder wallet and the next molecule re-queries the ContinuID
  position. Pinned by `tests/unit/ResponseProposeMolecule.test.ts` and
  `tests/unit/KnishIOClient-position-drift.test.ts`.

### Security

- `CheckMolecule.ots()` compares the address recovered from the OTS signature only with
  `atoms[0].walletAddress`. It used the address in an `atoms[0]` meta `signingWallet` instead
  when one was present, so a molecule that claimed one wallet's address but carried another
  wallet's signature verified as valid and was attributed to the claimed wallet. Offline
  verifiers that rely on `check()`, such as knishproof, reported such a molecule valid.
  `Molecule.sign()` likewise derived its key from the `signingWallet` meta's position; it now
  always signs with `atoms[0].position`. Validator 0.5.0 and later reject the meta on every
  isotope. Pinned by `tests/unit/signing-wallet-forgery.test.ts` against a cross-SDK fixture
  built with the JS 1.2.1 reference (`tests/fixtures/signing-wallet-forgery.json`).

## [1.2.1] — 2026-09-25

### Fixed

- After a profile authorization (`requestProfileAuthToken`, which `requestAuthToken` calls when
  it has a secret), the next molecule is signed from the ContinuID position the validator reports
  (`queryContinuId`) instead of from the auth molecule's cached USER remainder wallet. From
  validator 0.5.0 an unproven re-authorization (every login of an identity after its first) no
  longer creates a wallet at its I-atom position or moves the ContinuID pointer there, so the
  first molecule after such a login was rejected with `Wallet not found: bundle=…, position=…`.
  Querying the pointer is correct against earlier validators too. Pinned by
  `tests/unit/KnishIOClient-auth-continuid.test.ts`.
- `ResponseProposeMolecule.toException()` recognises validator 0.5.0's wording of an OTS-reuse
  rejection ("OTS key reuse rejected (NIST SP 800-208): signing key at position … is already
  consumed") and returns `SignatureMismatchException` with code `OTS_VERIFICATION_FAILED`, as it
  does for the older "OTS position reuse" wording. It returned `null` for the new wording, so
  callers that branch on the exception type, and the client's own position-drift handler, treated
  the rejection as unclassified. Pinned by `tests/unit/ResponseProposeMolecule.test.ts`.

### Notes

- Needed against validator 0.5.0 and later, which testnet.knish.io has run since 2026-09-24:
  earlier releases are rejected with `Wallet not found` on the first molecule after the second
  and later logins of an identity.

## [1.2.0] — 2026-09-20

### Changed

- The GraphQL transport **fails closed**. An encryption-enabled client with no authorized
  wallet or no validator ML-KEM public key now throws `CodeException('Authorized wallet
  missing.')` / `CodeException('Server public key missing.')` instead of silently sending the
  request in plaintext. The bypass set (`__schema`, `ContinuId`, `AccessToken`, U-isotope
  `ProposeMolecule`) is decided first, so the auth bootstrap is unaffected
  (`src/libraries/GraphQLClient.ts`).

### Notes

- Both live CipherHash cases (`tests/unit/cipherhash-live.test.ts`) passed against
  `testnet.knish.io` on 2026-09-20 at ML-KEM-1024 and ML-KEM-768, including the validator
  refusing a plaintext query from an `encrypt: true` session.

## [1.1.0] — 2026-09-12

### Added

- **`FileStorageBackend`**: Node-only persistent storage backend storing key-value pairs atomically in a JSON file with restrictive 0o600 permissions, using temporary file creation and atomic rename.
- **`WebStorageBackend`**: browser persistent storage backend adapting Web Storage (`localStorage` or `sessionStorage`) to `IStorageBackend.keys()` with prefix filtering (`knishio:` by default).
- **Secret Recovery (`recoverSecret` & `recoveryPassphrase`)**: cross-SDK secret recovery envelope support. When `options.recoveryPassphrase` is provided to `storeSecret`, a secondary software envelope is sealed and stored under `knishio:recovery:<bundleHash>`. `recoverSecret` opens the recovery record and re-enrolls the master secret under a fresh hardware KEK.
- **Hardware provider recovery requirement**: `WebAuthnPrfSecretStorageProvider` and `NonExtractableKeySecretStorageProvider` require `options.recoveryPassphrase` unless `allowUnrecoverable: true` is explicitly passed.
- **`WebAuthnPrfSecretStorageProvider.unenroll()`**: unenrolls the resident passkey credential, removing the stored PRF record and clearing cached passphrase material.
- **`WebAuthnPrfSecretStorageProvider` error handling**: wraps `credentials.get` errors, mapping `NotAllowedError` to `SecretStorageException.unavailable('webauthn-prf', 'authenticator refused or credential missing')`.
- **`WebAuthnPrfSecretStorageProvider`**: passkey PRF secret storage provider using the WebAuthn PRF (Pseudo-Random Function) extension. Wraps a random device passphrase under an HKDF-derived AES-GCM KEK bound to a resident passkey credential (authenticator-bound PRF secret with unattested hardware custody, `isHardwareBacked: false`).
- **`NonExtractableKeySecretStorageProvider`**: secret storage provider backed by a non-extractable WebCrypto AES-GCM CryptoKey stored in `IndexedDbKeyStore` (or `MemoryKeyStore` for headless/test environments).
- **`sealEnvelope` and `openEnvelope`**: custody-agnostic functions extracted from `WebCryptoSecretStorageProvider` for sealing and opening cross-SDK encrypted secret envelopes.

### Changed

- **BREAKING:** **`hardwareBacked` is no longer a caller claim.** `WebCryptoSecretStorageProvider` and `createDefaultSecretStorage()` no longer accept a `hardwareBacked` option; the software provider always reports and persists `hardwareBacked: false`. Envelopes previously written with a caller-supplied `true` were never attested and remain readable. Source-level break for callers that passed the option; the wire format (`metadata.hardwareBacked`, required boolean) is unchanged.
- **BREAKING:** `ISecretStorageProvider` gains the required method `recoverSecret(bundleHash, recoveryPassphrase, options?)` (`src/types/storage.ts:144-148`); third-party implementations must add it.

### Fixed

- **Frozen cross-SDK envelope test**: `tests/unit/secret-storage.test.ts` now decrypts the TS 0.9.7 envelope from the shared vector and asserts the emitted metadata key contract.

## [1.0.0] — 2026-09-10

### Added

- A wallet now decrypts records addressed to **its own ML-KEM-768 identity even when configured at
  ML-KEM-1024**, by deriving that identity on demand from the same 64-byte wallet seed. The seed is
  parameter-set-independent, so both identities belong to one wallet; only the final `keygen` call
  differs. Reading pre-bump 768 records therefore needs no configuration change and no second wallet.
- `Wallet.decryptMyMessageML()` tries both identities' `CipherHash` map keys, so a `CipherHash`
  envelope a pre-bump peer addressed to `hashShare(our_768_pubkey)` is found rather than missed.
- `Wallet.mlKemParameterSetFromPubkey()` recovers a parameter set from a serialized public key's
  length (FIPS 203's 1568/1184 lengths are disjoint).
- An exported `AuthTokenSnapshot` type, now the single declared shape of a persisted session and
  shared by `AuthToken.restore()` and `AuthToken.toSnapshot()`, so a field cannot be written by one
  side and dropped by the other.

  Encapsulation and the advertised public key are unchanged and remain single-set: inbound is
  permissive, outbound is strict. Reading a 768 record you own downgrades nothing — its
  confidentiality was fixed at 768 by the sender — whereas permissive outbound would be a real
  downgrade vector.

### Changed

- **ML-KEM-1024 is the default parameter set** for the post-quantum transport, replacing
  ML-KEM-768. `Wallet` and `KnishIOClient` accept an `mlKemParameterSet` option (`1024` default,
  `768` step-back); `KnishIOClient.setMlKemParameterSet()` validates it.
- Encapsulation is strict and **throws** on a wrong-length recipient key rather than silently
  downgrading to whatever the peer advertised.
- **The supported Node floor is now 20.** `engines.node` moved from `>=18.0.0` to `>=20.0.0`
  because the ML-KEM transport never worked on Node 18: `@noble/post-quantum`'s encapsulation
  calls `@noble/hashes`' `randomBytes`, which requires `globalThis.crypto`, and that is unflagged
  only from Node 19. Measured on Node 18, 11 of 126 tests fail with
  `crypto.getRandomValues must be defined`. The declared floor now matches the version CI
  exercises; 1.0.0 is the breaking release in which to correct it.

### Removed

- `Wallet.encryptStringML768()` and `Wallet.decryptMyMessageML768()`. Use `encryptStringML()` and
  `decryptMyMessageML()`. No aliases are retained.

### Fixed

- The auth-token session snapshot now records the wallet's ML-KEM parameter set, and `restore()`
  honours it. A session persisted by an 0.9.x build restores as ML-KEM-768 instead of silently
  becoming ML-KEM-1024 with a public key the validator never recorded for that token. Resolution is
  three-tiered: an explicit snapshot field, then the stored validator key's length, then
  ML-KEM-768 — never the constructor default, which is what produced the defect.
- `SignatureAlgorithm` no longer lists `'ML-KEM768'`. ML-KEM is a key-encapsulation mechanism, not
  a signature scheme, so the value could never be produced or verified by anything typed with it.

### Notes

- `0.9.9` was never published. The ML-KEM-1024 cutover is a breaking API change, so it takes the
  1.0.0 line.
- A frozen pre-bump ML-KEM-768 auth molecule
  (`vectors.legacyMlkem768AuthMolecule` in `cross-platform-test-vectors.json`) is validated by this
  SDK from a 1024-default build, so the compatibility claim rests on a signed artifact rather than
  on parameter-set-independent hashing.

## [0.9.8] — 2026-09-09

### Fixed

- **createPolicy parity**: Ported reference JavaScript SDK implementation to `KnishIOClient.createPolicy()`. Previously delegated to `createMeta({ meta: null, policy })` which threw `MetaMissingException`. Now builds a dedicated policy-only R-isotope atom via `Molecule.addPolicyAtom()` with ContinuID tracking and proper signature.

## [0.9.7] — 2026-09-04

### Added

- **Hardware Envelope Encryption & Secure Memory Provider**: Introduced pluggable `ISecretStorageProvider`
  interface (`src/types/storage.ts`) and `SecretStorageException` (`src/exception/SecretStorageException.ts`).
- **WebCrypto Envelope Encryption Provider** (`src/storage/WebCryptoSecretStorageProvider.ts`): Provides AES-GCM
  (256-bit) envelope encryption with PBKDF2-HMAC-SHA256 (100,000 iterations) key derivation, supporting
  pluggable storage backends (default in-memory, localStorage, IndexedDB) and auto-zeroized intermediate buffers.
- **In-Memory Storage Provider** (`src/storage/MemorySecretStorageProvider.ts`): Built-in zero-dependency
  fallback for headless environments and unit testing.
- **Memory Hygiene & Zeroization Utilities** (`src/libraries/secureMemory.ts`): Explicit buffer clearing
  (`zeroizeBytes`), scoped execution (`withSecureBytes`, `withSecureString`), and timing-safe comparison
  (`constantTimeCompare`).
- **KnishIOClient Secret Storage Integration**: `KnishIOClient` accepts `secretStorage` in its constructor,
  provides `setSecretStorage()`, `getSecretStorage()`, and `retrieveSecret()`, and unwraps the master secret
  just-in-time for molecule construction (`createMolecule()`) and auth token refresh (`executeQuery()`)
  without permanently retaining cleartext secrets in client heap memory.

### Fixed

- **Zod ClientConfig Schema Flexibility**: Updated strict Zod validation schemas in `src/validation/schemas.ts`
  and `src/schemas/index.ts` to permit optional `secretStorage`.

- **CI on Node 20, red immediately after 0.9.6 published.** `tests/unit/request-timeout.test.ts`
  used `Promise.withResolvers`, which is Node 22+. **No consumer impact:** the published tarball
  contains only `/src`, `/dist`, `README.md` and `LICENSE` — no test file ships — so the 0.9.6
  artifact on npm is unaffected and is not being republished. Replaced with the plain executor
  form, verified against Node 20.20.2 as well as 22.
- **The release gate was weaker than the CI gate, which is why the above shipped at all.**
  `publish.yml`'s `verify` job ran only Node 24, while `ci.yml` runs Node 20 — so a Node 22+ API
  passed the gate, published, and only then turned `master` red. `verify` now runs a
  `['20', '24']` matrix with `fail-fast: false`, and `publish` still `needs: verify`, so both legs
  must pass before anything reaches npm. The `publish` job itself stays on Node 24, which npm
  Trusted Publishing requires. Node 20 is the real floor here: vitest declares
  `^20 || ^22 || >=24` and eslint `^20.19 || ^22.13 || >=24`, so the suite cannot run lower. The
  package's own `engines.node: >=18.0.0` is a consumer claim upheld in source by feature guards —
  `src/libraries/GraphQLClient.ts:158` already falls back when `AbortSignal.any` (Node 18.17+) is
  absent — and no CI matrix can verify it while the toolchain floor is 20.

## [0.9.6] — 2026-08-31

**Post-release note.** The `CI` workflow went red on this commit minutes after publication. It is a
test-only defect — `tests/unit/request-timeout.test.ts` used a Node 22+ API and `ci.yml` runs Node
20 — and no test file is in the published tarball. The `Publish` workflow, which has its own
`lint + typecheck + test + build` gate, succeeded end to end. **This release is intact:** the
artifact was installed from npm and exercised on Node 20.20.2, where `SDK_VERSION` reports `0.9.6`,
`addPolicy` normalises through `PolicyMeta`, `Molecule.replenishToken` exists and `generateBatchId`
returns 64 characters. Nothing here needs re-releasing; the fix is under `## [Unreleased]`.

### Changed — dependency refresh (Dependabot PR #3, validated and split)

- `@urql/core` `^5.2.0` → `^6.0.3`. urql 6 changes the default HTTP method for queries: it sends
  GET when query-string + variables fits under 2047 characters. Both client constructions now pin
  `preferGetMethod: false`, keeping every operation a POST exactly as under urql 5. This is not
  cosmetic — `GraphQLClient`'s CipherHash transport gates on `typeof init.body === 'string'`, and a
  GET has no body, so the ML-KEM request encryption would have silently degraded to plaintext URL
  parameters with no error raised. Pinned and covered by `tests/unit/urql-http-method.test.ts`,
  which was confirmed to fail (`Received: "GET"`) before the fix.
- `@noble/post-quantum` `^0.5.4` → `^0.7.0`, and with it `@noble/hashes`/`@noble/curves` 2.0 → 2.3
  plus a new `@noble/ciphers` transitive. 0.7.0's changelog describes a `MultiplyNTTs` "intermediate
  overflow" fix; it is a **performance** change, not a correctness one — `mod(mod(a1*b1)*zeta + a0*b0)`
  is mathematically identical to `mod(a1*b1*zeta + a0*b0)`, and 2³⁵ was already exact in a JS double.
  Verified rather than assumed: the byte-frozen `mlkem768.keygen.expectedPubkey` canonical vector
  (deterministic keygen) and all 7 SHAKE256 vectors pass unchanged.
- `jssha` `^3.3.1` → `^3.3.2`, `graphql-ws` `^6.0.7` → `^6.2.1`, `wonka` `^6.3.5` → `^6.3.6`,
  `graphql` `^16.11.0` → `^16.14.2`.
- `graphql` is deliberately **held at 16**. `graphql@17` declares `engines.node: ^22 || ^24 || ^25 || >=26`,
  which excludes the Node 20 that `ci.yml` and `audit.yml` run and contradicts this package's
  `engines.node: >=18.0.0`. Adopting it is a supported-runtime decision, not a dependency bump. The
  SDK's only two `graphql` imports are `import type { DocumentNode }`, so nothing in this codebase
  needs 17.
- Dev toolchain: `eslint` `^9` → `^10` (flat config needed no changes), `@typescript-eslint/*`
  8.63 → 8.67, `vitest`/`@vitest/coverage-v8` 4.1.10 → 4.1.11, `@types/node` `^22` → `^26`,
  `tsx` → `^4.23.12`, `prettier` → `^3.9.6`.
- Added a `resolutions` pin for `wonka` at `6.3.6`. urql 6 depends on `wonka@^6.3.2` and resolved
  its own nested `6.3.5`, so the SDK's `6.3.6` produced two copies and `tsc` treated the two
  `Source<T>` declarations as distinct types — 7 errors across both clients' `pipe()` chains. One
  instance fixes it and is semver-legal for urql's range.

### Removed

- `@thumbmarkjs/thumbmarkjs` and `isomorphic-fetch` dependencies, plus the `@types/isomorphic-fetch`
  dev dependency. All had **zero** references across 157 scanned source, test and config files.
  PR #3 proposed a 0.19.1 → 1.10.1 major for the former; adopting a major of an unused package is
  risk without benefit. **Consumer-visible:** if your application imported either package without
  declaring it, relying on this SDK to pull it in, add it to your own manifest. `tslib` is kept
  despite having no direct references because `tsconfig.json` sets `importHelpers: true`.
- `vite` and `vite-plugin-dts` dev dependencies, and the vestigial `dev: vite` script. There is no
  `vite.config.*`; `tsup` performs the build and the `.d.ts` emission, and vitest supplies its own
  vite. This also makes PR #3's `vite 7 → 8` major moot and resolves the pre-existing unmet peer
  (`vite-plugin-dts@5.0.3 doesn't provide typescript to unplugin-dts@1.0.3`) that was failing
  Dependabot's npm updates — `unplugin-dts` requires `typescript` as a non-optional peer that
  `vite-plugin-dts` never re-declares, and neither package has a newer release. `yarn explain
  peer-requirements` now reports zero unmet requirements.

### Fixed — bugs found by auditing the implementation against the JS SDK

Ordered by severity. Each was reproduced against the working tree before being fixed; none is
inferred from a comment or a changelog.

- **`AtomMeta.addPolicy` serialised the wrong string into hashed atom meta.** It did
  `JSON.stringify(policy)` on the caller's raw object, bypassing `PolicyMeta` entirely, so the
  `policy` meta value that `Atom.getHashableValues` pushes into the molecular hash omitted the
  `fillDefault` additions and the normalised key shape the JS SDK produces. Every policy-bearing
  molecule this SDK signed carried a digest no other implementation would reproduce. Now normalised
  through `PolicyMeta` first, matching `AtomMeta.js:170-175`. **Consumer-visible:** a policy-bearing
  molecule now hashes differently than it did under `≤0.9.5`, so any molecular hash your application
  recorded from this SDK for such a molecule will not match one produced here now. The new bytes are
  the correct ones — they are what every other SDK produces, and the old ones were reproducible by
  none — so this is a correction toward the cross-SDK contract, not a change of it. `PolicyMeta`
  itself was verified line-for-line against `PolicyMeta.js` and is a faithful port — including the
  `Array.from(this.policy)` quirk on a plain object — and was deliberately left untouched.
- **The 60-second request timeout never fired.** Both clients returned
  `signal: AbortSignal.timeout(60000)` from `fetchOptions()`, but urql's `makeFetchSource` does
  `t.signal = new AbortController().signal` unconditionally, discarding it. A request to an
  unresponsive validator hung indefinitely. The timeout is now applied inside the wrapping `fetch`
  that `GraphQLClient` controls, composed with urql's teardown signal via `AbortSignal.any`, so
  teardown-abort still works. The ineffective `signal` entry was removed from `UrqlClientWrapper`.
- **`Schemas.BatchId` rejected every batch ID the SDK generates.** The schema required a UUID-shaped
  `8-4-4-4-12` string, while `generateBatchId` returns `shake256(molecularHash + index, 256)` or
  `randomString(64)` over `abcdef0123456789` — 64 hex characters — which is also what the
  `isBatchId` guard requires. **Four** places defined "batch ID" and they disagreed: the two zod
  schemas demanded a UUID, while the guard and the generator used 64 hex. Both schemas corrected
  (`src/schemas/index.ts`, `src/validation/schemas.ts`), and `assertBatchId`'s diagnostics — public
  API through the `assertions.batchId` registry — no longer report `BatchId (UUID format)` /
  `UUID v4 format`, which would have sent a developer to supply the one shape `isBatchId` rejects.
  The predicate there was already correct, so only the messages changed. A test now pins agreement
  across all four on generated IDs, and asserts the message no longer claims UUID; it was confirmed
  to fail against the old strings.
- **`KnishIOClient.replenishToken` submitted the wrong molecule type.** It delegated to
  `requestTokens` — a different operation on the wire — because `Molecule.replenishToken` was
  missing from this SDK entirely. Ported from `Molecule.js:521-566`, preserving the two orderings
  that are load-bearing for the molecular hash, and the client now builds, signs and checks a real
  replenishment molecule. Added `MutationReplenishToken` for the concrete mutation type: the JS SDK
  instantiates `MutationProposeMolecule` directly, but that class is abstract here because it
  declares `fillMolecule`; the subclass inherits the identical `ProposeMolecule` document, so the
  request on the wire is unchanged.
- **`Wallet.getTokenUnits` returned its raw input.** A stub with a stale `TODO: Implement TokenUnit
  class if needed` — `TokenUnit` has existed and been exported since `src/index.ts:157`. Raw tuples
  reach hashed atom meta through `AtomMeta.setAtomWallet`'s `JSON.stringify(getTokenUnitsData())`,
  so they would have serialised differently from every other SDK. Now maps through
  `TokenUnit.createFromDB`, matching `Wallet.js:190-196`.
- `verifyOTSSignature` had an unreachable duplicate branch: the inner `if (ots.length !== 2048)`
  was identical to the outer one. Collapsed to a single check, with the comment corrected to
  describe the documented limitation it actually implements (compressed fragments are rejected,
  not expanded). Export-only — no internal caller — so this is cleanup, not a live defect.
- `actions/checkout` pins were commented `# v5` at all five sites while the pinned SHA
  `3d3c42e5aac5ba805825da76410c181273ba90b1` is tagged `v7`/`v7.0.1`. Nothing was functionally
  wrong, but this repo SHA-pins deliberately for supply-chain review and the comment is the
  human-readable audit trail. Comments corrected; the SHAs are unchanged.

Byte-identity for the two fixes that change hashed bytes was proven, not assumed: cross-SDK probes
built the same policy atom and the same replenishment molecule in both this SDK and
`sdks/KnishIO-Client-JS` from pinned inputs, and both digests were character-identical. Those
digests are pinned as hard-coded expectations in `tests/unit/atom-meta-policy.test.ts` and
`tests/unit/replenish-token.test.ts`. The 10 deterministic values in the cross-SDK self-test are
unchanged; `tests.bufferFamily.molecularHash` differs per run by construction (freshly random
wallet positions) and was confirmed to differ between two runs on an unchanged tree.

## [0.9.5] — 2026-08-31

### Changed — zod 3 → zod 4.5

- The `zod` dependency moves from `^3.23.8` to `^4.5.4`. **Consumer-visible:** installing this
  SDK now pulls zod 4.5 into your dependency tree instead of zod 3. If you pin zod 3 elsewhere,
  resolve that before upgrading. The SDK's own public type surface is unchanged — `dist/index.d.ts`
  contains no zod reference, and no exported symbol changed shape.
- Every zod construct the SDK used that Zod 4 removed or redefined was migrated. Three were hard
  failures rather than deprecations: `z.function().args().returns()` and `z.function().optional()`
  throw while building a module-level schema (so `src/schemas/index.ts` and
  `src/validation/schemas.ts` would not import at all), and single-argument `z.record(value)`
  throws a raw `TypeError` at parse time — escaping `safeParse`, so it could not even be reported
  as a validation failure. Callback fields are now `z.custom<fn>()` and all eleven records pass an
  explicit `z.string()` key schema.
- URL-shaped fields keep Zod 3 semantics deliberately. Zod 4's `z.url()` returns the *normalized*
  `URL.href` — stripping default ports and lowercasing the host — with no opt-out, and the parsed
  `uri` is the endpoint `KnishIOClient` actually calls. A refinement (`new URL()` in a try/catch,
  which is precisely what v3 did) validates without rewriting the value, so
  `http://api.knish.io:80/graphql` survives intact.
- `BatchIdSchema` keeps Zod 3's UUID acceptance by inlining v3's regex. Zod 4's `z.uuid()`
  additionally enforces the RFC 9562 version/variant nibbles and would have silently rejected
  batch IDs the SDK previously accepted.
- Molecular hashing, atom ordering, WOTS+ signing, SHAKE256 secret/bundle derivation and ML-KEM
  transport contain no zod code and are untouched. The one path where a zod parse reaches hashed
  bytes — R-isotope rule molecules, via `Callback`/`Meta` → `JSON.stringify(rules)` → atom meta —
  is now pinned by `tests/unit/rule-molecule-hash.test.ts` against a digest generated on the
  pre-migration tree. All six deterministic self-test molecular hashes, plus the canonical
  SHAKE256 secret and bundle hash, are byte-identical across the upgrade.

### Added

- `tests/unit/zod4-validation.test.ts` and `tests/unit/rule-molecule-hash.test.ts`. The schemas
  previously had **zero** test coverage, which is why a breaking dependency upgrade could have
  landed silently; each migrated construct now has an assertion that fails if it regresses.

### Fixed

- **`SDK_VERSION` now reports the real version.** The exported constant had read `'1.0.0'` since
  before the 0.7.x line while the manifest moved through 0.9.4 — the SDK told every consumer it
  was 1.0.0. It is now `'0.9.5'`, and `.github/scripts/check-version.sh` (the CI
  `version consistency` job, which previously inspected only `package.json`) parses this constant
  too, so the two can never diverge again. Verified in both directions: the gate passes on
  agreement and fails with `src/index.ts SDK_VERSION is '1.0.0' but package.json version is
  '0.9.5'` on drift. `SDK_INFO.version` is derived from the constant and is corrected with it.
  Downstream note: code that worked around the stale constant by reading
  `@wishknish/knishio-client-ts/package.json` no longer needs to, and any test asserting
  `SDK_VERSION === '1.0.0'` will need updating when it upgrades to 0.9.5.
- `EnvironmentConfigSchema` no longer carries `.default()` values that never applied. The outer
  `.partial()` already made every field optional, so under zod 3 the defaults were dead code; under
  zod 4 they would have started firing and — because v4's `.default()` no longer parses its own
  input — emitted the raw strings `'false'` and `'4'` where the client config requires a boolean and
  a number, silently enabling logging and passing a string server SDK version.
- The custom "Invalid atom isotope" message is emitted again. It was configured through
  `z.enum(..., { errorMap })`, which Zod 4 ignores silently, replacing it with a generic message.
- Dropped an obsolete `as z.ZodTypeAny` cast in `ValidationService.validateEnvironmentConfig`;
  Zod 4's covariant `ZodType` makes the schema assignable without it.
- Resolved the pre-existing high-severity `nanoid` advisory (`<3.3.18`, reached via `postcss` in
  the dev toolchain) by pulling `nanoid` to `3.3.18`. Dev-only, and it did not affect the shipped
  bundle, but the lockfile was being rewritten for the zod upgrade anyway and the fix satisfies
  the 7-day cooldown on its own. `yarn npm audit --all --recursive` now reports no high or
  critical advisories.

## [0.9.4] — 2026-08-05

### Fixed

- Cross-isotope (B/F) conservation is enforced in `src/libraries/CheckMolecule.ts` rather
  than bypassed, so a buffer molecule that creates or destroys value no longer verifies
  clean.

### Changed — cross-SDK gauntlet reporting integrity

- The self-test now publishes cross-validation **coverage**, not just a verdict:
  `crossValidation.{ran,targetsExpected,targetsValidated}` and `runId` sit alongside
  `crossSdkCompatible` in the results file. The boolean alone could not distinguish
  "validated every peer, all passed" from "validated nothing and so found no failures".
- `crossSdkCompatible` now defaults to **false** and must be earned. It was `true`, so every
  early return out of cross-validation published a pass.
- Cross-validation **fails** instead of reporting "compatible" when the shared results
  directory is missing or holds no peer results. Absence of evidence is not evidence of
  compatibility.
- Round 1 no longer asserts a cross-SDK verdict it cannot have.
- A coverage floor is required before a pass: every expected peer must have been validated,
  in addition to no individual check having failed.
- Each peer is now checked for all 7 required molecule types. The validation loop iterates
  the molecule keys that are **present**, so an omitted molecule was indistinguishable from
  a validated one.
- Peer results are matched with `*-results.json`. ``.endsWith('.json')`` also matched the canonical vector
  **masters** living in that directory and fed them into the peer loop as SDK results.

Contract for these fields: `sdks/canonical-test-keys.json` in the KnishIOClientSDK
monorepo. Audit: `docs/audits/REPORTING-INTEGRITY-2026-08-05.md`.

Note: the self-test that actually runs is `self-test.cjs`; the `self-test.ts` and
`self-test.js` copies in this repo are stale and are not produced by the tsup build.

## [0.9.3] — 2026-07-21

### Fixed

- Stack-safe base64 serialization of ML-KEM keys in `Wallet`: the previous
  `String.fromCharCode.apply(null, bytes)` spread overflowed the JS call stack
  for large encrypted payloads. Now chunked.
- The same overflow in the shared public helpers `hexToBase64` and `chunkArray`
  (they carried an independent copy of the bug).

## [0.9.2] — 2026-07-12

Coordinated dependency-security release across all 8 SDKs. Release record:
`docs/sdk-release-0.9.2-execution-2026-07-12.md` (monorepo).

### Changed

- Dev toolchain refresh, including the migration to vitest 4.

### Added

- `npm audit --omit=dev --audit-level=high` gate in CI.
- Tag-driven publish workflow using npm Trusted Publishing (OIDC); `NPM_TOKEN`
  dropped. The publish job runs in the `release` GitHub environment.

## [0.9.1] — 2026-07-12

**Superseded — do not pin.** This version was staged on 2026-06-29 and then
published to npm out of order on 2026-07-12, landing seconds after `0.9.2` and
briefly taking the `latest` dist-tag before it was corrected. Everything in it is
also in `0.9.2`.

### Fixed

- Clear, actionable error when a node advertises a recipient key that is not an
  ML-KEM key (previously an opaque failure deep in the transport).

## [0.9.0] — 2026-06-29

Coordinated `0.9.0` across all 8 SDKs, marking the post-quantum ML-KEM transport
milestone. Runbook: `docs/sdk-release-audit-2026-06-29.md` (monorepo).

### Added

- **ML-KEM768 CipherHash encrypted transport** (PQ Phase E).
- Multi-recipient stackable (NFT) transfer builder.
- Cross-platform canonical vector test: SHAKE256, bundle hash, wallet generation,
  and `mlkem768`.
- Buffer-conservation harness covering both deposit and withdraw.
- First CI workflow for this repo (ESLint + `tsc --noEmit` typecheck + vitest) —
  both gates had been local-only and bypassable until now.

### Fixed

- `generateBundleHash` on an empty secret now hashes like the rest of the SDK
  family instead of throwing.
- Restored the typecheck gate: 58 `tsc` errors → 0.
- Restored the ESLint gate with an ESLint 9 flat config.

### Removed

- Dead `QueryUserActivity` query.
- Dead jest devDependencies (the suite is vitest).

### Notes

- Local version `0.8.4` was staged on 2026-06-22 (the multi-recipient stackable
  transfer builder plus read/create/claim fixes) but never published; that work
  reaches consumers here.

## [0.8.3] — 2026-06-11

### Added

- `defaultRequestPolicy` client option — fresh-by-default reads for long-lived
  clients.

### Changed

- Refreshed a stale 1024-era self-test crypto vector to the canonical 2048 form
  (landed under the `0.8.3` tag on 2026-06-14, after the version bump).

## [0.8.2] — 2026-06-11

Published to npm; no corresponding git tag exists in this repository.

### Fixed

- **BREAKING for callers relying on the broken behaviour:** the urql context is
  now forwarded, so `requestPolicy` actually takes effect. Reads that were
  silently served from cache are now fresh as requested.

## [0.8.1] — 2026-06-09

### Fixed

- `QueryActiveSession` now selects `updatedAt` (cross-SDK parity).

## [0.8.0] — 2026-06-05

Published to npm; no corresponding git tag exists in this repository.

### Changed

- **BREAKING:** `generateSecret` now outputs the canonical 2048-hex secret
  (previously 1024). The 1024 output was a prefix of the 2048 one, so derived
  bundle hashes change for callers that relied on the old length.

## [0.7.8] — 2026-06-03

Published to npm; no corresponding git tag exists in this repository.

### Fixed

- Policy ContinuID signing (F-3): the R-atom is signed from the established
  source wallet instead of a freshly created one, so policy molecules pass
  ContinuID validation.
- `MutationProposeMolecule` is serialized, and the cache is invalidated on
  ContinuID position drift.

### Added

- `setSocketUri` (F-8a).
- DataBraid embedding-status observability.

## Earlier releases

`0.7.7` and earlier predate this project's conventional-commit discipline; their
commit messages do not support accurate reconstruction. See the git tag history
and the [npm version list](https://www.npmjs.com/package/@wishknish/knishio-client-ts?activeTab=versions).

[Unreleased]: https://github.com/WishKnish/KnishIO-Client-TS/compare/1.9.0...HEAD
[1.9.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.9.0
[1.8.2]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.8.2
[1.8.1]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.8.1
[1.8.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.8.0
[1.7.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.7.0
[1.6.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.6.0
[1.5.5]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.5.5
[1.5.4]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.5.4
[1.5.3]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.5.3
[1.5.2]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.5.2
[1.5.1]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.5.1
[1.5.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.5.0
[1.4.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.4.0
[1.3.2]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.3.2
[1.3.1]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.3.1
[1.3.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.3.0
[1.2.1]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.2.1
[1.2.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.2.0
[1.1.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.1.0
[1.0.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/1.0.0
[0.9.8]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.8
[0.9.7]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.7
[0.9.6]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.6
[0.9.5]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.5
[0.9.4]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.4
[0.9.3]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.3
[0.9.2]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.2
[0.9.1]: https://www.npmjs.com/package/@wishknish/knishio-client-ts/v/0.9.1
[0.9.0]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.9.0
[0.8.3]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.8.3
[0.8.2]: https://www.npmjs.com/package/@wishknish/knishio-client-ts/v/0.8.2
[0.8.1]: https://github.com/WishKnish/KnishIO-Client-TS/releases/tag/0.8.1
[0.8.0]: https://www.npmjs.com/package/@wishknish/knishio-client-ts/v/0.8.0
[0.7.8]: https://www.npmjs.com/package/@wishknish/knishio-client-ts/v/0.7.8
