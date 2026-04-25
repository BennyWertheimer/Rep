# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Rep (this app)

MVP focus: **courts → create/join game → lobby → start → record winner** (Team A/B). No email login, no Elo yet. Sessions use **anonymous auth** (guest id per device).

### Environment

Copy `.env.example` to `.env` and set:

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`

### Supabase setup

1. Create tables for `courts`, `games`, and `game_players`.
2. In **Authentication → Providers**, enable **Anonymous** (required for guest sign-in).
3. Add RLS policies so users can:
   - create/join lobby rows in `game_players`
   - read their own completed game history
   - update `games.winner_side` for finished games

### Ship builds to other people (without Expo Go)

1. Install EAS CLI: `npm i -g eas-cli` and log in: `eas login`.
2. In the project root: `eas build:configure` (once).
3. Add secrets so the cloud build sees Supabase vars:

   ```bash
   eas secret:create --name EXPO_PUBLIC_SUPABASE_URL --value "https://....supabase.co"
   eas secret:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "eyJ..."
   ```

   (`app.config.js` already reads these from env for `extra`.)

4. Build installable binaries:

   ```bash
   eas build --profile preview --platform ios
   eas build --profile preview --platform android
   ```

5. **iOS**: invite testers via **TestFlight** (`eas submit --platform ios` after App Store Connect setup).  
   **Android**: share the **APK** link from the EAS build page, or use Play **internal testing**.

Expo Go + `npx expo start` is fine for you locally; **testers you are not with** should use a build from EAS (or a store listing).

---

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://expo.dev/router/introduction).

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://expo.dev/): Learn fundamentals, or go into advanced topics with the [guides](https://expo.dev/guides).
- [Learn Expo tutorial](https://expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you will create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
