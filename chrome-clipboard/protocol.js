export const DEFAULT_PANEL_ORIGIN = "https://vps.why.band";
export const MAX_TEXT_BYTES = 262144;
export const API_VERSION = 1;
export const AGENT_VERSION = "chrome-clipboard/1";

const encoder = new TextEncoder();

export function normalizePanelOrigin(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return { ok: true, origin: DEFAULT_PANEL_ORIGIN };
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: "面板地址格式不对" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "面板地址要以 https:// 开头" };
  return { ok: true, origin: url.origin };
}

export function normalizeEnrollmentCode(raw) {
  return String(raw ?? "").replace(/\s+/g, "");
}

export function normalizeDisplayName(raw) {
  const cleaned = [...String(raw ?? "")].filter((ch) => {
    const code = ch.codePointAt(0);
    return code >= 32 && code !== 127;
  }).join("").trim();
  const cut = [...cleaned].slice(0, 80).join("");
  return cut || "Chrome";
}

export function prepareClipboardText(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized.trim() === "") return { ok: false, reason: "empty" };
  if (encoder.encode(normalized).length > MAX_TEXT_BYTES) return { ok: false, reason: "too-large" };
  return { ok: true, text: normalized };
}

export function buildClipboardBody({ text, hostname }) {
  return JSON.stringify({ apiVersion: API_VERSION, text, hostname });
}

export function buildEnrollBody({ code, publicKeyB64, hostname }) {
  return JSON.stringify({
    apiVersion: API_VERSION,
    code,
    publicKey: publicKeyB64,
    hostname,
    platform: "chrome",
    os: "chrome",
    osVersion: "",
    arch: "",
    agentVersion: AGENT_VERSION,
    clientKind: "client",
  });
}

export function buildKeyboardBody({ targetDeviceId, text, action }) {
  const event = !action || action === "cursor"
    ? { action: "text", text }
    : { action: "gesture", gesture: action, text };
  return JSON.stringify({
    apiVersion: API_VERSION,
    targetDeviceId,
    events: [event],
  });
}

export function agentUrl(origin, kind) {
  const base = String(origin).replace(/\/+$/, "");
  const paths = {
    enroll: "/api/agent/v1/enroll",
    clipboard: "/api/agent/v1/clipboard",
    devices: "/api/agent/v1/devices",
    keyboard: "/api/agent/v1/keyboard/send",
  };
  return base + paths[kind];
}

export function hostPermissionPattern(origin) {
  return `${String(origin).replace(/\/+$/, "")}/*`;
}

export function explainFailure({ phase, status, serverMessage, origin }) {
  if (!status) return `连不上 ${origin}。检查网络后再试。`;
  if (phase === "enroll" && status === 403) {
    return "这个注册码不能用了。它可能已过期、已用过，或粘贴不完整。请回面板重新生成一个。";
  }
  if (phase === "list" && status === 401) {
    return "没读到最近的内容。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。";
  }
  if (phase === "push" && status === 401) {
    return "服务器没有接受这次发送。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。";
  }
  if (phase === "deliver" && status === 401) {
    return "没发到这台设备。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。";
  }
  if (phase === "deliver" && status === 404) {
    return "这台设备不在了，或已经被撤销。请重新选择。";
  }
  if (phase === "devices" && status === 401) {
    return "没读到设备。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。";
  }
  if ((phase === "push" || phase === "list" || phase === "deliver" || phase === "devices") && status === 403) {
    return "这台浏览器在面板上已被撤销。请重新连接。";
  }
  if ((phase === "push" || phase === "list" || phase === "deliver" || phase === "devices") && status === 410) {
    return "这台浏览器在面板上已被删除。请重新连接。";
  }
  if (phase === "push" && status === 413) {
    return "选中的文字超过 256KB，云剪贴板放不下。";
  }
  if (phase === "push" && status === 400 && serverMessage === "没有文字内容") return "没有选中文字。";
  const detail = String(serverMessage || "").trim();
  if (phase === "list") return detail ? `没读到最近的内容：${detail}` : "没读到最近的内容：请稍后再试";
  if (phase === "devices") return detail ? `没读到设备：${detail}` : "没读到设备：请稍后再试";
  if (phase === "deliver") return detail ? `没发到这台设备：${detail}` : "没发到这台设备：请稍后再试";
  return detail ? `没发送成功：${detail}` : "没发送成功：请稍后再试";
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function signAgentRequest({ privateKeyJwk, deviceId, body, nonce, timestamp, method = "POST" }) {
  const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(body)));
  const digest = bytesToBase64(digestBytes);
  const message = `v1:${deviceId}:${timestamp}:${nonce}:${method}:${digest}`;
  const key = await crypto.subtle.importKey(
    "jwk",
    privateKeyJwk,
    { name: "Ed25519" },
    false,
    ["sign"],
  );
  const signature = bytesToBase64(new Uint8Array(
    await crypto.subtle.sign({ name: "Ed25519" }, key, encoder.encode(message)),
  ));
  return {
    body,
    headers: {
      "X-NetTransfer-Device": deviceId,
      "X-NetTransfer-Agent-API": "1",
      "X-NetTransfer-Timestamp": String(timestamp),
      "X-NetTransfer-Nonce": nonce,
      "X-NetTransfer-Body-Digest": digest,
      "X-NetTransfer-Signature": signature,
      "User-Agent": "NetTransfer-Agent/1",
    },
  };
}
