import assert from "node:assert/strict";
import { test } from "node:test";
import { clipboardCard, formatWhen, recentItems } from "../clipboard-list.js";

const now = new Date(2026, 10, 30, 15, 0, 0);

test("recent items are the first three, newest first as the server sends them", () => {
  const items = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }];
  assert.deepEqual(recentItems(items).map((item) => item.id), ["1", "2", "3"]);
  assert.deepEqual(recentItems(null), []);
});

test("a text card copies the full text and only previews the start", () => {
  const text = `${"甲".repeat(180)}\n末尾不要出现在预览里`;
  const card = clipboardCard({
    id: "a",
    text,
    deviceName: "家里的 Chrome",
    createdAt: new Date(now.getTime() - 3 * 60 * 1000).toISOString(),
  }, now);
  assert.equal(card.copyText, text);
  assert.equal(card.copyLabel, "复制全文");
  assert.equal(card.canCopy, true);
  assert.equal(card.preview.endsWith("…"), true);
  assert.equal(card.preview.includes("末尾不要出现在预览里"), false);
  assert.equal(card.meta, "家里的 Chrome · 3 分钟前");
});

test("short text keeps its line breaks", () => {
  const card = clipboardCard({
    id: "b",
    text: "第一行\n第二行",
    deviceName: "Chrome",
    createdAt: new Date(now.getTime() - 10 * 1000).toISOString(),
  }, now);
  assert.equal(card.preview, "第一行\n第二行");
  assert.equal(card.copyLabel, "复制");
  assert.equal(card.copyText, "第一行\n第二行");
  assert.equal(card.meta.endsWith("刚刚"), true);
});

test("a file card copies the link, and encrypted items cannot be copied", () => {
  const file = clipboardCard({
    id: "f",
    kind: "file",
    fileName: "笔记.txt",
    size: 2048,
    url: "https://vps.why.band/file/1",
    text: "https://vps.why.band/file/1",
    deviceName: "Windows",
    createdAt: new Date(2026, 10, 30, 12, 0, 0).toISOString(),
  }, now);
  assert.equal(file.copyLabel, "复制链接");
  assert.equal(file.copyText, "https://vps.why.band/file/1");
  assert.equal(file.preview.includes("笔记.txt"), true);
  assert.equal(file.preview.includes("2 KB"), true);
  const hm = new Date(2026, 10, 30, 12, 0, 0).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  assert.equal(file.meta, `Windows · 今天 ${hm}`);

  const secret = clipboardCard({ id: "e", kind: "e2ee", text: "NT-E2EE-V1:abc", deviceName: "手机" }, now);
  assert.equal(secret.canCopy, false);
  assert.equal(secret.copyText, "");
  assert.equal(secret.preview, "这是加密内容，这台浏览器打不开。");
});

test("formatWhen uses yesterday and an absolute day", () => {
  const yesterday = new Date(2026, 10, 29, 9, 5, 0);
  const hm = yesterday.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  assert.equal(formatWhen(yesterday.toISOString(), now), `昨天 ${hm}`);
  const older = new Date(2026, 10, 2, 8, 0, 0);
  const olderHm = older.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  assert.equal(formatWhen(older.toISOString(), now), `11月2日 ${olderHm}`);
});
