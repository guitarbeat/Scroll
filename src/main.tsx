import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import NoticeToast from "./components/NoticeToast";
import PasscodeGate from "./components/PasscodeGate";
import "./index.css";

// Only silence errors that are known to be harmless. Everything else (Ably,
// license, sync, websocket) stays visible in the console.
const isBenignResizeObserverError = (message: string) =>
  /resizeobserver loop (completed with undelivered notifications|limit exceeded)/i.test(message);

const isViteHmrSocketError = (message: string) =>
  import.meta.env.DEV && /\[vite\]/i.test(message) && /websocket/i.test(message);

window.addEventListener("error", (e) => {
  const msg = e.message || e.error?.message || "";
  if (isBenignResizeObserverError(msg)) {
    e.stopImmediatePropagation();
    e.preventDefault();
  }
});

if (import.meta.env.DEV) {
  window.addEventListener("unhandledrejection", (e) => {
    const reason = e.reason;
    const msg = reason?.message || (typeof reason === "string" ? reason : String(reason ?? ""));
    if (isViteHmrSocketError(msg)) e.preventDefault();
  });
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Failed to find the root element");
}

createRoot(rootElement).render(
  <React.StrictMode>
    <PasscodeGate>
      <App />
    </PasscodeGate>
    <NoticeToast />
  </React.StrictMode>
);
