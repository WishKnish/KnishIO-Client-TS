<div style="text-align:center">
  <img src="https://raw.githubusercontent.com/WishKnish/KnishIO-Technical-Whitepaper/master/KnishIO-Logo.png" alt="Knish.IO: Post-Blockchain Platform" />
</div>
<div style="text-align:center">info@wishknish.com | https://wishknish.com</div>

# Knish.IO TypeScript Client SDK

This is the official TypeScript implementation of the Knish.IO client SDK. Its purpose is to expose class libraries for building and signing Knish.IO Molecules, composing Atoms, generating Wallets, and much more with enhanced type safety and modern TypeScript features.

## Installation

The SDK can be installed via either of the following:

1. `yarn add @wishknish/knishio-client-ts`

2. `npm install @wishknish/knishio-client-ts --save`

**Requirements:**
- Node.js 22.12 or higher
- TypeScript 6.0 or higher and Node.js 22.18 or higher (for development; the tsup 9 build requires it)

## Basic Usage

The purpose of the Knish.IO SDK is to expose various ledger functions to new or existing applications.

There are two ways to take advantage of these functions:

1. The easy way: use the `KnishIOClient` wrapper class

2. The granular way: build `Atom` and `Molecule` instances and broadcast GraphQL messages yourself

This document will explain both ways.

## The Easy Way: KnishIOClient Wrapper

1. Include the wrapper class in your application code:
   ```typescript
   import { KnishIOClient } from '@wishknish/knishio-client-ts'
   ```

2. Instantiate the class with your node URI:
   ```typescript
   const client = new KnishIOClient({
     uri: myNodeURI,
     cellSlug: myCellSlug,
     serverSdkVersion: 3, // Optional, defaults to 3
     logging: false // Optional, enables logging
   });
   ```

3. Request authorization token from the node:
   ```typescript
   await client.requestAuthToken({
     seed: 'myTopSecretCode',
     encrypt: true // Optional, enables encryption
   });
   ```

   (**Note:** The `seed` parameter can be a salted combination of username + password, a biometric hash, an existing user identifier from an external authentication process, for example)

   If the secret does not derive the identity's current ContinuID wallet, the login throws `WalletCredentialException` and sends no login: a session opened that way could not write to the ledger. Check that you are using the right secret.

4. Begin using `client` to trigger commands described below...

### KnishIOClient Methods

- Query metadata for a **Wallet Bundle**. Omit the `bundle` parameter to query your own Wallet Bundle:
  ```typescript
  const result = await client.queryBundle({
    bundle: 'c47e20f99df190e418f0cc5ddfa2791e9ccc4eb297cfa21bd317dc0f98313b1d',
  });

  console.log(result); // Raw Metadata
  ```

- Query metadata for a **Meta Asset**:

  ```typescript
  const result = await client.queryMeta({
    metaType: 'Vehicle',
    metaId: null, // Meta ID
    key: 'LicensePlate',
    value: '1H17P',
    latest: true, // Limit meta values to latest per key
    throughAtom: true // Optional, query through Atom (default: true)
  });

  console.log(result); // Raw Metadata
  ```

- Writing new metadata for a **Meta Asset**:

  ```typescript
  const result = await client.createMeta({
    metaType: 'Pokemon',
    metaId: 'Charizard',
    meta: {
      type: 'fire',
      weaknesses: [
        'rock',
        'water',
        'electric'
      ],
      immunities: [
        'ground',
      ],
      hp: 78,
      attack: 84,
    },
    policy: {} // Optional policy object
  });

  if (result.success()) {
    // Do things!
  }

  console.log(result.data()); // Raw response
  ```

- Query Wallets associated with a Wallet Bundle:

  ```typescript
  const result = await client.queryWallets({
    bundle: 'c47e20f99df190e418f0cc5ddfa2791e9ccc4eb297cfa21bd317dc0f98313b1d',
    token: 'FOO', // Optional, filter by token
    unspent: true // Optional, limit results to unspent wallets
  });

  console.log(result); // Raw response
  ```

- Declaring new **Wallets**:

  (**Note:** If Tokens are sent to undeclared Wallets, **Shadow Wallets** will be used (placeholder
  Wallets that can receive, but cannot send) to store tokens until they are claimed.)

  ```typescript
  const result = await client.createWallet({
    token: 'FOO' // Token Slug for the wallet we are declaring
  });

  if (result.success()) {
    // Do things!
  }

  console.log(result.data()); // Raw response
  ```

