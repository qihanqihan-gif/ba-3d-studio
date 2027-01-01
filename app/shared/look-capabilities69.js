const cleanId = value => String(value ?? "").trim().replace(/^r11:/i, "");

export function createLookCapabilitiesIndex69(data) {
  if (data?.schema !== 1 || !Array.isArray(data.looks)) return null;
  const byId = new Map();
  for (const item of data.looks) {
    const id = cleanId(item?.id);
    if (!id || byId.has(id)) continue;
    byId.set(id, {
      id,
      preview: item.preview === true,
      studio: item.studio === true,
      assembly: item.assembly === true,
      won: new Set(Array.isArray(item.won) ? item.won.map(cleanId).filter(Boolean) : []),
      failed: new Set(Array.isArray(item.failed) ? item.failed.map(cleanId).filter(Boolean) : []),
    });
  }
  return { get: id => byId.get(cleanId(id)) || null, size: byId.size };
}

export function lookSummary69(index, { id, entry, part, peerId, blocked = false } = {}) {
  const look = index?.get(id);
  if (!look) return null;
  const routeKeys = ["preview", "studio", "assembly"];
  const routeNames = { preview: "场景试穿", studio: "动作室图鉴", assembly: "独立组装图鉴" };
  const available = routeKeys.filter(key => look[key]);
  const currentAvailable = Boolean(look[entry]);
  const other = available.filter(key => key !== entry).map(key => routeNames[key]);
  const notes = [];
  let brief = entry !== "assembly" && look.assembly ? "另有组装入口"
    : entry !== "studio" && look.studio ? "另可查动作室"
    : entry !== "preview" && look.preview ? "另可查场景试穿" : "";

  if (blocked || !currentAvailable) {
    const prefix = blocked ? "此处灰卡" : "此处无目录";
    notes.push(other.length ? prefix + " · 可查" + other.join("和") : prefix);
  } else if (other.length) {
    notes.push("另有" + other.join("和"));
  }

  const peer = index.get(peerId);
  if (peer && peer.id !== look.id && (part === "head" || part === "body")) {
    const forwardHead = part === "head" ? look : peer;
    const forwardBody = part === "head" ? peer : look;
    const reverseHead = forwardBody;
    const reverseBody = forwardHead;
    const forwardWon = forwardHead.won.has(forwardBody.id);
    const forwardFailed = forwardHead.failed.has(forwardBody.id);
    const reverseWon = reverseHead.won.has(reverseBody.id);
    const reverseFailed = reverseHead.failed.has(reverseBody.id);
    // In the assembly body picker the primary line already states the forward result.
    if (entry === "assembly" && part === "body" && forwardWon) {
      brief = reverseWon ? "对调也通过" : reverseFailed ? "对调未通过" : "对调未实测";
    } else if (forwardWon && reverseWon) brief = "双向组装通过";
    else if (forwardWon) brief = "此方向组装通过";
    else if (forwardFailed) brief = reverseWon ? "仅反向组装通过" : "此方向组装未过";
    else if (reverseWon) brief = "反向组装通过";
    else if (reverseFailed) brief = "反向组装未过";
    if (forwardWon && reverseWon) notes.push("此方向和反向已组装");
    else {
      if (forwardWon) notes.push("此方向已组装");
      else if (forwardFailed) notes.push("此方向已测未通过");
      if (reverseWon) notes.push("反向已组装");
      else if (reverseFailed) notes.push("反向已测未通过");
    }
  }
  return { brief, hint: notes.join(" · ") };
}

export function describeLookCapabilities69(index, options) {
  return lookSummary69(index, options)?.hint || "";
}

export async function loadLookCapabilities69(fetcher = globalThis.fetch) {
  try {
    const response = await fetcher("/api/look-capabilities69", { cache: "no-store" });
    if (!response?.ok) return null;
    return createLookCapabilitiesIndex69(await response.json());
  } catch {
    return null;
  }
}
