import { prepareClipboardText } from "./protocol.js";

export const CLOUD_ID = "";
export const CLOUD_NAME = "云剪贴板";
export const DEVICE_TEXT_LIMIT = 4000;
export const SEARCH_TEXT_LIMIT = 300;

export const DEVICE_ACTIONS = [
  { action: "clipboard", title: "复制到剪贴板" },
  { action: "cursor", title: "复制到光标" },
  { action: "open-url", title: "在浏览器打开链接" },
  { action: "search", title: "在浏览器搜索这段文字" },
  { action: "paste", title: "粘贴到当前窗口" },
];

const ALLOWED_GESTURES = new Set(["clipboard", "open-url", "paste"]);
const ACTION_IDS = new Set(DEVICE_ACTIONS.map((item) => item.action));

export function normalizeGestures(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const name = String(item || "").trim().toLowerCase();
    if (!name || !ALLOWED_GESTURES.has(name) || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

export function deviceSupportsAction(choice, action) {
  if (!choice || choice.cloud) return false;
  const gestures = Array.isArray(choice.gestures) ? choice.gestures : [];
  const textSupported = choice.textSupported !== false;
  switch (action) {
    case "cursor":
      return textSupported;
    case "clipboard":
      return gestures.includes("clipboard");
    case "open-url":
    case "search":
      return gestures.includes("open-url");
    case "paste":
      return gestures.includes("paste");
    default:
      return false;
  }
}

export function prepareDeviceText(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized.trim() === "") return { ok: false, reason: "empty" };
  if ([...normalized].length > DEVICE_TEXT_LIMIT) return { ok: false, reason: "too-large" };
  return { ok: true, text: normalized };
}

export function menuTitle(targetName) {
  const name = String(targetName || "").trim();
  if (!name || name === CLOUD_NAME) return "发送到云剪贴板";
  return `发送到${[...name].slice(0, 24).join("")}`;
}

export function destinationHint(choice) {
  if (!choice || choice.cloud) return "所有设备都能看到";
  if (choice.textSupported === false && Array.isArray(choice.gestures) && choice.gestures.includes("clipboard")) {
    return "只发到这台设备的剪贴板";
  }
  return "只发到这台设备，并输入到它的光标处";
}

export function deviceChoices(devices, selfId) {
  const cloud = {
    id: CLOUD_ID,
    name: CLOUD_NAME,
    hint: "所有设备都能看到",
    cloud: true,
    canSend: true,
  };
  const rows = [];
  for (const dev of Array.isArray(devices) ? devices : []) {
    if (!dev || dev.revoked || !dev.id) continue;
    const name = String(dev.displayName || "").trim() || "未命名设备";
    if (dev.id === selfId) {
      rows.push({ id: dev.id, name, hint: "就是这台浏览器", cloud: false, canSend: false, rank: 3 });
      continue;
    }
    const gestures = normalizeGestures(dev.supportedGestures);
    const textSupported = typeof dev.keyboardTextSupported === "boolean"
      ? dev.keyboardTextSupported
      : dev.keyboardSupported !== false;
    if (dev.keyboardSupported === false || (!textSupported && gestures.length === 0)) {
      rows.push({ id: dev.id, name, hint: "这台设备收不了文字", cloud: false, canSend: false, rank: 3 });
      continue;
    }
    const platform = String(dev.platform || "");
    if (dev.keyboardActive) {
      rows.push({ id: dev.id, name, platform, gestures, textSupported, hint: "可以接收", cloud: false, canSend: true, receiving: true, rank: 0 });
      continue;
    }
    if (dev.online) {
      rows.push({ id: dev.id, name, platform, gestures, textSupported, hint: "在线，此刻没在接收", cloud: false, canSend: true, receiving: false, rank: 1 });
      continue;
    }
    rows.push({ id: dev.id, name, platform, gestures, textSupported, hint: "不在线", cloud: false, canSend: false, rank: 2 });
  }
  rows.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, "zh"));
  return [cloud, ...rows.map(({ rank, ...choice }) => choice)];
}

export function contextMenuItems(choices) {
  const items = [{ id: "send-cloud-clipboard", deviceId: "", name: CLOUD_NAME, title: "发送到云剪贴板" }];
  for (const choice of choices || []) {
    if (!choice?.canSend || choice.cloud || !choice.id) continue;
    const supported = DEVICE_ACTIONS.filter((action) => deviceSupportsAction(choice, action.action));
    if (supported.length === 0) continue;
    const name = [...String(choice.name || "未命名设备")].slice(0, 24).join("").replace(/%/g, "%%");
    const parentId = `send-device:${choice.id}`;
    const device = {
      id: parentId,
      deviceId: choice.id,
      name: choice.name,
      platform: choice.platform || "",
      title: choice.receiving ? `发送到${name}` : `发送到${name}（未在接收）`,
    };
    items.push(device);
    for (const action of supported) {
      items.push({
        id: `${parentId}:${action.action}`,
        parentId,
        deviceId: choice.id,
        name: choice.name,
        platform: choice.platform || "",
        action: action.action,
        title: action.title,
      });
    }
  }
  return items;
}

