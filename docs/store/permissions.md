# Permissions (WP-4.11, P-16, P-17)

The strings the phone shows, and the reasons we give the stores. The strings in `apps/walker-app/app.json` must match the quoted lines here; `store:check` compares them.

## Location while using the app

> Oakwood Pet Care uses your location during a walk you accepted to mark when you arrive, map the walk for the dog's owner, and know when you are back.

## Location always (background)

> Oakwood Pet Care keeps recording the walk route while your phone is locked or in your pocket. It only records between arriving at the home and dropping the dog off.

## Precise location (iPhone, shown only if Precise Location was turned off)

> Oakwood Pet Care needs your precise location to draw the walk route accurately for the dog's owner.

## Camera

> Oakwood Pet Care uses the camera for the halfway and drop-off photos the owner sees.

## Notifications

No usage string on iOS. The system prompt appears once after sign-in (never in demo mode). Walk alerts are new walks near the walker, reminders before a walk and notes from the office; the walker can turn them off in Settings and still use the board.

## Background location justification

For Apple's review notes and Google Play's background location declaration:

Walkers put the phone in a pocket for the whole walk, often 30 to 60 minutes. The owner is shown the route the dog was walked, and the walk's distance and time are recorded for the owner and the office, so the app must keep recording while the screen is off. Recording starts only when the walker arrives at the client's home (by geofence, or by tapping Arrived) and stops when they drop the dog off. Outside an active walk the app does not read location in the background. On iPhone the blue location indicator shows the whole time it records; on Android a foreground service notification ("Walk in progress") does.

The app explains this on its own screen (P-16) before any system prompt, then asks for "while using" first and "always" right after. A walker who says no can still walk with the app open, or tap the buttons by hand.

Google Play declaration video: record a development build going from the P-16 explainer, through the prompt, to an active walk with the phone locked and the foreground notification showing.

## Permissions we do not ask for

Microphone (blocked on Android, `recordAudioAndroid: false` for the camera), contacts, photo library (photos come only from the camera, so an owner gets a photo taken on the walk), and external storage.
