import React from "react";
import { NOTICE_EVENT, type NoticeDetail } from "../lib/events";

const DISPLAY_MS = 6000;
const DEDUPE_MS = 30_000;

// Small, unobtrusive message at the bottom of the screen for problems the
// scribe should know about (failed saves, rejected images, offline archive).
export default function NoticeToast() {
  const [notice, setNotice] = React.useState<NoticeDetail | null>(null);
  const lastShownRef = React.useRef<Record<string, number>>({});

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onNotice = (e: Event) => {
      const detail = (e as CustomEvent<NoticeDetail>).detail;
      if (!detail?.message) return;
      const now = Date.now();
      if (now - (lastShownRef.current[detail.message] ?? 0) < DEDUPE_MS) return;
      lastShownRef.current[detail.message] = now;
      setNotice(detail);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setNotice(null), DISPLAY_MS);
    };
    window.addEventListener(NOTICE_EVENT, onNotice);
    return () => {
      window.removeEventListener(NOTICE_EVENT, onNotice);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!notice) return null;
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] max-w-[90vw] rounded-md border px-4 py-2 text-sm shadow-lg transition-all duration-200"
      style={{
        fontFamily: "'IM Fell English', serif",
        background: "#f4e9d0",
        color: notice.tone === "error" ? "#7a1d12" : "#3d2b0f",
        borderColor: notice.tone === "error" ? "#a8251a" : "#b8955a",
      }}
      onClick={() => setNotice(null)}
    >
      {notice.message}
    </div>
  );
}
