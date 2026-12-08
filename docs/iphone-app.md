# The walker app on your iPhone

The walker app is what keeps recording a walk with your phone locked in your pocket. The website can't do that: Safari stops location as soon as the screen locks. This guide takes you from no accounts to the app on your iPhone through TestFlight, Apple's free app for installing your own apps before they're in the App Store.

**Time:** about an hour of your time, plus waiting for Apple to approve your developer account (often same day, sometimes 1–2 days).
**Cost:** $99 a year for the Apple Developer Program. Expo (the build service) is free at this size.
**You need:** a computer (Mac or Windows) with Node.js 20 or newer, and your iPhone.

Everything in the code is already set up: the app's name and ID, the iPhone permission wording, background location, the icon, and the address of the live site. You don't edit any files.

---

## 1. Accounts (once)

1. **Apple Developer Program.** Go to developer.apple.com/programs/enroll and sign in with your Apple ID. Enroll as an **individual** for now, which is fastest. You can switch to the business once you have an LLC and a D-U-N-S number. Pay the $99 and wait for the "Welcome to the Apple Developer Program" email.
2. **Expo.** Go to expo.dev/signup and make a free account. Remember the username.

## 2. Get the code on your computer (once)

```bash
git clone https://github.com/spencerwhite40/oakwooddog.git
```

```bash
cd oakwooddog
```

```bash
corepack enable && pnpm install
```

```bash
cd apps/walker-app
```

## 3. Connect the app to your Expo account (once)

```bash
npx eas-cli@latest login
```

```bash
npx eas-cli@latest init
```

`init` asks to create a project called **oakwood-pet-care-walkers** under your account. Say yes. It writes a project id into `app.json`. Commit and push that change, or tell Claude, so it's kept.

## 4. Build and send it to TestFlight (each new version)

One command builds the app in Expo's cloud and uploads it to TestFlight when it's done:

```bash
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

The first time, it asks a few questions. The answers:

| It asks | Answer |
| --- | --- |
| Log in to your Apple account? | **Yes**, with the Apple ID you enrolled with (it sends a 6-digit code to your phone) |
| Generate a new Apple Distribution Certificate? | **Yes** |
| Generate a new Apple Provisioning Profile? | **Yes** |
| Set up Push Notifications for your project? | **Yes** |
| Create an App Store Connect app / What should the app be called? | **Yes**, keep "Oakwood Pet Care Walkers". If Apple says the name is taken, try "Oakwood Pet Care – Walkers". |

The build takes about 15–25 minutes. The upload to TestFlight then takes another 10–30 minutes while Apple processes it. You'll get an email when the build is ready to test.

Each later build is the same command. The build number goes up by itself.

**The app talks to `https://oakwood-test.onrender.com`.** Once you have a real domain, Claude changes one line in `apps/walker-app/eas.json` and you build again.

## 5. Install it on your iPhone

1. On a computer, open **appstoreconnect.apple.com**, then Apps, then Oakwood Pet Care Walkers, then the **TestFlight** tab.
2. Under **Internal Testing**, click the **+** and make a group (e.g. "Me"). Add yourself by your Apple ID email. Internal testers need no Apple review.
3. On your iPhone, install **TestFlight** from the App Store. Open the invite email on the phone, tap **View in TestFlight**, then **Install**.

## 6. First open: sign in and allow location

1. Open the app and sign in with the same email and password you use on the website. On the test site today, test sign-in checks only the email, so any password works.
2. On **Today**, if location isn't fully set up, you'll see **Set up location**. Tap it, read the screen, and tap **Continue**.
3. iPhone asks in two steps:
   - First: tap **Allow While Using App**. Leave **Precise: On**.
   - Then, right away or at your first walk, a second message: tap **Change to Always Allow**.
4. Allow notifications when asked. That's how you hear about new bookings and reminders.

If you tap the wrong thing, the screen shows **Open Settings**, which takes you straight to the right place.

## 7. iPhone settings to check (once)

In the iPhone **Settings** app, scroll down to **Oakwood Pet Care Walkers**:

- **Location: Always.**
- **Precise Location: On.** Without it, the owner's walk map is off by a block or more.
- **Background App Refresh: On.**
- **Notifications: Allow.**

And in **Settings, Privacy & Security, Location Services**: Location Services **on**.

During walks:

- **Low Power Mode off** if you can. It can slow down location updates.
- **Don't swipe the app closed** from the app switcher during a walk. Locking the phone or switching to another app is fine. Swiping it closed tells iPhone to stop recording until you open it again. If it happens, just open the app: it goes straight back to the walk and sends what it kept.

While a walk records, a blue location pill shows in the top-left corner of the screen. That's normal: it's iPhone telling you location is in use.

## 8. Test walk with the phone locked (do this before the first real client)

Use a test booking on yourself (or demo mode for a dry run of the screens).

1. On the website, book a walk for a test dog at your own address, or any Oakwood address you can stand at.
2. In the app, open the walk from **Today** and tap **Start this walk** to open the walk screen.
3. At the house, tap **Arrived** (or let it notice you arrived). Check that "Recording the walk" shows, then tap **Start walk**.
4. **Lock the phone and put it in your pocket.** Walk at least 10 minutes, around a block or two.
5. Unlock, tap **Halfway update**, send the photo and note, then lock it again and keep walking.
6. Come back, tap **Heading home** at the door, then **Drop-off**, and finish with the photo.
7. Check on the website, as the owner, that:
   - the route on the map follows the streets you walked, with no straight line cutting across blocks
   - the walk time and distance look right
   - the halfway and drop-off photos and notes are there
8. Do one more short walk with **Airplane Mode on** for part of it. The steps should say "waiting for signal" and then send by themselves when you switch Airplane Mode off.

If the route has a gap or a straight line, open the app's **More** tab, then **Location**. It tells you what's off.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| "This walk is not being recorded" banner | Tap **Open Settings** and set Location to **Always**, with Location Services on. Come back to the app: it starts recording again on its own. |
| "Precise Location is off" | Settings, the app, Location, turn on **Precise Location**. |
| The route has a straight line across blocks | The app was swiped closed or the phone lost GPS (e.g. indoors). Open the app; it fills in what it kept. |
| "Sign-in is not available yet" | The site's sign-in isn't switched on for production yet. That's part of the go-live steps. |
| Build fails asking for an Apple Team | Your developer account isn't approved yet. Wait for Apple's welcome email. |

## For later: the public App Store

TestFlight is enough for you to walk with. If you hire walkers, they can be added as TestFlight testers too (up to 100 internal testers with no review). A public App Store listing needs Apple review. The listing text, privacy answers and review notes are drafted in `docs/store/`.
