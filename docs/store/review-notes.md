# App review notes (WP-4.11, WP-4.14)

Draft for the "Notes" box in App Store Connect and the "App access" section in Google Play Console. Put the reviewer account's email and password into the store forms only; never into this repository.

## Notes for the reviewer

Oakwood Pet Care Walkers is a work app for dog walkers who have been approved by Oakwood Pet Care, a local dog walking company. Dog owners book and pay on our website; nobody pays in this app, and walkers are paid outside the app.

There are two ways to see everything the app does.

**1. Demo mode, no account needed.** On the sign-in screen, tap "Look around in demo mode", then "Start the demo". The app runs on sample walks stored on the phone. Nothing is sent to our servers and no real money moves. A banner on every screen says the data is sample data.

- Today: the next walk and this week's pay.
- Board: open walks. Tap one and tap Claim; it moves to My shifts.
- My shifts: tap the claimed walk for Maple, then "Start this walk".
- Active walk: tap "Simulate arrival" (this demo button replaces walking to the house), pick a route, tap Start walk. After one minute the halfway update opens (on a real walk it opens halfway through); the sample photo stands in for the camera, add a note and send it. Tap Heading home, then Drop-off, rate the dog and finish.
- No one is home: on an arrived walk, tap "No one is home" to see the 15 minute wait. In demo mode the wait is real time.
- Earnings and pay detail, Report a problem and the permission explainers are all reachable from the tabs and More.

**2. Reviewer account.** We created a walker account for review on a demo household. Its sign-in details are in the fields above. It shows real screens against our server, but:

- Its walks are marked as demo walks on the server. They never create payouts and never send a message to a real person.
- Its active walk has the same "Simulate arrival" button, so you do not need to travel to the client's home to start a walk. Real walker accounts do not see this button; the server refuses it for them.

## Location

Background location is used only during an active walk, from arrival at the home to drop-off, to record the route the owner sees. The full explanation is in our permission screen before the system prompt, and in `permissions.md` in our store notes. You can deny it and still try the whole flow with "Simulate arrival" and the buttons.

## Camera

Used for the halfway and drop-off photos. In demo mode a sample photo stands in, so the camera prompt is optional.

## Notifications

Asked once after sign-in with the reviewer account; never in demo mode.

## Contact

Add the review contact's name, phone and email in the store form at submission time.

## Before submitting

- Create the reviewer account as a walker, approve it, and set `walker_profiles.demo = true` for it and `profiles.demo = true` for the household it walks for (an admin task; the app cannot set either).
- Seed that household with two or three future walks claimed by the reviewer account, and one open walk.
- Check that "Simulate arrival" shows for the reviewer account and is refused for a real walker.
