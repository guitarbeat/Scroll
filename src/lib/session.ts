export type SessionStatus = "authenticated" | "locked" | "unconfigured" | "error";

export async function fetchSessionStatus(): Promise<SessionStatus> {
  try {
    const res = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return "error";
    const data = (await res.json()) as { configured?: boolean; authenticated?: boolean };
    if (!data.configured) return "unconfigured";
    return data.authenticated ? "authenticated" : "locked";
  } catch {
    return "error";
  }
}

export async function submitPasscode(passcode: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 429) return { ok: false, error: data.error || "Too many attempts. Try again later." };
    return { ok: false, error: data.error || "Could not unlock the scroll (" + res.status + ")." };
  } catch {
    return { ok: false, error: "Could not reach the server. Check your connection." };
  }
}
