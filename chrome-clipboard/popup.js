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
import { clipboardCard, recentItems } from "./clipboard-list.js";
import { chosenTarget, destinationHint, deviceChoices } from "./device-target.js";
import { RECONNECT_CONFIRM, STORAGE_AREA, disconnectPatch, popupView } from "./popup-view.js";

const $ = (id) => document.getElementById(id);
const store = () => chrome.storage[STORAGE_AREA];

let connecting = false;
let recentTicket = 0;
const copyTimers = new WeakMap();
const COPY_DONE_MS = 1500;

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
  $("lead").hidden = view.mode === "connected";
  $("nameHint").textContent = view.nameHint;
  $("codeHint").textContent = view.codeHint;
  $("openPanel").textContent = view.openPanelLabel;
  $("primary").textContent = view.primaryLabel;
  $("primary").disabled = view.primaryDisabled;
  $("statusLine").textContent = view.statusLine;
  $("who").textContent = $("displayName").value.trim() || "Chrome";
  $("howTo").textContent = view.howTo;
  $("testSend").textContent = view.testLabel;
  $("testSend").dataset.cloud = view.testLabel;
  $("reconnect").textContent = view.reconnectLabel;
  const on = view.mode === "connected";
  $("who").hidden = !on;
  $("statusLine").hidden = !on;
  $("setup").hidden = on;
  $("connected").hidden = !on;
  setDestOpen(false);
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
  if (connected && !connecting) {
    await refreshRecent();
    await refreshDevices();
  } else clearRecent();
}

function setRecentState(text, kind = "") {
  const el = $("recentState");
  el.textContent = text || "";
  el.hidden = !text;
  el.dataset.kind = text ? kind : "";
}

function clearRecent() {
  recentTicket += 1;
  $("recentList").replaceChildren();
  $("recentList").removeAttribute("aria-busy");
  setRecentState("");
  $("refreshRecent").disabled = false;
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // The popup can still copy through a short-lived selection.
    }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.focus();
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function markCopied(button) {
  button.textContent = "已复制";
  button.classList.add("done");
  const previous = copyTimers.get(button);
  if (previous) window.clearTimeout(previous);
  copyTimers.set(button, window.setTimeout(() => {
    button.textContent = button.dataset.copyLabel || "复制";
    button.classList.remove("done");
  }, COPY_DONE_MS));
}

async function copyCard(card, button) {
  if (!card.canCopy) return;
  const ok = await writeClipboard(card.copyText);
  if (!ok) {
    showMessage("没复制成功，请再点一次");
    return;
  }
  showMessage("");
  markCopied(button);
}

function renderRecent(items) {
  const list = $("recentList");
  list.replaceChildren();
  const cards = recentItems(items).map((item) => clipboardCard(item));
  if (!cards.length) {
    setRecentState("最近还没有内容。选中网页文字，右键就能发过来。");
    return;
  }
  setRecentState("");
  for (const card of cards) {
    const article = document.createElement("article");
    article.className = card.canCopy ? "clip copyable" : "clip";

    const text = document.createElement("div");
    text.className = "clip-text";

    const preview = document.createElement("p");
    preview.className = "clip-preview";
    preview.textContent = card.preview;

    const meta = document.createElement("p");
    meta.className = "clip-meta";
    meta.textContent = card.meta;

    text.append(preview, meta);
    article.append(text);
    if (card.canCopy) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "clip-copy";
      button.dataset.copyLabel = card.copyLabel;
      button.textContent = card.copyLabel;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        copyCard(card, button);
      });
      article.addEventListener("click", () => {
        const selected = String(window.getSelection?.() || "").trim();
        if (selected) return;
        copyCard(card, button);
      });
      article.append(button);
    }
    list.append(article);
  }
}

async function refreshRecent() {
  const ticket = ++recentTicket;
  setRecentState("正在读取…");
  $("recentList").setAttribute("aria-busy", "true");
  $("refreshRecent").disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: "list-clipboard" });
    if (ticket !== recentTicket) return;
    if (!response?.ok) {
      setRecentState(response?.message || "没读到最近的内容。请稍后再试。", "error");
      return;
    }
    renderRecent(response.items);
  } catch {
    if (ticket !== recentTicket) return;
    setRecentState("没读到最近的内容。请稍后再试。", "error");
  } finally {
    if (ticket === recentTicket) {
      $("recentList").removeAttribute("aria-busy");
      $("refreshRecent").disabled = false;
    }
  }
}

function setDestOpen(open) {
  $("connected").classList.toggle("picking", open);
  $("destMenu").hidden = !open;
  $("destToggle").setAttribute("aria-expanded", String(open));
}

