import Constants from "expo-constants";

// Where the app finds the Goocart backend.
//
// Resolution order:
//   1. EXPO_PUBLIC_API_URL — baked in at build time. REQUIRED for a real APK,
//      because a standalone build has no Metro server to infer a host from.
//   2. In Expo Go / dev, derive the host from the Metro bundler URL the device
//      already connected to (your machine's LAN IP). "localhost" would resolve
//      to the phone itself, so it is never a useful default on a device.
//
// If neither works we surface `apiConfigError` and let the UI show a clear
// message. Throwing here would crash the app before it can render anything.

const PRODUCTION_API_URL = "https://api.yetrixtechnologies.com";
const DEV_BACKEND_PORT = 3001;

function resolveProductionUrl(explicit?: string): { url: string; error: string | null } {
  const candidate = (explicit || PRODUCTION_API_URL).replace(/\/$/, "");

  try {
    const parsed = new URL(candidate);
    // Prefer HTTPS in production. Allow explicit http:// (e.g. temporary EC2 IP)
    // when EXPO_PUBLIC_API_URL is set at build time — Android also needs
    // usesCleartextTraffic for that case.
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
    if (!explicit && parsed.protocol !== "https:") {
      throw new Error("default production URL must be HTTPS");
    }
  } catch {
    return {
      url: "",
      error:
        "Set EXPO_PUBLIC_API_URL to a valid http(s) backend URL and rebuild.",
    };
  }

  return { url: candidate, error: null };
}

function inferDevHost(): string | null {
  const constants = Constants as unknown as {
    expoConfig?: { hostUri?: string };
    manifest?: { debuggerHost?: string };
    manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } };
  };
  const hostUri =
    constants.expoConfig?.hostUri ??
    constants.manifest?.debuggerHost ??
    constants.manifest2?.extra?.expoGo?.debuggerHost ??
    null;
  if (typeof hostUri !== "string") return null;
  const host = hostUri.split(":")[0];
  if (!host) return null;
  return host;
}

function resolve(): { url: string; error: string | null } {
  const explicit = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (!__DEV__) return resolveProductionUrl(explicit);

  if (explicit) return { url: explicit.replace(/\/$/, ""), error: null };

  const host = inferDevHost();
  if (host) return { url: `http://${host}:${DEV_BACKEND_PORT}`, error: null };

  return {
    url: "",
    error:
      "Development backend not found. Set EXPO_PUBLIC_API_URL in partner/.env and restart Expo.",
  };
}

const resolved = resolve();

export const API_URL = resolved.url;
export const apiConfigError = resolved.error;
export const API_TIMEOUT_MS = 12000;
