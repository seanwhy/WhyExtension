# Chrome 云剪贴板插件 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做一个 Manifest V3 插件，把网页选中文字用 VPSPanel 现有的设备签名接口发到云剪贴板，并用一页弹窗完成注册。

**Architecture:** 纯函数放在可被 Node 测试的 ES 模块里：组包、签名、错误文案、弹窗状态、右键决策。`background.js` 和 `popup.js` 只负责调用 Chrome API。不打包、无依赖，Ed25519 用 Web Crypto。

**Tech Stack:** Chrome Manifest V3、Web Crypto Ed25519、Node 22 内置 `node:test` 与 Web Crypto。

**Spec:** `docs/superpowers/specs/2026-11-30-chrome-clipboard-design.md`

## Global Constraints

- 默认源站 `https://vps.why.band`，注册页路径 `/tailnet`
- 签名字符串 `v1:{deviceId}:{unix秒}:{nonce}:POST:{标准Base64(SHA-256(body))}`
- 请求头名为 `X-NetTransfer-Device`、`X-NetTransfer-Agent-API`、`X-NetTransfer-Timestamp`、`X-NetTransfer-Nonce`、`X-NetTransfer-Body-Digest`、`X-NetTransfer-Signature`，外加 `User-Agent: NetTransfer-Agent/1`
- 公钥是 32 字节原始公钥的标准 Base64
- 剪贴板正文键顺序为 `apiVersion`、`text`、`hostname`，`apiVersion` 为数字 `1`
- 注册正文包含 `platform:"chrome"`、`clientKind:"client"`、`agentVersion:"chrome-clipboard/1"`
- 文字上限 `256 * 1024` UTF-8 字节；显示名最长 80 个 Unicode 码位
- 私钥与设备 ID 只写入 `chrome.storage.local`
- 菜单标题固定为「发送到云剪贴板」
- 测试文字固定为「来自 Chrome 插件的测试」
- 成功提示「已发送到云剪贴板」，停留 2500 毫秒
- 不发心跳，不轮询命令

## Review Focus

- 注册码粘贴带空格或换行时，去掉空白后仍应能注册。测试在 Task 1。
- 只含空白或换行的选区应提示「没有选中文字。」且不产生推送正文。测试在 Task 1 与 Task 3。
- 输入框和文本域里的选区要能读到，不能只看 `window.getSelection()`。测试在 Task 3。
- 页面里读到的换行要优先于右键 `selectionText` 里被压扁的文本。测试在 Task 3。
- 推送 401 的文案要同时提到自动同步时间，以及失败后再重新连接。测试在 Task 1。

## File Structure

- `chrome-clipboard/package.json` — `"type": "module"`，让 Node 能加载插件模块
- `chrome-clipboard/protocol.js` — 源站、正文、签名、选区预处理、失败文案
- `chrome-clipboard/popup-view.js` — 弹窗两种状态的文案和可见性
- `chrome-clipboard/send-flow.js` — 右键之后做什么、提示文案、断开后的存储
- `chrome-clipboard/popup.html` / `popup.css` / `popup.js` — 设置界面
- `chrome-clipboard/background.js` — 菜单、签名发送、页面提示
- `chrome-clipboard/icons/icon16.png`、`icon48.png`、`icon128.png`
- `chrome-clipboard/manifest.json`
- `chrome-clipboard/test/*.test.js`

---

### Task 1: 协议与文案

