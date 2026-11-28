import type { ServiceCode } from '@opc/config'

/** The services offered (copy deck I3). Prices are never here: they come from config. */
export const SERVICES: { key: ServiceCode; name: string; blurb: string }[] = [
  { key: 'walk30', name: '30-minute walk', blurb: 'A neighborhood walk for one or two dogs from your home.' },
  { key: 'walk60', name: '60-minute walk', blurb: 'A longer walk for dogs with energy to spare.' },
  { key: 'checkin15', name: '15-minute check-in', blurb: 'A potty break, fresh water and a quick hello.' },
]
