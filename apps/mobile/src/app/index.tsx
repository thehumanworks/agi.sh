import { LIMITS } from "@agi/protocol";
import { randomUUID } from "expo-crypto";
import { Color, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Landscape } from "@/components/landscape";
import {
  type Answer,
  answerLabel,
  answerSample,
  type Question,
  question,
  sampleInbox,
  samples,
} from "@/demo";
import { access } from "@/phone";

function Action({
  label,
  secondary,
  disabled,
  onPress,
}: {
  label: string;
  secondary?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        secondary && styles.secondary,
        (pressed || disabled) && { opacity: 0.55 },
      ]}
    >
      <Text style={[styles.label, secondary && { color: Color.ios.label }]}>{label}</Text>
    </Pressable>
  );
}

function Card({
  ask,
  send,
  busy,
}: {
  ask: Question;
  send: (answer: Answer) => void;
  busy: boolean;
}) {
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const { form } = ask;
  const decision = (value: "approved" | "denied") =>
    send({ decision: value, ...(text.trim() ? { comment: text.trim() } : {}) });
  return (
    <View style={styles.card}>
      <Text style={styles.meta}>
        {ask.from ?? "Agent"} · #{ask.channel}
      </Text>
      <Text style={styles.title}>{ask.title}</Text>
      {ask.body && <Text style={styles.body}>{ask.body}</Text>}
      {ask.status !== "open" ? (
        <Text selectable style={styles.result}>
          {answerLabel(ask)}
        </Text>
      ) : (
        <>
          {form.kind === "choice" &&
            form.options.map((option) => {
              const picked = selected.includes(option.id);
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole={form.multiple ? "checkbox" : "radio"}
                  accessibilityState={{ checked: picked }}
                  disabled={busy}
                  onPress={() =>
                    setSelected(
                      form.multiple
                        ? picked
                          ? selected.filter((id) => id !== option.id)
                          : [...selected, option.id]
                        : [option.id],
                    )
                  }
                  style={[styles.option, picked && { borderColor: Color.ios.systemTeal }]}
                >
                  <Text style={styles.optionText}>
                    {picked ? "✓  " : "○  "}
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          {(form.kind === "text" || (form.kind === "approve" && form.allow_comment)) && (
            <TextInput
              style={styles.input}
              value={text}
              editable={!busy}
              onChangeText={setText}
              maxLength={
                form.kind === "text"
                  ? (form.max_length ?? LIMITS.textAnswerMaxLength)
                  : LIMITS.textAnswerMaxLength
              }
              multiline={form.kind === "text" && form.multiline === true}
              placeholder={
                form.kind === "text" ? (form.placeholder ?? "Your answer") : "Add a note (optional)"
              }
              placeholderTextColor={Color.ios.secondaryLabel}
            />
          )}
          <View style={styles.row}>
            {form.kind === "approve" ? (
              <>
                <Action
                  secondary
                  label={form.deny_label ?? "Deny"}
                  disabled={busy}
                  onPress={() => decision("denied")}
                />
                <Action
                  label={form.approve_label ?? "Approve"}
                  disabled={busy}
                  onPress={() => decision("approved")}
                />
              </>
            ) : (
              <Action
                label="Send answer"
                disabled={busy || (form.kind === "choice" ? !selected.length : !text.trim())}
                onPress={() => send(form.kind === "choice" ? { selected } : { text: text.trim() })}
              />
            )}
          </View>
        </>
      )}
    </View>
  );
}

export default function Inbox() {
  const [local, setLocal] = useState(sampleInbox);
  const [live, setLive] = useState<Question[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const writing = useRef(false);
  const refresh = useCallback(async (manual = false) => {
    if (writing.current) return;
    const run = ++generation.current;
    if (manual) setRefreshing(true);
    try {
      const response = await access.asks();
      if (run !== generation.current) return;
      if (!response) {
        setLive(null);
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (run === generation.current) {
        setLive(data.messages.map(question));
        setError("");
      }
    } catch {
      if (run === generation.current) setError("Couldn’t refresh. Pull down to try again.");
    } finally {
      if (manual) setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const timer = setInterval(() => {
        if (AppState.currentState === "active") void refresh();
      }, 5000);
      return () => {
        clearInterval(timer);
        generation.current++;
      };
    }, [refresh]),
  );
  const items = live ?? local;
  async function write(ask?: Question, answer?: Answer) {
    if (writing.current) return;
    writing.current = true;
    generation.current++;
    setBusy(true);
    setError("");
    try {
      if (!live) {
        if (ask && answer) {
          const updated = answerSample(ask, answer);
          setLocal((old) => old.map((item) => (item.id === ask.id ? updated : item)));
        } else setLocal(sampleInbox());
        return;
      }
      const response = await access.asks(
        ask?.id,
        answer ?? samples[live.length % samples.length],
        randomUUID(),
      );
      if (!response) {
        setLive(null);
        setError("Sign in again under Account to see your connected inbox.");
        return;
      }
      if (response.status === 409) {
        setError("This question is already closed. Pull down to refresh.");
        return;
      }
      if (!response.ok) throw new Error();
      const updated = question(await response.json());
      setLive((old) =>
        old
          ? ask
            ? old.map((item) => (item.id === ask.id ? updated : item))
            : [updated, ...old].slice(0, 20)
          : null,
      );
    } catch {
      setError("Couldn’t confirm the change. Pull down to check before trying again.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return (
    <ScrollView
      style={styles.page}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.stack}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh(true)} />}
    >
      <View style={styles.hero}>
        <Landscape />
        <View style={styles.heading}>
          <Text style={styles.mode}>{live ? "CONNECTED" : "ON-DEVICE DEMO"}</Text>
          <Text accessibilityRole="header" style={styles.inbox}>
            Inbox
          </Text>
        </View>
      </View>
      <Text style={styles.foot}>
        {live
          ? "Connected to agi.thehuman.sh. Pull to refresh."
          : "Sample answers stay here. Sign in under Account for live questions."}
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: Color.ios.systemRed }}>
          {error}
        </Text>
      )}
      {live?.length === 0 && (
        <Text style={styles.body}>
          No questions yet. Send a sample or ask your agent to post one.
        </Text>
      )}
      {items.map((ask) => (
        <Card
          key={`${live ? "live" : "sample"}:${ask.id}:${ask.status}`}
          ask={ask}
          busy={busy}
          send={(answer) => write(ask, answer)}
        />
      ))}
      <View style={styles.row}>
        <Action
          secondary
          label={live ? "Send a sample question" : "Reset demo"}
          onPress={() => write()}
          disabled={busy}
        />
      </View>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  page: { backgroundColor: Color.ios.systemGroupedBackground },
  stack: { padding: 18, gap: 14, paddingBottom: 60 },
  hero: { height: 154, overflow: "hidden", borderRadius: 30, borderCurve: "continuous" },
  heading: { position: "absolute", left: 22, bottom: 17 },
  inbox: { color: "#fff", fontWeight: "700", fontSize: 38, letterSpacing: -1.4 },
  mode: { color: "#fff", fontSize: 12, fontWeight: "700", letterSpacing: 1 },
  card: {
    padding: 20,
    borderRadius: 26,
    borderCurve: "continuous",
    backgroundColor: Color.ios.secondarySystemGroupedBackground,
    gap: 12,
  },
  meta: { fontSize: 14, fontWeight: "600", color: Color.ios.secondaryLabel },
  title: { fontSize: 24, fontWeight: "600", letterSpacing: -0.65, color: Color.ios.label },
  body: { fontSize: 17, color: Color.ios.secondaryLabel },
  foot: { fontSize: 15, paddingHorizontal: 5, color: Color.ios.secondaryLabel },
  input: {
    fontSize: 17,
    color: Color.ios.label,
    borderWidth: 1,
    borderColor: Color.ios.separator,
    padding: 14,
    borderRadius: 16,
    minHeight: 48,
  },
  row: { flexDirection: "row", gap: 10 },
  button: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 11,
    paddingVertical: 12,
    borderRadius: 25,
    backgroundColor: Color.ios.label,
    justifyContent: "center",
    alignItems: "center",
  },
  secondary: { backgroundColor: Color.ios.tertiarySystemFill },
  label: {
    fontSize: 17,
    color: Color.ios.systemBackground,
    fontWeight: "600",
    textAlign: "center",
  },
  result: { fontWeight: "600", color: Color.ios.systemGreen, fontSize: 17 },
  option: { borderWidth: 1, borderColor: Color.ios.separator, padding: 13, borderRadius: 14 },
  optionText: { fontSize: 17, color: Color.ios.label },
});
