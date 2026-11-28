/**
 * Social proof for the public pages. Every list starts empty on purpose: add only real, permissioned
 * items (docs/funnel.md lists each slot). Never invent a quote, a name, a count or a credential.
 */
export type Testimonial = {
  /** The client's own words, unedited apart from length. */
  quote: string
  /** As the client agreed to be named, for example "Dana R." */
  name: string
  /** Optional context the client agreed to, for example "Juniper's owner, Far Hills". */
  detail?: string
}

/** P-1: client testimonials. Shown on the home page once there is at least one. */
export const TESTIMONIALS: Testimonial[] = []

/** P-2: the founder's short note on the About page and the home page. Null until written. */
export const FOUNDER_NOTE: { name: string; role: string; note: string } | null = null
