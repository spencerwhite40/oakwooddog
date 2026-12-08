import { formatCents } from '@opc/core'
import type { Config } from '@opc/config'

/** How the site describes where we work, in one place, following the "Oakwood homes only" setting. */
export function areaCopy(cfg: Config) {
  const miles = cfg.surcharges.serviceAreaMiles
  const fee = formatCents(cfg.surcharges.outOfAreaCents)
  if (cfg.service.oakwoodOnly) {
    return {
      oakwoodOnly: true as const,
      /** "Serving ..." in a sentence. */
      where: 'homes in the City of Oakwood, Ohio',
      headline: 'Every home in the City of Oakwood',
      sentence: 'We serve homes in the City of Oakwood only, so every client is minutes away and never rushed.',
      fee: null,
    }
  }
  return {
    oakwoodOnly: false as const,
    where: `Oakwood, Ohio and up to ${miles} miles beyond`,
    headline: `Oakwood and up to ${miles} miles beyond`,
    sentence: `Oakwood and up to ${miles} miles beyond, at no extra fee. Farther out, we are still glad to come for ${fee} more per visit.`,
    fee: `Farther out: ${fee} more per visit.`,
  }
}
