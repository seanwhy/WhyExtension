import { prepareClipboardText } from "./protocol.js";

export const TEST_TEXT = "来自 Chrome 插件的测试";
export const TOAST_MS = 2500;
export const SUCCESS_TOAST = "已发送到云剪贴板";
export const MENU_ID = "send-cloud-clipboard";
export const MENU_TITLE = "发送到云剪贴板";

export function readPageSelection(doc = globalThis.document) {
  const fieldTypes = new Set(["text", "search", "url", "tel", "password"]);
  const active = doc?.activeElement;
  const tag = active?.tagName;
  const type = String(active?.type || "").toLowerCase();
  const field = tag === "TEXTAREA" || (tag === "INPUT" && fieldTypes.has(type));
  if (field && active.selectionStart != null && active.selectionEnd != null && active.selectionStart !== active.selectionEnd) {
    return String(active.value).slice(active.selectionStart, active.selectionEnd);
  }
  const selection = doc?.getSelection?.();
  return selection ? String(selection) : "";
}

export function decideContextAction({ enrolled, selectionText, pageText, pageOk }) {
  if (!enrolled) return { type: "open-setup" };
  const sawPage = pageOk && pageText;
  const prepared = prepareClipboardText(sawPage ? pageText : selectionText);
  if (!prepared.ok) {
    const message = prepared.reason === "empty"
      ? "没有选中文字。"
      : "选中的文字超过 256KB，云剪贴板放不下。";
    return { type: "toast", message };
  }
  return { type: "push", text: prepared.text };
}

export function toastMessage({ ok, explain, success }) {
  if (ok) return { message: success || SUCCESS_TOAST, durationMs: TOAST_MS };
  return { message: explain, durationMs: TOAST_MS };
}

export function scriptTarget(tabId, frameId) {
  if (typeof frameId === "number") return { tabId, frameIds: [frameId] };
  return { tabId };
}

export function badgeText({ ok }) {
  return ok ? "OK" : "!";
}

export async function openSetup(chromeApi) {
  try {
    if (chromeApi.action?.openPopup) {
      await chromeApi.action.openPopup();
      return "popup";
    }
  } catch {
    // The popup API is unavailable without a direct gesture. A tab still shows the same page.
  }
  await chromeApi.tabs.create({ url: chromeApi.runtime.getURL("popup.html") });
  return "tab";
}

export function showPageToast(message, durationMs) {
  const id = "nettransfer-cloud-clipboard-toast";
  const previous = document.getElementById(id);
  if (previous) previous.remove();
  const toast = document.createElement("div");
  toast.id = id;
  toast.textContent = message;
  toast.style.cssText = [
    "position:fixed",
    "z-index:2147483647",
    "right:16px",
    "bottom:16px",
    "max-width:280px",
    "padding:12px 14px",
    "border-radius:12px",
    "background:#1f4b3a",
    "color:#f7f4ee",
    "font:14px/1.4 ui-sans-serif,sans-serif",
    "box-shadow:0 8px 24px rgba(0,0,0,.2)",
  ].join(";");
  document.documentElement.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}
