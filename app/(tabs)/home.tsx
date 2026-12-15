import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Linking, RefreshControl, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Brand } from "@/components/Brand";
import { PrimaryButton } from "@/components/PrimaryButton";
import { EmptyState } from "@/components/EmptyState";
import { Icon } from "@/components/Icon";
import { colors, radius, spacing, typography } from "@/theme";
import { useAuthStore } from "@/store/useAuthStore";
import { useOrdersStore } from "@/store/useOrdersStore";
import { getSocket } from "@/services/socket";
import { notifyNewDeliveryOffer, requestOfferNotificationPermission } from "@/services/PushService";
import { startLocationTracking, stopLocationTracking, startIdleTracking, stopIdleTracking } from "@/services/LocationTracker";
import { ApiError } from "@/services/apiClient";
import { serviceJobService } from "@/services/ServiceJobService";
import { FoodOrder, ServiceJob } from "@/types";

const POLL_INTERVAL_MS = 6000;
const ACTIVE_STATUSES = ["DELIVERY_PARTNER_ASSIGNED", "GOING_TO_VENDOR", "ARRIVED_AT_VENDOR", "PICKED_UP", "ON_THE_WAY", "ARRIVED"];
const ACTIVE_SERVICE_STATUSES = ["PARTNER_ASSIGNED", "ARRIVING", "IN_PROGRESS", "PICKED_UP", "IN_TRANSIT"];
type UpcomingDelivery = {
  orderId: string;
  orderNumber?: string;
  pickupName?: string;
  pickupDistanceKm?: number;
  etaToStoreMinutes?: number | null;
  readyInMinutes?: number | null;
};

