import type { ServiceCode } from '@opc/config'

/** The services offered (copy deck I3). Prices are never here: they come from config. */
export const SERVICES: { key: ServiceCode; name: string; blurb: string }[] = [
  { key: 'walk30', name: '30-minute walk', blurb: 'A neighborhood walk from your door for one or two dogs, with the route and photos sent to you.' },
  { key: 'walk60', name: '60-minute walk', blurb: 'A full hour out for dogs with energy to burn. They come home ready to settle.' },
  { key: 'checkin15', name: '15-minute check-in', blurb: 'A potty break, fresh water and a little company in the middle of a long day.' },
]
