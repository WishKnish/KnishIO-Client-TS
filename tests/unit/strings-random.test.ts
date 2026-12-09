/**
 * randomString seeds secrets and identifiers, so it must never fall back to Math.random.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { randomString } from '../../src/libraries/strings'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('randomString', () => {
  it('refuses to run without crypto.getRandomValues', () => {
    vi.stubGlobal('crypto', undefined)

    expect(() => randomString(16))
      .toThrow('randomString: crypto.getRandomValues is unavailable; refusing a non-cryptographic generator')
  })

  it('returns hex from crypto.getRandomValues', () => {
    vi.unstubAllGlobals()

    expect(randomString(64)).toMatch(/^[0-9a-f]{64}$/)
  })
})
