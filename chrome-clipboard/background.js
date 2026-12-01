import {
  CLOUD_NAME,
  contextMenuItems,
  deliverResult,
  deviceChoices,
  menuTarget,
  menuTitle,
  prepareDeviceAction,
} from "./device-target.js";
import {
  DEFAULT_PANEL_ORIGIN,
  agentUrl,
  buildClipboardBody,
  buildKeyboardBody,
  explainFailure,
  prepareClipboardText,
  signAgentRequest,
} from "./protocol.js";
import { STORAGE_AREA } from "./popup-view.js";
import {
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

let menuItems = contextMenuItems([]);
let menuLoaded = false;
let menuChain = Promise.resolve();

function createMenuItem(item) {
  return new Promise((resolve) => {
    chrome.contextMenus.create({
      id: item.id,
      title: item.title,
      contexts: ["selection"],
      ...(item.parentId ? { parentId: item.parentId } : {}),
    }, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function removeMenuItems() {
  return new Promise((resolve) => {
    chrome.contextMenus.removeAll(() => resolve());
  });
}

async function publishMenu(choices) {
  menuItems = contextMenuItems(choices);
  menuLoaded = true;
  await store().set({ sendMenuItems: menuItems });
  await removeMenuItems();
  for (const item of menuItems) await createMenuItem(item);
}

function enqueueMenu(task) {
  const job = menuChain.then(task);
  menuChain = job.catch(() => {});
  return job;
}

async function refreshMenu() {
  return enqueueMenu(async () => {
    const config = await loadConfig();
    if (!config.enrolled) {
      await publishMenu([]);
      return;
    }
    const listed = await listDevices(config);
    if (!listed.ok) return;
    await publishMenu(deviceChoices(listed.devices, config.deviceId));
  });
}

chrome.runtime.onInstalled.addListener(() => {
  refreshMenu();
});
chrome.runtime.onStartup.addListener(() => {
  refreshMenu();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === STORAGE_AREA && (changes.deviceId || changes.privateKeyJwk || changes.panelOrigin)) {
    refreshMenu();
  }
});
chrome.alarms.create("refresh-send-menu", { periodInMinutes: 2 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "refresh-send-menu") refreshMenu();
});
refreshMenu();

async function loadConfig() {
  const saved = await store().get([
    "panelOrigin",
    "displayName",
    "deviceId",
    "privateKeyJwk",
    "targetDeviceId",
    "targetDeviceName",
    "targetPlatform",
    "targetTextSupported",
    "targetGestures",
  ]);
  return {
    ...saved,
    panelOrigin: saved.panelOrigin || DEFAULT_PANEL_ORIGIN,
    displayName: saved.displayName || "Chrome",
    targetDeviceId: saved.targetDeviceId || "",
    targetDeviceName: saved.targetDeviceName || CLOUD_NAME,
    targetPlatform: saved.targetPlatform || "",
    targetTextSupported: saved.targetTextSupported !== false,
    targetGestures: Array.isArray(saved.targetGestures) ? saved.targetGestures : [],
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

async function listClipboard(config) {
  const body = "";
  const nonce = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const timestamp = Math.floor(Date.now() / 1000);
  const signed = await signAgentRequest({
    privateKeyJwk: config.privateKeyJwk,
    deviceId: config.deviceId,
    body,
    nonce,
    timestamp,
    method: "GET",
  });
  try {
    const response = await fetch(agentUrl(config.panelOrigin, "clipboard"), {
      method: "GET",
      headers: signed.headers,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status !== 200 || !Array.isArray(data.items)) {
      return {
        ok: false,
        items: [],
        message: explainFailure({
          phase: "list",
          status: response.status,
          serverMessage: data.error || "",
          origin: config.panelOrigin,
        }),
      };
    }
    return { ok: true, items: data.items, message: "" };
  } catch {
    return {
      ok: false,
      items: [],
      message: explainFailure({ phase: "list", status: 0, serverMessage: "", origin: config.panelOrigin }),
    };
  }
}

async function signedFetch(config, { kind, method, body }) {
  const nonce = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const timestamp = Math.floor(Date.now() / 1000);
  const signed = await signAgentRequest({
    privateKeyJwk: config.privateKeyJwk,
    deviceId: config.deviceId,
    body,
    nonce,
    timestamp,
    method,
  });
  const headers = method === "GET"
    ? signed.headers
    : { "Content-Type": "application/json", ...signed.headers };
  return fetch(agentUrl(config.panelOrigin, kind), {
    method,
    headers,
    body: method === "GET" ? undefined : signed.body,
  });
}

async function sendToDevice(config, text) {
  const name = config.targetDeviceName || "这台设备";
  const action = config.targetAction || "cursor";
  const prepared = prepareDeviceAction(action, text);
  if (!prepared.ok) return { ok: false, message: prepared.message };
  const body = buildKeyboardBody({
    targetDeviceId: config.targetDeviceId,
    text: prepared.text,
    action: prepared.wireAction,
  });
  try {
    const response = await signedFetch(config, { kind: "keyboard", method: "POST", body });
    const data = await response.json().catch(() => ({}));
    const delivered = deliverResult({
      name,
      status: response.status,
      accepted: Number(data.accepted) || 0,
      receiverActive: Boolean(data.receiverActive),
      action,
      platform: config.targetPlatform || "",
    });
    if (delivered.message) return delivered;
    return {
      ok: false,
      message: explainFailure({
        phase: "deliver",
        status: response.status,
        serverMessage: data.error || "",
        origin: config.panelOrigin,
      }),
    };
  } catch {
    return {
      ok: false,
      message: explainFailure({ phase: "deliver", status: 0, serverMessage: "", origin: config.panelOrigin }),
    };
  }
}

async function listDevices(config) {
  try {
    const response = await signedFetch(config, { kind: "devices", method: "GET", body: "" });
    const data = await response.json().catch(() => ({}));
    if (response.status !== 200 || !Array.isArray(data.devices)) {
      return {
        ok: false,
        devices: [],
        message: explainFailure({
          phase: "devices",
          status: response.status,
          serverMessage: data.error || "",
          origin: config.panelOrigin,
        }),
      };
    }
    return { ok: true, devices: data.devices, message: "" };
  } catch {
    return {
      ok: false,
      devices: [],
      message: explainFailure({ phase: "devices", status: 0, serverMessage: "", origin: config.panelOrigin }),
    };
  }
}

async function deliverText(config, text) {
  if (config.targetDeviceId) {
    const targetAction = config.targetTextSupported === false && config.targetGestures?.includes("clipboard")
      ? "clipboard"
      : "cursor";
    return sendToDevice({ ...config, targetAction }, text);
  }
  return pushText(config, text);
}

async function present(tab, frameId, ok, message) {
  const toast = toastMessage({ ok, explain: message, success: message });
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
    store().get(["targetDeviceName"]).then((saved) => {
      chrome.action.setTitle({ title: menuTitle(saved.targetDeviceName) });
    });
  }, toast.durationMs);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!menuLoaded) {
    const savedMenu = await store().get(["sendMenuItems"]);
    if (Array.isArray(savedMenu.sendMenuItems) && savedMenu.sendMenuItems.length > 0) {
      menuItems = savedMenu.sendMenuItems;
    }
    menuLoaded = true;
  }
  const target = menuTarget(info.menuItemId, menuItems);
  if (!target) return;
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
  const result = !prepared.ok
    ? { ok: false, message: "没有选中文字。" }
    : target.kind === "device"
      ? await sendToDevice({
        ...config,
        targetDeviceId: target.id,
        targetDeviceName: target.name,
        targetAction: target.action,
        targetPlatform: target.platform,
      }, prepared.text)
      : await pushText(config, prepared.text);
  await present(tab, info.frameId, result.ok, result.message);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "list-devices") {
    (async () => {
      const config = await loadConfig();
      if (!config.enrolled) {
        sendResponse({ ok: false, devices: [], message: "请先连接云剪贴板" });
        await enqueueMenu(() => publishMenu([]));
        return;
      }
      const listed = await listDevices(config);
      sendResponse(listed);
      if (listed.ok) await enqueueMenu(() => publishMenu(deviceChoices(listed.devices, config.deviceId)));
    })();
    return true;
  }
  if (message?.type === "list-clipboard") {
    (async () => {
      const config = await loadConfig();
      if (!config.enrolled) {
        sendResponse({ ok: false, items: [], message: "请先连接云剪贴板" });
        return;
      }
      sendResponse(await listClipboard(config));
    })();
    return true;
  }
  if (message?.type !== "test-push") return undefined;
  (async () => {
    const config = await loadConfig();
    if (!config.enrolled) {
      sendResponse({ ok: false, message: "请先连接云剪贴板" });
      return;
    }
    const prepared = prepareClipboardText(TEST_TEXT);
    const result = prepared.ok
      ? await deliverText(config, prepared.text)
      : { ok: false, message: "没有选中文字。" };
    sendResponse({
      ok: result.ok,
      message: toastMessage({ ok: result.ok, explain: result.message, success: result.message }).message,
    });
  })();
  return true;
});
