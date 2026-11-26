// JSON held in environment variables, as the hosted bridge's host hands it
// over.
//
//   FIREBASE_WEB_CONFIG       JSON with its quotation marks escaped:
//                             {\"apiKey\":\"…\"} rather than {"apiKey":"…"}
//   FIREBASE_SERVICE_ACCOUNT  base64 of the key file's JSON on one line, with
//                             the private key's line breaks written \\n
//                             (where the key file has \n)
//
// No Firebase code here: the server reads the web config in every mode's
// build, and the tests check this without the admin SDK.

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * A JSON object from text whose quotation marks are escaped (\"). Also takes
 * the same JSON unescaped, or wrapped whole in quotation marks. Null if it is
 * none of those.
 */
export function parseEscapedJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  if (!trimmed) return null

  // Plain JSON, or a JSON string holding JSON.
  const plain = tryParse(trimmed)
  if (asObject(plain)) return asObject(plain)
  if (typeof plain === 'string') return asObject(tryParse(plain))

  // The inside of a JSON string: every backslash escape is one level deep
  // (\" for a quotation mark, \\n for the \n in a private key).
  const unwrapped = tryParse(`"${trimmed}"`)
  if (typeof unwrapped === 'string') {
    const parsed = asObject(tryParse(unwrapped))
    if (parsed) return parsed
  }

  // Only the quotation marks were escaped; other escapes are as JSON wrote
  // them. Tried last: on the form above it would parse too, and leave a
  // private key with backslashes where its line breaks belong.
  return asObject(tryParse(trimmed.replace(/\\"/g, '"')))
}

/**
 * FIREBASE_WEB_CONFIG: the Firebase project's web app config, which the
 * dashboard needs to sign people in. Null if unset or unreadable.
 */
export function firebaseWebConfig(value = process.env.FIREBASE_WEB_CONFIG): Record<string, unknown> | null {
  return value ? parseEscapedJson(value) : null
}

/**
 * FIREBASE_SERVICE_ACCOUNT: base64 of the service account key file's JSON on
 * one line, in which the private key's line breaks are written `\\n`, so
 * they parse as a backslash and an n. They are turned back into line breaks
 * here. The key file's JSON as it is, in base64 or not, is also taken.
 * Throws, without quoting the value, if it can't be read.
 */
export function decodeServiceAccount(value: string): Record<string, string> {
  const trimmed = value.trim()
  // Base64 has no braces, quotation marks or backslashes, so JSON given
  // directly is easy to tell apart.
  const direct = /^[{"\\]/.test(trimmed)
  const text = direct ? trimmed : Buffer.from(trimmed, 'base64').toString('utf8')
  const parsed = parseEscapedJson(text)
  if (!parsed) {
    throw new Error(
      direct
        ? 'FIREBASE_SERVICE_ACCOUNT is not valid JSON'
        : "FIREBASE_SERVICE_ACCOUNT is not base64 of the service account key's JSON",
    )
  }
  if (typeof parsed.private_key !== 'string' || typeof parsed.client_email !== 'string') {
    throw new Error('FIREBASE_SERVICE_ACCOUNT decodes to JSON, but not to a service account key')
  }
  // A PEM key has no backslashes of its own, so any \n left is a line break.
  return { ...(parsed as Record<string, string>), private_key: parsed.private_key.replace(/\\n/g, '\n') }
}
