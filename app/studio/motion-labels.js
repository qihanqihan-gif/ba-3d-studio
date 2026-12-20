// 本地检索用译名。原文件中的大小写、动作名和片段索引始终作为播放依据。
const common = new Map(Object.entries({
  cafe_walk:"咖啡厅走路", cafe_reaction:"咖啡厅互动反应", cafe_idle:"咖啡厅待机",
  formation_idle:"编队待机", formation_pickup:"编队提起角色", tactical_start:"战斗开始",
  move_ing:"移动中", move_jump:"移动跳跃", move_callsign:"移动中呼号",
  move_end_normal:"移动结束（常规姿势）", move_end_kneel:"移动结束（跪姿）", move_end_stand:"移动结束（站姿）",
  victory_start:"胜利动作开始", victory_end:"胜利动作结束",
  vital_death:"倒下", vital_retreat:"撤退", vital_panic:"惊慌", vital_dying_ing:"濒危状态",
  exs:"EX 技能动作", exs_cutin:"EX 技能特写", cutin:"特写动作",
  battleready:"战斗准备",
  nonweapon_idle:"无武器待机", nonweapon_keyboard:"无武器 · 键盘",
  nonweapon_study:"无武器 · 学习", nonweapon_desserttable:"无武器 · 甜点桌",
  rearrange_start:"重新布置开始", rearrange_ing:"重新布置中", rearrange_reaction:"重新布置反应",
  formation_formchange_attacker:"编队切换形态 · 攻击型", formation_formchange_tanker:"编队切换形态 · 坦克型",
  stand_attack_callsign:"站姿 · 攻击呼号", respawn:"重新出场", beachchair_ani:"沙滩椅动画",
  cutin_2d:"2D 特写"
}));
const pose = {normal:"常规",kneel:"跪姿",stand:"站姿"};
const motion = {idle:"待机",reload:"换弹",callsign:"呼号",attack_start:"攻击起手",
  attack_ing:"攻击中",attack_end:"攻击收势",attack_delay:"攻击间隔",
  attack_readystart:"攻击准备开始",attack_readyidle:"攻击准备待机",attack_readyend:"攻击准备结束"};


// Display labels describe clip roles. Resource IDs and game skill titles are separate.
const phases = new Map(Object.entries({
  appearance:"出场", appear:"出场", idle:"待机", ing:"进行中", reload:"换弹",
  destroy:"被毁", vital_destroy:"被毁", vital_destory:"被毁", vital_exit:"离场",
  vital_hit:"受击", vital_dying:"濒危", panic:"惊慌", retreat:"撤退", end_normal:"常规结束",
  public:"Public 技能演出", gearpublic:"装备技能演出（Public）", tsainteraction:"TSA 互动",
  formrelease:"形态解除", nonweapon_bass:"无武器 · 贝斯", nonweapon_guitar:"无武器 · 吉他",
  nonweapon_stretching:"无武器 · 伸展", rearrange_idle:"重新布置待机", walk:"走路",
  appearance_start:"出场开始", idle_start:"开始待机", readyidle:"准备待机",
  readyend:"准备结束", readystart:"开始准备", delay:"间隔", attack_reload:"攻击换弹"
}));
const resources = new Map([["sm008101", "救护车"], ["sm015601", "坦克"]]);
const suffixes = new Map(Object.entries({
  cutin:"特写", cutin_scope:"瞄准镜特写", formrelease:"形态解除", idle:"待机",
  vital_panic:"濒危惊慌", rootmotion:"根运动", root:"根节点", interaction:"互动",
  spawn:"生成", destroy:"被毁", destory:"被毁", prop:"道具", skillprop:"技能道具"
}));
const lookupSpellings = new Map(Object.entries({
  "formation pickup":"formation_pickup", fomation_pickup:"formation_pickup",
  normal_ilde:"normal_idle", normal_callsigh:"normal_callsign",
}));
const movePoses = {normal:"常规姿势", kneel:"跪姿", stand:"站姿"};
const dicePhases = {idle:"待机", run:"跑动", run_end:"跑动结束", finish:"结束", reward:"奖励"};
const technicalNames = new Map(Object.entries({
  skill_frag:"技能资源 · Frag", mesh:"网格片段 · Mesh",
  sub_idle_ing:"Sub · 待机中", sub_idle_start:"Sub · 开始待机",
  rabbitofcaerbannog_part2_op:"片头资源 · RabbitofCaerbannog Part 2",
  formrelease_machine:"形态解除 · Machine", walk_challenge:"走路 · Challenge",
  vital_dying_ing02_machine:"濒危状态 02 · Machine",
  normal_move_end_normal_root:"常规 · 移动结束 · 根节点",
  kneel02_attack_start_ing_end:"跪姿 02 · 攻击起手／进行／收势",
  fuuka_original_juricutin:"特写资源 · Fuuka Original JuriCutin",
  midori_maid_exs_cutin05:"EX 技能特写 05 · Midori Maid",
}));