**Files:**
- Create: `chrome-clipboard/package.json`
- Create: `chrome-clipboard/protocol.js`
- Test: `chrome-clipboard/test/protocol.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `DEFAULT_PANEL_ORIGIN = "https://vps.why.band"`
  - `MAX_TEXT_BYTES = 262144`
  - `normalizePanelOrigin(raw: string) -> { ok: true, origin: string } | { ok: false, error: string }`
  - `normalizeEnrollmentCode(raw: string) -> string`
  - `normalizeDisplayName(raw: string) -> string`
  - `prepareClipboardText(text: string) -> { ok: true, text: string } | { ok: false, reason: "empty" | "too-large" }`
  - `buildClipboardBody({ text, hostname }) -> string`
  - `buildEnrollBody({ code, publicKeyB64, hostname }) -> string`
  - `signAgentRequest({ privateKeyJwk, deviceId, body, nonce, timestamp }) -> Promise<{ body, headers }>`
  - `explainFailure({ phase: "enroll" | "push", status: number, serverMessage: string, origin: string }) -> string`
  - `agentUrl(origin: string, kind: "enroll" | "clipboard") -> string`
  - `hostPermissionPattern(origin: string) -> string`

- [ ] **Step 1: 写失败测试**

把仓库初始化在工作区根目录。测试文件用 `node:test`。固定测试向量：

```js
const VECTOR = {
  privateJwk: { kty: "OKP", crv: "Ed25519", d: "JGVtqqL-IKFM10IvK7kEDMi8RnOOw1iDEFgObuBr8w0", x: "nNKe3zFpxt690ii2UOo0OWmakKMmS3UnowuU7RFt85M" },
  publicKeyB64: "nNKe3zFpxt690ii2UOo0OWmakKMmS3UnowuU7RFt85M=",
  deviceId: "11111111-1111-1111-1111-111111111111",
  timestamp: 1700000000,
  nonce: "nonce-test-1",
  digest: "YkgiOUdSP0t6/FKowcVPw6EkyFuBdUWmrIJosvulIWw=",
  signature: "2uOT0ObqYF30WJax4XUrYieUZbufhmlf2uc+veaMkt+MvtozDgavI+0t+dFUH80GEiYvw6Gg7MJbsNOjPm9FCg==",
};
```

断言：

- `buildClipboardBody({ text: "你好", hostname: "Chrome" })` 等于 `{"apiVersion":1,"text":"你好","hostname":"Chrome"}`
- `signAgentRequest` 用上面的私钥、设备 ID、nonce、时间戳签这个正文，`headers["X-NetTransfer-Body-Digest"]` 等于向量里的 digest，`headers["X-NetTransfer-Signature"]` 等于向量里的 signature，`headers["X-NetTransfer-Agent-API"]` 为 `"1"`，`headers["User-Agent"]` 为 `"NetTransfer-Agent/1"`，时间戳和 nonce 原样进入对应头
- `buildEnrollBody({ code: "abc", publicKeyB64: VECTOR.publicKeyB64, hostname: "家里的 Chrome" })` 解析后 `platform` 为 `"chrome"`，`clientKind` 为 `"client"`，`agentVersion` 为 `"chrome-clipboard/1"`，`hostname` 为 `"家里的 Chrome"`，`apiVersion` 为 `1`
- `normalizeEnrollmentCode(" ab c\n")` 等于 `"abc"`
- `normalizeDisplayName("  家里的 Chrome  ")` 等于 `"家里的 Chrome"`
- `normalizeDisplayName("")` 等于 `"Chrome"`
- `normalizeDisplayName("a".repeat(81))` 长度为 80
- `normalizeDisplayName("A\u0001B")` 等于 `"AB"`
- `prepareClipboardText("  \n")` 为 `{ ok: false, reason: "empty" }`
- `prepareClipboardText("a\r\nb")` 为 `{ ok: true, text: "a\nb" }`
- 构造一个 UTF-8 长度大于 262144 的字符串，`prepareClipboardText` 返回 `{ ok: false, reason: "too-large" }`
- `normalizePanelOrigin("")` 与 `normalizePanelOrigin("https://vps.why.band/tailnet")` 都得到 `{ ok: true, origin: "https://vps.why.band" }`
- `normalizePanelOrigin("http://vps.why.band")` 为 `{ ok: false, error: "面板地址要以 https:// 开头" }`
- `explainFailure({ phase: "enroll", status: 403, serverMessage: "注册码无效或已使用", origin: "https://vps.why.band" })` 等于 `这个注册码不能用了。它可能已过期、已用过，或粘贴不完整。请回面板重新生成一个。`
- `explainFailure({ phase: "push", status: 401, serverMessage: "签名验证失败", origin: "https://vps.why.band" })` 等于 `服务器没有接受这次发送。请先确认系统时间是自动同步的，然后再试。若仍失败，请重新连接。`
- `explainFailure({ phase: "push", status: 403, serverMessage: "设备已被撤销", origin: "https://vps.why.band" })` 等于 `这台浏览器在面板上已被撤销。请重新连接。`
- `explainFailure({ phase: "push", status: 410, serverMessage: "设备已被删除", origin: "https://vps.why.band" })` 等于 `这台浏览器在面板上已被删除。请重新连接。`
- `explainFailure({ phase: "push", status: 413, serverMessage: "文字过长", origin: "https://vps.why.band" })` 等于 `选中的文字超过 256KB，云剪贴板放不下。`
- `explainFailure({ phase: "push", status: 0, serverMessage: "", origin: "https://vps.why.band" })` 等于 `连不上 https://vps.why.band。检查网络后再试。`
- `agentUrl("https://vps.why.band", "enroll")` 等于 `https://vps.why.band/api/agent/v1/enroll`
- `agentUrl("https://vps.why.band/", "clipboard")` 等于 `https://vps.why.band/api/agent/v1/clipboard`
- `hostPermissionPattern("https://vps.why.band")` 等于 `https://vps.why.band/*`
- 用返回的公钥验证向量签名，确认消息字符串是 `v1:11111111-1111-1111-1111-111111111111:1700000000:nonce-test-1:POST:YkgiOUdSP0t6/FKowcVPw6EkyFuBdUWmrIJosvulIWw=`

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test chrome-clipboard/test/protocol.test.js`
Expected: FAIL，模块不存在

- [ ] **Step 3: 实现 `protocol.js`**

`package.json` 只写 `{ "type": "module", "private": true }`。`signAgentRequest` 用 `crypto.subtle.importKey("jwk", ...)` 导入私钥，对 UTF-8 消息签名，摘要和签名都用标准 Base64。正文就是传入的 `body` 字符串本身，不再重新序列化。`buildClipboardBody` 和 `buildEnrollBody` 用 `JSON.stringify`，键按上面的顺序插入。显示名去掉码位小于 32 和等于 127 的字符，再 trim，再按码位截到 80；空结果用 `Chrome`。

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test chrome-clipboard/test/protocol.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add chrome-clipboard/package.json chrome-clipboard/protocol.js chrome-clipboard/test/protocol.test.js docs/superpowers/specs/2026-11-30-chrome-clipboard-design.md docs/superpowers/plans/2026-11-30-chrome-clipboard.md
git commit -m "feat: add signed clipboard protocol helpers"
```

