// Signing in. Three kinds of bridge, three ways:
//
//   local     the bridge token, handed over in the address's #token=… by the
//             app that opened this page, or pasted
//   file      a pasted token from the bridge's accounts file
//   firebase  Google or an emailed link, through Firebase Auth

import type { ServerConfig } from './api'

export interface Session {
  /** The credential for the next request, refreshed if it needs to be. */
  token: () => Promise<string | null>
  /** Shown in the corner: an email address, or nothing. */
  label: string | null
  signOut: () => Promise<void>
}

const TOKEN_KEY = 'sultana.token'
const EMAIL_KEY = 'sultana.signin_email'
const RETURN_KEY = 'sultana.return_to'

function stored(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function store(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    // Storage is blocked: the token lasts until the page is closed.
  }
}

/** A token passed in the address is taken out of it at once, so it isn't left in the history. */
function tokenFromAddress(): string | null {
  const match = /(?:^#|&)token=([^&]+)/.exec(location.hash)
  if (!match) return null
  history.replaceState(null, '', location.pathname + location.search)
  return decodeURIComponent(match[1]!)
}

async function tokenWorks(token: string): Promise<boolean> {
  try {
    const res = await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } })
    return res.ok
  } catch {
    return false
  }
}

function tokenSession(token: string, onSignOut: () => void): Session {
  return {
    token: async () => token,
    label: null,
    signOut: async () => {
      store(null)
      onSignOut()
    },
  }
}

/** Sign in with a token someone pasted. Null if the bridge doesn't accept it. */
export async function signInWithToken(raw: string, onSignOut: () => void): Promise<Session | null> {
  const token = raw.trim()
  if (!token || !(await tokenWorks(token))) return null
  store(token)
  return tokenSession(token, onSignOut)
}

export interface FirebaseSignIn {
  google: () => Promise<void>
  /** Email a sign-in link. */
  emailLink: (email: string) => Promise<void>
}

/** Remember where someone was headed, across the trip out to sign in. */
export function rememberDestination(): void {
  try {
    sessionStorage.setItem(RETURN_KEY, location.pathname + location.search)
  } catch {
    // Storage is blocked: they land on the front page instead.
  }
}

export function takeDestination(): string | null {
  try {
    const to = sessionStorage.getItem(RETURN_KEY)
    sessionStorage.removeItem(RETURN_KEY)
    return to
  } catch {
    return null
  }
}

/**
 * Work out who is signed in. `onChange` is called now and whenever that
 * changes, with the session or null. Returns how to sign in with Firebase,
 * when that is this bridge's way.
 */
export async function watchSession(
  config: ServerConfig,
  onChange: (session: Session | null) => void,
): Promise<FirebaseSignIn | null> {
  if (config.auth !== 'firebase') {
    const token = tokenFromAddress() ?? stored()
    if (token && (await tokenWorks(token))) {
      store(token)
      onChange(tokenSession(token, () => onChange(null)))
    } else {
      store(null)
      onChange(null)
    }
    return null
  }

  if (!config.firebase) throw new Error('This bridge has no Firebase web config (FIREBASE_WEB_CONFIG).')
  const { initializeApp } = await import('firebase/app')
  const {
    getAuth,
    GoogleAuthProvider,
    isSignInWithEmailLink,
    onAuthStateChanged,
    sendSignInLinkToEmail,
    signInWithEmailLink,
    signInWithPopup,
    signOut,
  } = await import('firebase/auth')
  const auth = getAuth(initializeApp(config.firebase))

  // Arriving from an emailed link.
  if (isSignInWithEmailLink(auth, location.href)) {
    const email = localStorage.getItem(EMAIL_KEY) ?? window.prompt('Confirm the email address the link was sent to') ?? ''
    try {
      await signInWithEmailLink(auth, email, location.href)
    } catch {
      // A used or expired link: they'll see the sign-in page again.
    }
    localStorage.removeItem(EMAIL_KEY)
    history.replaceState(null, '', takeDestination() ?? '/')
  }

  onAuthStateChanged(auth, (user) => {
    onChange(
      user
        ? {
            token: () => user.getIdToken(),
            label: user.email ?? user.displayName ?? null,
            signOut: () => signOut(auth),
          }
        : null,
    )
  })

  return {
    google: async () => {
      await signInWithPopup(auth, new GoogleAuthProvider())
    },
    emailLink: async (email: string) => {
      rememberDestination()
      await sendSignInLinkToEmail(auth, email, { url: location.origin + '/', handleCodeInApp: true })
      localStorage.setItem(EMAIL_KEY, email)
    },
  }
}
