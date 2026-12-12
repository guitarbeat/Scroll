import React from "react";
import { closeAblyClient } from "../lib/ably";
import { UNAUTHORIZED_EVENT } from "../lib/events";
import { fetchSessionStatus, submitPasscode, type SessionStatus } from "../lib/session";

type GateState = SessionStatus | "checking";

// Keeps the communal scroll sealed until the shared passcode is entered.
// The server sets a signed HttpOnly cookie, so the passcode is asked once per browser.
export default function PasscodeGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<GateState>("checking");
  const [passcode, setPasscode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const check = React.useCallback(async () => {
    setState("checking");
    setState(await fetchSessionStatus());
  }, []);

  React.useEffect(() => {
    check();
    const onUnauthorized = () => {
      closeAblyClient();
      setError("Your session ended. Enter the passcode again.");
      setState("locked");
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [check]);

  if (state === "authenticated") return <>{children}</>;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    const result = await submitPasscode(passcode);
    setSubmitting(false);
    if ("error" in result) {
      setError(result.error);
    } else {
      setPasscode("");
      setState("authenticated");
    }
  };

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-[#0c0805] p-6">
      <div
        className="w-full max-w-sm rounded-lg border border-[#b8955a] p-8 shadow-2xl"
        style={{ background: "linear-gradient(#f4e9d0, #e8d6ae)", color: "#3d2b0f" }}
      >
        <h1 className="mb-2 text-center text-2xl" style={{ fontFamily: "'Cinzel', serif" }}>
          Scriptorium
        </h1>
        {state === "checking" && (
          <p className="text-center" style={{ fontFamily: "'IM Fell English', serif" }}>Checking the seal…</p>
        )}
        {state === "unconfigured" && (
          <p className="text-center" style={{ fontFamily: "'IM Fell English', serif" }}>
            The scroll is sealed: the server has no passcode configured yet.
          </p>
        )}
        {state === "error" && (
          <div className="text-center" style={{ fontFamily: "'IM Fell English', serif" }}>
            <p className="mb-4">Couldn't reach the server.</p>
            <button
              type="button"
              onClick={check}
              className="rounded border border-[#7a4f2e] px-4 py-2 transition-all duration-200 hover:bg-[#7a4f2e] hover:text-[#f4e9d0] active:scale-95"
            >
              Try again
            </button>
          </div>
        )}
        {state === "locked" && (
          <form onSubmit={onSubmit} className="flex flex-col gap-3" style={{ fontFamily: "'IM Fell English', serif" }}>
            <label htmlFor="scroll-passcode" className="text-center">
              Enter the passcode to open the scroll.
            </label>
            <input
              id="scroll-passcode"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              className="rounded border border-[#b8955a] bg-[#fbf5e6] px-3 py-2 text-center text-lg tracking-widest outline-none focus:border-[#7a4f2e]"
              aria-invalid={!!error}
              aria-describedby={error ? "scroll-passcode-error" : undefined}
            />
            {error && (
              <p id="scroll-passcode-error" role="alert" className="text-center text-sm text-[#a8251a]">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting || !passcode.trim()}
              className="rounded bg-[#7a4f2e] px-4 py-2 text-[#f4e9d0] transition-all duration-200 hover:bg-[#5e3b20] active:scale-95 disabled:opacity-60"
            >
              {submitting ? "Unlocking…" : "Unlock"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
