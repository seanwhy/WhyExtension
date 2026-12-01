import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chosenTarget,
  contextMenuItems,
  deliverResult,
  destinationHint,
  deviceChoices,
  menuTarget,
  menuTitle,
  prepareDeviceAction,
  prepareDeviceText,
} from "../device-target.js";
import { MENU_ID } from "../send-flow.js";

const devices = [
  { id: "self", displayName: "家里的 Chrome", keyboardSupported: false, online: true },
  {
    id: "win",
    displayName: "书房的 Windows",
    platform: "windows",
    keyboardSupported: true,
    keyboardActive: true,
    keyboardTextSupported: true,
    supportedGestures: ["clipboard", "open-url", "paste"],
    online: true,
  },
  {
    id: "mac",
    displayName: "客厅的 Mac",
    platform: "darwin",
    keyboardSupported: true,
    supportedGestures: ["clipboard", "open-url", "paste"],
    online: true,
  },
  { id: "old", displayName: "出差电脑", keyboardSupported: true, online: false },
  { id: "phone", displayName: "手机", keyboardSupported: false, online: true },
  { id: "gone", displayName: "已撤销", revoked: true, keyboardSupported: true, online: true },
];

test("device choices keep the cloud board first and skip this browser", () => {
  const choices = deviceChoices(devices, "self");
  assert.deepEqual(choices.map((choice) => choice.name), [
    "云剪贴板",
    "书房的 Windows",
    "客厅的 Mac",
    "出差电脑",
    "家里的 Chrome",
    "手机",
  ]);
  assert.equal(choices[0].canSend, true);
  assert.equal(choices[0].hint, "所有设备都能看到");
  assert.equal(choices.find((choice) => choice.id === "win").hint, "可以接收");
  assert.equal(choices.find((choice) => choice.id === "win").receiving, true);
  assert.equal(choices.find((choice) => choice.id === "mac").receiving, false);
  assert.equal(choices.find((choice) => choice.id === "mac").canSend, true);
  assert.equal(choices.find((choice) => choice.id === "old").canSend, false);
  assert.equal(choices.find((choice) => choice.id === "self").hint, "就是这台浏览器");
  assert.equal(choices.find((choice) => choice.id === "phone").hint, "这台设备收不了文字");
  assert.equal(choices.some((choice) => choice.id === "gone"), false);
});

test("a missing saved device falls back to the cloud board", () => {
  const choices = deviceChoices(devices, "self");
  assert.equal(chosenTarget(choices, "win").id, "win");
  assert.equal(chosenTarget(choices, "old").id, "old");
  assert.equal(chosenTarget(choices, "missing").name, "云剪贴板");
  assert.equal(destinationHint(choices[0]), "所有设备都能看到");
  assert.equal(destinationHint(chosenTarget(choices, "win")), "只发到这台设备，并输入到它的光标处");
});

test("menu title and device text stay short enough to type", () => {
  assert.equal(menuTitle(""), "发送到云剪贴板");
  assert.equal(menuTitle("云剪贴板"), "发送到云剪贴板");
  assert.equal(menuTitle("书房的 Windows"), "发送到书房的 Windows");
  assert.equal(menuTitle("甲".repeat(40)).length, "发送到".length + 24);
  assert.equal(prepareDeviceText("你好\r\n").text, "你好\n");
  assert.equal(prepareDeviceText("   ").ok, false);
  assert.equal(prepareDeviceText("甲".repeat(4001)).reason, "too-large");
});

test("the right-click menu keeps the cloud board and device names, then offers actions", () => {
  const items = contextMenuItems(deviceChoices(devices, "self"));
  assert.equal(items[0].id, MENU_ID);
  assert.deepEqual(items.filter((item) => !item.parentId).map((item) => item.title), [
    "发送到云剪贴板",
    "发送到书房的 Windows",
    "发送到客厅的 Mac（未在接收）",
  ]);
  assert.deepEqual(items.filter((item) => item.parentId === "send-device:win").map((item) => item.title), [
    "复制到剪贴板",
    "复制到光标",
    "在浏览器打开链接",
    "在浏览器搜索这段文字",
    "粘贴到当前窗口",
  ]);
  assert.equal(menuTarget("send-device:win", items), null);
  assert.equal(menuTarget(items[0].id, items).kind, "cloud");
  assert.deepEqual(menuTarget("send-device:win:cursor", items), {
    kind: "device",
    id: "win",
    name: "书房的 Windows",
    action: "cursor",
    platform: "windows",
  });
  assert.equal(menuTarget("send-device:mac:clipboard", items).platform, "darwin");
  assert.equal(menuTarget("missing", items), null);
  const percent = contextMenuItems([{
    id: "p",
    name: "100% 完成",
    cloud: false,
    canSend: true,
    receiving: true,
    platform: "windows",
    gestures: ["clipboard", "open-url", "paste"],
    textSupported: true,
  }]);
  assert.equal(percent[1].title, "发送到100%% 完成");
});