- Issuing new **Tokens**:

  ```typescript
  const result = await client.createToken({
    token: 'CRZY', // Token slug (ticker symbol)
    amount: '100000000', // Initial amount to issue
    meta: {
      name: 'CrazyCoin', // Public name for the token
      fungibility: 'fungible', // Fungibility style (fungible / nonfungible / stackable)
      supply: 'limited', // Supply style (limited / replenishable)
      decimals: '2' // Decimal places
    },
    units: [], // Optional, for stackable tokens
    batchId: null // Optional, for stackable tokens
  });

  if (result.success()) {
    // Do things!
  }

  console.log(result.data()); // Raw response
  ```

- Transferring **Tokens** to other users:

  ```typescript
  const result = await client.transferToken({
    bundleHash: '7bf38257401eb3b0f20cabf5e6cf3f14c76760386473b220d95fa1c38642b61d', // Recipient's bundle hash
    token: 'CRZY', // Token slug
    amount: '100',
    units: [], // Optional, for stackable tokens
    batchId: null // Optional, for stackable tokens
  });

  if (result.success()) {
    // Do things!
  }

  console.log(result.data()); // Raw response
  ```

- Creating a new **Rule**:

  ```typescript
  const result = await client.createRule({
    metaType: 'MyMetaType',
    metaId: 'MyMetaId',
    rule: [
      // Rule definition
    ],
    policy: {} // Optional policy object
  });

  if (result.success()) {
    // Do things!
  }

  console.log(result.data()); // Raw response
  ```

- Querying **Atoms**:

  ```typescript
  const result = await client.queryAtom({
    molecularHash: 'hash',
    bundleHash: 'bundle',
    isotope: 'V',
    tokenSlug: 'CRZY',
    latest: true,
    queryArgs: {
      limit: 15,
      offset: 1
    }
  });

  console.log(result.data()); // Raw response
  ```

- Working with **Buffer Tokens**:

  ```typescript
  // Deposit to buffer
  const depositResult = await client.depositBufferToken({
    tokenSlug: 'CRZY',
    amount: 100,
    tradeRates: {
      'OTHER_TOKEN': 0.5
    }
  });

  // Withdraw from buffer
  const withdrawResult = await client.withdrawBufferToken({
    tokenSlug: 'CRZY',
    amount: 50
  });

  console.log(depositResult.data(), withdrawResult.data()); // Raw responses
  ```

- Getting client fingerprint:

  ```typescript
  const fingerprint = await client.getFingerprint();
  console.log(fingerprint);

  const fingerprintData = await client.getFingerprintData();
  console.log(fingerprintData);
  ```

### DataBraid: Embedding Status (Observability)

When the validator has DataBraid embeddings enabled (`EMBEDDING_ENABLED=true`), the SDK can query the embedding state of meta assets. This allows apps to render UI indicators such as spinner badges for in-progress embeddings or completion checkmarks.

The SDK automatically detects whether the connected server supports this feature. If it does not, `queryEmbeddingStatus()` returns `null` instead of throwing an error.

- Query embedding status for a **single Meta Asset**:

  ```typescript
  import type { EmbeddingStatusItem } from '@wishknish/knishio-client-ts'

  const response = await client.queryEmbeddingStatus({
    metaType: 'Vehicle',
    metaId: 'VIN-12345'
  });

  if (response) {
    const items: EmbeddingStatusItem[] | null = response.payload();
    // items[0] = {
    //   metaType: 'Vehicle',
    //   metaId: 'VIN-12345',
    //   state: 'COMPLETE',     // 'PENDING' | 'STALE' | 'COMPLETE'
    //   totalMetas: 5,         // Total meta rows for this instance
    //   embeddedCount: 5,      // Rows with embeddings
    //   embeddedAt: 1713100800, // Unix timestamp of last embedding
    //   model: 'nomic-embed-text-v1.5'
    // }
  } else {
    // Server does not support embedding status
  }
  ```

- **Bulk** embedding status for multiple assets in a single request:

  ```typescript
  const response = await client.queryEmbeddingStatus({
    instances: [
      { metaType: 'Vehicle', metaId: 'VIN-12345' },
      { metaType: 'Vehicle', metaId: 'VIN-67890' },
      { metaType: 'Profile', metaId: 'user_42' }
    ]
  });

  if (response) {
    const items = response.payload();
    // items.length === 3, one per input, in the same order
    for (const item of items!) {
      console.log(`${item.metaType}:${item.metaId} → ${item.state}`);
    }
  }
  ```

