import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { apiPost } from "@/services/apiClient";

const LAST_TOKEN_KEY = "goocart.partner.push.token.v1";
const APP_TYPE = "partner";
const announcedOfferIds = new Set<string>();

/** Request browser notification access from the user's explicit Online tap. */
export async function requestOfferNotificationPermission(): Promise<void> {
  try {
    if (Platform.OS === "web") {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        await Notification.requestPermission();
      }
      return;
    }
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") await Notifications.requestPermissionsAsync();
  } catch (e) {
    console.log("[notification] Permission request failed:", e instanceof Error ? e.message : e);
  }
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/**
 * Registers this device for push notifications (spec section 40: "New
 * Delivery Available", "Delivery cancelled", "Delivery reassigned").
 *
 * KNOWN LIMITATION: needs an EAS project id (`expo.extra.eas.projectId`),
 * which this repo does not have configured — run `eas init` to enable it.
 * Until then this silently no-ops; the realtime socket still delivers
 * offers live while the app is open.
 */
export async function registerForPushNotifications(): Promise<void> {
  try {
    if (!Device.isDevice) return;

    const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId;
    if (!projectId) {
      console.log("[push] Skipping registration — no EAS projectId configured. Run `eas init` to enable push notifications.");
      return;
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let status = existing;
    if (status !== "granted") {
      const result = await Notifications.requestPermissionsAsync();
      status = result.status;
    }
    if (status !== "granted") return;

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("delivery-offer", {
        name: "Delivery Offers",
        importance: Notifications.AndroidImportance.HIGH,
        sound: "default",
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#00C853",
      });
      await Notifications.setNotificationChannelAsync("default", {
        name: "General",
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: "default",
      });
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await apiPost("/api/v1/notifications/register-device", { token, platform: Platform.OS, appType: APP_TYPE });
    await AsyncStorage.setItem(LAST_TOKEN_KEY, token);
  } catch (e) {
    console.log("[push] Registration failed (non-fatal):", e instanceof Error ? e.message : e);
  }
}

/** Called on logout so a signed-out device stops receiving this account's pushes. */
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(LAST_TOKEN_KEY);
    if (token) await apiPost("/api/v1/notifications/unregister-device", { token });
    await AsyncStorage.removeItem(LAST_TOKEN_KEY);
  } catch (e) {
    console.log("[push] Unregister failed (non-fatal):", e instanceof Error ? e.message : e);
  }
}

/** Shows a native, system-sound alert when a new offer arrives over the live socket. */
export async function notifyNewDeliveryOffer(payload?: {
  id?: string;
  orderId?: string;
  orderNumber?: string;
}): Promise<void> {
  const orderId = payload?.orderId ?? payload?.id;
  if (orderId && announcedOfferIds.has(orderId)) return;
  if (orderId) {
    announcedOfferIds.add(orderId);
    if (announcedOfferIds.size > 100) {
      const oldest = announcedOfferIds.values().next().value;
      if (oldest) announcedOfferIds.delete(oldest);
    }
  }

  if (Platform.OS === "web") {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const number = payload?.orderNumber;
      new Notification("New delivery available", {
        body: number ? `Order ${number} is ready for pickup.` : "A new order is ready for pickup.",
        tag: orderId ?? "delivery-offer",
      });
    }
    return;
  }

  const permission = await Notifications.getPermissionsAsync();
  if (permission.status !== "granted") return;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "New delivery available",
      body: payload?.orderNumber
        ? `Order ${payload.orderNumber} is ready for pickup.`
        : "A new order is ready for pickup.",
      sound: "default",
      data: { type: "DELIVERY_OFFER", ...(orderId ? { orderId } : {}) },
      ...(Platform.OS === "android" ? { channelId: "delivery-offer", priority: Notifications.AndroidNotificationPriority.MAX } : {}),
    },
    trigger: null,
  });
}

type NotificationData = { type?: string; orderId?: string; jobId?: string };

function routeForNotification(data: NotificationData): void {
  if (data.type === "DELIVERY_OFFER" || data.type === "UPCOMING_DELIVERY" || data.type === "SERVICE_JOB_AVAILABLE") {
    router.push("/(tabs)/home");
    return;
  }
  if (data.orderId) {
    router.push({ pathname: "/task/[id]", params: { id: data.orderId } });
  }
}

/**
 * Wires up tap handling for background/killed-app notifications (the
 * foreground display itself is handled by setNotificationHandler above).
 * Call once from the root layout.
 */
export function initNotificationDeepLinking(): () => void {
  // expo-notifications' response APIs are native-only; calling them on web
  // throws synchronously and crashes the whole app root.
  if (Platform.OS === "web") return () => {};

  void Notifications.getLastNotificationResponseAsync().then((response) => {
    if (response) routeForNotification((response.notification.request.content.data ?? {}) as NotificationData);
  });

  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    routeForNotification((response.notification.request.content.data ?? {}) as NotificationData);
  });

  return () => subscription.remove();
}
