import {wirePickerDialog} from "/shared/asset-picker.js";
const actors = new Map([
  ["Shiroko","Shiroko_Original"], ["Hibiki (Cheerleader)","CH0181"], ["Haruna (Sportswear)","CH0193"],
  ["Mika","CH0069"], ["Seia","CH0070"], ["Nagisa","Nagisa"],
]);
const nativeSeats = ["CH0069","CH0070","Nagisa"];
export const preparedActorId = sourceName => actors.get(sourceName);
const singleCast = new Set(["Shiroko_Original","CH0181","CH0193"]);
const names = {desk:"白子课桌", bench:"晴奈长椅", tea:"三人茶会"};
const clipKey = clip => JSON.stringify([clip.name, clip.sourceName]);

export function setupInteractions(getActor, pauseMain, restoreMain, playVictory) {
  const dialog = document.getElementById("interactionDialog");
  const host = document.getElementById("sceneFrame");
  const caption = document.getElementById("sceneCast");
  const registered = new Map();
  const extra = document.getElementById("otherScenes");
  const original = document.getElementById("restoreSceneActor");
  let clipBindings = new Map();
  let resume = false;
  let opener = null;
  let cachedFrame = null;
  const query = document.getElementById("performance-query");
  const size = document.getElementById("performance-size");
  const list = document.getElementById("registeredScenes");
  let category = "multi";
  const pageSize = 24;
  let page = 0;
  const pages = document.createElement("div");
  pages.className = "actions";
  const prev = document.createElement("button"), next = document.createElement("button");
  prev.type = next.type = "button";
  prev.textContent = "上一页"; next.textContent = "下一页";
  pages.append(prev, next);
  list.after(pages);
  prev.onclick = () => { page--; renderCatalog(); if (prev.disabled) next.focus(); };
  next.onclick = () => { page++; renderCatalog(); if (next.disabled) prev.focus(); };
  const picker = wirePickerDialog({dialog: extra, columns:()=>getComputedStyle(list).gridTemplateColumns.split(" ").length, heading: document.getElementById("performance-title"),
    search: query, results: list});
  let catalog = {single:[], multi:[], victory:[]};
  const ownersText = row => row.owners.join("、");

  function renderCatalog() {
    size.hidden = category === "single";
    for (const button of extra.querySelectorAll("[data-library]"))
      button.setAttribute("aria-pressed", String(button.dataset.library === category));
    const words = query.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const visible = catalog[category].filter(row => {
      const count = row.owners.length;
      if (!size.hidden && size.value && Math.min(4,count) !== Number(size.value)) return false;
      const cast = ownersText(row);
      const aliases = [cast.includes("爱理（乐团）") || cast.includes("好美（乐团）") || cast.includes("和纱（乐团）") || cast.includes("夏（乐团）") ? "放学后甜品部 放課後スイーツ部 Sugar Rush" : "",
        cast.includes("玛丽（偶像）") ? "偶像修女会 偶像舞台" : "",
        row.id==="tea" || (cast.includes("圣娅（泳装）") && cast.includes("渚（泳装）")) ? "茶话会 三人茶会" : ""];
      const text = [row.name,cast,row.id,row.sourceKey,row.prefab,row.furnitureId,...aliases].join(" ").toLocaleLowerCase();
      return words.every(word => text.includes(word));
    });
    const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
    page = Math.max(0, Math.min(page, pageCount - 1));
    pages.hidden = pageCount === 1;
    prev.disabled = page === 0;
    next.disabled = page === pageCount - 1;
    document.getElementById("performance-count").textContent = visible.length
      ? visible.length + " 项演出" + (pageCount > 1 ? " · 第 " + (page + 1) + " / " + pageCount + " 页" : "") : catalog[category].length ? "没有匹配的演出，可以改搜角色名或调整人数。"
        : (category === "victory" ? "当前没有可用的联合胜利。" : "当前没有可用的家具演出。");
    list.replaceChildren(...visible.slice(page * pageSize, (page + 1) * pageSize).map(row => {
      const button=document.createElement("button"), name=document.createElement("strong"), cast=document.createElement("small");
      button.type="button";button.dataset.performance=row.id;
      if (!row.href) button.dataset.scene=row.id;
      name.textContent=row.name;
      const people=row.owners.length;
      cast.textContent=category==="victory"
        ? people+" 人 · "+(row.id.startsWith("community-")?"社区编排 "+row.id.slice(10).toUpperCase():"演出组 "+row.id)
        : (people>1?people+" 人 · ":"")+ownersText(row);
      if(category!=="victory"||!playVictory)button.setAttribute("aria-haspopup","dialog");
      const pictures = row.previewUrl ? [row.previewUrl] : (row.icons || [row.icon]).filter(Boolean).slice(0,4);
      if (pictures.length) {
        const strip = document.createElement("span");
        strip.className = "performance-pictures";
        for (const src of pictures) {
          const image = document.createElement("img");
          image.src = src; image.loading = "lazy"; image.alt = "";
          image.width = row.previewUrl ? 192 : 44; image.height = row.previewUrl ? 108 : 44;
          image.style.objectFit = category === "victory" && row.previewUrl ? "cover" : "contain";
          image.addEventListener("error", () => {
            image.remove();
            if (row.previewUrl) for (const icon of (row.icons || [row.icon]).filter(Boolean).slice(0,4)) {
              const fallback=document.createElement("img"); fallback.src=icon; fallback.alt="";
              fallback.loading="lazy"; fallback.width=fallback.height=44;
              fallback.style.objectFit="contain";
              fallback.addEventListener("error",()=>fallback.remove(),{once:true}); strip.append(fallback);
            }
          }, {once:true});
          strip.append(image);
        }
        button.append(strip);
      }
      button.append(name,cast);
      const action = document.createElement("small");
      action.textContent = category==="victory" && playVictory ? "加入当前舞台" : "预览原班演出";
      button.append(action);
      const type = category;
      button.onclick=()=>{
        extra.close();
        if (type==="victory" && playVictory?.(row.id)) return;
        if (row.href) window.baOpenPreview(row.href,row.name);
        else open({...row,originalCast:true});
      };
      return button;
    }));
    list.scrollTop=0;
  }
  function openLibrary(type, trigger) {
    category = type; size.value = ""; query.value = ""; page = 0;
    renderCatalog();
    if (!extra.open) picker.open(trigger, "家具与演出");
  }
  document.querySelectorAll("[data-library]").forEach(button=>button.addEventListener("click",()=>
    openLibrary(button.dataset.library, button)));
  const filter = () => {page=0;renderCatalog();};
  query.addEventListener("input",filter);
  window.addEventListener("message",event=>{
    if (parent===window || event.source!==parent || !document.referrer ||
        event.origin!==new URL(document.referrer).origin || event.data?.type!=="ba-open-victory-catalog") return;
    openLibrary("victory",document.getElementById("performance-open"));
  });
  size.addEventListener("change",filter);

  function register(rows, bindings, groups=[], victories=[], fixedSingleSeats=["desk", "bench"]) {
    registered.clear();
    clipBindings = new Map(Object.entries(bindings).map(([actor, clips]) => [actor,
      new Map(clips.map(clip => [clipKey(clip), clip]))]));
    rows.forEach(def => registered.set(def.id, def));
    const fixedOwners = {desk:"白子", bench:"晴奈（体操服）"};
    const singles = new Map(fixedSingleSeats.map(id => [id, {id, name:names[id], owners:[fixedOwners[id]]}]));
    for(const row of rows)singles.set(row.id,{...row,owners:[row.owner]});
    for(const row of groups)if(row.owners.length===1 && !row.groupCategory)singles.set(row.id,row);
    catalog={single:[...singles.values()],multi:groups.filter(g=>g.groupCategory || g.owners.length>1).sort((a,b)=>b.owners.length-a.owners.length),
      victory:victories.map(g=>({id:g.key,name:g.label,owners:g.owners||g.actors,href:g.url,icons:g.icons,previewUrl:g.previewUrl??g.previewImage})).sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}))};
    renderCatalog();
  }

  function open({id,seat,start,name,href,originalCast=false}) {
    window.dispatchEvent(new CustomEvent("ba-furniture-open"));
    if (href) {
      const url = new URL(href);
      url.searchParams.set("seat", seat);
      url.searchParams.set("time", start);
      url.searchParams.set("phase", url.searchParams.get("phase") || "start");
      if (window.baOpenPreview) window.baOpenPreview(url.href, name || "原班多人演出");
      else window.open(url, "_blank", "noopener");
      return;
    }
    const target = originalCast ? null : getActor();
    if (!dialog.open) opener = document.activeElement;
    const entry = registered.get(id);
    const prepared = preparedActorId(target?.sourceName);
    const tea = id === "tea";
    const nativeModel = !entry && (tea ? !!prepared : singleCast.has(prepared));
    const actor = nativeModel ? prepared : target?.ready ? "r11:"+target.id : null;
    const fits = Boolean(actor);
    const native = entry?.defaultActor ?? (id === "bench" ? "CH0193" : "Shiroko_Original");
    const slot = seat ?? Math.max(0, nativeSeats.indexOf(prepared));
    const url = new URL(tea ? "/interaction/tea" : "/interaction/single", location.origin);
    if (!tea) {
      url.searchParams.set("interaction",id);
      url.searchParams.set("actor",fits ? actor : native);
      if (start != null) url.searchParams.set("time",start);
    }
    const cacheKey = JSON.stringify([id, tea, actor, seat ?? null, start ?? 0]);
    if (cachedFrame?.key === cacheKey && cachedFrame.frame.isConnected) {
      document.getElementById("interactionTitle").textContent = cachedFrame.frame.title;
      if (!dialog.open) { resume = pauseMain(); dialog.showModal(); }
      cachedFrame.frame.contentWindow?.postMessage({type:"r12-scene-visibility",visible:true}, location.origin);
      cachedFrame.frame.contentWindow?.focus?.();
      return;
    }
    cachedFrame?.frame.remove();
    cachedFrame = null;
    const frame = document.createElement("iframe");
    frame.title = name ?? entry?.name ?? names[id];
    document.getElementById("interactionTitle").textContent = frame.title;
    caption.textContent = "正在载入家具与演员…";
    original.hidden = true;
    original.onclick = null;
    frame.addEventListener("load", async () => {
      if (!frame.isConnected) return;
      const inner = frame.contentWindow;
      const doc = inner.document;
      // 在动作室内由外层导航负责往返。单独打开场景仍保留原页面的链接。
      const link = doc.querySelector('a[href="/interaction/single"]');
      if (link) link.hidden = true;
      doc.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); dialog.close(); }
      });
      const deadline = performance.now() + 45000;
      try {
        while (frame.isConnected && !(tea ? inner.baTea : inner.baCafe)) {
          if (!doc.getElementById("stage") || performance.now() > deadline)
            throw Error(doc.getElementById("status")?.textContent || "请检查本地场景文件。");
          await new Promise(resolve => setTimeout(resolve,100));
        }
        if (!frame.isConnected) return;
        if (tea && fits && inner.baTea.inspect().seats[slot].actor !== actor) {
          await inner.baTea.choose(slot, actor);
        }
        if (!frame.isConnected) return;
        const label = target?.label || target?.sourceName;
        const role = tea ? ["未花席","圣娅席","渚席"][slot] : entry?.owner ?? names[id];
        caption.textContent = fits
          ? (tea ? role + " · " : "") + (actor === (tea ? nativeSeats[slot] : native) ? "原演" : "出镜") + " " + label
          : "已载入原班演员" + (label ? " · " + label + " 的模型未就绪" : "");
        if (!tea) {
          original.hidden = false;
          original.disabled = doc.getElementById("actor").value === native;
          original.onclick = async () => {
            original.disabled = true;
            try {
              const state = inner.baCafe.inspect();
              await inner.baCafe.select(state.interaction, native);
              if (frame.isConnected) caption.textContent = "已恢复原演 · " + role;
            } catch (error) {
              if (frame.isConnected) {
                original.disabled = false;
                caption.textContent = "无法恢复原演。" + error.message;
              }
            }
          };
        }
        if (cachedFrame?.frame === frame) cachedFrame.ready = true;
        doc.addEventListener("change",event => {
          if (event.target.matches("#actor, #interaction, select[id^=seat]")) {
            caption.textContent = "当前演员与席位见场内选项。";
            if (!tea) {
              original.hidden = doc.getElementById("interaction").value !== id;
              original.disabled = doc.getElementById("actor").value === native;
            }
          }
        });
        doc.getElementById("native")?.addEventListener("click", () => {
          caption.textContent = "当前演员与席位见场内选项。";
        });
      } catch (error) {
        if (frame.isConnected) caption.textContent = "场景加载或换角失败。" + error.message;
      }
    }, {once:true});
    frame.src = url.href;
    cachedFrame = {key:cacheKey, frame, ready:false};
    if (!dialog.open) { resume = pauseMain(); dialog.showModal(); }
    frame.contentWindow?.postMessage({type:"r12-scene-visibility",visible:true}, location.origin);
    host.replaceChildren(frame);
  }
  document.getElementById("sceneChoices").addEventListener("click", event => {
    const button = event.target.closest("button[data-scene]");
    if (button) open({id:button.dataset.scene});
  });
  document.getElementById("closeInteraction").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    // Keep a ready preview at its current pose. Dismissed cold loads are disposable.
    if (resume) restoreMain();
    if (cachedFrame && !cachedFrame.ready) { cachedFrame.frame.remove(); cachedFrame = null; }
    else cachedFrame?.frame.contentWindow?.postMessage({type:"r12-scene-visibility",visible:false}, location.origin);
    resume = false;
    if (opener?.isConnected) opener.focus({preventScroll:true});
    opener = null;
  });
  return {open, openLibrary, register, setVisible(visible) {
    if (dialog.open) cachedFrame?.frame.contentWindow?.postMessage({type:"r12-scene-visibility", visible}, location.origin);
  }, discardHidden() {
    if (!dialog.open && cachedFrame) { cachedFrame.frame.remove(); cachedFrame = null; }
  }, localActorScenes(actor) {
    if (!actor?.startsWith("local-")) return [];
    return [...registered.values()].filter(scene => scene.defaultActor === "r11:" + actor)
      .map(scene => ({...scene, start:0}));
  }, forClip(actor, clip) {
    return clip?.kind === "cafe" ? clipBindings.get(actor)?.get(clipKey(clip)) : undefined;
  }, pauseIfOpen() {
    if (dialog.open) resume = pauseMain() || resume;
  }};
}

