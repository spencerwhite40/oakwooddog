/**
 * Incident types, admin checklists and outcomes (G2, D-03, P-24). The type list matches
 * public.incident_types() in migration 0019 (a test checks they stay in step). The walker app's W-14 sheet
 * shows a shorter list (dog injury or escape, owner emergency, access problem, safety concern, other); each of
 * those is one of these codes. docs/runbook.md has the long version of every checklist.
 */

export const INCIDENT_TYPES = [
  'person_danger',
  'dog_injury',
  'dog_loose',
  'bite',
  'walker_hurt',
  'access_problem',
  'wrong_dog',
  'property',
  'unsafe',
  'neglect',
  'access_leak',
  'owner_emergency',
  'other',
] as const
export type IncidentType = (typeof INCIDENT_TYPES)[number]

export const INCIDENT_SEVERITIES = ['info', 'urgent', 'emergency'] as const
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number]

export const INCIDENT_LABELS: Record<IncidentType, string> = {
  person_danger: 'Someone is in danger',
  dog_injury: 'Dog hurt or suddenly ill',
  dog_loose: 'Dog loose or lost',
  bite: 'Bite',
  walker_hurt: 'Walker hurt, sick or in an accident',
  access_problem: 'Cannot get into the home',
  wrong_dog: 'Dog missing or the wrong dog',
  property: 'Property damaged or missing',
  unsafe: 'Unsafe person or place',
  neglect: 'Signs of neglect',
  access_leak: 'Access code leaked or phone lost',
  owner_emergency: 'Owner emergency',
  other: 'Something else',
}

export const SEVERITY_LABELS: Record<IncidentSeverity, string> = { info: 'Info', urgent: 'Urgent', emergency: 'Emergency' }

/** What the admin works through, in order. Short versions of the runbook steps. */
export const INCIDENT_CHECKLISTS: Record<IncidentType, readonly string[]> = {
  person_danger: ['Acknowledge the report', 'Reach the walker and confirm 911 was called', 'Tell the owner what happened', 'Write down what happened and when'],
  dog_injury: [
    'Call the owner now',
    'If the owner does not answer, use the emergency vet and spending limit from the intake',
    'Agree who takes the dog to the vet',
    'Check on the dog later and note the outcome',
  ],
  dog_loose: [
    'Tell the owner within 5 minutes',
    'Share the microchip details with the owner',
    'Help search near the last place the dog was seen',
    'With the owner’s OK, post to local lost dog groups',
    'Record how it ended',
  ],
  bite: ['Call the owner', 'Collect the other person’s or dog owner’s details', 'Tell the insurer', 'Flag the dog on its profile'],
  walker_hurt: ['Reach the walker and check they are safe', 'Find another walker for their next walks', 'Record what happened', 'Confirm no penalty or strike was applied'],
  access_problem: [
    'Call the owner',
    'If solved, tell the walker to carry on',
    'If not, decide the fee and cancel or move the walk',
    'Make sure no strike is added',
  ],
  wrong_dog: ['Tell the walker not to take any dog that does not match the profile', 'Call the owner', 'Sort it out before the walk goes ahead'],
  property: ['Call the owner', 'Tell the insurer', 'Keep the access log and route for this walk'],
  unsafe: ['Reach the walker and confirm they have left', 'Flag the address', 'Record what happened'],
  neglect: ['Review the photos and the note', 'Get legal advice before acting', 'Keep every record'],
  access_leak: ['Change the owner’s access details', 'Review who saw the access details and when', 'Tell the owner'],
  owner_emergency: ['Call the owner or their emergency contact', 'Decide with the owner what happens to the walk', 'Record what happened'],
  other: ['Read the report and call the walker', 'Decide who else needs to know', 'Record what happened'],
}

/** P-24 outcome selector. */
export const INCIDENT_OUTCOMES = [
  { value: 'handled', label: 'Handled, no harm' },
  { value: 'vet_visit', label: 'Dog saw a vet' },
  { value: 'dog_found', label: 'Dog found' },
  { value: 'walk_rescheduled', label: 'Walk moved' },
  { value: 'walk_cancelled', label: 'Walk cancelled' },
  { value: 'insurer_notified', label: 'Insurer told' },
  { value: 'no_action', label: 'No action needed' },
  { value: 'other', label: 'Other' },
] as const
export type IncidentOutcome = (typeof INCIDENT_OUTCOMES)[number]['value']

export const isIncidentType = (v: string): v is IncidentType => (INCIDENT_TYPES as readonly string[]).includes(v)
export const incidentLabel = (v: string) => (isIncidentType(v) ? INCIDENT_LABELS[v] : v.replace(/_/g, ' '))
export const outcomeLabel = (v: string | null) => INCIDENT_OUTCOMES.find((o) => o.value === v)?.label ?? (v ?? '')
