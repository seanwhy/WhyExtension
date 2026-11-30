import {
  DEFAULT_PANEL_ORIGIN,
  agentUrl,
  buildClipboardBody,
  explainFailure,
  prepareClipboardText,
  signAgentRequest,
} from "./protocol.js";
import { STORAGE_AREA } from "./popup-view.js";
import {
  MENU_ID,
  MENU_TITLE,
  SUCCESS_TOAST,
  TEST_TEXT,
  badgeText,
  decideContextAction,
  openSetup,
  readPageSelection,
  scriptTarget,
  showPageToast,
  toastMessage,
} from "./send-flow.js";

const store = () => chrome.storage[STORAGE_AREA];

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: MENU_TITLE,
    contexts: ["selection"],
  });
});

async function loadConfig() {
  const saved = await store().get(["panelOrigin", "displayName", "deviceId", "privateKeyJwk"]);
  return {
    ...saved,
    panelOrigin: saved.panelOrigin || DEFAULT_PANEL_ORIGIN,
    displayName: saved.displayName || "Chrome",
    enrolled: Boolean(saved.deviceId && saved.privateKeyJwk),
  };
}

async function pushText(config, text) {
  const body = buildClipboardBody({ text, hostname: config.displayName });
  const nonce = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const timestamp = Math.floor(Date.now() / 1000);
  const signed = await signAgentRequest({
    privateKeyJwk: config.privateKeyJwk,
    deviceId: config.deviceId,
    body,
    nonce,
    timestamp,
  });
  try {
    const response = await fetch(agentUrl(config.panelOrigin, "clipboard"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signed.headers },
      body: signed.body,
    });
    if (response.status === 201) return { ok: true, message: SUCCESS_TOAST };
    const data = await response.json().catch(() => ({}));
    return {
      ok: false,
      message: explainFailure({
        phase: "push",
        status: response.status,
        serverMessage: data.error || "",
        origin: config.panelOrigin,
      }),
    };
  } catch {
    return {
      ok: false,
      message: explainFailure({ phase: "push", status: 0, serverMessage: "", origin: config.panelOrigin }),
    };
  }
}

async function present(tab, frameId, ok, message) {
  const toast = toastMessage({ ok, explain: message });
  if (tab?.id) {
    try {
      await chrome.scripting.executeScript({
        target: scriptTarget(tab.id, frameId),
        func: showPageToast,
        args: [toast.message, toast.durationMs],
      });
      return;
    } catch {
      // Restricted pages cannot host the toast. The badge still reports the result.
    }
  }
  const text = badgeText({ ok });
  await chrome.action.setBadgeBackgroundColor({ color: ok ? "#1f4b3a" : "#7a2e22" });
  await chrome.action.setBadgeText({ text });
  await chrome.action.setTitle({ title: toast.message });
  setTimeout(() => {
    chrome.action.setBadgeText({ text: "" });
    chrome.action.setTitle({ title: MENU_TITLE });
  }, toast.durationMs);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID) return;
  const config = await loadConfig();
  if (!config.enrolled) {
    await openSetup(chrome);
    return;
  }

  let pageText = "";
  let pageOk = false;
  if (tab?.id) {
    try {
      const [injected] = await chrome.scripting.executeScript({
        target: scriptTarget(tab.id, info.frameId),
        func: readPageSelection,
      });
      pageText = injected?.result ?? "";
      pageOk = true;
    } catch {
      pageOk = false;
    }
  }

  const action = decideContextAction({
    enrolled: true,
    selectionText: info.selectionText || "",
    pageText,
    pageOk,
  });
  if (action.type === "toast") {
    await present(tab, info.frameId, false, action.message);
    return;
  }
  const prepared = prepareClipboardText(action.text);
  const result = prepared.ok
    ? await pushText(config, prepared.text)
    : { ok: false, message: "没有选中文字。" };
  await present(tab, info.frameId, result.ok, result.message);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "test-push") return undefined;
  (async () => {
    const config = await loadConfig();
    if (!config.enrolled) {
      sendResponse({ ok: false, message: "请先连接云剪贴板" });
      return;
    }
    const prepared = prepareClipboardText(TEST_TEXT);
    const result = prepared.ok
      ? await pushText(config, prepared.text)
      : { ok: false, message: "没有选中文字。" };
    sendResponse({ ok: result.ok, message: toastMessage({ ok: result.ok, explain: result.message }).message });
  })();
  return true;
});
