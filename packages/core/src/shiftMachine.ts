/** The shift state machine (D3/F). The SQL functions enforce the same table. */

export const shiftStates = ['open', 'claimed', 'arrived', 'walking', 'dropping_off', 'complete', 'cancelled', 'no_show'] as const
export type ShiftState = (typeof shiftStates)[number]

export type ShiftAction =
  | 'claim'
  | 'release'
  | 'arrive'
  | 'start_walk'
  | 'return'
  | 'dropoff'
  | 'cancel'
  | 'no_show'

const table: Record<ShiftAction, { from: readonly ShiftState[]; to: ShiftState }> = {
  claim: { from: ['open'], to: 'claimed' },
  release: { from: ['claimed'], to: 'open' },
  arrive: { from: ['claimed'], to: 'arrived' },
  start_walk: { from: ['arrived'], to: 'walking' },
  return: { from: ['walking'], to: 'dropping_off' },
  dropoff: { from: ['dropping_off'], to: 'complete' },
  cancel: { from: ['open', 'claimed'], to: 'cancelled' },
  no_show: { from: ['claimed'], to: 'no_show' },
}

export function canTransition(state: ShiftState, action: ShiftAction): boolean {
  return table[action].from.includes(state)
}

export function nextState(state: ShiftState, action: ShiftAction): ShiftState | null {
  return canTransition(state, action) ? table[action].to : null
}

export const terminalStates: readonly ShiftState[] = ['complete', 'cancelled', 'no_show']
export const activeStates: readonly ShiftState[] = ['arrived', 'walking', 'dropping_off']
export const trackingStates = activeStates

export function isTerminal(s: ShiftState): boolean {
  return terminalStates.includes(s)
}

export const transitionTable = table