- **Capability detection** — check if the server supports a query field before calling it:

  ```typescript
  const supported: boolean = await client.hasQueryField('embeddingStatus');
  // true if the server's GraphQL schema includes the field, false otherwise
  // Result is cached per URI — no repeated network round-trips
  ```

  **Embedding States:**
  | State | Meaning | Suggested UI |
  |-------|---------|-------------|
  | `PENDING` | No embeddings generated yet | Spinner / gray badge |
  | `STALE` | Embeddings exist but model has changed | Refresh indicator |
  | `COMPLETE` | All meta rows have current-model embeddings | Green checkmark |

## Advanced Usage: Working with Molecules

For more granular control, you can work directly with Molecules:

- Create a new Molecule:
  ```typescript
  const molecule = await client.createMolecule();
  ```

- Create a custom Mutation:
  ```typescript
  const mutation = await client.createMoleculeMutation({
    mutationClass: MyCustomMutationClass
  });
  ```

- Sign and check a Molecule:
  ```typescript
  molecule.sign();
  if (!molecule.check()) {
    // Handle error
  }
  ```

- Execute a custom Query or Mutation:
  ```typescript
  const result = await client.executeQuery(myQueryOrMutation, variables);
  ```

## Writes: Order, Cancellation and Unknown Outcomes

Writes of one identity run one at a time, even from several clients in the same process, so you can start several without awaiting each one. Building your own molecule? Do it inside `runExclusive`, and use the client it hands you, so that no other write signs from the same position:

```typescript
const response = await client.runExclusive(async owner => {
  const molecule = await owner.createMolecule();
  molecule.initMeta({ metaType: 'type', metaId: 'id', meta: { key: 'value' }, policy: null });
  molecule.sign();
  molecule.check();
  return owner.executeQuery(await owner.createMoleculeMutation({
    mutationClass: MutationProposeMolecule,
    molecule
  }));
}, { signal });
```

`signal` (an optional `AbortSignal`) and `cancelAllQueries()` stop a write that is waiting or has not been signed: nothing is signed or posted.

If the reply to a write is lost, the write may still have been stored. The client then throws `UnknownOutcomeException` instead of reporting a rejection. Its `recovery` handle is plain data. Store it as you would a credential, and use it to find out what happened:

```typescript
try {
  await client.createMeta({ metaType, metaId, meta });
} catch (error) {
  if (!(error instanceof UnknownOutcomeException)) throw error;
  const { status } = await client.resolveOutcome(error.recovery);
  // 'accepted' or 'rejected': final
  // 'pending': ask again later
  // 'unknown': the node could not tell; resubmit() safely sends the same signed molecule once more,
  // signing in for that one request if the session has expired
  if (status === 'unknown') await client.resubmit(error.recovery);
}
```

### One Position, One Molecule

Every signature uses a one-time key. For as long as your program runs, the SDK does not sign a second molecule at a position it has already signed one at, even if the first was never sent. All clients in the program share this record, and changing the node, secret or cell, or logging out, does not clear it.

What that means after a write that was not accepted:

| What happened | What you get | What to do |
|---|---|---|
| The node refused it before running it (HTTP 400, 401, 403, 404, 413, 429) | The usual error, with a `recovery` handle | `resubmit(error.recovery)`. It signs in first if the session has ended |
| The ledger rejected it | The usual response with `success()` `false` and a `recovery` handle | Write again; this works if the ledger moved on to a new position. If it did not and the reason was temporary, `resubmit(response.recovery)`. Otherwise this program cannot use that position again |
| The outcome is unknown | `UnknownOutcomeException` | `resolveOutcome`, as above |
| It was signed but not sent (no connection, a failure to encrypt, a failed local check, cancelled after signing) | The usual error, with a `recovery` handle | `resubmit(error.recovery)` once the node can be reached |
| It failed or was cancelled before it was signed, for example because of invalid input | The usual error, without a handle | Write again |

The record has limits:

- It lives in memory. Another process, a worker thread or a restarted program does not know it. Store the `recovery` handle, and pass it to `resolveOutcome` or `resubmit` before you write again.
- It covers signatures the SDK makes for a client: every method, and every mutation you fill. A `Molecule` you construct and sign yourself is known only once you submit it.

If the ledger still names the old position, your next write or login throws `UnknownOutcomeException` for the earlier molecule, with its handle, and signs nothing. If a first login is lost, call `resolveOutcome` and log in again once it is `accepted`.

## The Hard Way: DIY Everything

