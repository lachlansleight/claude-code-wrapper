// How the hosted bridge reads JSON out of its environment: the Firebase web
// config with escaped quotation marks, and the service account key as one
// line of JSON in base64, its private key's line breaks written \\\\n.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decodeServiceAccount, firebaseWebConfig, parseEscapedJson } from '../dist/env-json.js'

/** Only the quotation marks escaped: {\"a\":\"b\"}. */
const quotesEscaped = (value) => JSON.stringify(value).replace(/"/g, '\\"')
/** Escaped as the inside of a JSON string, so backslashes double too. */
const stringEscaped = (value) => JSON.stringify(JSON.stringify(value)).slice(1, -1)
const base64 = (text) => Buffer.from(text).toString('base64')
/** The key as the host holds it: one line, the private key's \\n doubled. */
const oneLine = (value) => JSON.stringify(value).replaceAll('\\n', '\\\\n')

const WEB = { apiKey: 'AIza-fake', authDomain: 'demo.firebaseapp.com', projectId: 'demo', appId: '1:2:web:3' }
// Not a key: only its shape matters here, above all the line breaks.
const ACCOUNT = {
  type: 'service_account',
  project_id: 'demo',
  private_key: '-----BEGIN PRIVATE KEY-----\nAAAA+/==\nBBBB\n-----END PRIVATE KEY-----\n',
  client_email: 'bridge@demo.iam.gserviceaccount.com',
}

describe('JSON from the environment', () => {
  test('reads JSON with escaped quotation marks', () => {
    assert.equal(quotesEscaped(WEB).startsWith('{\\"apiKey\\":\\"AIza-fake\\"'), true)
    assert.deepEqual(parseEscapedJson(quotesEscaped(WEB)), WEB)
    assert.deepEqual(parseEscapedJson(`  ${quotesEscaped(WEB)}\n`), WEB)
  })

  test('still reads plain JSON, and JSON wrapped whole in quotation marks', () => {
    assert.deepEqual(parseEscapedJson(JSON.stringify(WEB)), WEB)
    assert.deepEqual(parseEscapedJson(JSON.stringify(JSON.stringify(WEB))), WEB)
  })

  test('answers null for anything that is not a JSON object', () => {
    for (const text of ['', 'null', '[1]', '"text"', 'not json', '{\\"a\\":', '{\\"a\\":1']) {
      assert.equal(parseEscapedJson(text), null, text)
    }
  })

  test('reads the web config from its variable', () => {
    assert.deepEqual(firebaseWebConfig(quotesEscaped(WEB)), WEB)
    assert.equal(firebaseWebConfig(undefined), null)
    assert.equal(firebaseWebConfig('{oops'), null)
  })

  test('decodes a service account key, keeping its line breaks', () => {
    assert.equal(oneLine(ACCOUNT).includes('KEY-----\\\\nAAAA+/==\\\\nBBBB'), true)
    assert.equal(oneLine(ACCOUNT).includes('\n'), false)
    assert.deepEqual(decodeServiceAccount(base64(oneLine(ACCOUNT))), ACCOUNT)
    // Other ways the same key might be written: real line breaks come out.
    assert.deepEqual(decodeServiceAccount(base64(quotesEscaped(ACCOUNT))), ACCOUNT)
    assert.deepEqual(decodeServiceAccount(base64(JSON.stringify(ACCOUNT, null, 2))), ACCOUNT)
    assert.deepEqual(decodeServiceAccount(base64(stringEscaped(ACCOUNT))), ACCOUNT)
    assert.deepEqual(decodeServiceAccount(base64(JSON.stringify(ACCOUNT))), ACCOUNT)
    // Base64 wrapped across lines, as some tools print it.
    const wrapped = base64(oneLine(ACCOUNT)).replace(/(.{64})/g, '$1\n')
    assert.deepEqual(decodeServiceAccount(wrapped), ACCOUNT)
    // The key file's JSON given directly, as before.
    assert.deepEqual(decodeServiceAccount(JSON.stringify(ACCOUNT)), ACCOUNT)
    assert.deepEqual(decodeServiceAccount(oneLine(ACCOUNT)), ACCOUNT)
  })

  test('refuses what is not a key, without repeating it', () => {
    const secret = 'do-not-print-me'
    for (const value of [secret, base64(secret), base64(quotesEscaped(WEB)), `{"private_key":"${secret}"`]) {
      assert.throws(
        () => decodeServiceAccount(value),
        (err) => /^FIREBASE_SERVICE_ACCOUNT /.test(err.message) && !err.message.includes(secret),
      )
    }
  })
})
