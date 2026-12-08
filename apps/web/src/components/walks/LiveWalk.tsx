'use client'

import { useEffect, useRef, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { Avatar, Banner, Card, MapFrame, StatusBadge, buttonClasses, Icon } from '@opc/ui'
import type { LiveData } from '@/server/ownerWalks'
import { PhotoStrip } from './PhotoStrip'
import { RouteMap } from './RouteMap'
import { WalkSteps } from './WalkSteps'
import { ageWords, badgeFor, clock } from './words'

export const POLL_MS = 5000
const STALE_S = 120

/**
 * O-04 Live walk. Polls the owner-scoped /api/owner/walks/[id]/live route (no outside map service): new route
 * points are added to the line, the latest position shows as a gold dot with its age when stale, and photo
 * cards appear as updates arrive. Nothing about the position shows before the walker arrives.
 */
export function LiveWalk({ initial, mapToken = null }: { initial: LiveData; mapToken?: string | null }) {
  const [d, setD] = useState(initial)
  const [failed, setFailed] = useState(false)
  const received = useRef(Date.now())
  const [, tick] = useState(0)

  useEffect(() => {
    if (d.done) return
    let live = true
    const t = setInterval(async () => {
      const since = d.points.at(-1)?.at
      try {
        const res = await fetch(`/api/owner/walks/${d.id}/live${since ? `?since=${encodeURIComponent(since)}` : ''}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(String(res.status))
        const next = (await res.json()) as LiveData
        if (!live) return
        received.current = Date.now()
        setFailed(false)
        setD((prev) => ({ ...next, points: since ? [...prev.points, ...next.points] : next.points }))
      } catch {
        if (live) setFailed(true)
        tick((n) => n + 1)
      }
    }, POLL_MS)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [d.done, d.id, d.points])

  // A street map image is redrawn at most every 30 seconds, not on every 5-second poll.
  const [mapView, setMapView] = useState({ points: d.points, latest: d.latest, at: Date.now() })
  useEffect(() => {
    if (!mapToken) return
    if (d.done || Date.now() - mapView.at >= 30_000) setMapView({ points: d.points, latest: d.latest, at: Date.now() })
  }, [mapToken, d.done, d.points, d.latest, mapView.at])
  const shown = mapToken ? mapView : { points: d.points, latest: d.latest }

  const name = d.walker?.firstName ?? 'Your walker'
  const dogs = d.dogNames.join(' and ') || 'your dog'
  const arrived = d.steps[0]?.at != null
  const age = d.latest ? d.latest.ageS + Math.round((Date.now() - received.current) / 1000) : null
  const stale = failed || (age != null && age > STALE_S)
  const badge = badgeFor(d.state)
  return (
    <div className="flex flex-col gap-md">
      {arrived ? (
        <MapFrame state={stale || d.done ? 'offline' : 'live'} label={`${dogs}'s walk route`} updatedText={age != null ? ageWords(age) : undefined} fit="photo">
            <RouteMap
              points={shown.points}
              home={d.home}
              walker={d.done ? null : shown.latest}
              mapToken={mapToken}
              label={`Route so far, with ${name}'s position`}
              className="h-full rounded-none border-0"
              emptyText="Waiting for the first position."
            />
        </MapFrame>
      ) : (
        <Card className="flex flex-col gap-xs">
          <p className="text-heading">{d.walker ? `${name} hasn't arrived yet` : 'Your walk is booked'}</p>
          <p className="text-body text-secondary">The map appears once your walker is at your door. Your walk starts at {clock(d.start)}.</p>
        </Card>
      )}
      {failed ? <Banner tone="warning">We lost touch for a moment. We will keep trying.</Banner> : null}
      <Card className="flex flex-col gap-md">
        <div className="flex items-center gap-sm">
          <Avatar name={name} />
          <div className="flex-1">
            <p className="text-body font-bold">{d.state === 'walking' ? `${name} is walking ${dogs}` : `${name} and ${dogs}`}</p>
            <StatusBadge status={badge.status} label={badge.label} />
          </div>
        </div>
        <WalkSteps steps={d.steps} current={d.current} state={d.state} />
        {d.halfwayDueAt && d.state === 'walking' ? <p className="text-small text-secondary">Halfway photo expected around {clock(d.halfwayDueAt)}.</p> : null}
      </Card>
      <PhotoStrip photos={d.photos} dogNames={dogs} />
      <div className="flex flex-wrap items-center gap-md">
        {d.threadId ? (
          <a href={`/app/messages?thread=${d.threadId}`} className={buttonClasses('primary')}>
            <Icon icon={MessageCircle} />
            Message {name}
          </a>
        ) : null}
        <a href="/app/help/contact?topic=walk" className="min-h-tap text-body underline underline-offset-4">
          Report a concern
        </a>
      </div>
      <p className="text-small text-secondary">In an emergency, call 911 first, then your vet. Your walker has your emergency contact.</p>
      {d.done ? (
        <a href={`/app/walks/${d.id}`} className={buttonClasses('secondary')}>
          See the walk report
        </a>
      ) : null}
    </div>
  )
}
