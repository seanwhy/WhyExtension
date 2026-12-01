export const RECENT_LIMIT = 3;
const PREVIEW_CHARS = 140;

export function recentItems(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, RECENT_LIMIT);
}

export function formatWhen(iso, now) {
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return "";
  const delta = now.getTime() - time.getTime();
  if (delta < 60 * 1000) return "刚刚";
  if (delta < 60 * 60 * 1000) return `${Math.floor(delta / 60000)} 分钟前`;
  const hm = time.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (time.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (time.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  return `${time.getMonth() + 1}月${time.getDate()}日 ${hm}`;
}

function previewText(text) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  const chars = [...normalized];
  if (chars.length <= PREVIEW_CHARS) return { preview: normalized, truncated: false };
  return {
    preview: `${chars.slice(0, PREVIEW_CHARS).join("").replace(/\s+$/u, "")}…`,
    truncated: true,
  };
}

function formatSize(size) {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  const mb = n / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export function clipboardCard(item, now = new Date()) {
  const kind = item?.kind || "text";
  const when = formatWhen(item?.createdAt, now);
  const who = String(item?.deviceName || "").trim() || "未命名设备";
  const meta = when ? `${who} · ${when}` : who;
  if (kind === "e2ee") {
    return {
      id: item?.id || "",
      meta,
      preview: "这是加密内容，这台浏览器打不开。",
      copyText: "",
      copyLabel: "",
      canCopy: false,
    };
  }
  if (kind === "file") {
    const name = String(item?.fileName || "").trim() || "文件";
    const size = formatSize(item?.size);
    const link = String(item?.url || item?.text || "");
    return {
      id: item?.id || "",
      meta,
      preview: size ? `${name}\n${size}` : name,
      copyText: link,
      copyLabel: "复制链接",
      canCopy: link.trim() !== "",
    };
  }
  const full = String(item?.text || "");
  const shown = previewText(full);
  return {
    id: item?.id || "",
    meta,
    preview: shown.preview,
    copyText: full,
    copyLabel: shown.truncated ? "复制全文" : "复制",
    canCopy: full.trim() !== "",
  };
}
