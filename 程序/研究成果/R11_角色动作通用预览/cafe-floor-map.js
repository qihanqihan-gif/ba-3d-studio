import {ANCHOR_LIMITS, FLOOR, checkPlacement, corners, snap} from "./cafe-placement.js";

const scale = 100;
const toX = (x) => (x - FLOOR.minX) * scale;
const toY = (z) => (z - FLOOR.minZ) * scale;
const width = toX(FLOOR.maxX);
const height = toY(FLOOR.maxZ);
const stepDirections = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function shape(name, attributes = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function setupCafeFloorMap({rows, scenes, footprints, commit}) {
  const section = document.getElementById("floor-plan");
  if (!section) return;
  const map = section.querySelector("#floor-map");
  const furniture = section.querySelector("#floor-furniture");
  const rotate = section.querySelector("#floor-rotate");
  const feedback = section.querySelector("#floor-feedback");
  const position = section.querySelector("#floor-position");
  const items = shape("g", {"aria-hidden": "true"});
  const cursor = shape("circle", {class: "floor-cursor", r: 5, visibility: "hidden"});
  const byName = new Map(scenes.map((scene) => [scene.id, scene.name]));
  const name = (id) => byName.get(id) || id;
  let saving = false;

  map.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const background = shape("rect", {class: "floor-background", width, height});
  const grid = shape("g", {class: "floor-grid-line", "aria-hidden": "true"});
  const gridStep = FLOOR.step * scale;
  for (let x = gridStep; x < width; x += gridStep) grid.append(shape("line", {x1: x, x2: x, y2: height}));
  for (let y = gridStep; y < height; y += gridStep) grid.append(shape("line", {y1: y, y2: y, x2: width}));
  const bounds = shape("rect", {class: "floor-boundary", x: 1, y: 1, width: width - 2, height: height - 2});
  const anchors = shape("rect", {
    class: "floor-anchor-range",
    x: toX(-ANCHOR_LIMITS.x),
    y: toY(-ANCHOR_LIMITS.z),
    width: 2 * ANCHOR_LIMITS.x * scale,
    height: 2 * ANCHOR_LIMITS.z * scale,
  });
  map.append(background, grid, bounds, anchors, items, cursor);

  const selectedRow = () => rows.find((row) => row.scene === furniture.value);
  function message(text, kind = "") {
    feedback.textContent = text;
    feedback.className = `feedback ${kind}`.trim();
  }
  function paint() {
    const selected = selectedRow();
    const sizeByScene = footprints();
    const layers = rows.filter((row) => row !== selected);
    if (selected) layers.push(selected);
    items.replaceChildren(...layers.map((row) => {
      const group = shape("g", {class: "floor-item", "data-scene": row.scene});
      group.classList.toggle("selected", row === selected);
      const size = sizeByScene.get(row.scene);
      const title = shape("title");
      title.textContent = name(row.scene);
      group.append(title);
      if (size) {
        const points = corners(row, size).map(({x, z}) => `${toX(x)},${toY(z)}`).join(" ");
        group.append(shape("polygon", {class: "floor-footprint", points}));
      } else {
        group.classList.add("unknown");
      }
      const marker = shape("g", {transform: `translate(${toX(row.x)} ${toY(row.z)}) rotate(${-row.yaw})`});
      marker.append(
        shape("circle", {class: "floor-anchor", r: 3.5}),
        shape("polygon", {class: "floor-direction", points: "0,13 -4,5 4,5"}),
      );
      group.append(marker);
      return group;
    }));
    position.textContent = selected
      ? `X ${selected.x.toFixed(2)} · Z ${selected.z.toFixed(2)} 米 · ${selected.yaw}°`
      : "";
  }
  function refreshOptions() {
    const previous = furniture.value;
    furniture.replaceChildren(...rows.map((row) => new Option(name(row.scene), row.scene)));
    furniture.value = rows.some((row) => row.scene === previous) ? previous : rows[0]?.scene ?? "";
    section.hidden = !rows.length;
    if (previous !== furniture.value) message("");
    paint();
  }
  function place(row, changes) {
    if (!row || saving) return;
    const candidate = {...row, ...changes};
    const result = checkPlacement(candidate, rows, footprints());
    if (!result.ok) {
      let reason = result.scene
        ? `暂时无法确定「${name(result.scene)}」的占地范围。`
        : "暂时无法确定家具的占地范围。";
      if (result.reason === "bounds") {
        reason = result.anchor ? "家具定位点超出可保存范围。" : "家具轮廓超出了地板边界。";
      } else if (result.reason === "overlap") {
        reason = result.scene ? `与「${name(result.scene)}」的占地重叠。` : "与其他家具的占地重叠。";
      }
      message("家具留在原位。" + reason, "error");
      return;
    }
    try {
      commit(row, candidate);
      paint();
      message("摆位已更新。", "ok");
    } catch (error) {
      message(error.message || "摆位未能应用。", "error");
    }
  }
  function point(event) {
    const rect = map.getBoundingClientRect();
    return {
      x: snap(FLOOR.minX + (event.clientX - rect.left) / rect.width * (FLOOR.maxX - FLOOR.minX)),
      z: snap(FLOOR.minZ + (event.clientY - rect.top) / rect.height * (FLOOR.maxZ - FLOOR.minZ)),
    };
  }
  furniture.addEventListener("change", () => {
    message("");
    paint();
  });
  map.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || saving) return;
    const {x, z} = point(event);
    cursor.setAttribute("cx", toX(x));
    cursor.setAttribute("cy", toY(z));
    cursor.setAttribute("visibility", "visible");
  });
  map.addEventListener("pointerleave", () => cursor.setAttribute("visibility", "hidden"));
  map.addEventListener("click", (event) => {
    map.focus({preventScroll: true});
    place(selectedRow(), point(event));
  });
  map.addEventListener("keydown", (event) => {
    const direction = stepDirections[event.key];
    const row = selectedRow();
    if (!direction || !row || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const [dx, dz] = direction;
    place(row, {
      x: dx ? snap(snap(row.x) + dx * FLOOR.step) : row.x,
      z: dz ? snap(snap(row.z) + dz * FLOOR.step) : row.z,
    });
  });
  rotate.addEventListener("click", () => {
    const row = selectedRow();
    if (row) place(row, {yaw: (row.yaw + 270) % 360 - 180});
  });

  return {
    refreshOptions,
    updateFromFields(row) {
      if (row === selectedRow()) message("");
      paint();
    },
    setSaving(value) {
      saving = value;
      rotate.disabled = value;
      map.setAttribute("aria-disabled", String(value));
      if (value) cursor.setAttribute("visibility", "hidden");
    },
  };
}
