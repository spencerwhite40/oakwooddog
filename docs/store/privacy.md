# Privacy answers (WP-4.11)

Draft answers for Apple's App Privacy section and Google Play's Data safety form, written from what the app and its API actually do. Check them again whenever the app starts collecting something new.

## What the app collects

| Data | Why | Linked to the walker | Tracking |
| --- | --- | --- | --- |
| Name, email, phone | Account and sign-in, contacting the walker about a walk | Yes | No |
| Precise location | Arrival at the home, the walk route shown to the owner, return to the home | Yes | No |
| Photos | Halfway and drop-off photos sent to the dog's owner, and incident photos | Yes | No |
| Other user content | Halfway notes, drop-off ratings and notes, incident reports | Yes | No |
| Device ID (push token) | Sending walk alerts to the walker's phone | Yes | No |
| Purchase history | None. Walkers do not pay in the app | | |
| Financial info | None in the app. Payouts are set up outside the app | | |
| Contacts, microphone, health, browsing | None | | |

No data is used for advertising, sold, or shared with data brokers. The app has no analytics or ad SDKs.

## Apple: App Privacy

- **Data used to track you:** none.
- **Data linked to you:** Contact info (name, email address, phone number); Location (precise location); User content (photos or videos, other user content); Identifiers (device ID).
- **Purposes:** App functionality for all of the above, and nothing else.
- **Data not linked to you:** none.

## Google Play: Data safety

- **Does the app collect or share user data?** Collects. Shares with the dog's owner only, which Google counts as part of the service the walker asked for, not sharing with third parties.
- **Is data encrypted in transit?** Yes, all API calls use HTTPS.
- **Can users ask for their data to be deleted?** Yes, by contacting support; an admin closes the account.
- **Location:** Precise location. Collected, required, app functionality. Collected in the background only during an active walk.
- **Personal info:** Name, email address, phone number. Collected, required, account management and app functionality.
- **Photos and videos:** Photos. Collected, required for a walk, app functionality.
- **App activity:** Other user-generated content (notes, ratings, incident reports). Collected, required, app functionality.
- **Device or other IDs:** Push token. Collected, optional (the walker can deny notifications), app functionality.

## When location is collected

Only between the walker arriving at the home and dropping the dog off. Before arrival the app checks distance to the home on the phone and sends nothing; after drop-off tracking stops. The route points are sent in batches every minute or every 30 points.

## Home access details

Lockbox codes and alarm codes are stored encrypted on the server and decrypted only for the walker who holds the walk, from claim until 24 hours after it ends. Each view is logged with the field names shown, never the values. The app does not keep them on the phone after the screen closes.

## Demo mode

Demo mode runs entirely on the phone with sample data. It sends nothing to the server and asks for no permissions beyond what the walker chooses to try.
