import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_PANEL_ORIGIN,
  MAX_TEXT_BYTES,
  agentUrl,
  buildKeyboardBody,
  buildClipboardBody,
  buildEnrollBody,
  explainFailure,
  hostPermissionPattern,
  normalizeDisplayName,
  normalizeEnrollmentCode,
  normalizePanelOrigin,
  prepareClipboardText,
  signAgentRequest,
} from "../protocol.js";

const VECTOR = {
  privateJwk: {
    kty: "OKP",
    crv: "Ed25519",
    d: "JGVtqqL-IKFM10IvK7kEDMi8RnOOw1iDEFgObuBr8w0",
    x: "nNKe3zFpxt690ii2UOo0OWmakKMmS3UnowuU7RFt85M",
  },
  publicKeyB64: "nNKe3zFpxt690ii2UOo0OWmakKMmS3UnowuU7RFt85M=",
  deviceId: "11111111-1111-1111-1111-111111111111",
  timestamp: 1700000000,
  nonce: "nonce-test-1",
  digest: "YkgiOUdSP0t6/FKowcVPw6EkyFuBdUWmrIJosvulIWw=",
  signature: "2uOT0ObqYF30WJax4XUrYieUZbufhmlf2uc+veaMkt+MvtozDgavI+0t+dFUH80GEiYvw6Gg7MJbsNOjPm9FCg==",
};

const MESSAGE = "v1:11111111-1111-1111-1111-111111111111:1700000000:nonce-test-1:POST:YkgiOUdSP0t6/FKowcVPw6EkyFuBdUWmrIJosvulIWw=";

test("constants match the panel", () => {
  assert.equal(DEFAULT_PANEL_ORIGIN, "https://vps.why.band");
  assert.equal(MAX_TEXT_BYTES, 262144);
});

test("clipboard body keeps key order and raw text", () => {
  assert.equal(
    buildClipboardBody({ text: "你好", hostname: "Chrome" }),
    '{"apiVersion":1,"text":"你好","hostname":"Chrome"}',
  );
});

test("signAgentRequest reproduces the fixed vector", async () => {
  const body = buildClipboardBody({ text: "你好", hostname: "Chrome" });
  const signed = await signAgentRequest({
    privateKeyJwk: VECTOR.privateJwk,
    deviceId: VECTOR.deviceId,
    body,
    nonce: VECTOR.nonce,
    timestamp: VECTOR.timestamp,
  });
  assert.equal(signed.body, body);
  assert.equal(signed.headers["X-NetTransfer-Body-Digest"], VECTOR.digest);
  assert.equal(signed.headers["X-NetTransfer-Signature"], VECTOR.signature);
  assert.equal(signed.headers["X-NetTransfer-Agent-API"], "1");
  assert.equal(signed.headers["User-Agent"], "NetTransfer-Agent/1");
  assert.equal(signed.headers["X-NetTransfer-Timestamp"], String(VECTOR.timestamp));
  assert.equal(signed.headers["X-NetTransfer-Nonce"], VECTOR.nonce);
  assert.equal(signed.headers["X-NetTransfer-Device"], VECTOR.deviceId);

  const publicKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "OKP", crv: "Ed25519", x: VECTOR.privateJwk.x },
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  const signature = Uint8Array.from(atob(signed.headers["X-NetTransfer-Signature"]), (c) => c.charCodeAt(0));
  const ok = await crypto.subtle.verify(
    { name: "Ed25519" },
    publicKey,
    signature,
    new TextEncoder().encode(MESSAGE),
  );
  assert.equal(ok, true);
});

test("enroll body identifies this browser as a client", () => {
  const parsed = JSON.parse(buildEnrollBody({
    code: "abc",
    publicKeyB64: VECTOR.publicKeyB64,
    hostname: "家里的 Chrome",
  }));
  assert.equal(parsed.platform, "chrome");
  assert.equal(parsed.clientKind, "client");
  assert.equal(parsed.agentVersion, "chrome-clipboard/1");
  assert.equal(parsed.hostname, "家里的 Chrome");
  assert.equal(parsed.apiVersion, 1);
  assert.equal(parsed.publicKey, VECTOR.publicKeyB64);
  assert.equal(parsed.code, "abc");
});

test("enrollment code drops pasted whitespace", () => {
  assert.equal(normalizeEnrollmentCode(" ab c\n"), "abc");
});

test("display name is trimmed, stripped, capped, and defaulted", () => {
  assert.equal(normalizeDisplayName("  家里的 Chrome  "), "家里的 Chrome");
  assert.equal(normalizeDisplayName(""), "Chrome");
  assert.equal([...normalizeDisplayName("a".repeat(81))].length, 80);
  assert.equal(normalizeDisplayName("A\u0001B"), "AB");
});

test("clipboard text keeps newlines and rejects blank or huge text", () => {
  assert.deepEqual(prepareClipboardText("  \n"), { ok: false, reason: "empty" });
  assert.deepEqual(prepareClipboardText("a\r\nb"), { ok: true, text: "a\nb" });
  const huge = "a".repeat(MAX_TEXT_BYTES + 1);
  assert.deepEqual(prepareClipboardText(huge), { ok: false, reason: "too-large" });
});

