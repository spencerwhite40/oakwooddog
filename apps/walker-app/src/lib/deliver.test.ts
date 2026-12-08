import { describe, expect, it } from 'vitest'
import { deliver } from './deliver'

describe('deliver', () => {
  it('keeps every reading when nothing is listening', () => {
    expect(deliver([1, 2, 3], [])).toEqual([1, 2, 3])
  })
  it('keeps readings a listener saw but did not use (no walk loaded yet)', () => {
    const seen: number[] = []
    expect(deliver([1, 2], [(r) => void seen.push(r)])).toEqual([1, 2])
    expect(seen).toEqual([1, 2])
  })
  it('drops readings any listener used, and still shows them to every listener', () => {
    const a: number[] = []
    const b: number[] = []
    const left = deliver([1, 2, 3], [(r) => (a.push(r), r !== 2), (r) => void b.push(r)])
    expect(left).toEqual([2])
    expect(a).toEqual([1, 2, 3])
    expect(b).toEqual([1, 2, 3])
  })
})
