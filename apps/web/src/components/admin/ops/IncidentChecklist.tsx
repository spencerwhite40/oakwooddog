'use client'

import { useState, useTransition } from 'react'
import { Checkbox, useToast } from '@opc/ui'
import { INCIDENT_CHECKLISTS, type IncidentType } from '@/lib/incidentTypes'
import { recordIncidentAction } from '@/server/adminIncidentActions'

/** D-03 checklist for the incident type. Each tick is logged on the timeline; a resolved incident shows it read only. */
export function IncidentChecklist({ incidentId, type, done, locked }: { incidentId: string; type: IncidentType; done: string[]; locked: boolean }) {
  const [ticked, setTicked] = useState(() => new Set(done))
  const [pending, start] = useTransition()
  const toast = useToast()
  const items = INCIDENT_CHECKLISTS[type]
  return (
    <fieldset className="flex flex-col gap-xs" disabled={locked || pending}>
      <legend className="text-heading">Checklist</legend>
      {items.map((item, i) => (
        <Checkbox
          key={item}
          id={`check-${i}`}
          label={item}
          checked={ticked.has(item)}
          onChange={(e) => {
            const on = e.target.checked
            setTicked((s) => {
              const n = new Set(s)
              if (on) n.add(item)
              else n.delete(item)
              return n
            })
            start(async () => {
              const r = await recordIncidentAction({ incidentId, kind: 'checklist', item, done: on })
              if (!r.ok) toast.show(r.message, 'error')
            })
          }}
        />
      ))}
    </fieldset>
  )
}
