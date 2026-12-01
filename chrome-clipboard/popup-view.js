export const STORAGE_AREA = "local";

export const RECONNECT_CONFIRM = "断开后，右键发送会停用。这台浏览器仍留在面板的设备列表里，需要的话到面板上撤销。重新连接要用新的注册码。";

const NAME_HINT = "这个名字会出现在云剪贴板记录上。连接之后不能修改；要改名字需要重新连接。";

export function disconnectPatch() {
  return { deviceId: "", privateKeyJwk: null, publicKeyB64: "" };
}

export function popupView({ connected, connecting, displayName }) {
  const name = displayName || "Chrome";
  const shared = {
    heading: "云剪贴板",
    nameHint: NAME_HINT,
    codeHint: "10 分钟内有效，只能用一次",
    openPanelLabel: "打开面板生成注册码",
    testLabel: "发送一句测试",
    reconnectLabel: "重新连接",
    statusLine: "已连接",
    howTo: "选中文字后右键，可以发到云剪贴板。指到某台设备上，再选择复制、输入到光标，或在浏览器打开。",
    nameLine: `这台浏览器在云剪贴板上显示为 ${name}`,
    originLocked: false,
    originHint: "",
  };
  if (connected) {
    return {
      ...shared,
      lead: shared.howTo,
      mode: "connected",
      primaryLabel: "连接",
      primaryDisabled: false,
      originLocked: true,
      originHint: "要换面板地址，请先重新连接。",
    };
  }
  if (connecting) {
    return {
      ...shared,
      lead: "选中网页文字，右键就能发到面板。",
      mode: "connecting",
      primaryLabel: "正在连接…",
      primaryDisabled: true,
    };
  }
  return {
    ...shared,
    lead: "选中网页文字，右键就能发到面板。",
    mode: "setup",
    primaryLabel: "连接",
    primaryDisabled: false,
  };
}