---

### Task 2: 设置弹窗

**Files:**
- Create: `chrome-clipboard/popup-view.js`
- Create: `chrome-clipboard/popup.html`
- Create: `chrome-clipboard/popup.css`
- Create: `chrome-clipboard/popup.js`
- Test: `chrome-clipboard/test/popup-view.test.js`

**Interfaces:**
- Consumes: `normalizeDisplayName`、`normalizeEnrollmentCode`、`normalizePanelOrigin`、`DEFAULT_PANEL_ORIGIN`
- Produces:
  - `STORAGE_AREA = "local"`
  - `popupView({ connected, connecting, displayName }) -> { heading, lead, mode, nameHint, codeHint, primaryLabel, primaryDisabled, openPanelLabel, testLabel, reconnectLabel, statusLine, howTo }`
  - `RECONNECT_CONFIRM` 字符串
  - `disconnectPatch() -> { deviceId: "", privateKeyJwk: null, publicKeyB64: "" }`
  - 弹窗元素 id：`lead`、`setup`、`connected`、`displayName`、`nameHint`、`openPanel`、`code`、`codeHint`、`primary`、`error`、`statusLine`、`howTo`、`testSend`、`reconnect`、`advanced`、`panelOrigin`

- [ ] **Step 1: 写失败测试**

断言未连接且不在连接中时：`mode` 为 `"setup"`，`heading` 为 `云剪贴板`，`lead` 为 `选中网页文字，右键就能发到面板。`，`nameHint` 为 `这个名字会出现在云剪贴板记录上。连接之后不能修改；要改名字需要重新连接。`，`codeHint` 为 `10 分钟内有效，只能用一次`，`openPanelLabel` 为 `打开面板生成注册码`，`primaryLabel` 为 `连接`，`primaryDisabled` 为 false。

连接中：`mode` 为 `"connecting"`，`primaryLabel` 为 `正在连接…`，`primaryDisabled` 为 true。

已连接且 `displayName` 为 `家里的 Chrome`：`mode` 为 `"connected"`，`statusLine` 为 `已连接`，`howTo` 为 `网页里选中文字，右键「发送到云剪贴板」。`，`testLabel` 为 `发送一句测试`，`reconnectLabel` 为 `重新连接`，另有一行名字说明等于 `这台浏览器在云剪贴板上显示为 家里的 Chrome`。这个字段名用 `nameLine`。

`RECONNECT_CONFIRM` 等于 `断开后，右键发送会停用。这台浏览器仍留在面板的设备列表里，需要的话到面板上撤销。重新连接要用新的注册码。`

`STORAGE_AREA` 等于 `"local"`。

`disconnectPatch()` 返回 `{ deviceId: "", privateKeyJwk: null, publicKeyB64: "" }`。