function basicLabel(key) {
  const known = common.get(key) || phases.get(key) || motion[key];
  if (typeof known === "string") return known;
  const carrier = /^(idle|walk) \(carrier( \d+)?\)$/.exec(key);
  if (carrier) {
    const action = carrier[1] === "idle" ? "待机" : "行走";
    return "附加包" + action + "（Carrier" + (carrier[2] || "") + "）";
  }
  const numberedAttack = /^(normal|kneel|stand)_attack(\d+)_(start|ing|end|delay)$/.exec(key);
  if (numberedAttack) {
    const [, stance, number, phase] = numberedAttack;
    return pose[stance] + " · 攻击 " + number + " · " + motion["attack_" + phase];
  }
  const move = /^move(\d*)_(ing|end_(?:ing_)?(normal|kneel|stand))$/.exec(key);
  if (move) {
    const [, number, phase, stance] = move;
    const label = phase === "ing" ? "移动中" : phase.startsWith("end_ing_") ? "移动收势中" : "移动结束";
    return label + (number ? " · 组 " + number : "") + (stance ? "（" + movePoses[stance] + "）" : "");
  }
  const formChange = /^formation_formchange_(appear|disappear)_(\d+)$/.exec(key);
  if (formChange) return "编队形态切换 · " + (formChange[1] === "appear" ? "出现" : "消失") + " " + formChange[2];
  const dice = /^dicerace_(idle|run|run_end|finish|reward)$/.exec(key);
  if (dice) return "掷骰竞速 · " + dicePhases[dice[1]];
  const attack = /^(normal|kneel|stand)(\d*)_(.+)$/.exec(key);
  if (attack) {
    const action = basicLabel(attack[3]);
    if (action) return pose[attack[1]] + attack[2] + " · " + action;
  }
  const ex = /^(exs|ex|public|cutin)_?(\d*)(?:_(.+))?$/.exec(key);
  if (ex) {
    const [, family, number, part] = ex;
    const main = {ex:"EX 技能", exs:"EX 技能", public:"Public 技能演出", cutin:"特写"}[family];
    const numberLabel = number ? " " + Number(number) : "";
    if (!part) return main + numberLabel;
    const cut = /^cutin_?(\d+)$/.exec(part);
    if (cut) return main + numberLabel + "特写 " + Number(cut[1]);
    if (suffixes.has(part)) return main + numberLabel + " · " + suffixes.get(part);
    if (/^\d+$/.test(part)) return main + numberLabel + " · 分段 " + Number(part);
  }
  const joint = /^joint_victory_(start|end)_g(\d+)_r(\d+)$/.exec(key);
  if (joint) return "联合胜利" + (joint[1] === "start" ? "开始" : "结束") + " · G" + joint[2] + " / R" + joint[3];
  const variant = /^(.+?)[_ ]?(\d+)$/.exec(key);
  if (variant) {
    const base = basicLabel(variant[1]);
    if (base) return base + " " + Number(variant[2]);
  }
  return "";
}

function technicalLabel(key, original) {
  const known = technicalNames.get(key);
  if (known) return known;
  const recorded = /^recorded(?:_(\d+))?$/.exec(key);
  if (recorded) return "录制片段" + (recorded[1] ? " " + recorded[1] : "");
  const take = /^take[ _](\d+)$/.exec(key);
  if (take) return "录制条目 · Take " + take[1];
  const root = /^move_end_(?:(root_motion)_(normal|kneel|stand)|(normal|kneel|stand)(\d*)_(root|rootmotion))$/.exec(key);
  if (root) {
    return "移动结束（" + movePoses[root[2] || root[3]] + "）" + (root[4] ? " · 组 " + root[4] : "")
      + (root[5] === "root" ? " · 根节点" : " · 根运动");
  }
  const tss = /^tss_interaction(\d+)(_idle)?$/.exec(key);
  if (tss) return "TSS · 互动 " + tss[1] + (tss[2] ? " 待机" : "");
  const st = /^((?:b_)?st)_(attack_ing|death|idle|move_ing|formation|formation_idle)$/.exec(key);
  if (st) {
    const label = {attack_ing:"攻击中", death:"倒下", idle:"待机", move_ing:"移动中",
      formation:"编队", formation_idle:"编队待机"}[st[2]];
    return st[1].toUpperCase() + " · " + label;
  }
  const summons = /^summoned(ar|sg|sr)_(appearance|vital_death|vital_retreat)$/.exec(key);
  if (summons) return "召唤单位 " + summons[1].toUpperCase() + " · " + basicLabel(summons[2]);
  const rabbit = /^rabbit_(exs_cutin|formation_pickup|tactical_start)$/.exec(key);
  if (rabbit) return "Rabbit · " + basicLabel(rabbit[1]);
  if (/^furniture_./i.test(original)) return "家具互动 · " + original.slice("Furniture_".length);
  if (/^fx_[a-z0-9_]+$/.test(key)) return "特效片段 · " + original;
  if (/^(?:exs|public\d+|cutin)_[a-z0-9_]+$/.test(key)) return "技能演出资源 · " + original;
  if (/^victory_(?:start|end)_random_np\d+_\d+$/.test(key)) return "胜利动作资源 · " + original;
  if (/^mafia_genryumon_(?:ar|hg|mg)_ani$/.test(key)) return "动画资源 · " + original;
  return "";
}

