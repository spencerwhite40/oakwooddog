# Incident runbook

This is the working procedure for problems during a walk. The admin console shows the same steps as a checklist on each incident. Have an attorney and your insurer review it before launch; until then treat it as a draft.

## How a report reaches you

1. A walker taps **Report a problem** on an active walk and picks a type, a severity (emergency, urgent or info), a note and any photos. If the phone is offline the report waits on the phone and is sent when it reconnects; a resent report is never filed twice.
2. The report is saved and, for urgent and emergency reports, a text goes at once to every active admin with a phone number on their profile (or to `ADMIN_ONCALL_PHONE` if no admin has one). An email goes to `ADMIN_ALERT_EMAIL` for every report.
3. It appears at the top of **Incidents** and in the dashboard alert strip with a countdown.
4. If nobody presses **Acknowledge** within 5 minutes, the escalation job (`/api/cron/incidents`, every minute) texts `ADMIN_ONCALL_PHONE`. The incident timeline records the escalation. Info reports never escalate.

Acknowledging stops the escalation. It does not close the incident.

## Working an incident

- Open it from the alert. The page shows the walk, the walker, the owner, the household's emergency contact, the emergency vet permission and spending limit, and each dog's vet and microchip.
- Use **Call owner** and **Call walker** from the page so the call is written to the timeline. **Message owner** and **Message walker** send an in-app notice; call for anything urgent.
- Tick the checklist as you go and add notes. Everything is kept in the timeline.
- Link the support ticket if the owner has written in.
- When it is over, **Resolve incident** with an outcome and a note. You can add a follow-up task for tomorrow and tell the owner and walker it is closed. A resolved incident is kept permanently and cannot be changed.

## Steps by situation

**Someone is in danger.** The walker calls 911 first and reports after. You acknowledge, reach the walker, and record what happened.

**The dog is hurt or suddenly ill.** The walker stops, keeps the dog calm and safe, and reports; if you have not called the owner within 2 minutes, the walker calls them. You call the owner. Only if the owner cannot be reached, use the emergency vet and the spending limit from the intake. Settle who takes the dog to the vet (this depends on the transport decision still open with your attorney and insurer).

**The dog is loose or lost.** The walker stays where the dog was last seen, reports straight away and keeps searching close by. You tell the owner within 5 minutes, share the microchip details, help search, post to local lost-dog groups only with the owner's permission, and record how it ended.

**A bite, to a person or another dog.** The walker separates the animals safely, gets medical help if anyone needs it, photographs the scene and reports. You contact the owner, collect the other party's details, notify the insurer and flag the dog.

**The walker is hurt, sick or in a vehicle accident.** The walker gets safe, calls 911 if needed and reports. Filing this type re-opens the walker's other walks in the next 24 hours with no penalty, tells those owners, and adds a task for each to find another walker. The reported walk carries no strike and no deduction. You reach the walker, arrange cover, and record it.

**The walker cannot get into the home.** The walker tries the revealed access details once, then reports. You call the owner. If it is sorted, the walk goes ahead. If not, you decide the fee under the access rules and cancel or reschedule; there is no strike either way.

**The dog is not there, or it is the wrong dog.** The walker takes no dog that does not match the profile and reports. You reach the owner and sort it out before any walk starts.

**Property damaged or something missing.** The walker photographs it, reports and moves nothing. You contact the owner, notify the insurer, and keep the access log and the route.

**A threat, or an unsafe person or place.** The walker leaves, calls 911 if needed and reports. You reach the walker and flag the address.

**Signs of neglect or abuse.** The walker reports with photos and does not confront anyone. You review it, get legal advice before acting, and keep the records.

**An access code leaked or a phone was lost.** The walker reports. You change the owner's access details, review who revealed them and when, and tell the owner.

**The owner has an emergency, or anything else.** Reach whoever is affected, record what you did, and resolve with a clear note.

## Weather holds

Declare a hold in **Weather holds** for a time range, for the whole area or for listed ZIP codes, with a reason (use the National Weather Service alerts for the Dayton area as the guide). Preview first: it lists the walks it will cancel and the exact notices. Declaring it cancels every open or claimed walk that starts in the range with no fee, no walker penalty and no strike, credits each owner the full price, and tells owners and walkers. Walks booked into an active hold later are caught by `/api/cron/weather` (every 5 minutes). Owners have 24 hours to keep the credit, take a refund to the card, or move the walk to a new time paid from the credit; otherwise the credit stays. Lift a hold early with a reason if the weather clears; walks already cancelled stay cancelled.

## Setup checks

- `ADMIN_ONCALL_PHONE` is set (the dashboard shows a warning when it is not).
- Each admin has a phone number on their profile to get new incident texts.
- `ADMIN_ALERT_EMAIL` is set.
- Practice once on staging: file a test incident from a walker account, watch the text and email arrive, acknowledge it, then resolve it.
