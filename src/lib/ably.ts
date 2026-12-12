import Ably from "ably";
import { notifyUnauthorized } from "./events";

// One Ably connection shared for the app lifetime. Tokens come from
// /api/ably-token, which requires the passcode session cookie and assigns the
// clientId server-side.
let ablyClient: Ably.Realtime | null = null;

export function getAblyClient(): Ably.Realtime {
  if (ablyClient) return ablyClient;
  ablyClient = new Ably.Realtime({
    authCallback: (_params, callback) => {
      fetch("/api/ably-token", { credentials: "same-origin", cache: "no-store" })
        .then(async (res) => {
          if (res.status === 401) {
            notifyUnauthorized();
            throw new Error("Passcode required");
          }
          if (!res.ok) throw new Error("Realtime token request failed (" + res.status + ")");
          return res.json();
        })
        .then(
          (tokenRequest) => callback(null, tokenRequest),
          (err: unknown) => callback(err instanceof Error ? err.message : String(err), null)
        );
    },
    disconnectedRetryTimeout: 10000,
    suspendedRetryTimeout: 20000,
  });
  return ablyClient;
}

export function closeAblyClient() {
  if (!ablyClient) return;
  try {
    ablyClient.close();
  } catch (err) {
    console.warn("[ably] close failed", err);
  }
  ablyClient = null;
}
