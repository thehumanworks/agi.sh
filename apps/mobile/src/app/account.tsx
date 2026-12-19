import * as Notifications from "expo-notifications";
import { Color } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Landscape } from "@/components/landscape";
import { access } from "@/phone";
import { testPush } from "@/push";

type Action = "signIn" | "check" | "signOut" | "push";

export default function Account() {
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>("check");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    access
      .check()
      .then((address) => {
        if (active) setEmail(address);
      })
      .catch(() => {
        if (active) setNotice("Couldn’t check your account. Try again when you’re online.");
      })
      .finally(() => {
        if (active) setBusy(null);
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(action: Action) {
    if (busy) return;
    setBusy(action);
    setNotice("");
    try {
      if (action === "push") {
        const message = await testPush(Notifications, access.push);
        if (!message) setEmail(null);
        setNotice(message ?? "Your session ended. Sign in again.");
      } else if (action === "signOut") {
        const { unauthorized, revoked } = await access.signOut();
        setEmail(null);
        setNotice(
          unauthorized && revoked
            ? "Signed out. Access refused the next request (401)."
            : "Signed out on this iPhone. Couldn’t confirm sign-out with Access.",
        );
      } else {
        const address = await access[action]();
        setEmail(address);
        if (action === "check") {
          setNotice(address ? "Connection verified." : "Your session ended. Sign in again.");
        }
      }
    } catch {
      setNotice(
        action === "signOut"
          ? "Couldn’t remove the session from this iPhone. Try again."
          : action === "push"
            ? "Couldn’t schedule the test alert. Check your connection and try again."
            : "Couldn’t verify your account. Check your connection and try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.page}
      style={{ backgroundColor: Color.ios.systemBackground }}
    >
      <View style={styles.hero}>
        <Landscape />
      </View>
      <View style={styles.content}>
        <Text accessibilityRole="header" style={styles.heading}>
          {email ? "Your account" : "Sign in to agi.sh"}
        </Text>
        <Text selectable style={styles.body}>
          {email ?? "Use the one-time PIN sent to your email by Cloudflare Access."}
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={!!busy}
          onPress={() => run(email ? "check" : "signIn")}
          style={({ pressed }) => [styles.primary, pressed && { opacity: 0.7 }]}
        >
          {busy === "signIn" || busy === "check" ? (
            <ActivityIndicator
              accessibilityLabel="Checking account"
              color={Color.ios.systemBackground}
            />
          ) : (
            <Text style={styles.label}>{email ? "Check connection" : "Sign in"}</Text>
          )}
        </Pressable>
        {email && (
          <Pressable
            accessibilityRole="button"
            disabled={!!busy}
            onPress={() => run("push")}
            style={styles.alertButton}
          >
            <Text style={{ color: Color.ios.label, fontSize: 17, fontWeight: "600" }}>
              {busy === "push" ? "Preparing alert…" : "Send a test alert"}
            </Text>
          </Pressable>
        )}
        {!!notice && (
          <Text accessibilityRole="alert" style={styles.body}>
            {notice}
          </Text>
        )}
        {email && (
          <Pressable
            accessibilityRole="button"
            disabled={!!busy}
            onPress={() => run("signOut")}
            style={styles.secondary}
          >
            <Text style={{ color: Color.ios.systemRed, fontSize: 17 }}>
              {busy === "signOut" ? "Signing out…" : "Sign out"}
            </Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, padding: 24, paddingBottom: 48, gap: 30 },
  hero: { height: 218, overflow: "hidden", borderRadius: 32, borderCurve: "continuous" },
  content: { gap: 12, paddingHorizontal: 4 },
  heading: { color: Color.ios.label, fontWeight: "700", fontSize: 32, letterSpacing: -0.8 },
  body: { color: Color.ios.secondaryLabel, fontSize: 17, lineHeight: 24 },
  primary: {
    marginTop: 16,
    minHeight: 54,
    padding: 14,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 32,
    backgroundColor: Color.ios.label,
  },
  label: { color: Color.ios.systemBackground, fontSize: 17, fontWeight: "600" },
  alertButton: {
    minHeight: 54,
    padding: 14,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: Color.ios.secondarySystemBackground,
    borderRadius: 32,
  },
  secondary: { minHeight: 48, alignItems: "center", justifyContent: "center" },
});
