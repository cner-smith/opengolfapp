import { describe, expect, it } from 'vitest'
import { isAnonDataRequest } from './request-auth'

const KEY = 'anon-key'
const REST = 'https://x.supabase.co/rest/v1/shots?select=id&hole_score_id=eq.1'

describe('isAnonDataRequest', () => {
  it('a table read or rpc sent with the anon bearer (no session) is refused', () => {
    expect(isAnonDataRequest(REST, `Bearer ${KEY}`, KEY)).toBe(true)
    expect(isAnonDataRequest('https://x.supabase.co/rest/v1/rpc/insert_shot', `Bearer ${KEY}`, KEY)).toBe(true)
  })

  it('a request with the user access token goes through', () => {
    expect(isAnonDataRequest(REST, 'Bearer user.jwt.token', KEY)).toBe(false)
  })

  it("auth's own requests carry the anon bearer and go through (the refresh itself)", () => {
    expect(isAnonDataRequest('https://x.supabase.co/auth/v1/token?grant_type=refresh_token', `Bearer ${KEY}`, KEY)).toBe(false)
  })

  it('a request with no Authorization header is not the anon fallback', () => {
    expect(isAnonDataRequest(REST, null, KEY)).toBe(false)
  })
})
