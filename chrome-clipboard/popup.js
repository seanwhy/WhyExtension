import {
  DEFAULT_PANEL_ORIGIN,
  agentUrl,
  buildEnrollBody,
  explainFailure,
  hostPermissionPattern,
  normalizeDisplayName,
  normalizeEnrollmentCode,
  normalizePanelOrigin,
} from "./protocol.js";
import { RECONNECT_CONFIRM, STORAGE_AREA, disconnectPatch, popupView } from "./popup-view.js";

const $ = (id) => document.getElementById(id);
const store = () => chrome.storage[STORAGE_AREA];

let connecting = false;

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function showMessage(text, kind = "error") {
  const el = $("error");
  el.textContent = text || "";
  el.hidden = !text;
  el.dataset.kind = text ? kind : "";
}

function apply(view) {
  document.querySelector("h1").textContent = view.heading;
  $("lead").textContent = view.lead;
  $("nameHint").textContent = view.nameHint;
  $("codeHint").textContent = view.codeHint;
  $("openPanel").textContent = view.openPanelLabel;
  $("primary").textContent = view.primaryLabel;
  $("primary").disabled = view.primaryDisabled;
  $("statusLine").textContent = view.statusLine;
  $("nameLine").textContent = view.nameLine;
  $("howTo").textContent = view.howTo;
  $("testSend").textContent = view.testLabel;
  $("reconnect").textContent = view.reconnectLabel;
  const on = view.mode === "connected";
  $("setup").hidden = on;
  $("connected").hidden = !on;
  $("displayName").readOnly = on;
  $("panelOrigin").readOnly = view.originLocked;
  $("originHint").textContent = view.originHint;
  $("originHint").hidden = !view.originHint;
}

async function load() {
  const saved = await store().get(["panelOrigin", "displayName", "deviceId", "privateKeyJwk"]);
  const connected = Boolean(saved.deviceId && saved.privateKeyJwk);
  $("displayName").value = saved.displayName || "Chrome";
  $("panelOrigin").value = saved.panelOrigin || DEFAULT_PANEL_ORIGIN;
  apply(popupView({
    connected,
    connecting,
    displayName: normalizeDisplayName($("displayName").value),
  }));
}

function currentOrigin() {
  return normalizePanelOrigin($("panelOrigin").value);
}

$("advancedToggle").addEventListener("click", () => {
  $("advanced").hidden = !$("advanced").hidden;
});

$("openPanel").addEventListener("click", async () => {
  const origin = currentOrigin();
  if (!origin.ok) {
    showMessage(origin.error);
    $("advanced").hidden = false;
    return;
  }
  await chrome.tabs.create({ url: `${origin.origin}/tailnet` });
});

$("primary").addEventListener("click", async () => {
  showMessage("");
  const hostname = normalizeDisplayName($("displayName").value);
  $("displayName").value = hostname;
  const code = normalizeEnrollmentCode($("code").value);
  if (!code) {
    showMessage("请先粘贴注册码");
    return;
  }
  const origin = currentOrigin();
  if (!origin.ok) {
    showMessage(origin.error);
    $("advanced").hidden = false;
    return;
  }
  if (origin.origin !== DEFAULT_PANEL_ORIGIN) {
    const granted = await chrome.permissions.request({
      origins: [hostPermissionPattern(origin.origin)],
    });
    if (!granted) {
      showMessage("需要允许访问这个面板地址");
      return;
    }
  }

  connecting = true;
  apply(popupView({ connected: false, connecting: true, displayName: hostname }));
  try {
    const key = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign"]);
    const privateKeyJwk = await crypto.subtle.exportKey("jwk", key.privateKey);
    const publicKeyB64 = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey("raw", key.publicKey)));
    const body = buildEnrollBody({ code, publicKeyB64, hostname });
    let response;
    try {
      response = await fetch(agentUrl(origin.origin, "enroll"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
    } catch {
      showMessage(explainFailure({ phase: "enroll", status: 0, serverMessage: "", origin: origin.origin }));
      return;
    }
    const data = await response.json().catch(() => ({}));
    if (response.status !== 201 || !data.deviceId) {
      let message = explainFailure({
        phase: "enroll",
        status: response.status,
        serverMessage: data.error || "",
        origin: origin.origin,
      });
      if (message.startsWith("没发送成功")) message = message.replace("没发送成功", "没连接成功");
      showMessage(message);
      return;
    }
    await store().set({
      panelOrigin: origin.origin,
      displayName: hostname,
      deviceId: data.deviceId,
      privateKeyJwk,
      publicKeyB64,
    });
    $("code").value = "";
    showMessage("已连接。之后在网页里选中文字，右键即可发送。", "ok");
  } finally {
    connecting = false;
    await load();
  }
});

$("testSend").addEventListener("click", async () => {
  showMessage("");
  $("testSend").disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: "test-push" });
    if (!response) {
      showMessage("没发送成功：请稍后再试");
      return;
    }
    showMessage(response.message, response.ok ? "ok" : "error");
  } catch {
    showMessage("没发送成功：请稍后再试");
  } finally {
    $("testSend").disabled = false;
  }
});

$("reconnect").addEventListener("click", async () => {
  if (!confirm(RECONNECT_CONFIRM)) return;
  await store().set(disconnectPatch());
  showMessage("");
  await load();
});

load();
