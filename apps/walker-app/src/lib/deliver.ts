/**
 * Hands each location reading to the listeners and returns the ones none of them used (a listener
 * returns true when it used a reading). The background task keeps the unused ones on the phone, so a
 * walk loaded after the phone relaunched the app still gets every point.
 */
export function deliver<R>(rs: readonly R[], fns: Iterable<(r: R) => boolean | void>): R[] {
  const all = [...fns]
  const left: R[] = []
  for (const r of rs) {
    let used = false
    for (const fn of all) if (fn(r) === true) used = true
    if (!used) left.push(r)
  }
  return left
}
