import type { ServiceCode } from '@opc/config'

/** The services offered (copy deck I3). Prices are never here: they come from config. */
export const SERVICES: { key: ServiceCode; name: string; blurb: string }[] = [
  { key: 'walk30', name: '30-minute walk', blurb: 'A walk from your door, with the route and photos sent to you.' },
  { key: 'walk60', name: '60-minute walk', blurb: 'A full hour out, for dogs with energy to spare.' },
  { key: 'checkin15', name: '15-minute check-in', blurb: 'A break, fresh water and company in the middle of the day.' },
]

/** Pet sitting, priced per visit or per night (no plan price). */
export const SITTING: { key: ServiceCode; name: string; unit: string; blurb: string }[] = [
  { key: 'dropin30', name: 'Drop-in visit', unit: 'a visit', blurb: 'Thirty minutes at home: fresh water, a meal, a garden break and real company.' },
  { key: 'overnight', name: 'Overnight stay', unit: 'a night', blurb: 'Evening to morning in your home, so your dog keeps their own bed and routine.' },
]
