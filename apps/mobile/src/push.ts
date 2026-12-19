import type * as Notifications from "expo-notifications";

type Phone = Pick<typeof Notifications, "requestPermissionsAsync" | "getDevicePushTokenAsync">;

export async function testPush(phone: Phone, push: (token?: string) => Promise<Response | null>) {
  const ready = await push();
  if (!ready) return null;
  if (ready.status === 503) return "Test alerts aren’t configured on the server yet.";
  if (ready.status !== 204) throw new Error("Push service unavailable");
  const permission = await phone.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false },
  });
  if (!permission.granted || !permission.ios?.allowsDisplayOnLockScreen) {
    return "Allow notifications on the Lock Screen for agi.sh in Settings, then try again.";
  }
  const token = await phone.getDevicePushTokenAsync();
  if (token.type !== "ios" || !token.data) throw new Error("Expected an iPhone push token");
  const result = await push(token.data);
  if (!result) return null;
  if (result.status !== 202) throw new Error("Could not schedule a test alert");
  const { delayMs } = await result.json();
  return `Close agi.sh and lock this iPhone now. The server will try to send one alert in ${delayMs / 1000} seconds.`;
}
