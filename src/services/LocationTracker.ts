import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { apiPost } from "@/services/apiClient";

const LOCATION_TASK = "goocart-partner-location-updates";
const ACTIVE_UPDATE_INTERVAL_MS = 7000;
const IDLE_UPDATE_INTERVAL_MS = 30_000;
const MIN_DISTANCE_METERS = 15;
const MAX_ONLINE_FIX_AGE_MS = 20_000;
const MAX_ONLINE_ACCURACY_METERS = 100;

type TrackingMode = "active" | "idle" | null;
let foregroundSubscription: Location.LocationSubscription | null = null;
let backgroundTaskStarted = false;
let trackingMode: TrackingMode = null;

async function sendLocation(position: Location.LocationObject): Promise<void> {
  await apiPost<{ tracked: boolean }>("/api/v1/partner/location", {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    heading: position.coords.heading,
    speed: position.coords.speed,
    capturedAt: position.timestamp,
  });
}

// Expo may relaunch the app to run this task while its UI is backgrounded.
// Define it at module scope so the native task can always resolve the handler.
if (!TaskManager.isTaskDefined(LOCATION_TASK)) {
  TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
    if (error || !data || typeof data !== "object") return;
    const locations = (data as { locations?: Location.LocationObject[] }).locations;
    const latest = locations?.at(-1);
    if (latest) await sendLocation(latest).catch(() => undefined);
  });
}

async function ensureForegroundPermission(): Promise<string | null> {
  if (!(await Location.hasServicesEnabledAsync())) {
    return "Turn on your phone’s Location/GPS setting, then try again.";
  }
  const current = await Location.getForegroundPermissionsAsync();
  const permission = current.granted ? current : await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) {
    return "Location permission is needed. Allow location access in your phone settings, then try again.";
  }
  return null;
}

/** Obtain and save a fresh GPS fix before the app asks the server to go online. */
export async function captureAndSendOnlineLocation(): Promise<void> {
  const permissionError = await ensureForegroundPermission();
  if (permissionError) throw new Error(permissionError);
  const background = await Location.getBackgroundPermissionsAsync();
  const backgroundPermission = background.granted ? background : await Location.requestBackgroundPermissionsAsync();
  if (!backgroundPermission.granted) {
    throw new Error("Allow background location so Goocart can keep your position current while your screen is locked. Enable it in phone settings, then retry.");
  }

  const current = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
    mayShowUserSettingsDialog: true,
  });
  const ageMs = Date.now() - current.timestamp;
  if (ageMs < -5000 || ageMs > MAX_ONLINE_FIX_AGE_MS) {
    throw new Error("GPS did not return a fresh location. Move to an open area and retry.");
  }
  if (current.coords.accuracy == null || current.coords.accuracy > MAX_ONLINE_ACCURACY_METERS) {
    throw new Error("GPS accuracy is too low. Move to an open area and retry when your location is more accurate.");
  }

  // Going online is not attempted unless this server update succeeds first.
  await sendLocation(current);
}

async function startUpdates(mode: Exclude<TrackingMode, null>): Promise<{ ok: boolean; reason?: string }> {
  if (trackingMode === "active" || trackingMode === mode) return { ok: true };
  const permissionError = await ensureForegroundPermission();
  if (permissionError) return { ok: false, reason: permissionError };

  const backgroundPermission = await Location.getBackgroundPermissionsAsync();
  if (backgroundPermission.granted) {
    if (foregroundSubscription) {
      foregroundSubscription.remove();
      foregroundSubscription = null;
    }
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    }
    backgroundTaskStarted = false;
    const interval = mode === "active" ? ACTIVE_UPDATE_INTERVAL_MS : IDLE_UPDATE_INTERVAL_MS;
    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: mode === "active" ? Location.Accuracy.High : Location.Accuracy.Balanced,
      timeInterval: interval,
      distanceInterval: MIN_DISTANCE_METERS,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      activityType: Location.ActivityType.AutomotiveNavigation,
      foregroundService: {
        notificationTitle: "Goocart location is active",
        notificationBody: mode === "active" ? "Sharing your location for an active job." : "Sharing your location while you are online.",
        notificationColor: "#FF6B35",
        killServiceOnDestroy: false,
      },
    });
    backgroundTaskStarted = true;
    trackingMode = mode;
    return { ok: true };
  }

  // Foreground tracking still works if the partner later revokes background access.
  const interval = mode === "active" ? ACTIVE_UPDATE_INTERVAL_MS : IDLE_UPDATE_INTERVAL_MS;
  foregroundSubscription = await Location.watchPositionAsync(
    { accuracy: mode === "active" ? Location.Accuracy.High : Location.Accuracy.Balanced, timeInterval: interval, distanceInterval: MIN_DISTANCE_METERS },
    (position) => { void sendLocation(position).catch(() => undefined); },
  );
  trackingMode = mode;
  return { ok: true };
}

/** High-frequency tracking while a food, bike taxi, or parcel job is active. */
export async function startLocationTracking(): Promise<{ ok: boolean; reason?: string }> {
  return startUpdates("active");
}

/** Lower-frequency tracking while online and waiting for a job. */
export async function startIdleTracking(): Promise<{ ok: boolean; reason?: string }> {
  return startUpdates("idle");
}

function resetForegroundTracking(): void {
  try { foregroundSubscription?.remove(); } catch { /* Ignore stale native subscriptions. */ }
  foregroundSubscription = null;
  trackingMode = null;
}

async function stopBackgroundTracking(): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch { /* The OS can clear registered tasks when the app is reinstalled. */ }
  backgroundTaskStarted = false;
}

export function stopLocationTracking(): void {
  resetForegroundTracking();
  void stopBackgroundTracking();
}

export function stopIdleTracking(): void {
  if (trackingMode !== "idle") return;
  resetForegroundTracking();
  void stopBackgroundTracking();
}

export function isTrackingLocation(): boolean {
  return trackingMode !== null || backgroundTaskStarted;
}
