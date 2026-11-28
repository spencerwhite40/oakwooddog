import type { ServiceCode } from '@opc/config'

/** The services offered (copy deck I3). Prices are never here: they come from config. */
export const SERVICES: { key: ServiceCode; name: string; blurb: string }[] = [
  { key: 'walk30', name: '30-minute walk', blurb: 'A walk from your door, with the route and photos sent to you.' },
  { key: 'walk60', name: '60-minute walk', blurb: 'A full hour out, for dogs with energy to spare.' },
  { key: 'checkin15', name: '15-minute check-in', blurb: 'A break, fresh water and company in the middle of the day.' },
]