读取 `popup.html`：包含「高级」，包含 `id="panelOrigin"`，不包含「私钥」，不包含「设备 ID」。

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test chrome-clipboard/test/popup-view.test.js`
Expected: FAIL，模块不存在

- [ ] **Step 3: 实现弹窗**

`popup-view.js` 只返回文案和状态，不碰 DOM。`popup.html` 使用上面的 id。未连接时显示 `#setup`，已连接时显示 `#connected`。`#advanced` 默认隐藏，由一个按钮「高级」切换。`#error` 用文本而不是只靠颜色。`popup.css` 使用系统字体，内容宽度 320 到 360 像素，作为独立标签打开时居中。`popup.js` 从 `chrome.storage.local` 读写 `{ panelOrigin, displayName, deviceId, privateKeyJwk, publicKeyB64 }`。没有 `deviceId` 或没有 `privateKeyJwk` 就是未连接。连接前用 `normalizeDisplayName` 和 `normalizeEnrollmentCode`。注册码为空时，`#error` 写 `请先粘贴注册码`。源站不合法时把 `normalizePanelOrigin` 的 `error` 写进 `#error`。合法源站和默认源站不同，先 `chrome.permissions.request({ origins: [origin + "/*"] })`，用户拒绝则停在设置页并写 `需要允许访问这个面板地址`。然后生成密钥，`POST origin + "/api/agent/v1/enroll"`，成功后把密钥和 `deviceId` 写入 local，名字输入框改为只读。`#openPanel` 打开 `origin + "/tailnet"`。`#testSend` 向后台发 `{ type: "test-push" }`。`#reconnect` 先 `confirm(RECONNECT_CONFIRM)`，确认后把 `disconnectPatch()` 写入 `chrome.storage.local`，保留源站和显示名。注册和测试发送的地址用 `agentUrl`。权限请求的源站模式用 `hostPermissionPattern`。

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test chrome-clipboard/test/popup-view.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add chrome-clipboard/popup-view.js chrome-clipboard/popup.html chrome-clipboard/popup.css chrome-clipboard/popup.js chrome-clipboard/test/popup-view.test.js
git commit -m "feat: add clipboard extension setup popup"
```

---

### Task 3: 右键发送

**Files:**
- Create: `chrome-clipboard/send-flow.js`
- Create: `chrome-clipboard/background.js`
- Test: `chrome-clipboard/test/send-flow.test.js`

**Interfaces:**
- Consumes: `prepareClipboardText`、`buildClipboardBody`、`signAgentRequest`、`explainFailure`、`DEFAULT_PANEL_ORIGIN`
- Produces:
  - `TEST_TEXT = "来自 Chrome 插件的测试"`
  - `TOAST_MS = 2500`
  - `SUCCESS_TOAST = "已发送到云剪贴板"`
  - `MENU_ID = "send-cloud-clipboard"`
  - `MENU_TITLE = "发送到云剪贴板"`
  - `readPageSelection(doc) -> string`
  - `decideContextAction({ enrolled, selectionText, pageText, pageOk }) -> { type: "open-setup" } | { type: "toast", message: string } | { type: "push", text: string }`
  - `toastMessage({ ok, explain }) -> { message: string, durationMs: number }`
  - `scriptTarget(tabId: number, frameId: number | undefined) -> { tabId: number, frameIds?: number[] }`
  - `badgeText({ ok: boolean }) -> "OK" | "!"`
  - `openSetup(chromeApi) -> Promise<"popup" | "tab">`

- [ ] **Step 1: 写失败测试**

`readPageSelection` 用假文档：

- `activeElement` 是 `TEXTAREA`，`value` 为 `hello\nworld`，`selectionStart` 0，`selectionEnd` 11，返回 `hello\nworld`
- `activeElement` 是 `INPUT` 且 `type` 为 `text`，同样返回选中片段
- 文本域选区折叠（start 等于 end）时，改用 `getSelection()` 的字符串
- 没有活动元素时，返回 `getSelection()` 的字符串

`decideContextAction`：

- `enrolled: false` 时返回 `{ type: "open-setup" }`，即使选区有字
- 已连接、`pageOk: true`、`pageText` 为 `"  \n"`，返回 `{ type: "toast", message: "没有选中文字。" }`
- 已连接、`pageOk: true`、`pageText` 为 `"a\nb"`，`selectionText` 为 `"a b"`，返回 `{ type: "push", text: "a\nb" }`
- 已连接、`pageOk: false`、`selectionText: "from-menu"`，返回 `{ type: "push", text: "from-menu" }`
- 已连接且文本 UTF-8 超过 262144 字节，返回过长提示 `选中的文字超过 256KB，云剪贴板放不下。`

`MENU_TITLE` 等于 `发送到云剪贴板`。`TEST_TEXT` 等于 `来自 Chrome 插件的测试`。`toastMessage({ ok: true, explain: "" })` 为 `{ message: "已发送到云剪贴板", durationMs: 2500 }`。失败时 `message` 就是传入的 `explain`。

`scriptTarget(7, 3)` 等于 `{ tabId: 7, frameIds: [3] }`。`scriptTarget(7, undefined)` 等于 `{ tabId: 7 }`。`badgeText({ ok: true })` 为 `"OK"`，`badgeText({ ok: false })` 为 `"!"`。

`openSetup`：`action.openPopup` 成功则返回 `"popup"` 且不打开标签；它抛错时 `tabs.create` 打开 `runtime.getURL("popup.html")` 并返回 `"tab"`。

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test chrome-clipboard/test/send-flow.test.js`
Expected: FAIL，模块不存在

