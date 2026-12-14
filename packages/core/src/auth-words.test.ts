import { describe, expect, it } from 'vitest'
import { authErrorWords } from './auth-words'

describe('authErrorWords', () => {
  it('a wrong password points at the password and offers a reset', () => {
    expect(authErrorWords({ message: 'Invalid login credentials', code: 'invalid_credentials' })).toEqual({
      text: 'That email and password don’t match. Try again, or reset it.',
      field: 'password',
      action: 'reset',
    })
    // Older GoTrue sends the message alone.
    expect(authErrorWords({ message: 'Invalid login credentials' }).action).toBe('reset')
  })

  it('the signup trigger failing reads as a taken name', () => {
    const w = authErrorWords({ message: 'Database error saving new user', code: 'unexpected_failure' })
    expect(w.field).toBe('username')
    expect(w.text).toContain('That name may be taken')
  })

  it('an address with an account offers sign in', () => {
    for (const e of [
      { message: 'User already registered', code: 'user_already_exists' },
      { message: 'A user with this email address has already been registered', code: 'email_exists' },
      { message: 'User already registered' },
    ]) {
      expect(authErrorWords(e)).toEqual({ text: 'That email already has an account.', field: 'email', action: 'signin' })
    }
  })

  it('an unconfirmed email says where the link is', () => {
    expect(authErrorWords({ message: 'Email not confirmed', code: 'email_not_confirmed' }).text).toBe(
      'Confirm your email first: the link is in your inbox.',
    )
  })

  it('a resend too soon asks for a minute', () => {
    expect(
      authErrorWords({ message: 'For security purposes, you can only request this after 42 seconds.', code: 'over_email_send_rate_limit' }).text,
    ).toBe('Wait a minute, then send it again.')
  })

  it('anything else keeps the server message', () => {
    expect(authErrorWords({ message: 'captcha protection: request disallowed' })).toEqual({
      text: 'captcha protection: request disallowed',
      field: null,
      action: null,
    })
  })
})
