import { describe, expect, it } from 'vitest'
import { decrypt, decryptOptional, encrypt, encryptOptional, generateKey, keyringFromEnv, rotate } from '../crypto'
import { filterMessage } from '../chatFilter'

describe('access encryption', () => {
  const k1 = generateKey()
  const ring = keyringFromEnv({ ACCESS_KEY: k1, ACCESS_KEY_ID: 'k1' })

  it('round-trips and uses a fresh nonce', () => {
    const a = encrypt('1234#', ring)
    const b = encrypt('1234#', ring)
    expect(a).not.toBe(b)
    expect(a.startsWith('v1:k1:')).toBe(true)
    expect(decrypt(a, ring)).toBe('1234#')
    expect(encryptOptional('', ring)).toBeNull()
    expect(decryptOptional(null, ring)).toBeNull()
    expect(decryptOptional(encryptOptional('x', ring), ring)).toBe('x')
  })

  it('rejects tampering and wrong keys', () => {
    const c = encrypt('secret', ring).split(':')
    c[3] = Buffer.from('tampered!!').toString('base64')
    expect(() => decrypt(c.join(':'), ring)).toThrow()
    const other = keyringFromEnv({ ACCESS_KEY: generateKey(), ACCESS_KEY_ID: 'k1' })
    expect(() => decrypt(encrypt('s', ring), other)).toThrow()
    expect(() => decrypt('nope', ring)).toThrow('Unknown ciphertext format')
  })

  it('rotates keys', () => {
    const old = encrypt('garage 9876', ring)
    const ring2 = keyringFromEnv({ ACCESS_KEY: generateKey(), ACCESS_KEY_ID: 'k2', ACCESS_KEYS_OLD: `k1:${k1}` })
    expect(decrypt(old, ring2)).toBe('garage 9876')
    const fresh = rotate(old, ring2)
    expect(fresh.startsWith('v1:k2:')).toBe(true)
    expect(() => decrypt(fresh, ring)).toThrow('No key for id k2')
  })

  it('validates the env', () => {
    expect(() => keyringFromEnv({})).toThrow('ACCESS_KEY is not set')
    expect(() => keyringFromEnv({ ACCESS_KEY: 'c2hvcnQ=' })).toThrow('32 bytes')
  })
})

describe('chat filter', () => {
  const blocked = (s: string) => filterMessage(s).allowed === false
  const reason = (s: string) => {
    const r = filterMessage(s)
    return r.allowed ? null : r.reason
  }

  it.each([
    'Call me at 937-555-0142',
    'my cell is (937) 555 0142',
    '9375550142',
    '+1 937.555.0142',
    'nine three seven five five five zero one four two',
    '9 3 7 5 5 5 0 1 4 2',
    'text 937 five five five 0142',
  ])('blocks phone: %s', (s) => expect(reason(s)).toBe('phone'))

  it.each(['email me jane@example.com', 'jane at example dot com', 'jane (at) example (dot) com', 'jane[at]example[dot]com', 'JANE @ EXAMPLE . COM'])(
    'blocks email: %s',
    (s) => expect(reason(s)).toBe('email'),
  )

  it.each(['https://bit.ly/abc', 'see www.example.org', 'check mysite.com/page'])('blocks links: %s', (s) => expect(reason(s)).toBe('link'))

  it.each(['the lockbox is 4471', 'door code: 1234', 'garage code is 5590', 'key under the mat', 'Code 8812 for the gate'])('blocks access: %s', (s) =>
    expect(reason(s)).toBe('access'),
  )

  it.each([
    'Biscuit did great today!',
    'I want to go for a walk at 4',
    'She ate two treats and one carrot',
    'Can we do 30 minutes instead of 60 on Tuesday?',
    'Thanks so much, see you at 3:30',
    'He weighs about 45 lb',
  ])('allows normal messages: %s', (s) => expect(blocked(s)).toBe(false))
})