export default function HomeScreen() {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const { online, statusLoaded, onlineBusy, orders, loading, error, loadStatus, setOnline, refresh, transition } = useOrdersStore();
  const [accepting, setAccepting] = useState<string | null>(null);
  const [serviceJobs, setServiceJobs] = useState<ServiceJob[]>([]);
  const [serviceLoading, setServiceLoading] = useState(false);
  const [serviceError, setServiceError] = useState("");
  const [upcomingDeliveries, setUpcomingDeliveries] = useState<UpcomingDelivery[]>([]);

  const refreshServiceJobs = useCallback(async () => {
    setServiceLoading(true);
    try {
      setServiceJobs(await serviceJobService.list());
      setServiceError("");
    } catch (e) {
      setServiceError(e instanceof Error ? e.message : "Couldn't load service jobs");
    } finally {
      setServiceLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Polling stays on as a resilient fallback; the socket below (spec
  // section 19/26) is what makes a new offer appear without waiting for it.
  useEffect(() => {
    void refresh();
    void refreshServiceJobs();
    const interval = setInterval(() => void refresh(), POLL_INTERVAL_MS);
    const serviceInterval = setInterval(() => void refreshServiceJobs(), POLL_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      clearInterval(serviceInterval);
    };
  }, [refresh, refreshServiceJobs]);

  useEffect(() => {
    const socket = getSocket(token);
    if (!socket) return;

    const onOffer = (payload?: { id?: string; orderId?: string; orderNumber?: string }) => {
      void notifyNewDeliveryOffer(payload).catch((e) => console.log("[notification] Offer alert failed:", e));
      void refresh();
      void refreshServiceJobs();
    };
    const onOrderUpdate = () => {
      void refresh();
      void refreshServiceJobs();
    };
    const onUpcoming = (payload: UpcomingDelivery) => {
      if (payload?.orderId) {
        setUpcomingDeliveries((current) => [payload, ...current.filter((item) => item.orderId !== payload.orderId)].slice(0, 5));
      }
      void refresh();
    };
    const onServiceJobAvailable = () => {
      void refreshServiceJobs();
    };
    const onOfferClosed = (payload: { reason?: string; orderId?: string }) => {
      if (payload?.orderId) setUpcomingDeliveries((current) => current.filter((item) => item.orderId !== payload.orderId));
      void refresh();
      if (payload?.reason === "ASSIGNED") {
        // Someone else won a job we were shown — the app just quietly drops
        // it from the pool rather than surfacing an error (spec section 29).
      }
    };
    socket.on("delivery:offer", onOffer);
    socket.on("delivery:upcoming", onUpcoming);
    socket.on("service:job_available", onServiceJobAvailable);
    socket.on("delivery:offer_closed", onOfferClosed);
    socket.on("order:update", onOrderUpdate);

    return () => {
      socket.off("delivery:offer", onOffer);
      socket.off("delivery:upcoming", onUpcoming);
      socket.off("service:job_available", onServiceJobAvailable);
      socket.off("delivery:offer_closed", onOfferClosed);
      socket.off("order:update", onOrderUpdate);
    };
  }, [token, refresh, refreshServiceJobs]);

  useEffect(() => {
    const readyOrderIds = new Set(orders.filter((order) => order.status === "READY_FOR_PICKUP").map((order) => order.id));
    if (readyOrderIds.size) setUpcomingDeliveries((current) => current.filter((item) => !readyOrderIds.has(item.orderId)));
  }, [orders]);

  const activeTask = useMemo(
    () => orders.find((o) => o.deliveryPartner?.id === user?.id && ACTIVE_STATUSES.includes(o.status)),
    [orders, user],
  );
  const pool = useMemo(() => orders.filter((o) => !o.deliveryPartner && o.status === "READY_FOR_PICKUP"), [orders]);
  const activeServiceJob = useMemo(
    () => serviceJobs.find((job) => job.partnerId === user?.id && ACTIVE_SERVICE_STATUSES.includes(job.status)),
    [serviceJobs, user],
  );
  const servicePool = useMemo(() => serviceJobs.filter((job) => !job.partnerId && job.status === "READY_FOR_PICKUP"), [serviceJobs]);
  const activeTaskId = activeTask?.id ?? null;
  const activeServiceJobId = activeServiceJob?.id ?? null;

  const trackingActiveTaskId = useRef<string | null>(null);
  useEffect(() => {
    const activeId = activeTaskId ?? activeServiceJobId;
    if (activeId) {
      if (trackingActiveTaskId.current !== activeId) {
        trackingActiveTaskId.current = activeId;
        void startLocationTracking().then((result) => {
          if (!result.ok) Alert.alert("Location needed", result.reason ?? "Enable location to continue this job.");
        });
      }
    } else if (trackingActiveTaskId.current) {
      trackingActiveTaskId.current = null;
      stopLocationTracking();
      if (online) void startIdleTracking();
    }
    return () => {
      if (!activeId) stopLocationTracking();
    };
  }, [activeTaskId, activeServiceJobId, online]);

  useEffect(() => {
    if (online && !activeTask && !activeServiceJob) {
      void startIdleTracking().then((result) => {
        if (!result.ok) Alert.alert("Location needed", result.reason ?? "Enable location to receive nearby delivery offers.");
      });
    } else {
      stopIdleTracking();
    }
    return () => { stopIdleTracking(); };
  }, [online, activeTaskId, activeServiceJobId]);

  const toggleOnline = async () => {
    const goingOnline = !online;
    try {
      if (goingOnline) await requestOfferNotificationPermission();
      await setOnline(goingOnline);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not update your status.";
      const showSettings = goingOnline && !(e instanceof ApiError);
      Alert.alert(
        goingOnline ? "Couldn’t go online" : "Couldn’t go offline",
        message,
        showSettings
          ? [
              { text: "Not now", style: "cancel" },
              { text: "Open settings", onPress: () => void Linking.openSettings() },
            ]
          : [{ text: "OK" }],
      );
    }
  };

  const accept = async (order: FoodOrder) => {
    setAccepting(order.id);
    try {
      await transition(order.id, "DELIVERY_PARTNER_ASSIGNED");
      router.push({ pathname: "/task/[id]", params: { id: order.id } });
    } catch (e) {
      // Spec section 28: a clear, specific message — never a generic
      // "Unknown error" / 500 — when someone else already took this job.
      if (e instanceof ApiError && e.code === "ORDER_ALREADY_ASSIGNED") {
        Alert.alert("Already accepted", "This delivery has already been accepted by another delivery partner.");
      } else if (e instanceof ApiError && e.code === "OFFER_EXPIRED") {
        Alert.alert("Offer expired", "This delivery offer is no longer available.");
      } else if (e instanceof ApiError) {
        Alert.alert("Couldn't accept", e.message);
      }
      void refresh();
    } finally {
      setAccepting(null);
    }
  };

  const acceptService = async (job: ServiceJob) => {
    setAccepting(job.id);
    try {
      await serviceJobService.claim(job.id);
      await refreshServiceJobs();
      router.push(`/service-task/${job.id}` as never);
    } catch (e) {
      if (e instanceof ApiError && e.code === "JOB_ALREADY_ASSIGNED") {
        Alert.alert("Already accepted", "This job has already been accepted by another delivery partner.");
      } else if (e instanceof ApiError) {
        Alert.alert("Couldn't accept", e.message);
      }
      void refreshServiceJobs();
    } finally {
      setAccepting(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <Brand size={28} />
        <View style={styles.toggleRow}>
          <Text style={[typography.captionStrong, { color: online ? colors.success : colors.muted }]}>{online ? "Online" : "Offline"}</Text>
          <Switch
            value={online}
            onValueChange={() => void toggleOnline()}
            disabled={onlineBusy || !statusLoaded}
            trackColor={{ false: colors.border, true: colors.successMuted }}
            thumbColor={online ? colors.success : colors.surface}
          />
        </View>
      </View>

      {user?.partnerApprovalStatus === "PENDING" ? (
        <EmptyState icon="time" title="Pending approval" copy="Your account is waiting on admin approval. You'll be able to go online once approved." />
      ) : user?.partnerApprovalStatus === "REJECTED" ? (
        <EmptyState icon="alert" title="Application not approved" copy="Contact Goocart support for details." />
      ) : !online ? (
        <EmptyState icon="power" title="You're offline" copy="Go online to start receiving delivery jobs near you." />
      ) : activeTask ? (
        <View style={styles.content}>
          <Text style={typography.eyebrow}>CURRENT JOB</Text>
          <TaskCard order={activeTask} onPress={() => router.push({ pathname: "/task/[id]", params: { id: activeTask.id } })} />
        </View>
      ) : activeServiceJob ? (
        <View style={styles.content}>
          <Text style={typography.eyebrow}>CURRENT JOB</Text>
          <ServiceTaskCard job={activeServiceJob} onPress={() => router.push(`/service-task/${activeServiceJob.id}` as never)} />
        </View>
      ) : (
        <FlatList
          data={[...pool.map((order) => ({ kind: "food" as const, order })), ...servicePool.map((job) => ({ kind: "service" as const, job }))]}
          keyExtractor={(item) => (item.kind === "food" ? item.order.id : item.job.id)}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={loading || serviceLoading} onRefresh={() => { void refresh(); void refreshServiceJobs(); }} />}
          ListHeaderComponent={
            <View style={styles.listHeader}>
              {upcomingDeliveries.length ? (
                <View style={styles.upcomingSection}>
                  <Text style={typography.eyebrow}>PREPARING NEAR YOU</Text>
                  {upcomingDeliveries.map((item) => (
                    <View key={item.orderId} style={styles.upcomingCard}>
                      <View style={styles.cardRow}>
                        <Icon name="time" size={17} color={colors.primary} />
                        <Text style={styles.upcomingTitle} numberOfLines={1}>{item.pickupName || "Nearby restaurant"}</Text>
                      </View>
                      <Text style={styles.copy}>
                        {item.pickupDistanceKm != null ? `${item.pickupDistanceKm} km away` : "Nearby"}
                        {item.readyInMinutes != null ? ` · Ready in about ${item.readyInMinutes} min` : " · Waiting for preparation"}
                      </Text>
                      <Text style={styles.upcomingNote}>The delivery offer will appear here when the order is ready.</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {pool.length || servicePool.length ? <Text style={typography.eyebrow}>AVAILABLE JOBS</Text> : null}
            </View>
          }
          ListEmptyComponent={
            <EmptyState icon="bike" title="No jobs right now" copy="New pickup-ready orders will show up here automatically." />
          }
          renderItem={({ item }) => item.kind === "food" ? (
            <JobCard order={item.order} busy={accepting === item.order.id} onAccept={() => void accept(item.order)} />
          ) : (
            <ServiceJobCard job={item.job} busy={accepting === item.job.id} onAccept={() => void acceptService(item.job)} />
          )}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
        />
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {serviceError ? <Text style={styles.error}>{serviceError}</Text> : null}
    </SafeAreaView>
  );
}

function TaskCard({ order, onPress }: { order: FoodOrder; onPress: () => void }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardRow}>
        <Icon name="bag" size={20} color={colors.primary} />
        <Text style={typography.h3}>{order.restaurantName}</Text>
      </View>
      <Text style={styles.copy}>{order.restaurantArea}</Text>
      <Text style={styles.copy}>Order #{order.orderNumber} · ₹{order.bill.total}</Text>
      <PrimaryButton label="View job" onPress={onPress} />
    </View>
  );
}

function JobCard({ order, busy, onAccept }: { order: FoodOrder; busy: boolean; onAccept: () => void }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardRow}>
        <Icon name="bag" size={20} color={colors.primary} />
        <Text style={typography.h3}>{order.restaurantName}</Text>
      </View>
      <Text style={styles.copy}>{order.restaurantArea}</Text>
      <View style={styles.cardRow}>
        <Icon name="time" size={14} color={colors.muted} />
        <Text style={styles.copy}>Ready for pickup · ₹{order.bill.total}</Text>
      </View>
      <PrimaryButton label={busy ? "Accepting…" : "Accept job"} onPress={onAccept} disabled={busy} />
    </View>
  );
}

function ServiceTaskCard({ job, onPress }: { job: ServiceJob; onPress: () => void }) {
  const isRide = job.service === "Bike Taxi";
  return (
    <View style={styles.card}>
      <View style={styles.cardRow}>
        <Icon name={isRide ? "bike" : "bag"} size={20} color={colors.primary} />
        <Text style={typography.h3}>{job.service}</Text>
      </View>
      <Text style={styles.copy}>{job.reference} · {job.status.replaceAll("_", " ")}</Text>
      <Text style={styles.copy}>{isRide ? String(job.details.drop ?? "Drop location") : job.vendorName}</Text>
      <PrimaryButton label="View job" onPress={onPress} />
    </View>
  );
}

function ServiceJobCard({ job, busy, onAccept }: { job: ServiceJob; busy: boolean; onAccept: () => void }) {
  const isRide = job.service === "Bike Taxi";
  const subtitle = isRide
    ? `${String(job.details.pickup ?? "Pickup")} to ${String(job.details.drop ?? "Drop")}`
    : job.vendorName;
  return (
    <View style={styles.card}>
      <View style={styles.cardRow}>
        <Icon name={isRide ? "bike" : "bag"} size={20} color={colors.primary} />
        <Text style={typography.h3}>{job.service}</Text>
      </View>
      <Text style={styles.copy}>{subtitle}</Text>
      <View style={styles.cardRow}>
        <Icon name="time" size={14} color={colors.muted} />
        <Text style={styles.copy}>
          {job.pickupDistanceKm !== null ? `${job.pickupDistanceKm} km away · ` : ""}Ready for pickup · ₹{job.total}
        </Text>
      </View>
      <PrimaryButton label={busy ? "Accepting…" : "Accept job"} onPress={onAccept} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  content: { padding: spacing.xl, gap: spacing.sm, flexGrow: 1 },
  listHeader: { gap: spacing.md, marginBottom: spacing.md },
  upcomingSection: { gap: spacing.sm },
  upcomingCard: { backgroundColor: colors.primaryMuted, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.lg, gap: 5 },
  upcomingTitle: { ...typography.bodyStrong, flex: 1 },
  upcomingNote: { ...typography.caption, color: colors.muted },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.lg, gap: 6 },
  cardRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  copy: { ...typography.body, color: colors.muted },
  error: { ...typography.caption, color: colors.error, textAlign: "center", paddingBottom: spacing.md },
});
