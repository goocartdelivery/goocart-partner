# Goocart Partner

Expo (React Native) app for delivery partners (drivers / riders) on the Goocart platform.

## Prerequisites

- Node.js 22+ recommended
- Expo CLI / EAS for device builds
- Running Goocart API (`goocart-server`)

## Setup

```bash
npm ci
cp .env.example .env
# Set EXPO_PUBLIC_API_URL for release builds (HTTPS)
npx expo start
```

## Configuration

| Variable | Purpose |
|----------|---------|
| `EXPO_PUBLIC_API_URL` | Backend origin (required for standalone APK/AAB) |

See `src/config/environment.ts` for resolution order. Use EAS (`eas.json`) for cloud builds.

## Related repos

- `goocart-server` — Express + MongoDB API
- `goocart-admin` — Next.js operations console
- `goocart-customer` — Customer Expo app
- `goocart-vendor` — Vendor Expo app