This method involves individually building Atoms and Molecules, triggering the signature and validation processes, and communicating the resulting signed Molecule mutation or Query to a Knish.IO node via your favorite GraphQL client.

1. Include the relevant classes in your application code:
    ```typescript
    import { Molecule, Wallet, Atom } from '@wishknish/knishio-client-ts'
    ```

2. Generate a 2048-symbol hexadecimal secret, either randomly, or via hashing login + password + salt, OAuth secret ID, biometric ID, or any other static value.

3. (optional) Initialize a signing wallet with:
   ```typescript
   const wallet = new Wallet({
     secret: mySecret,
     token: tokenSlug,
     position: myCustomPosition, // (optional) instantiate specific wallet instance vs. random
     characters: myCharacterSet // (optional) override the character set used by the wallet
   })
   ```

   **WARNING 1:** If ContinuID is enabled on the node, you will need to use a specific wallet, and therefore will first need to query the node to retrieve the `position` for that wallet.

   **WARNING 2:** The Knish.IO protocol mandates that all C and M transactions be signed with a `USER` token wallet.

4. Build your molecule with:
   ```typescript
   const molecule = new Molecule({
     secret: mySecret,
     sourceWallet: mySourceWallet, // (optional) wallet for signing
     remainderWallet: myRemainderWallet, // (optional) wallet to receive remainder tokens
     cellSlug: myCellSlug, // (optional) used to point a transaction to a specific branch of the ledger
     version: 4 // (optional) specify the molecule version
   });
   ```

5. Either use one of the shortcut methods provided by the `Molecule` class (which will build `Atom` instances for you), or create `Atom` instances yourself.

   DIY example:
    ```typescript
    // This example records a new Wallet on the ledger

    // Define metadata for our new wallet
    const newWalletMeta = {
      address: newWallet.address,
      token: newWallet.token,
      bundle: newWallet.bundle,
      position: newWallet.position,
      batchId: newWallet.batchId,
    }

    // Build the C isotope atom
    const walletCreationAtom = new Atom({
      position: sourceWallet.position,
      walletAddress: sourceWallet.address,
      isotope: 'C',
      token: sourceWallet.token,
      metaType: 'wallet',
      metaId: newWallet.address,
      meta: newWalletMeta,
      index: molecule.generateIndex()
    })

    // Add the atom to our molecule
    molecule.addAtom(walletCreationAtom)

    // Adding a ContinuID / remainder atom
    molecule.addContinuIdAtom();
    ```

   Molecule shortcut method example:
    ```typescript
    // This example commits metadata to some Meta Asset

    // Defining our metadata
    const metadata = {
      foo: 'Foo',
      bar: 'Bar'
    }

    molecule.initMeta({
      meta: metadata,
      metaType: 'MyMetaType',
      metaId: 'MetaId123',
      policy: {} // Optional policy object
    });
    ```

6. Sign the molecule with the stored user secret:
    ```typescript
    molecule.sign()
    ```

7. Make sure everything checks out by verifying the molecule:
    ```typescript
    try {
      molecule.check();
      // If we're validating a V isotope transaction,
      // add the source wallet as a parameter
      molecule.check(sourceWallet);
    } catch (error) {
      console.error('Molecule check failed:', error);
      // Handle the error
    }
    ```

8. Broadcast the molecule to a Knish.IO node:
    ```typescript
    // Build our query object using the KnishIOClient wrapper
    const mutation = await client.createMoleculeMutation({
      mutationClass: MutationProposeMolecule,
      molecule: molecule
    });

    // Send the query to the node and get a response
    const response = await client.executeQuery(mutation);
    ```

9. Inspect the response...
    ```typescript
    // For basic queries, we look at the data property:
    console.log(response.data())

    // For mutations, check if the molecule was accepted by the ledger:
    console.log(response.success())

    // We can also check the reason for rejection
    console.log(response.reason())

    // Some queries may also produce a payload, with additional data:
    console.log(response.payload())
    ```

   Payloads are provided by responses to the following queries:
    1. `QueryBalance` and `QueryContinuId` -> returns a `Wallet` instance
    2. `QueryWalletList` -> returns a list of `Wallet` instances
    3. `MutationProposeMolecule`, `MutationRequestAuthorization`, `MutationCreateIdentifier`, `MutationLinkIdentifier`, `MutationClaimShadowWallet`, `MutationCreateToken`, `MutationRequestTokens`, and `MutationTransferTokens` -> returns molecule metadata
    4. `QueryEmbeddingStatus` -> returns an array of `EmbeddingStatusItem` objects (`{ metaType, metaId, state, totalMetas, embeddedCount, embeddedAt, model }`)

