# Goocart Partner

Expo (React Native) app for delivery partners (drivers / riders) on the Goocart platform.

## Prerequisites

- Node.js 22+ recommended
- Expo CLI / EAS for device builds
- Network access to the Goocart production API (or a local API override)

## Setup

```bash
npm ci
cp .env.example .env
# EXPO_PUBLIC_API_URL defaults to the production API; change it for local API work.
npx expo start
```

## Configuration

| Variable | Purpose |
|----------|---------|
| `EXPO_PUBLIC_API_URL` | Backend origin; defaults to `https://api.goocartindia.com` |

See `src/config/environment.ts` for resolution order. Use EAS (`eas.json`) for cloud builds.

## Related repos

- `goocart-server` — Express + MongoDB API
- `goocart-admin` — Next.js operations console
- `goocart-customer` — Customer Expo app
- `goocart-vendor` — Vendor Expo app
