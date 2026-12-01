import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);

test("manifest is a loadable clipboard extension", () => {
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "云剪贴板");
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(manifest.background.type, "module");
  for (const permission of ["contextMenus", "storage", "scripting", "activeTab", "clipboardWrite", "alarms"]) {
    assert.ok(manifest.permissions.includes(permission));
  }
  assert.deepEqual(manifest.host_permissions, ["https://vps.why.band/*"]);
  assert.deepEqual(manifest.optional_host_permissions, ["https://*/*"]);
  assert.equal(manifest.content_scripts, undefined);
});

test("icons are png files", () => {
  for (const name of ["icons/icon16.png", "icons/icon48.png", "icons/icon128.png"]) {
    const bytes = readFileSync(new URL(name, root));
    assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  }
});
