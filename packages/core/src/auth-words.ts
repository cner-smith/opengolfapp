// GoTrue's auth errors in the app's words (ONB-04), for sign in, sign up and
// the email resends on both apps. `field` is the input the error is about
// (the screen marks it), `action` the way out the screen offers as a link.
export type AuthErrorWords = {
  text: string
  field: 'password' | 'username' | 'email' | null
  action: 'reset' | 'signin' | null
}

export function authErrorWords(error: { message: string; code?: string }): AuthErrorWords {
  const { message, code } = error
  if (code === 'invalid_credentials' || message === 'Invalid login credentials')
    return { text: 'That email and password don’t match. Try again, or reset it.', field: 'password', action: 'reset' }
  // The signup trigger's insert failed, most often on a name someone already
  // has (profiles.username is unique).
  if (message === 'Database error saving new user')
    return { text: 'We couldn’t create the account. That name may be taken: try another, or add a number.', field: 'username', action: null }
  // With email confirmation off GoTrue answers an existing address with this;
  // with it on, it answers as if signed up.
  if (code === 'user_already_exists' || code === 'email_exists' || message === 'User already registered')
    return { text: 'That email already has an account.', field: 'email', action: 'signin' }
  if (code === 'email_not_confirmed' || message === 'Email not confirmed')
    return { text: 'Confirm your email first: the link is in your inbox.', field: null, action: null }
  // GoTrue spaces emails to one address ("For security purposes, you can only
  // request this after 42 seconds.") and caps them per hour.
  if (code === 'over_email_send_rate_limit' || message.startsWith('For security purposes'))
    return { text: 'Wait a minute, then send it again.', field: null, action: null }
  return { text: message, field: null, action: null }
}
