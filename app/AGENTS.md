Project rules, status and resume steps are in `../AGENTS.md`, which takes precedence. Read it first.

This is an Android-only Expo/React Native application. Prioritize mobile-first patterns and performance.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

```bash
bunx expo install <package>  # ALWAYS use for Expo-managed packages, resolves SDK-compatible versions
bunx expo start              # start the dev server
bun run lint                 # oxlint. Never run `expo lint`, it installs ESLint
bun run format               # oxfmt
bun run typecheck            # TypeScript 7
bun test                     # tests
bunx expo-doctor             # diagnose dependency and config issues
```

Run lint, typecheck and tests before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building

Never build unless the owner explicitly asks. Build with `bun run build:apk`, which bumps the version and names the APK with it. Only one build exists: Android 14+ (`minSdkVersion` 34), `arm64-v8a`, built locally. Gradle needs `JAVA_HOME=/home/linuxbrew/.linuxbrew/opt/openjdk@17`.

## Rules

- The `android/` directory is generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `bunx expo run:android`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