- [ ] **Step 3: 实现发送流程**

`readPageSelection` 在文本域，以及类型为 `text`、`search`、`url`、`tel`、`password` 的输入框上使用 `selectionStart/selectionEnd`；选区折叠或不是这类元素时用 `getSelection()`。`background.js` 在安装时创建菜单，`contexts` 只有 `selection`，id 和标题用上面的常量。点击后从 `chrome.storage.local` 读取配置。未连接时调用 `openSetup`。已连接时用 `scriptTarget(tab.id, info.frameId)` 执行 `readPageSelection`；失败则用 `info.selectionText`，并把 `pageOk` 设为 false。决策为 toast 或推送成功后，再执行一段自包含函数把提示画到同一 `scriptTarget` 的页面角落，2500 毫秒后移除。脚本执行失败时用 `badgeText` 设置工具栏角标，title 用同一句提示，2500 毫秒后清除。推送地址用 `agentUrl`，`POST` 该地址，正文用 `buildClipboardBody`，头用 `signAgentRequest`，nonce 用 16 字节随机数的标准 Base64，时间戳用当前 unix 秒。`hostname` 用已保存的显示名。非 201 时读服务器 JSON 的 `error` 字段，交给 `explainFailure`。后台同时接受 `{ type: "test-push" }`，正文使用 `TEST_TEXT`，并把 `{ ok, message }` 回给弹窗。不要注册 alarm，不要调用心跳接口。

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test chrome-clipboard/test/send-flow.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add chrome-clipboard/send-flow.js chrome-clipboard/background.js chrome-clipboard/test/send-flow.test.js
git commit -m "feat: send selected text from the context menu"
```

---

### Task 4: 清单与图标

**Files:**
- Create: `chrome-clipboard/manifest.json`
- Create: `chrome-clipboard/icons/icon16.png`
- Create: `chrome-clipboard/icons/icon48.png`
- Create: `chrome-clipboard/icons/icon128.png`
- Test: `chrome-clipboard/test/manifest.test.js`

**Interfaces:**
- Consumes: `popup.html`、`background.js`
- Produces: 可在 `chrome://extensions` 里以「加载已解压的扩展程序」安装的目录 `chrome-clipboard/`

- [ ] **Step 1: 写失败测试**

读取 `manifest.json` 并断言：`manifest_version` 为 3，`name` 为 `云剪贴板`，`action.default_popup` 为 `popup.html`，`background.service_worker` 为 `background.js` 且 `type` 为 `module`，`permissions` 同时包含 `contextMenus`、`storage`、`scripting`、`activeTab`，`host_permissions` 为 `["https://vps.why.band/*"]`，`optional_host_permissions` 为 `["https://*/*"]`。没有 `content_scripts`。三张图标文件都存在，且 PNG 签名为 `89 50 4E 47`。

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test chrome-clipboard/test/manifest.test.js`
Expected: FAIL，清单不存在

- [ ] **Step 3: 写清单并用无依赖脚本生成三张剪贴板图标**

图标是深蓝底上的浅色剪贴板，16、48、128 三种尺寸。不新增运行时依赖。

- [ ] **Step 4: 运行全部测试**

Run: `node --test chrome-clipboard/test/*.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add chrome-clipboard/manifest.json chrome-clipboard/icons
git commit -m "feat: add extension manifest and icons"
```