test("panel origin stays https and drops any path", () => {
  assert.deepEqual(normalizePanelOrigin(""), { ok: true, origin: "https://vps.why.band" });
  assert.deepEqual(normalizePanelOrigin("https://vps.why.band/tailnet"), { ok: true, origin: "https://vps.why.band" });
  assert.deepEqual(normalizePanelOrigin("http://vps.why.band"), { ok: false, error: "面板地址要以 https:// 开头" });
});

test("failure copy matches the cases a person can act on", () => {
  const origin = "https://vps.why.band";
  assert.equal(
    explainFailure({ phase: "enroll", status: 403, serverMessage: "注册码无效或已使用", origin }),
    "这个注册码不能用了。它可能已过期、已用过，或粘贴不完整。请回面板重新生成一个。",
  );
  assert.equal(
    explainFailure({ phase: "push", status: 401, serverMessage: "签名验证失败", origin }),
    "服务器没有接受这次发送。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。",
  );
  assert.equal(
    explainFailure({ phase: "push", status: 403, serverMessage: "设备已被撤销", origin }),
    "这台浏览器在面板上已被撤销。请重新连接。",
  );
  assert.equal(
    explainFailure({ phase: "push", status: 410, serverMessage: "设备已被删除", origin }),
    "这台浏览器在面板上已被删除。请重新连接。",
  );
  assert.equal(
    explainFailure({ phase: "push", status: 413, serverMessage: "文字过长", origin }),
    "选中的文字超过 256KB，云剪贴板放不下。",
  );
  assert.equal(
    explainFailure({ phase: "push", status: 0, serverMessage: "", origin }),
    "连不上 https://vps.why.band。检查网络后再试。",
  );
});

test("a list request signs GET over an empty body", async () => {
  const signed = await signAgentRequest({
    privateKeyJwk: VECTOR.privateJwk,
    deviceId: VECTOR.deviceId,
    body: "",
    nonce: VECTOR.nonce,
    timestamp: VECTOR.timestamp,
    method: "GET",
  });
  const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array()));
  let binary = "";
  for (const byte of digestBytes) binary += String.fromCharCode(byte);
  const digest = btoa(binary);
  assert.equal(signed.headers["X-NetTransfer-Body-Digest"], digest);
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "OKP", crv: "Ed25519", x: VECTOR.privateJwk.x },
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  const signature = Uint8Array.from(atob(signed.headers["X-NetTransfer-Signature"]), (c) => c.charCodeAt(0));
  const message = `v1:${VECTOR.deviceId}:${VECTOR.timestamp}:${VECTOR.nonce}:GET:${digest}`;
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, publicKey, signature, new TextEncoder().encode(message));
  assert.equal(ok, true);
});

test("reading the list explains auth failures without saying the send failed", () => {
  const origin = "https://vps.why.band";
  assert.equal(
    explainFailure({ phase: "list", status: 401, serverMessage: "签名验证失败", origin }),
    "没读到最近的内容。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。",
  );
  assert.equal(
    explainFailure({ phase: "list", status: 500, serverMessage: "读取剪切板失败", origin }),
    "没读到最近的内容：读取剪切板失败",
  );
});

test("agent urls and host permissions use the origin only", () => {
  assert.equal(agentUrl("https://vps.why.band", "enroll"), "https://vps.why.band/api/agent/v1/enroll");
  assert.equal(agentUrl("https://vps.why.band/", "clipboard"), "https://vps.why.band/api/agent/v1/clipboard");
  assert.equal(agentUrl("https://vps.why.band", "devices"), "https://vps.why.band/api/agent/v1/devices");
  assert.equal(agentUrl("https://vps.why.band", "keyboard"), "https://vps.why.band/api/agent/v1/keyboard/send");
  assert.equal(hostPermissionPattern("https://vps.why.band"), "https://vps.why.band/*");
});

test("a device send is one text event for that device", () => {
  assert.equal(
    buildKeyboardBody({ targetDeviceId: "dev-win", text: "你好\n" }),
    '{"apiVersion":1,"targetDeviceId":"dev-win","events":[{"action":"text","text":"你好\\n"}]}',
  );
  assert.equal(
    buildKeyboardBody({ targetDeviceId: "dev-mac", text: "https://vps.why.band", action: "open-url" }),
    '{"apiVersion":1,"targetDeviceId":"dev-mac","events":[{"action":"gesture","gesture":"open-url","text":"https://vps.why.band"}]}',
  );
  const origin = "https://vps.why.band";
  assert.equal(
    explainFailure({ phase: "deliver", status: 404, serverMessage: "目标设备不存在或已撤销", origin }),
    "这台设备不在了，或已经被撤销。请重新选择。",
  );
  assert.match(explainFailure({ phase: "devices", status: 401, serverMessage: "签名验证失败", origin }), /^没读到设备/);
});
