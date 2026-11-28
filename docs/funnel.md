# Conversion funnel and copy

Updated Nov 28, 2026. The public site has one job: get an Oakwood dog owner to request a free meet and greet. Every page now points at that one action, and every claim on the site comes from the Rate Sheet & Terms or the plan documents.

## The funnel

1. **Land** on any public page. The headline is short: "Private dog walking, close to home."
2. **Check the street** on the Service area page, or in the meet-and-greet confirmation.
3. **Trust** through proof that is true today: walkers live in Oakwood and are approved and trained by us, every walk has an arrival alert, live route, photos and a note, and home access is encrypted.
4. **Price** shown per visit with every fee, plus the weekly calculator.
5. **Promises in writing**: free meet and greet, free cancellation up to 24 hours, never charged for a walk we miss, credit that never expires. Each one is a line in the Rate Sheet & Terms, read from config.
6. **Questions**: the five things new owners ask first.
7. **Convert** on `/meet`: one short form, no account and no card.
8. **After**: confirmation on screen and by email, then sign-up and the intake wizard once we have met.

## Simpler copy and a quieter look (Nov 28, second pass)

- Owner's ask: "simpler copy with a sort of highly sophisticated visual vibe". Navy and gold stay.
- Copy cut to short lines. The home page is now hero, three pillars, testimonials (hidden until real ones exist), three steps, prices, four written promises, five questions and the closing band. The weekly calculator and the street checker moved off the home page; they stay on Pricing and Service area.
- Page titles are one or two words (Pricing, How it works, Service area, Questions, About, Meet and greet), each with a one-line lead.
- The button reads "Book a free meet and greet" everywhere, with "Free. No card needed." under it.
- Look: lighter, larger serif display type (Cormorant Garamond 400), an italic gold accent line in the hero, wider section margins (144 px on desktop), short gold hairlines under titles, and tracked capitals for labels. The cursive script is gone from the public site and the wordmark now sets in tracked serif capitals.

## What changed (first pass)

- **Headline and voice.** New hero headline, subhead and risk-reversal line under every primary button: "Free. No account or card needed. We reply within 1 business day."
- **One primary action, repeated.** "Book your free meet and greet" appears in the hero, after the steps, after the promises, in the closing band, in the top bar, and in a sticky bar on phones (hidden on `/meet` and for signed-in owners). Each link carries a `data-cta` name for analytics: `hero`, `steps`, `promises`, `closing`, `top-bar`, `mobile-bar`, `pricing`, `how-it-works`, `walkers`, `what-to-expect`, `about`.
- **Home page** reordered as a funnel: hero, street check, "the difference" (four proof points), testimonials slot, three steps, prices, walkers, weekly calculator, promises in writing, questions, closing band.
- **Every public page** has a benefit-led title and lead: Pricing ("Clear prices. Every fee in plain sight."), How it works, How we choose walkers, What to expect, Safety, Service area, About, FAQ. Each ends with the meet-and-greet action.
- **FAQ** rewritten and expanded from 12 to 17 answers. New: how you know the walk happened, whether a plan is required, hidden fees, what happens if no walker is free, what happens if your dog is hurt. The home page shows the eight most common objections.
- **Meet-and-greet form** cut from seven fields to six, and two of them are now quick: dog name and breed is one line, and the time is one tap from a list. The dog count is confirmed at the visit. The page now shows the three steps that follow and a link for owners who have already met us.
- **Confirmation and email** say what happens at the visit, that it costs nothing, and that the owner decides afterward.
- **Error messages** say what to type, for example "Enter a 10-digit phone number, like 937-555-0123" and "Tell us your dog's name".
- **Sign-up, verify and welcome** copy says what comes next and points owners who have not met us yet to the meet and greet.

## Placeholders you must fill

Outside production each slot shows as a dashed box labeled with its id. In production an empty slot shows nothing, so the site never displays a fake or empty proof block.

| Id | What | Where it shows | How to fill it |
| --- | --- | --- | --- |
| P-1 | Two or three real client testimonials, each with the name the client agreed to | Home page, "What Oakwood owners say" | Add to `TESTIMONIALS` in `apps/web/src/content/proof.ts`. Get each client's written permission first |
| P-2 | Your founder's note: who you are, your link to Oakwood, why you started this (3 or 4 sentences) | About page | Set `FOUNDER_NOTE` in `apps/web/src/content/proof.ts` |
| P-3 | Real photos: the team (About), the live tracker screen (How it works), a halfway and a drop-off photo (What to expect) | The gold-framed and tinted photo blocks | Replace the placeholder blocks with real, permissioned photos. No stock photos |
| P-4 | Insurance and walker screening line | Safety page | Only after Operator Guide OG-B-04 (insurance in force) and OG-B-13 (screening step chosen). The site's banned-claims check blocks "insured", "bonded" and "background check" until then; lift it in `apps/web/src/lib/legal.ts` only for what is true |
| P-5 | Phone, email, booking link and effective date | Rate Sheet & Terms (`[PHONE]`, `[EMAIL]`, `[BOOKING LINK]`, `[DATE]`) | Operator Guide OG-B-12 |

## Rules the copy keeps

- No invented testimonials, review counts, star ratings, stats, awards, years in business or credentials. The page tests fail on banned claims.
- Every price, fee, percentage and time window is read from config, so a change in admin changes the site.
- Insurance, bonding and background checks are not mentioned until the matching launch item is done.