## Secret storage

Master secrets are stored at rest in the cross-SDK AES-256-GCM envelope (PBKDF2-HMAC-SHA256 ×100000, camelCase metadata; frozen in `sdks/shared-test-results/cross-platform-test-vectors.json`). Every SDK decrypts every other SDK's envelope.

| Provider | `providerType` | Custody (`hardwareBacked`) | Where the key lives | Recovery passphrase |
|---|---|---|---|---|
| `MemorySecretStorageProvider` | `memory` | Software (`false`) | Process memory | Optional |
| `WebCryptoSecretStorageProvider` | `webcrypto-aes-gcm` | Software (`false`) | Any `IStorageBackend` (`MemoryStorageBackend`, `FileStorageBackend` [0o600 Node-only], `WebStorageBackend`) | Optional |
| `NonExtractableKeySecretStorageProvider` | `webcrypto-nonextractable` | Software (`false`) | Non-extractable `CryptoKey` in IndexedDB (not hardware) | Required unless `allowUnrecoverable` |
| `WebAuthnPrfSecretStorageProvider` | `webauthn-prf` | Software (`false`) — PRF secret is authenticator-bound but custody is unattested | Platform authenticator via WebAuthn PRF extension | Required unless `allowUnrecoverable` |

`hardwareBacked` is derived by the provider from the platform, never accepted from the caller; software providers always report `false`. A hardware provider refuses to store without a recovery passphrase unless `allowUnrecoverable` is set — the recovery envelope (`knishio:recovery:<bundleHash>`, `providerType: "webcrypto-aes-gcm"`) is *software* custody whose strength is bounded by that passphrase: enforce passphrase entropy or keep it on a second device.

## kcore backend

`@wishknish/knishio-kcore` (the Node binding of the KnishIO Crypto Core) is an optional dependency, so `npm install` brings it in wherever it installs. The SDK then runs the WOTS+ wallet address, signing and verification chains and ML-KEM-1024/768 keygen, encapsulation and decapsulation in kcore. Where it is not installed (`--omit=optional`, an unsupported platform), or in a browser, the built-in implementation runs. Both give identical results: inputs kcore does not take (for example upper-case or non-hex signature text) always run the built-in code. Loading the package needs `process.getBuiltinModule` (Node.js 20.16+ or 22.3+).

| Variable | Values | Effect |
|---|---|---|
| `KNISHIO_KCORE` | `auto` (default), `off`, `require` | `auto` uses kcore when it loads; `off` never loads it; `require` throws `KcoreUnavailable` on every kcore call when it does not load |
| `KNISHIO_KCORE_MODULE` | module specifier or absolute directory | Loads kcore from there instead of `@wishknish/knishio-kcore` |

Both are read once, on first use. `kcore.available()` and `kcore.backend()` (`'napi'`, `'wasm'` or `null`), exported from the package with `KcoreUnavailable`, report whether kcore loaded.

### Thread safety

SDK calls, kcore included, run synchronously on the calling thread; kcore starts no threads of its own. For multi-core throughput, spread independent work (signing or verifying many molecules) across `worker_threads` or several processes. Each isolate loads kcore independently, and loading it in many workers at once is safe.

## ML-DSA-87 (FIPS 204), experimental

The `mldsa` namespace export provides ML-DSA-87: a public key from a 32-byte seed, hedged signing (`mldsa.sign`, the default), the FIPS 204 deterministic variant (`mldsa.signDeterministic`, for reproducible signatures; FIPS 204 prefers hedged signing where side channels matter) and verification (`mldsa.verify`), each with an optional context string of up to 255 bytes. `wallet.getMlDsaPublicKey()` and `wallet.signMlDsa(message)` use a key derived from the wallet.

This is a library-level primitive. Molecules are still signed with WOTS+; nothing on the ledger uses ML-DSA, and the wallet key derivation may change before it does.

Backend: `@noble/post-quantum`; a loaded kcore 0.3.0+ binding takes over. Specification and test vectors: `docs/ML_DSA_SPECIFICATION.md` and `sdks/shared-test-results/mldsa-vectors.json` in the KnishIOClientSDK repository.

## Getting Help

Knish.IO is under active development, and our team is ready to assist with integration questions. The best way to seek help is to stop by our [Telegram Support Channel](https://t.me/wishknish). You can also [send us a contact request](https://knish.io/contact) via our website.
