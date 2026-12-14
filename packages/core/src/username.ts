/** A name the signup trigger keeps. profiles.username_format (migration 0014)
 *  allows only this; the trigger swaps anything else for user_<id>. */
export function isValidUsername(name: string): boolean {
  return /^[a-zA-Z0-9_-]{3,32}$/.test(name)
}
