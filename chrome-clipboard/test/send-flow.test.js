import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_TEXT_BYTES } from "../protocol.js";
import {
  MENU_TITLE,
  TEST_TEXT,
  badgeText,
  decideContextAction,
  openSetup,
  readPageSelection,
  scriptTarget,
  toastMessage,
} from "../send-flow.js";

function field(tagName, value, start, end, type) {
  return { tagName, value, selectionStart: start, selectionEnd: end, type };
}

test("readPageSelection prefers an active field selection", () => {
  const text = "hello\nworld";
  const textarea = {
    activeElement: field("TEXTAREA", text, 0, 11),
    getSelection: () => "ignored",
  };
  assert.equal(readPageSelection(textarea), text);

  const input = {
    activeElement: field("INPUT", text, 0, 11, "text"),
    getSelection: () => "ignored",
  };
  assert.equal(readPageSelection(input), text);
});

test("readPageSelection runs from its source alone, as an injected page function", () => {
  const fn = new Function(`return (${readPageSelection.toString()})`)();
  const doc = {
    activeElement: field("INPUT", "hello\nworld", 0, 11, "text"),
    getSelection: () => "ignored",
  };
  assert.equal(fn(doc), "hello\nworld");
});

test("readPageSelection falls back when the field selection is collapsed or absent", () => {
  const collapsed = {
    activeElement: field("TEXTAREA", "hello\nworld", 2, 2),
    getSelection: () => "from-page",
  };
  assert.equal(readPageSelection(collapsed), "from-page");

  const page = { activeElement: null, getSelection: () => "page-selection" };
  assert.equal(readPageSelection(page), "page-selection");
});

test("decideContextAction opens setup until the browser is enrolled", () => {
  assert.deepEqual(
    decideContextAction({ enrolled: false, selectionText: "hello", pageText: "hello", pageOk: true }),
    { type: "open-setup" },
  );
});

test("decideContextAction keeps page newlines and rejects blank or huge text", () => {
  assert.deepEqual(
    decideContextAction({ enrolled: true, selectionText: "flat", pageText: "  \n", pageOk: true }),
    { type: "toast", message: "没有选中文字。" },
  );
  assert.deepEqual(
    decideContextAction({ enrolled: true, selectionText: "a b", pageText: "a\nb", pageOk: true }),
    { type: "push", text: "a\nb" },
  );
  assert.deepEqual(
    decideContextAction({ enrolled: true, selectionText: "user@example.com", pageText: "", pageOk: true }),
    { type: "push", text: "user@example.com" },
  );
  assert.deepEqual(
    decideContextAction({ enrolled: true, selectionText: "from-menu", pageText: "", pageOk: false }),
    { type: "push", text: "from-menu" },
  );
  assert.deepEqual(
    decideContextAction({
      enrolled: true,
      selectionText: "",
      pageText: "a".repeat(MAX_TEXT_BYTES + 1),
      pageOk: true,
    }),
    { type: "toast", message: "选中的文字超过 256KB，云剪贴板放不下。" },
  );
});

test("menu copy, toast, frame target, and badge", () => {
  assert.equal(MENU_TITLE, "发送到云剪贴板");
  assert.equal(TEST_TEXT, "来自 Chrome 插件的测试");
  assert.deepEqual(toastMessage({ ok: true, explain: "" }), { message: "已发送到云剪贴板", durationMs: 2500 });
  assert.equal(toastMessage({ ok: false, explain: "原因" }).message, "原因");
  assert.deepEqual(scriptTarget(7, 3), { tabId: 7, frameIds: [3] });
  assert.deepEqual(scriptTarget(7, undefined), { tabId: 7 });
  assert.equal(badgeText({ ok: true }), "OK");
  assert.equal(badgeText({ ok: false }), "!");
});

test("openSetup uses the popup, then a tab if the popup cannot open", async () => {
  let opened = false;
  const popup = await openSetup({
    action: { openPopup: async () => { opened = true; } },
    tabs: { create: async () => { throw new Error("should not open a tab"); } },
    runtime: { getURL: () => "chrome-extension://id/popup.html" },
  });
  assert.equal(popup, "popup");
  assert.equal(opened, true);

  const created = [];
  const tab = await openSetup({
    action: { openPopup: async () => { throw new Error("no gesture"); } },
    tabs: { create: async (options) => { created.push(options); } },
    runtime: { getURL: (path) => `chrome-extension://id/${path}` },
  });
  assert.equal(tab, "tab");
  assert.deepEqual(created, [{ url: "chrome-extension://id/popup.html" }]);
});
