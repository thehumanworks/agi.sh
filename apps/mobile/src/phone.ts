import { fetch } from "expo/fetch";
import { AuthRequest } from "expo-auth-session";
import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { createAccess } from "./access";

const key = "sh.thehuman.agi.access";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const access = createAccess({
  read: () => SecureStore.getItemAsync(key, options),
  write: (value) => SecureStore.setItemAsync(key, value, options),
  remove: () => SecureStore.deleteItemAsync(key, options),
  fetch,
  now: Date.now,
  async authorize({ clientId, authorizationEndpoint, redirectUri, resource }) {
    const request = new AuthRequest({
      clientId,
      redirectUri,
      state: randomUUID(),
      usePKCE: true,
      extraParams: { resource },
    });
    const result = await request.promptAsync(
      { authorizationEndpoint },
      { preferEphemeralSession: true },
    );
    if (result.type === "cancel" || result.type === "dismiss") return null;
    if (result.type !== "success" || !request.codeVerifier) {
      throw new Error("Access login failed");
    }
    return { state: request.state, url: result.url, verifier: request.codeVerifier };
  },
});