export function menuTarget(menuItemId, items) {
  const found = (items || []).find((item) => item.id === menuItemId);
  if (found) {
    if (!found.deviceId) return { kind: "cloud", id: "", name: CLOUD_NAME };
    if (!found.action) return null;
    return {
      kind: "device",
      id: found.deviceId,
      name: found.name || "这台设备",
      action: found.action,
      platform: found.platform || "",
    };
  }
  const id = String(menuItemId || "");
  if (id === "send-cloud-clipboard") return { kind: "cloud", id: "", name: CLOUD_NAME };
  if (!id.startsWith("send-device:")) return null;
  const rest = id.slice("send-device:".length);
  const sep = rest.lastIndexOf(":");
  if (sep <= 0) return null;
  const deviceId = rest.slice(0, sep);
  const action = rest.slice(sep + 1);
  if (!deviceId || !ACTION_IDS.has(action)) return null;
  return {
    kind: "device",
    id: deviceId,
    name: "这台设备",
    action,
    platform: "",
  };
}

function applePlatform(platform) {
  const name = String(platform || "").trim().toLowerCase();
  return name === "darwin" || name === "macos" || name === "mac";
}

function normalizeWebURL(text) {
  const raw = String(text ?? "").trim();
  if (!raw || /[\s]/.test(raw)) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  if (url.username || url.password) return "";
  if (!url.hostname || !url.hostname.includes(".")) return "";
  return url.toString();
}

export function prepareDeviceAction(action, text) {
  if (action === "open-url") {
    const url = normalizeWebURL(text);
    if (!url) return { ok: false, message: "这段文字不是链接。" };
    return { ok: true, text: url, wireAction: "open-url" };
  }
  if (action === "search") {
    const query = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!query) return { ok: false, message: "没有选中文字。" };
    if ([...query].length > SEARCH_TEXT_LIMIT) return { ok: false, message: "这段文字太长，不适合拿去搜索。" };
    return {
      ok: true,
      text: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
      wireAction: "open-url",
    };
  }
  if (action === "clipboard") {
    const prepared = prepareClipboardText(text);
    if (!prepared.ok) {
      return {
        ok: false,
        message: prepared.reason === "too-large" ? "这段文字太长，放不进剪贴板。" : "没有选中文字。",
      };
    }
    return { ok: true, text: prepared.text, wireAction: "clipboard" };
  }
  const limited = prepareDeviceText(text);
  if (!limited.ok) {
    return {
      ok: false,
      message: limited.reason === "too-large"
        ? "这段文字太长，不适合直接发到这台设备。请改发到云剪贴板。"
        : "没有选中文字。",
    };
  }
  return { ok: true, text: limited.text, wireAction: action === "paste" ? "paste" : "cursor" };
}

function deliveryMessage(name, action, platform) {
  if (action === "clipboard") return `已复制到${name}的剪贴板`;
  if (action === "open-url") return `已在${name}的浏览器打开链接`;
  if (action === "search") return `已在${name}的浏览器打开搜索`;
  if (action === "paste") {
    if (applePlatform(platform)) {
      return `已粘贴到${name}。如果当前窗口没有粘贴，请在这台 Mac 的 NetTransfer 里允许「辅助功能」（文字已放入剪贴板）。`;
    }
    return `已粘贴到${name}`;
  }
  if (applePlatform(platform)) {
    return `已发到${name}。如果光标处没有文字，请在这台 Mac 的 NetTransfer 里允许「辅助功能」。`;
  }
  return `已发到${name}`;
}

export function chosenTarget(choices, savedId) {
  const id = savedId || CLOUD_ID;
  return choices.find((choice) => choice.id === id) || choices[0];
}

export function deliverResult({ name, status, accepted, receiverActive, action, platform }) {
  const who = String(name || "").trim() || "这台设备";
  if (status !== 200) return { ok: false, message: "" };
  if (!accepted) return { ok: false, message: `没发到${who}。请再试一次。` };
  if (!receiverActive) {
    return {
      ok: false,
      message: `文字已送到服务器，但${who}此刻没在接收。请确认那台设备上的 NetTransfer 正在运行，然后再发一次。`,
    };
  }
  return { ok: true, message: deliveryMessage(who, action, platform) };
}
