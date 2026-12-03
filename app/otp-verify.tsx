import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PrimaryButton } from "@/components/PrimaryButton";
import { useAuthStore } from "@/store/useAuthStore";
import { colors, radius, spacing, typography } from "@/theme";

const OTP_LENGTH = 6;

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const plus = phone.startsWith("+") ? "+" : "";
  const country = digits.length > 10 ? `${digits.slice(0, digits.length - 10)} ` : "";
  return `${plus}${country}••••• ${digits.slice(-4)}`.trim();
}

export default function OtpVerifyScreen() {
  const params = useLocalSearchParams<{ phone?: string }>();
  const phone = typeof params.phone === "string" ? params.phone : "";

  const verifyOtp = useAuthStore((s) => s.verifyOtp);
  const requestOtp = useAuthStore((s) => s.requestOtp);

  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(60);
  const refs = useRef<Array<TextInput | null>>([]);

  const code = digits.join("");
  const isComplete = code.length === OTP_LENGTH;

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((prev) => (prev <= 1 ? 0 : prev - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    const handle = setTimeout(() => refs.current[0]?.focus(), 150);
    return () => clearTimeout(handle);
  }, []);

  const focusIndex = (index: number) => {
    refs.current[Math.min(Math.max(index, 0), OTP_LENGTH - 1)]?.focus();
  };

  const handleDigit = (index: number, value: string) => {
    const numeric = value.replace(/\D/g, "");
    setError("");
    if (!numeric) {
      setDigits((d) => {
        const next = [...d];
        next[index] = "";
        return next;
      });
      return;
    }
    if (numeric.length > 1) {
      const chars = numeric.slice(0, OTP_LENGTH).split("");
      setDigits((d) => {
        const next = [...d];
        chars.forEach((c, i) => {
          if (index + i < OTP_LENGTH) next[index + i] = c;
        });
        return next;
      });
      focusIndex(Math.min(index + chars.length, OTP_LENGTH - 1));
      return;
    }
    setDigits((d) => {
      const next = [...d];
      next[index] = numeric;
      return next;
    });
    if (index < OTP_LENGTH - 1) focusIndex(index + 1);
  };

  const handleVerify = async () => {
    if (!isComplete || busy) return;
    setError("");
    setBusy(true);
    try {
      await verifyOtp(phone, code);
      router.replace("/(tabs)/home");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Incorrect code. Please try again.");
      setBusy(false);
      setDigits(Array(OTP_LENGTH).fill(""));
      focusIndex(0);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || busy) return;
    setError("");
    setBusy(true);
    try {
      await requestOtp(phone);
      setCooldown(60);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't resend the code.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.flex}>
        <View style={styles.topBar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={20} color={colors.text} />
          </Pressable>
        </View>

        <View style={styles.content}>
          <Text style={typography.h1}>Verify your phone number</Text>
          <Text style={styles.subtitle}>We’ve sent a verification code to</Text>
          <Text style={styles.phone}>{maskPhone(phone) || "your number"}</Text>

          <View style={styles.otpRow}>
            {digits.map((digit, index) => (
              <TextInput
                key={index}
                ref={(el) => {
                  refs.current[index] = el;
                }}
                style={[styles.otpBox, focusedIndex === index && styles.otpBoxFocused, digit !== "" && styles.otpBoxFilled]}
                value={digit}
                onChangeText={(v) => handleDigit(index, v)}
                onFocus={() => setFocusedIndex(index)}
                keyboardType="number-pad"
                maxLength={6}
                selectTextOnFocus
              />
            ))}
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <PrimaryButton label={busy ? "Verifying…" : "Verify & Continue"} onPress={() => void handleVerify()} disabled={!isComplete || busy} />

          <Pressable onPress={() => void handleResend()} disabled={cooldown > 0 || busy} hitSlop={8}>
            <Text style={[styles.resend, cooldown > 0 && styles.resendMuted]}>
              {cooldown > 0 ? `Resend OTP in 00:${String(cooldown).padStart(2, "0")}` : "Resend OTP"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  topBar: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  content: { flex: 1, paddingHorizontal: spacing.xl, paddingTop: spacing.xl, gap: spacing.md },
  subtitle: { ...typography.body, color: colors.muted },
  phone: { ...typography.bodyStrong, color: colors.text },
  otpRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  otpBox: {
    flex: 1,
    maxWidth: 56,
    height: 56,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    textAlign: "center",
    fontSize: 22,
    fontWeight: "700",
    color: colors.text,
  },
  otpBoxFilled: { borderColor: colors.primary },
  otpBoxFocused: { borderColor: colors.primary, borderWidth: 2 },
  error: { ...typography.caption, color: colors.error },
  resend: { ...typography.captionStrong, color: colors.primary, textAlign: "center" },
  resendMuted: { color: colors.muted },
});
