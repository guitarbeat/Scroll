// Small window-level event bus so deep components can lock the scroll or
// surface a problem without prop drilling.

export const UNAUTHORIZED_EVENT = "scroll:unauthorized";
export const NOTICE_EVENT = "scroll:notice";

export type NoticeTone = "error" | "info";
export interface NoticeDetail {
  message: string;
  tone: NoticeTone;
}

export function notifyUnauthorized() {
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

export function showNotice(message: string, tone: NoticeTone = "error") {
  window.dispatchEvent(new CustomEvent<NoticeDetail>(NOTICE_EVENT, { detail: { message, tone } }));
}