export function motionLabelInfo(name) {
  const original = name.trim();
  const raw = name.toLowerCase().trim();
  const duplicate = / \((\d+)\)$/.exec(raw);
  let key = duplicate ? raw.slice(0, duplicate.index) : raw;
  const random = key.endsWith("_random");
  if (random) key = key.slice(0, -7);
  // Keep the original misspellings in the playback/search key.
  key = lookupSpellings.get(key) || key.replace(/_attack_strat$/, "_attack_start");
  const prefixes = [];
  const group = /^(\d{2})_/.exec(key);
  if (group) {
    prefixes.push("组 " + group[1]);
    key = key.slice(group[0].length);
  }
  if (key.startsWith("original_")) {
    prefixes.push("原版");
    key = key.slice("original_".length);
  }
  const actorPrefix = /^(?:en\d+|np\d+|[a-z][a-z0-9]*)_original_/.exec(key);
  if (actorPrefix) key = key.slice(actorPrefix[0].length);
  const resource = /^((?:sm|ch|en|np)\d+)_/.exec(key);
  if (resource) {
    prefixes.push(resources.get(resource[1]) || resource[1].toUpperCase());
    key = key.slice(resource[0].length);
  }
  // Character-prefixed clips can carry a two-digit phase group after the
  // resource key, for example CH0258_02_Exs_Cutin_01. The first group pass
  // runs before the resource prefix is removed, so inspect the revealed group
  // here as well while keeping the source name and index untouched.
  const resourceGroup = /^(\d{2})_/.exec(key);
  if (resourceGroup) {
    prefixes.push("组 " + resourceGroup[1]);
    key = key.slice(resourceGroup[0].length);
  }
  if (key.startsWith("tank_")) {
    prefixes.push("坦克");
    key = key.slice(5);
  }
  if (/^riding(?:_|(?=ex\d|public\d))/.test(key)) {
    prefixes.push("骑乘");
    key = key.replace(/^riding_?/, "");
  }
  const basic = basicLabel(key);
  const label = basic || technicalLabel(key, duplicate ? original.slice(0, duplicate.index) : original);
  if (!label) return {text:"", basis:"pending"};
  const text = [...prefixes, label].join(" · ") + (random ? "（随机）" : "")
    + (duplicate ? "（同名片段 " + duplicate[1] + "）" : "");
  return {text, basis:basic ? "role" : "technical"};
}

export function motionLabel(name) {
  return motionLabelInfo(name).text;
}

export function motionClipSourceName(clip) {
  return (clip.kind === "supplemental" && clip.sourceName) || clip.name || "";
}

export function motionClipIndex(clip) {
  const index = clip.sourceIndex ?? clip.index;
  return Number.isInteger(index) && index >= 0 ? "#" + index : "";
}

let exIndex, exIndexRequest;

export function loadExSkillLabels() {
  if (!exIndexRequest) {
    exIndexRequest = fetch("/gallery/ex-skill-names.json").then(response =>
      response.ok ? response.json() : null).then(data => {
      if (data?.schema === "ani002.ex-clip-labels.v1") {
        exIndex = data.models;
      }
    }).catch(() => {});
  }
  return exIndexRequest;
}

export function exSkillLabel(clip, sourceId) {
  if (!sourceId || clip.kind === "supplemental" || !Number.isInteger(clip.index) ||
      (clip.sourceIndex != null && clip.sourceIndex !== clip.index)) return null;
  const model = sourceId.replace(/^r11:/, "");
  const entry = exIndex?.[model]?.[clip.index];
  return entry?.raw === clip.name ? entry : null;
}

// Legacy extension catalogs sometimes repeat the resource key in labelZh.
export function clipDisplayLabel(clip) {
  const raw=motionClipSourceName(clip);
  const label=(clip.labelZh || clip.label || "").trim();
  if (label && label !== raw && label !== clip.name) return label;
  return motionLabel(raw) || label || raw;
}

export function motionClipText(clip, sourceId) {
  const name = motionClipSourceName(clip);
  const label = clipDisplayLabel(clip);
  return [exSkillLabel(clip, sourceId)?.name, label !== name ? label : "", name, motionClipIndex(clip)]
    .filter(Boolean).join(" · ");
}
