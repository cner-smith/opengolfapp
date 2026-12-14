import { describe, expect, it } from 'vitest'
import { isValidUsername } from './username'

// profiles.username_format (migration 0014): ^[a-zA-Z0-9_-]{3,32}$
describe('isValidUsername', () => {
  it('accepts letters, numbers, - and _', () => {
    expect(isValidUsername('sam_smith-14')).toBe(true)
    expect(isValidUsername('SAM')).toBe(true)
  })

  it('accepts 3 and 32 characters, rejects 2 and 33', () => {
    expect(isValidUsername('abc')).toBe(true)
    expect(isValidUsername('a'.repeat(32))).toBe(true)
    expect(isValidUsername('ab')).toBe(false)
    expect(isValidUsername('a'.repeat(33))).toBe(false)
  })

  it('rejects empty, spaces and other characters', () => {
    expect(isValidUsername('')).toBe(false)
    expect(isValidUsername('Sam Smith')).toBe(false)
    expect(isValidUsername(' sam')).toBe(false)
    expect(isValidUsername('sam.smith')).toBe(false)
    expect(isValidUsername('sam⛳')).toBe(false)
    expect(isValidUsername('josé')).toBe(false)
  })

  it('rejects a valid name with a trailing newline', () => {
    expect(isValidUsername('sam\n')).toBe(false)
  })
})
