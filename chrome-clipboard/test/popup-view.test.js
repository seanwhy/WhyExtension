import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RECONNECT_CONFIRM, STORAGE_AREA, disconnectPatch, popupView } from "../popup-view.js";

const HINT = "这个名字会出现在云剪贴板记录上。连接之后不能修改；要改名字需要重新连接。";

test("setup view explains the three steps", () => {
  const view = popupView({ connected: false, connecting: false, displayName: "Chrome" });
  assert.equal(view.mode, "setup");
  assert.equal(view.heading, "云剪贴板");
  assert.equal(view.lead, "选中网页文字，右键就能发到面板。");
  assert.equal(view.nameHint, HINT);
  assert.equal(view.codeHint, "10 分钟内有效，只能用一次");
  assert.equal(view.openPanelLabel, "打开面板生成注册码");
  assert.equal(view.primaryLabel, "连接");
  assert.equal(view.primaryDisabled, false);
});

test("connecting view disables the button", () => {
  const view = popupView({ connected: false, connecting: true, displayName: "Chrome" });
  assert.equal(view.mode, "connecting");
  assert.equal(view.primaryLabel, "正在连接…");
  assert.equal(view.primaryDisabled, true);
});

test("connected view names this browser", () => {
  const view = popupView({ connected: true, connecting: false, displayName: "家里的 Chrome" });
  assert.equal(view.mode, "connected");
  assert.equal(view.statusLine, "已连接");
  assert.equal(view.howTo, "选中文字后右键，可以发到云剪贴板。指到某台设备上，再选择复制、输入到光标，或在浏览器打开。");
  assert.equal(view.testLabel, "发送一句测试");
  assert.equal(view.reconnectLabel, "重新连接");
  assert.equal(view.nameLine, "这台浏览器在云剪贴板上显示为 家里的 Chrome");
  assert.equal(view.originLocked, true);
  assert.equal(view.originHint, "要换面板地址，请先重新连接。");
});

test("setup view still lets the panel address be edited", () => {
  const view = popupView({ connected: false, connecting: false, displayName: "Chrome" });
  assert.equal(view.originLocked, false);
  assert.equal(view.originHint, "");
});

test("storage stays on this browser and disconnect clears the key", () => {
  assert.equal(STORAGE_AREA, "local");
  assert.equal(RECONNECT_CONFIRM, "断开后，右键发送会停用。这台浏览器仍留在面板的设备列表里，需要的话到面板上撤销。重新连接要用新的注册码。");
  assert.deepEqual(disconnectPatch(), { deviceId: "", privateKeyJwk: null, publicKeyB64: "" });
});

test("popup page hides keys and keeps the panel address advanced", () => {
  const html = readFileSync(new URL("../popup.html", import.meta.url), "utf8");
  assert.match(html, /高级/);
  assert.match(html, /id="panelOrigin"/);
  assert.doesNotMatch(html, /私钥/);
  assert.doesNotMatch(html, /设备 ID/);
});