function applyDest(choice) {
  const cloud = !choice || choice.cloud || !choice.id;
  $("destName").textContent = cloud ? "云剪贴板" : choice.name;
  $("destHint").textContent = destinationHint(cloud ? { cloud: true } : choice);
  $("testSend").textContent = cloud
    ? ($("testSend").dataset.cloud || "发送一句测试")
    : `发到${choice.name}`;
}

function renderDest(choices, selectedId, note) {
  const menu = $("destMenu");
  menu.replaceChildren();
  for (const choice of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "device";
    button.setAttribute("role", "radio");
    button.dataset.id = choice.id;
    button.disabled = !choice.canSend && !choice.cloud;
    button.setAttribute("aria-checked", String(choice.id === selectedId));
    const strong = document.createElement("strong");
    strong.textContent = choice.name;
    const small = document.createElement("small");
    small.textContent = choice.hint;
    const span = document.createElement("span");
    span.append(strong, document.createElement("br"), small);
    button.append(span);
    if (!button.disabled) {
      button.addEventListener("click", () => selectDest(choice));
    }
    menu.append(button);
  }
  if (note) {
    const p = document.createElement("p");
    p.className = "menu-note";
    p.textContent = note;
    menu.append(p);
  }
}

async function selectDest(choice) {
  await store().set({
    targetDeviceId: choice.id,
    targetDeviceName: choice.name,
    targetPlatform: choice.platform || "",
    targetTextSupported: choice.cloud ? true : choice.textSupported !== false,
    targetGestures: choice.cloud ? [] : (Array.isArray(choice.gestures) ? choice.gestures : []),
  });
  for (const el of $("destMenu").querySelectorAll(".device")) {
    el.setAttribute("aria-checked", String(el.dataset.id === choice.id));
  }
  applyDest(choice);
  setDestOpen(false);
}

async function refreshDevices() {
  const saved = await store().get([
    "deviceId",
    "targetDeviceId",
    "targetDeviceName",
    "targetPlatform",
    "targetTextSupported",
    "targetGestures",
  ]);
  const response = await chrome.runtime.sendMessage({ type: "list-devices" }).catch(() => null);
  const ok = Boolean(response?.ok);
  const choices = deviceChoices(ok ? response.devices : [], saved.deviceId || "");
  if (!ok) {
    const kept = saved.targetDeviceId
      ? {
        id: saved.targetDeviceId,
        name: saved.targetDeviceName || "这台设备",
        cloud: false,
        textSupported: saved.targetTextSupported !== false,
        gestures: Array.isArray(saved.targetGestures) ? saved.targetGestures : [],
      }
      : choices[0];
    renderDest(choices, kept.id || "", response?.message || "没读到设备。请稍后再试。");
    applyDest(kept);
    return;
  }
  const selected = chosenTarget(choices, saved.targetDeviceId);
  const nextTextSupported = selected.cloud ? true : selected.textSupported !== false;
  const nextGestures = selected.cloud ? [] : (Array.isArray(selected.gestures) ? selected.gestures : []);
  const savedGestures = Array.isArray(saved.targetGestures) ? saved.targetGestures : [];
  if (
    (saved.targetDeviceId || "") !== selected.id ||
    saved.targetDeviceName !== selected.name ||
    (saved.targetPlatform || "") !== (selected.platform || "") ||
    (saved.targetTextSupported !== false) !== nextTextSupported ||
    JSON.stringify(savedGestures) !== JSON.stringify(nextGestures)
  ) {
    await store().set({
      targetDeviceId: selected.id,
      targetDeviceName: selected.name,
      targetPlatform: selected.platform || "",
      targetTextSupported: nextTextSupported,
      targetGestures: nextGestures,
    });
  }
  renderDest(choices, selected.id, "");
  applyDest(selected);
}

function currentOrigin() {
  return normalizePanelOrigin($("panelOrigin").value);
}

$("destToggle").addEventListener("click", async () => {
  const willOpen = $("destMenu").hidden;
  setDestOpen(willOpen);
  if (willOpen) await refreshDevices();
});

$("connected").addEventListener("click", (event) => {
  if ($("destMenu").hidden) return;
  if (event.target.closest("#destMenu, #destToggle")) return;
  setDestOpen(false);
});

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
    if (response.ok) await refreshRecent();
  } catch {
    showMessage("没发送成功：请稍后再试");
  } finally {
    $("testSend").disabled = false;
  }
});

$("refreshRecent").addEventListener("click", () => {
  refreshRecent();
});

$("reconnect").addEventListener("click", async () => {
  if (!confirm(RECONNECT_CONFIRM)) return;
  await store().set(disconnectPatch());
  showMessage("");
  await load();
});

load();