test("legacy and partial-capability devices hide unsupported actions", () => {
  const choices = deviceChoices([
    { id: "legacy", displayName: "旧版电脑", platform: "windows", keyboardSupported: true, online: true },
    {
      id: "wayland",
      displayName: "Ubuntu Wayland",
      platform: "linux",
      keyboardSupported: true,
      keyboardActive: true,
      keyboardTextSupported: false,
      supportedGestures: ["clipboard", "open-url"],
      online: true,
    },
    { id: "nas", displayName: "NAS", platform: "linux", keyboardSupported: false, online: true },
  ], "self");

  assert.equal(choices.find((c) => c.id === "nas").canSend, false);
  const wayland = choices.find((c) => c.id === "wayland");
  assert.equal(wayland.canSend, true);
  assert.equal(destinationHint(wayland), "只发到这台设备的剪贴板");

  const items = contextMenuItems(choices);
  assert.deepEqual(
    items.filter((item) => item.parentId === "send-device:legacy").map((item) => item.title),
    ["复制到光标"],
  );
  assert.deepEqual(
    items.filter((item) => item.parentId === "send-device:wayland").map((item) => item.title),
    ["复制到剪贴板", "在浏览器打开链接", "在浏览器搜索这段文字"],
  );
  assert.equal(items.some((item) => item.deviceId === "nas"), false);
});

test("menuTarget recovers device action when MV3 worker wakes with empty in-memory menuItems", () => {
  assert.deepEqual(menuTarget("send-device:mac:cursor", []), {
    kind: "device",
    id: "mac",
    name: "这台设备",
    action: "cursor",
    platform: "",
  });
  assert.deepEqual(menuTarget("send-device:dev:with:colons:open-url", []), {
    kind: "device",
    id: "dev:with:colons",
    name: "这台设备",
    action: "open-url",
    platform: "",
  });
  assert.equal(menuTarget("send-device:mac", []), null);
  assert.equal(menuTarget("missing", []), null);
});

test("each device action prepares only the text that action can send", () => {
  assert.equal(prepareDeviceAction("cursor", "你好\r\n").text, "你好\n");
  assert.equal(prepareDeviceAction("cursor", "甲".repeat(4001)).ok, false);
  assert.equal(prepareDeviceAction("clipboard", "甲".repeat(4001)).ok, true);
  assert.equal(prepareDeviceAction("open-url", " https://vps.why.band/a ").text, "https://vps.why.band/a");
  assert.equal(prepareDeviceAction("open-url", "example.com/a").text, "https://example.com/a");
  assert.equal(prepareDeviceAction("open-url", "不是链接").ok, false);
  assert.equal(prepareDeviceAction("open-url", "javascript:alert(1)").ok, false);
  assert.equal(prepareDeviceAction("search", "你好").text, "https://www.google.com/search?q=%E4%BD%A0%E5%A5%BD");
  assert.equal(prepareDeviceAction("search", "你好").wireAction, "open-url");
  assert.equal(prepareDeviceAction("paste", "你好").wireAction, "paste");
});

test("delivery only counts when the device is receiving", () => {
  assert.deepEqual(deliverResult({ name: "书房的 Windows", status: 200, accepted: 1, receiverActive: true }), {
    ok: true,
    message: "已发到书房的 Windows",
  });
  assert.match(
    deliverResult({ name: "客厅的 Mac", status: 200, accepted: 1, receiverActive: true, action: "cursor", platform: "darwin" }).message,
    /辅助功能/,
  );
  assert.equal(
    deliverResult({ name: "书房的 Windows", status: 200, accepted: 1, receiverActive: true, action: "clipboard", platform: "windows" }).message,
    "已复制到书房的 Windows的剪贴板",
  );
  assert.equal(
    deliverResult({ name: "书房的 Windows", status: 200, accepted: 1, receiverActive: true, action: "open-url", platform: "windows" }).message,
    "已在书房的 Windows的浏览器打开链接",
  );
  assert.equal(
    deliverResult({ name: "书房的 Windows", status: 200, accepted: 1, receiverActive: true, action: "search", platform: "windows" }).message,
    "已在书房的 Windows的浏览器打开搜索",
  );
  assert.equal(
    deliverResult({ name: "书房的 Windows", status: 200, accepted: 1, receiverActive: true, action: "paste", platform: "windows" }).message,
    "已粘贴到书房的 Windows",
  );
  assert.match(
    deliverResult({ name: "客厅的 Mac", status: 200, accepted: 1, receiverActive: true, action: "paste", platform: "darwin" }).message,
    /辅助功能.*剪贴板/,
  );
  assert.equal(deliverResult({ name: "书房的 Windows", status: 200, accepted: 1, receiverActive: false }).ok, false);
  assert.match(deliverResult({ name: "书房的 Windows", status: 200, accepted: 0 }).message, /没发到书房的 Windows/);
  assert.equal(deliverResult({ name: "书房的 Windows", status: 404, accepted: 0 }).message, "");
});
