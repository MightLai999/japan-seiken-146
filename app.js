(() => {
  const DATA = window.SEIKEN_DATA;
  const I18N = window.SEIKEN_I18N;
  const LAYOUT = window.SEIKEN_MAP_LAYOUT;
  const REGIONS = DATA.regions;
  const LEVELS = DATA.meta.levels;
  const LEVEL_MAP = Object.fromEntries(LEVELS.map((l) => [l.level, l]));
  const REGION_MAP = Object.fromEntries(REGIONS.map((r) => [r.id, r]));

  // 獨立雙軌 localStorage 欄位
  const SUB_STORAGE_KEY = "seiken146_subRegionScores_v1";
  const PREF_STORAGE_KEY = "seiken146_prefectureScores_v1";
  const LEGACY_STORAGE_KEY = "seiken146_scores_v1";
  const NICKNAME_KEY = "seiken146_nickname_v1";
  const LANG_KEY = "seiken146_lang_v1";
  const FEEDBACK_KEY = "seiken146_feedback_v1";

  // 8 大區域鄰接關係
  const GROUP_ADJACENCY = {
    "北海道": ["東北"],
    "東北": ["北海道", "關東", "中部"],
    "關東": ["東北", "中部"],
    "中部": ["東北", "關東", "近畿"],
    "近畿": ["中部", "中國", "四國"],
    "中國": ["近畿", "四國", "九州・沖繩"],
    "四國": ["近畿", "中國", "九州・沖繩"],
    "九州・沖繩": ["中國", "四國"]
  };

  // Build prefecture index (47 prefectures)
  const PREF_MAP = {};
  REGIONS.forEach((r) => {
    if (!PREF_MAP[r.prefCode]) {
      PREF_MAP[r.prefCode] = {
        prefCode: r.prefCode,
        prefName: r.prefName,
        group: r.group,
        regions: []
      };
    }
    PREF_MAP[r.prefCode].regions.push(r);
  });
  const PREFECTURES = Object.values(PREF_MAP);

  // 自動計算都道府縣鄰接關係（含跨海鄰接）
  function buildPrefAdjacency() {
    const adj = {};
    PREFECTURES.forEach((p) => (adj[p.prefCode] = new Set()));

    for (let i = 0; i < REGIONS.length; i++) {
      const a = REGIONS[i];
      const ta = LAYOUT.tiles[a.id];
      if (!ta) continue;
      for (let j = i + 1; j < REGIONS.length; j++) {
        const b = REGIONS[j];
        if (a.prefCode === b.prefCode) continue;
        const tb = LAYOUT.tiles[b.id];
        if (!tb) continue;
        const [x1, y1, w1, h1] = ta;
        const [x2, y2, w2, h2] = tb;
        const touchH = (x1 + w1 === x2 || x2 + w2 === x1) && y1 < y2 + h2 && y1 + h1 > y2;
        const touchV = (y1 + h1 === y2 || y2 + h2 === y1) && x1 < x2 + w2 && x1 + w1 > x2;
        if (touchH || touchV) {
          adj[a.prefCode].add(b.prefCode);
          adj[b.prefCode].add(a.prefCode);
        }
      }
    }

    const seaPairs = [
      ["01", "02"], ["35", "40"], ["33", "37"], ["34", "38"],
      ["28", "36"], ["30", "36"], ["38", "44"], ["46", "47"]
    ];
    seaPairs.forEach(([p1, p2]) => {
      if (adj[p1] && adj[p2]) {
        adj[p1].add(p2);
        adj[p2].add(p1);
      }
    });
    return adj;
  }
  const PREF_ADJACENCY = buildPrefAdjacency();

  function loadJsonObject(key, fallbackKey = null) {
    try {
      const raw = localStorage.getItem(key) || (fallbackKey ? localStorage.getItem(fallbackKey) : null);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  const MAX_NICKNAME_UNITS = 24;

  function getHalfWidthLen(str) {
    let len = 0;
    for (const ch of str || "") {
      len += ch.charCodeAt(0) <= 0x7f ? 1 : 2;
    }
    return len;
  }

  function truncateHalfWidth(str, maxUnits = MAX_NICKNAME_UNITS) {
    let out = "";
    let len = 0;
    for (const ch of str || "") {
      const w = ch.charCodeAt(0) <= 0x7f ? 1 : 2;
      if (len + w > maxUnits) break;
      out += ch;
      len += w;
    }
    return out;
  }

  // App state
  const state = {
    lang: ["zh-TW", "ja", "en"].includes(localStorage.getItem(LANG_KEY)) ? localStorage.getItem(LANG_KEY) : "zh-TW",
    subRegionScores: loadJsonObject(SUB_STORAGE_KEY, LEGACY_STORAGE_KEY),
    prefectureScores: loadJsonObject(PREF_STORAGE_KEY),
    nickname: truncateHalfWidth(localStorage.getItem(NICKNAME_KEY) || ""),
    isViewingShared: false,
    mode: "detail",
    highlightLevel: null,
    activePage: "map",
    tableGroup: "全部",
    tableSearch: "",
    onlyCustomSplit: false,
    pickerTarget: null,
    // 嚴格三段級距 + 微調縮放倍率
    zoomLevel: 1,
    activeGroup: null,
    activePrefCode: null,
    lastGroup: "關東",
    lastPrefByGroup: {},
    userZoomMul: 1,
    // 容器動態寬高（由 ResizeObserver 更新）
    containerW: 960,
    containerH: 720
  };

  // DOM refs
  const svgEl = document.getElementById("japan-map");
  const mapWrapEl = document.getElementById("map-svg-wrap");
  const cityLegendEl = document.getElementById("city-legend");
  const sharedBannerEl = document.getElementById("shared-banner");
  const btnShowShared = document.getElementById("btn-show-shared");
  const shareUrlBtn = document.getElementById("btn-share-url");
  const panelLeft = document.getElementById("panel-left");
  const panelRight = document.getElementById("panel-right");
  const btnShowLeft = document.getElementById("btn-show-left");
  const btnShowRight = document.getElementById("btn-show-right");
  const nicknameInput = document.getElementById("nickname-input");
  const nicknameCounter = document.getElementById("nickname-counter");
  const pickerEl = document.getElementById("level-picker");
  const pickerBackdrop = document.getElementById("picker-backdrop");
  const pickerTitle = document.getElementById("picker-title");
  const pickerLandmarks = document.getElementById("picker-landmarks");
  const pickerNote = document.getElementById("picker-note");
  const pickerOptions = document.getElementById("picker-options");
  const toastEl = document.getElementById("toast");

  // ==================== i18n Helpers ====================
  function t(key, ...args) {
    const dict = I18N.ui[state.lang] || I18N.ui["zh-TW"];
    const val = dict[key];
    return typeof val === "function" ? val(...args) : val ?? key;
  }

  function tGroup(groupKey) {
    return I18N.groups[groupKey]?.[state.lang] || groupKey;
  }

  function tPref(prefCode) {
    return I18N.prefs[prefCode]?.[state.lang] || PREF_MAP[prefCode]?.prefName || prefCode;
  }

  function tLevel(level) {
    const dict = I18N.ui[state.lang] || I18N.ui["zh-TW"];
    return dict.levels[level] || { label: String(level), short: String(level) };
  }

  function tRegion(r) {
    if (state.lang === "en" && window.SEIKEN_REGIONS_EN && window.SEIKEN_REGIONS_EN[r.id]) {
      return window.SEIKEN_REGIONS_EN[r.id];
    }
    if (state.lang === "ja" && window.SEIKEN_L3_I18N) {
      const noteJa = window.SEIKEN_L3_I18N.toJa(
        r.note
          .replace("氣象廳一次細分區", "気象庁一次細分区域")
          .replace("觀光生活圈微調拆分", "観光生活圏の微調整")
          .replace("離島生活圈微調拆分", "離島生活圏の微調整")
          .replace("離島生活圈合併", "離島生活圏の統合")
      );
      return {
        name: window.SEIKEN_L3_I18N.toJa(r.name),
        landmarks: window.SEIKEN_L3_I18N.toJa(r.landmarks),
        note: noteJa
      };
    }
    return { name: r.name, landmarks: r.landmarks, note: r.note };
  }

  function tRegionShort(r) {
    if (state.lang === "en") {
      const en = window.SEIKEN_REGIONS_EN && window.SEIKEN_REGIONS_EN[r.id];
      return en ? en.name.replace(/\s*\([^)]*\)/g, "") : r.name;
    }
    const base = LAYOUT.shortNames[r.id] || r.name;
    if (state.lang === "ja" && window.SEIKEN_L3_I18N) {
      return window.SEIKEN_L3_I18N.toJa(base);
    }
    return base;
  }

  function tCityName(zhName) {
    const entry = window.SEIKEN_L3_I18N && window.SEIKEN_L3_I18N.cities[zhName];
    if (state.lang === "en") return entry?.en || zhName;
    if (state.lang === "ja") return entry?.ja || (window.SEIKEN_L3_I18N ? window.SEIKEN_L3_I18N.toJa(zhName) : zhName);
    return zhName;
  }

  function applyStaticI18n() {
    document.documentElement.lang = state.lang === "zh-TW" ? "zh-Hant" : state.lang;
    document.title = t("docTitle");
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    nicknameInput.placeholder = t("nicknamePlaceholder");
    document.getElementById("table-search").placeholder = t("searchPlaceholder");
    const fbMsgEl = document.getElementById("fb-msg");
    if (fbMsgEl) fbMsgEl.placeholder = t("fbPlaceholder");
    const zIn = document.getElementById("btn-map-zoom-in");
    const zOut = document.getElementById("btn-map-zoom-out");
    const zFit = document.getElementById("btn-map-zoom-fit");
    if (zIn) zIn.title = t("zoomInTitle");
    if (zOut) zOut.title = t("zoomOutTitle");
    if (zFit) zFit.title = t("zoomFitTitle");
    document.querySelectorAll(".lang-pill").forEach((pill) => {
      pill.classList.toggle("active", pill.dataset.lang === state.lang);
    });
  }

  function updateNicknameCounter() {
    if (nicknameCounter) {
      nicknameCounter.textContent = `${getHalfWidthLen(state.nickname)} / ${MAX_NICKNAME_UNITS}`;
    }
  }

  function saveSubRegionScores() {
    if (state.isViewingShared) return;
    localStorage.setItem(SUB_STORAGE_KEY, JSON.stringify(state.subRegionScores));
  }

  function savePrefectureScores() {
    if (state.isViewingShared) return;
    localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(state.prefectureScores));
  }

  // ==================== URL Hash 編碼與還原 ====================
  const PREF_CODES_SORTED = PREFECTURES.map((p) => p.prefCode).sort();
  const PREF_CODE_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTU"; // 47 chars (01..47)
  const SUB_IDX_CHARS = "123456789abcdefghijklmnopqrstuvwxyz"; // 1..35

  function encodeStateToHash() {
    const params = [];

    // p= 47位數字（全 0 則省略）
    const pDigits = PREF_CODES_SORTED.map((code) => getPrefDirectLevel(code)).join("");
    if (/[1-5]/.test(pDigits)) {
      params.push(`p=${pDigits}`);
    }

    // s= 146 細分區非零 3 字元短碼：[縣碼 a-zA-U][縣內序號 1-9a-z][等級 1-5]
    let sTokens = "";
    PREF_CODES_SORTED.forEach((code, pIdx) => {
      const pChar = PREF_CODE_CHARS[pIdx];
      const pref = PREF_MAP[code];
      pref.regions.forEach((r, rIdx) => {
        const lvl = getSubRegionLevel(r.id);
        if (lvl > 0) {
          const sChar = SUB_IDX_CHARS[rIdx];
          if (pChar && sChar) sTokens += `${pChar}${sChar}${lvl}`;
        }
      });
    });
    if (sTokens) {
      params.push(`s=${sTokens}`);
    }

    // n= 選填暱稱或標題
    const nick = state.nickname.trim();
    if (nick) {
      params.push(`n=${encodeURIComponent(nick)}`);
    }

    return params.length > 0 ? `#${params.join("&")}` : "";
  }

  function decodeHash(hashStr) {
    const clean = (hashStr || "").replace(/^#/, "");
    if (!clean) return null;
    const parts = clean.split("&");
    const kv = {};
    parts.forEach((part) => {
      const eq = part.indexOf("=");
      if (eq > 0) {
        kv[part.slice(0, eq)] = part.slice(eq + 1);
      }
    });

    if (kv.p === undefined && kv.s === undefined && kv.n === undefined) return null;

    const prefScores = {};
    if (typeof kv.p === "string" && kv.p.length === 47) {
      PREF_CODES_SORTED.forEach((code, idx) => {
        const v = Number(kv.p[idx]);
        if (Number.isInteger(v) && v >= 1 && v <= 5) {
          prefScores[code] = v;
        }
      });
    }

    const subScores = {};
    if (typeof kv.s === "string" && kv.s.length >= 3) {
      for (let i = 0; i + 2 < kv.s.length; i += 3) {
        const pChar = kv.s[i];
        const sChar = kv.s[i + 1];
        const lvl = Number(kv.s[i + 2]);
        const pIdx = PREF_CODE_CHARS.indexOf(pChar);
        const rIdx = SUB_IDX_CHARS.indexOf(sChar);
        if (pIdx >= 0 && rIdx >= 0 && Number.isInteger(lvl) && lvl >= 1 && lvl <= 5) {
          const code = PREF_CODES_SORTED[pIdx];
          const region = PREF_MAP[code]?.regions[rIdx];
          if (region) subScores[region.id] = lvl;
        }
      }
    }

    let nickname = "";
    if (typeof kv.n === "string") {
      try {
        nickname = truncateHalfWidth(decodeURIComponent(kv.n));
      } catch {
        nickname = truncateHalfWidth(kv.n);
      }
    }

    return { prefScores, subScores, nickname };
  }

  function hasExistingLocalData() {
    const localSub = loadJsonObject(SUB_STORAGE_KEY, LEGACY_STORAGE_KEY);
    const localPref = loadJsonObject(PREF_STORAGE_KEY);
    const hasSub = Object.values(localSub).some((v) => Number(v) > 0);
    const hasPref = Object.values(localPref).some((v) => Number(v) > 0);
    return hasSub || hasPref;
  }

  function applyHashFromUrl() {
    const decoded = decodeHash(window.location.hash);
    if (!decoded) return;

    const hasLocal = hasExistingLocalData();
    state.prefectureScores = decoded.prefScores;
    state.subRegionScores = decoded.subScores;
    state.nickname = decoded.nickname;
    nicknameInput.value = state.nickname;

    if (hasLocal) {
      state.isViewingShared = true;
      sharedBannerEl.classList.remove("hidden");
      btnShowShared.classList.add("hidden");
    } else {
      state.isViewingShared = false;
      sharedBannerEl.classList.add("hidden");
      btnShowShared.classList.add("hidden");
      saveSubRegionScores();
      savePrefectureScores();
      localStorage.setItem(NICKNAME_KEY, state.nickname);
    }
  }

  let shareBtnTimer = null;
  function copyShareUrl() {
    const hash = encodeStateToHash();
    const baseUrl = window.location.href.split("#")[0];
    const fullUrl = `${baseUrl}${hash}`;
    try {
      history.replaceState(null, "", fullUrl);
    } catch {
      window.location.hash = hash;
    }

    const onCopied = () => {
      showToast(t("toastCopied"));
      shareUrlBtn.textContent = t("shareCopied");
      clearTimeout(shareBtnTimer);
      shareBtnTimer = setTimeout(() => {
        shareUrlBtn.textContent = t("shareBtn");
      }, 2000);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(fullUrl).then(onCopied).catch(() => fallbackCopy(fullUrl, onCopied));
    } else {
      fallbackCopy(fullUrl, onCopied);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      cb();
    } catch {
      showToast("網址已更新至網址列，請手動複製");
    }
    document.body.removeChild(ta);
  }

  function getSubRegionLevel(id) {
    const v = Number(state.subRegionScores[id]);
    return Number.isInteger(v) && v >= 0 && v <= 5 ? v : 0;
  }

  function getPrefSubMaxLevel(prefCode) {
    const pref = PREF_MAP[prefCode];
    if (!pref) return 0;
    let maxLvl = 0;
    for (const r of pref.regions) {
      const lvl = getSubRegionLevel(r.id);
      if (lvl > maxLvl) maxLvl = lvl;
    }
    return maxLvl;
  }

  function getPrefDirectLevel(prefCode) {
    const v = Number(state.prefectureScores[prefCode]);
    return Number.isInteger(v) && v >= 0 && v <= 5 ? v : 0;
  }

  function getPrefEffectiveLevel(prefCode) {
    return Math.max(getPrefDirectLevel(prefCode), getPrefSubMaxLevel(prefCode));
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2400);
  }

  // ==================== SVG Border Geometry ====================
  function computePrefEdges(prefCode) {
    const G = LAYOUT.gridSize;
    const pref = PREF_MAP[prefCode];
    const edgeCounts = new Map();

    const addSegment = (x1, y1, x2, y2) => {
      const key =
        x1 < x2 || (x1 === x2 && y1 < y2)
          ? `${x1},${y1},${x2},${y2}`
          : `${x2},${y2},${x1},${y1}`;
      edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
    };

    pref.regions.forEach((r) => {
      const t = LAYOUT.tiles[r.id];
      if (!t) return;
      const [c, row, cw, ch] = t;
      for (let x = c; x < c + cw; x++) {
        addSegment(x, row, x + 1, row);
        addSegment(x, row + ch, x + 1, row + ch);
      }
      for (let y = row; y < row + ch; y++) {
        addSegment(c, y, c, y + 1);
        addSegment(c + cw, y, c + cw, y + 1);
      }
    });

    const outer = [];
    const inner = [];
    for (const [key, count] of edgeCounts.entries()) {
      const [x1, y1, x2, y2] = key.split(",").map(Number);
      const seg = [x1 * G, y1 * G, x2 * G, y2 * G];
      if (count === 1) outer.push(seg);
      else inner.push(seg);
    }
    return { outer, inner };
  }

  const PREF_EDGES = {};
  PREFECTURES.forEach((p) => {
    PREF_EDGES[p.prefCode] = computePrefEdges(p.prefCode);
  });

  // 偏遠離島清單（計算主島幾何中心時排除，避免中心點偏移到海上）
  const DISTANT_ISLANDS = new Set([
    "CB-04", "KT-14", "KT-18", "KN-08", "CG-05", "SK-04",
    "KS-09", "KS-29", "KS-10", "KS-23", "KS-30", "KS-24",
    "KS-26", "KS-27", "KS-28"
  ]);

  // 計算各都道府縣「主島／本體細分區群組」的面積加權幾何中心（允許膠囊自然橫跨多個相鄰細分區）
  function getPrefMainlandCenter(prefCode) {
    const G = LAYOUT.gridSize;
    const pref = PREF_MAP[prefCode];
    if (!pref) return { x: 0, y: 0 };
    const mainland = pref.regions.filter((r) => !DISTANT_ISLANDS.has(r.id));
    const list = mainland.length > 0 ? mainland : pref.regions;

    let sumX = 0,
      sumY = 0,
      sumArea = 0;
    list.forEach((r) => {
      const t = LAYOUT.tiles[r.id];
      if (!t) return;
      const [c, row, cw, ch] = t;
      const area = cw * ch;
      sumX += (c + cw / 2) * G * area;
      sumY += (row + ch / 2) * G * area;
      sumArea += area;
    });
    return sumArea > 0 ? { x: sumX / sumArea, y: sumY / sumArea } : getPrefAnchorCenter(prefCode);
  }

  // 統一 L1 / L2 都道府縣標籤定位（主島幾何中心 + 依語系套用密集區偏移微調）
  function getPrefLabelPos(prefCode) {
    const base = getPrefMainlandCenter(prefCode);
    const offsetTable = state.lang === "en" && LAYOUT.l1LabelOffsetEn ? LAYOUT.l1LabelOffsetEn : LAYOUT.l1LabelOffset;
    const [ox, oy] = (offsetTable && offsetTable[prefCode]) || [0, 0];
    return { x: base.x + ox, y: base.y + oy };
  }

  function getPrefAnchorCenter(prefCode) {
    const G = LAYOUT.gridSize;
    const anchorId = LAYOUT.prefLabelAnchor[prefCode];
    const t = anchorId ? LAYOUT.tiles[anchorId] : null;
    if (t) {
      const [c, row, cw, ch] = t;
      return { x: (c + cw / 2) * G, y: (row + ch / 2) * G };
    }
    return { x: 0, y: 0 };
  }

  // ==================== 自適應邊界框與相機計算（四周保留 8% 留白） ====================
  function computeBoundingBox(regionList) {
    const G = LAYOUT.gridSize;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    regionList.forEach((r) => {
      const t = LAYOUT.tiles[r.id];
      if (!t) return;
      const [c, row, cw, ch] = t;
      minX = Math.min(minX, c * G);
      minY = Math.min(minY, row * G);
      maxX = Math.max(maxX, (c + cw) * G);
      maxY = Math.max(maxY, (row + ch) * G);
    });
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  function computeCameraTransform(vw, vh) {
    let targetRegions = REGIONS;
    if (state.zoomLevel === 2 && state.activeGroup) {
      targetRegions = REGIONS.filter((r) => r.group === state.activeGroup);
    } else if (state.zoomLevel === 3 && state.activePrefCode) {
      targetRegions = PREF_MAP[state.activePrefCode]?.regions || REGIONS;
    }

    const bbox = computeBoundingBox(targetRegions);

    // 納入 2.5D 立體側壁厚度 (+5, +10) 與上下膠囊標籤安全延伸空間
    bbox.minX -= 14;
    bbox.minY -= 20;
    bbox.maxX += 18;
    bbox.maxY += 22;

    // 若目標包含沖繩縣，將沖繩虛線外框與上方標題完整納入邊界盒
    const hasOkinawa = targetRegions.some((r) => r.prefCode === "47");
    if (hasOkinawa && LAYOUT.okinawaBox) {
      const ok = LAYOUT.okinawaBox;
      bbox.minX = Math.min(bbox.minX, ok.x - 10);
      bbox.minY = Math.min(bbox.minY, ok.y - 16);
      bbox.maxX = Math.max(bbox.maxX, ok.x + ok.width + 10);
      bbox.maxY = Math.max(bbox.maxY, ok.y + ok.height + 14);
    }

    // L1 納入左上方個人足跡摘要白卡範圍
    if (state.zoomLevel === 1) {
      bbox.minX = Math.min(bbox.minX, -90);
      bbox.minY = Math.min(bbox.minY, 45);
    }

    bbox.width = bbox.maxX - bbox.minX;
    bbox.height = bbox.maxY - bbox.minY;

    // 上下預留 10%（可用 80%）、左右預留 9%（可用 82%）安全留白；L3 限制最大縮放倍率避免小縣市過度放大
    const usableW = vw * 0.82;
    const usableH = vh * 0.8;
    let baseScale = Math.min(usableW / bbox.width, usableH / bbox.height);
    if (state.zoomLevel === 3) {
      const maxL3Scale = Math.min(vw, vh) / 165;
      baseScale = Math.min(baseScale, maxL3Scale);
    }
    const scale = baseScale * (state.userZoomMul || 1);
    const cx = (bbox.minX + bbox.maxX) / 2;
    const cy = (bbox.minY + bbox.maxY) / 2;
    const tx = vw / 2 - cx * scale;
    const ty = vh / 2 - cy * scale;
    return { scale, tx, ty };
  }

  function goToL1() {
    closePicker();
    state.zoomLevel = 1;
    state.activeGroup = null;
    state.activePrefCode = null;
    state.userZoomMul = 1;
    renderMapAndNav();
  }

  function goToL2(groupName) {
    closePicker();
    state.zoomLevel = 2;
    state.activeGroup = groupName;
    state.activePrefCode = null;
    state.lastGroup = groupName;
    state.userZoomMul = 1;
    renderMapAndNav();
  }

  function goToL3(prefCode) {
    closePicker();
    const pref = PREF_MAP[prefCode];
    if (!pref) return;
    state.zoomLevel = 3;
    state.activeGroup = pref.group;
    state.activePrefCode = prefCode;
    state.lastGroup = pref.group;
    state.lastPrefByGroup[pref.group] = prefCode;
    state.userZoomMul = 1;
    renderMapAndNav();
  }

  function renderBreadcrumb() {
    const crumbEl = document.getElementById("zoom-breadcrumb");
    const btnUp = document.getElementById("btn-level-up");
    const btnDown = document.getElementById("btn-level-down");

    crumbEl.innerHTML = "";

    const c1 = document.createElement("button");
    c1.type = "button";
    c1.className = `crumb-btn${state.zoomLevel === 1 ? " active" : ""}`;
    c1.textContent = t("l1Crumb");
    if (state.zoomLevel !== 1) c1.addEventListener("click", goToL1);
    crumbEl.appendChild(c1);

    if (state.zoomLevel >= 2 && state.activeGroup) {
      const sep1 = document.createElement("span");
      sep1.className = "crumb-sep";
      sep1.textContent = "›";
      crumbEl.appendChild(sep1);

      const c2 = document.createElement("button");
      c2.type = "button";
      c2.className = `crumb-btn${state.zoomLevel === 2 ? " active" : ""}`;
      c2.textContent = `L2 ${tGroup(state.activeGroup)}`;
      if (state.zoomLevel !== 2) c2.addEventListener("click", () => goToL2(state.activeGroup));
      crumbEl.appendChild(c2);
    }

    if (state.zoomLevel === 3 && state.activePrefCode) {
      const sep2 = document.createElement("span");
      sep2.className = "crumb-sep";
      sep2.textContent = "›";
      crumbEl.appendChild(sep2);

      const c3 = document.createElement("button");
      c3.type = "button";
      c3.className = "crumb-btn active";
      c3.textContent = `L3 ${tPref(state.activePrefCode)}`;
      crumbEl.appendChild(c3);
    }

    btnUp.disabled = state.zoomLevel === 1;
    btnDown.disabled = state.zoomLevel === 3;
    cityLegendEl.classList.toggle("hidden", state.zoomLevel !== 3);
  }

  // ==================== Render Map ====================
  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  function ensureSvgScaffold(vw, vh) {
    svgEl.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
    let bg = document.getElementById("map-ocean-bg");
    let vp = document.getElementById("map-viewport");
    if (!bg || !vp) {
      svgEl.innerHTML = "";
      bg = createSvgEl("rect", { id: "map-ocean-bg", x: 0, y: 0, width: vw, height: vh, fill: "#8EC5FC" });
      vp = createSvgEl("g", { id: "map-viewport", transform: "translate(0, 0) scale(1)" });
      svgEl.appendChild(bg);
      svgEl.appendChild(vp);
    } else {
      bg.setAttribute("width", vw);
      bg.setAttribute("height", vh);
    }
    return vp;
  }

  function getTileVisualState(r) {
    if (state.zoomLevel === 1) {
      return { role: "active", opacity: 1, showLabel: true };
    }
    if (state.zoomLevel === 2) {
      if (r.group === state.activeGroup) {
        return { role: "active", opacity: 1, showLabel: false };
      }
      const adjGroups = GROUP_ADJACENCY[state.activeGroup] || [];
      if (adjGroups.includes(r.group)) {
        return { role: "adj-group", opacity: 0.17, showLabel: false };
      }
      return { role: "far", opacity: 0.07, showLabel: false };
    }
    if (r.prefCode === state.activePrefCode) {
      return { role: "active", opacity: 1, showLabel: true };
    }
    const adjPrefs = PREF_ADJACENCY[state.activePrefCode];
    if (adjPrefs && adjPrefs.has(r.prefCode)) {
      return { role: "adj-pref", opacity: 0.26, showLabel: false };
    }
    return { role: "far", opacity: 0.08, showLabel: false };
  }

  function renderMap() {
    const G = LAYOUT.gridSize;
    const vw = Math.max(300, state.containerW);
    const vh = Math.max(240, state.containerH);
    const viewport = ensureSvgScaffold(vw, vh);
    const cam = computeCameraTransform(vw, vh);
    viewport.setAttribute("transform", `translate(${cam.tx}, ${cam.ty}) scale(${cam.scale})`);
    viewport.innerHTML = "";

    // Okinawa inset box
    const ok = LAYOUT.okinawaBox;
    const okOpacity =
      state.zoomLevel === 1
        ? 1
        : state.zoomLevel === 2
          ? state.activeGroup === "九州・沖繩"
            ? 1
            : 0.15
          : state.activePrefCode === "47"
            ? 1
            : 0.15;
    const okGroup = createSvgEl("g", { opacity: okOpacity });
    okGroup.appendChild(
      createSvgEl("rect", {
        x: ok.x,
        y: ok.y,
        width: ok.width,
        height: ok.height,
        rx: 8,
        fill: "#A5D3FE",
        stroke: "#1E293B",
        "stroke-width": 1.6,
        "stroke-dasharray": "5 4"
      })
    );
    const okText = createSvgEl("text", {
      x: ok.x + 12,
      y: ok.y + 24,
      fill: "#0F172A",
      "font-size": 18,
      "font-weight": 800
    });
    okText.textContent = t("okinawaLabel");
    okGroup.appendChild(okText);
    viewport.appendChild(okGroup);

  // 2.5D 微立體側壁深色票（對應等級 0～5，頂面保持原色）
  const LEVEL_SIDE_COLORS = {
    5: { right: "#B83232", bottom: "#942424" },
    4: { right: "#A86622", bottom: "#874F18" },
    3: { right: "#C49E27", bottom: "#9E7D1B" },
    2: { right: "#1D8A4B", bottom: "#166B3A" },
    1: { right: "#2060BA", bottom: "#184A91" },
    0: { right: "#CBD5E1", bottom: "#94A3B8" }
  };

  // Layer 0.5: 2.5D 立體側壁層（右側壁在下、底側壁在上，依由上而下、由左而右畫家演算法排序，確保右側方塊的下緣面覆蓋左側方塊的右側面）
    const rightSideLayer = createSvgEl("g", { id: "extrusion-right-layer", style: "pointer-events:none" });
    const bottomSideLayer = createSvgEl("g", { id: "extrusion-bottom-layer", style: "pointer-events:none" });
    const DX = 5;
    const DY = 10;

    // Layer 1: Tiles
    const tilesLayer = createSvgEl("g", { id: "tiles-layer" });

    // 依 (y + h) 由上而下、x 由左而右排序，確保 2.5D 遮擋順序正確
    const sortedRegions = [...REGIONS].sort((a, b) => {
      const ta = LAYOUT.tiles[a.id];
      const tb = LAYOUT.tiles[b.id];
      if (!ta || !tb) return 0;
      const ay = ta[1] + ta[3];
      const by = tb[1] + tb[3];
      if (ay !== by) return ay - by;
      return ta[0] - tb[0];
    });

    sortedRegions.forEach((r) => {
      const t = LAYOUT.tiles[r.id];
      if (!t) return;
      const [c, row, cw, ch] = t;
      const lvl = state.mode === "detail" ? getSubRegionLevel(r.id) : getPrefEffectiveLevel(r.prefCode);
      const lvlInfo = LEVEL_MAP[lvl];
      const sideInfo = LEVEL_SIDE_COLORS[lvl] || LEVEL_SIDE_COLORS[0];
      const vis = getTileVisualState(r);

      let finalOpacity = vis.opacity;
      if (state.highlightLevel !== null && vis.role === "active") {
        finalOpacity = lvl === state.highlightLevel ? 1 : 0.25;
      }

      const x = c * G;
      const y = row * G;
      const w = cw * G;
      const h = ch * G;

      // 僅對焦點區繪製 2.5D 側壁：右側壁繪於下層、底側壁繪於上層，使右側方塊下緣面完整覆蓋左側方塊右側面
      if (vis.role === "active") {
        rightSideLayer.appendChild(
          createSvgEl("polygon", {
            points: `${x + w},${y} ${x + w + DX},${y + DY} ${x + w + DX},${y + h + DY} ${x + w},${y + h}`,
            fill: sideInfo.right,
            stroke: sideInfo.right,
            "stroke-width": 0.6,
            "stroke-linejoin": "round",
            opacity: finalOpacity
          })
        );
        bottomSideLayer.appendChild(
          createSvgEl("polygon", {
            points: `${x},${y + h} ${x + w},${y + h} ${x + w + DX},${y + h + DY} ${x + DX},${y + h + DY}`,
            fill: sideInfo.bottom,
            stroke: sideInfo.bottom,
            "stroke-width": 0.6,
            "stroke-linejoin": "round",
            opacity: finalOpacity
          })
        );
      }

      const clickable = vis.role === "active" || vis.role === "adj-group" || vis.role === "adj-pref";
      const rect = createSvgEl("rect", {
        x,
        y,
        width: w,
        height: h,
        fill: lvlInfo.color,
        opacity: finalOpacity,
        class: `map-tile${clickable ? " is-clickable" : ""}`,
        style: clickable ? "cursor:pointer" : "cursor:default",
        "data-id": r.id,
        "data-pref": r.prefCode
      });

      const titleEl = createSvgEl("title");
      const trInfo = tRegion(r);
      const tLvlInfo = tLevel(lvl);
      if (vis.role === "adj-group") {
        titleEl.textContent = `L2: ${tGroup(r.group)}`;
      } else if (vis.role === "adj-pref") {
        titleEl.textContent = `L3: ${tPref(r.prefCode)}`;
      } else {
        titleEl.textContent =
          state.mode === "detail"
            ? `${tPref(r.prefCode)} - ${trInfo.name} (${tLvlInfo.short} ${lvl})\n${trInfo.landmarks}`
            : `${tPref(r.prefCode)} (${tLvlInfo.short} ${lvl})`;
      }
      rect.appendChild(titleEl);

      rect.addEventListener("click", (e) => {
        e.stopPropagation();
        if (state.zoomLevel === 1) {
          goToL2(r.group);
        } else if (state.zoomLevel === 2) {
          if (vis.role === "active") goToL3(r.prefCode);
          else if (vis.role === "adj-group") goToL2(r.group);
        } else if (state.zoomLevel === 3) {
          if (vis.role === "active") {
            if (state.mode === "detail") openPicker({ type: "region", id: r.id }, e.clientX, e.clientY);
            else openPicker({ type: "pref", prefCode: r.prefCode }, e.clientX, e.clientY);
          } else if (vis.role === "adj-pref") {
            goToL3(r.prefCode);
          }
        }
      });

      tilesLayer.appendChild(rect);
    });
    viewport.appendChild(rightSideLayer);
    viewport.appendChild(bottomSideLayer);
    viewport.appendChild(tilesLayer);

    // Layer 2: Borders（淡化鄰接區隱藏內部細分格線，降低邊界雜訊）
    const bordersLayer = createSvgEl("g", { id: "borders-layer" });
    PREFECTURES.forEach((p) => {
      const { outer, inner } = PREF_EDGES[p.prefCode];
      const vis = getTileVisualState(p.regions[0]);
      const isActive = vis.role === "active";
      const borderGroup = createSvgEl("g", { opacity: isActive ? 1 : vis.opacity });
      if (state.mode === "detail" && isActive) {
        inner.forEach(([x1, y1, x2, y2]) => {
          borderGroup.appendChild(createSvgEl("line", { x1, y1, x2, y2, class: "sub-border" }));
        });
      }
      outer.forEach(([x1, y1, x2, y2]) => {
        borderGroup.appendChild(createSvgEl("line", { x1, y1, x2, y2, class: "pref-border" }));
      });
      bordersLayer.appendChild(borderGroup);
    });
    viewport.appendChild(bordersLayer);

    // Layer 3: Labels & L2 Badges & L3 Cities
    const labelsLayer = createSvgEl("g", { id: "labels-layer" });

    if (state.zoomLevel === 1) {
      // L1 個人足跡摘要浮層（字體放大、卡片寬度自適應、制縣PLUS等級比制縣等級大 10%）
      let prefTotal = 0;
      PREFECTURES.forEach((p) => {
        prefTotal += getPrefEffectiveLevel(p.prefCode);
      });
      let subTotal = 0;
      REGIONS.forEach((r) => {
        subTotal += getSubRegionLevel(r.id);
      });
      const prefPct = Math.round((prefTotal / 235) * 100);
      const subPct = Math.round((subTotal / 730) * 100);
      const displayName = state.nickname.trim() || t("defaultDisplayName");
      const line2Text = t("summarySeiken", prefTotal, prefPct);
      const line3Text = t("summaryPlus", subTotal, subPct);

      const nameFontSize = 44;
      const baseScoreSize = 30;
      const plusScoreSize = baseScoreSize * 1.1; // 33px，精確大 10%

      const estW1 = getHalfWidthLen(displayName) * (nameFontSize * 0.56);
      const estW2 = getHalfWidthLen(line2Text) * (baseScoreSize * 0.56);
      const estW3 = getHalfWidthLen(line3Text) * (plusScoreSize * 0.56);
      const cardW = Math.max(520, Math.ceil(Math.max(estW1, estW2, estW3)) + 64);
      const cardH = 220;
      const cardX = -80;
      const cardY = 60;

      const summaryG = createSvgEl("g", { id: "l1-summary-overlay", style: "pointer-events:none" });
      summaryG.appendChild(
        createSvgEl("rect", {
          x: cardX,
          y: cardY,
          width: cardW,
          height: cardH,
          rx: 16,
          fill: "rgba(255, 255, 255, 0.84)",
          stroke: "rgba(30, 41, 59, 0.28)",
          "stroke-width": 2
        })
      );

      const line1 = createSvgEl("text", {
        x: cardX + 30,
        y: cardY + 62,
        fill: "#0F172A",
        "font-size": nameFontSize,
        "font-weight": 800
      });
      line1.textContent = displayName;
      summaryG.appendChild(line1);

      const line2 = createSvgEl("text", {
        x: cardX + 30,
        y: cardY + 124,
        fill: "#1E293B",
        "font-size": baseScoreSize,
        "font-weight": 700
      });
      line2.textContent = line2Text;
      summaryG.appendChild(line2);

      const line3 = createSvgEl("text", {
        x: cardX + 30,
        y: cardY + 182,
        fill: "#1D4ED8",
        "font-size": plusScoreSize,
        "font-weight": 800
      });
      line3.textContent = line3Text;
      summaryG.appendChild(line3);

      labelsLayer.appendChild(summaryG);

      // L1（日本全圖）：中文／日文採深色圓角膠囊；英文採高對比白描邊文字＋長字自適應縮放，避免膠囊過寬互撞
      PREFECTURES.forEach((p) => {
        const { x: cx, y: cy } = getPrefLabelPos(p.prefCode);
        const shortPref = tPref(p.prefCode);
        const isEn = state.lang === "en";

        if (isEn) {
          let fontSize = 23;
          if (p.prefCode === "01") fontSize = 39;
          else if (shortPref.length >= 8) fontSize = 18.5;
          else if (shortPref.length >= 6) fontSize = 21;

          const text = createSvgEl("text", {
            x: cx,
            y: cy,
            "font-size": fontSize,
            class: "l1-pref-label",
            style: `cursor:pointer; pointer-events:auto;${shortPref.length >= 8 ? " letter-spacing:-0.4px;" : ""}`
          });
          text.textContent = shortPref;
          text.addEventListener("click", (e) => {
            e.stopPropagation();
            goToL2(p.group);
          });
          labelsLayer.appendChild(text);
        } else {
          // 繁中與日文版字級同步放大 20%（×1.2）
          const fontSize = p.prefCode === "01" ? 33.6 : shortPref.length >= 3 ? 18.6 : 21.6;
          const padX = p.prefCode === "01" ? 13 : 6;
          const badgeW = Math.round(shortPref.length * fontSize + padX * 2);
          const badgeH = Math.round(fontSize * 1.36);

          const g = createSvgEl("g", { class: "l2-badge" });
          g.appendChild(
            createSvgEl("rect", {
              x: cx - badgeW / 2,
              y: cy - badgeH / 2,
              width: badgeW,
              height: badgeH,
              rx: 7,
              ry: 7,
              fill: "rgba(30, 41, 59, 0.92)",
              stroke: "#FFFFFF",
              "stroke-width": 1.3
            })
          );
          const text = createSvgEl("text", {
            x: cx,
            y: cy,
            fill: "#FFFFFF",
            "font-size": fontSize,
            "font-weight": 800,
            class: "tile-label"
          });
          text.textContent = shortPref;
          g.appendChild(text);
          g.addEventListener("click", (e) => {
            e.stopPropagation();
            goToL2(p.group);
          });
          labelsLayer.appendChild(g);
        }
      });
    } else if (state.zoomLevel === 2 && state.activeGroup) {
      // L2：改用與 L1 完全一致的「都道府縣主島幾何中心 + 偏移」定位
      const groupPrefs = PREFECTURES.filter((p) => p.group === state.activeGroup);
      groupPrefs.forEach((p) => {
        const center = getPrefLabelPos(p.prefCode);
        const shortPref = tPref(p.prefCode);
        const isEn = state.lang === "en";
        const badgeW = isEn ? Math.max(42, Math.round(shortPref.length * 6.8 + 12)) : Math.max(38, shortPref.length * 13 + 14);
        const badgeH = 20;

        const g = createSvgEl("g", { class: "l2-badge" });
        g.appendChild(
          createSvgEl("rect", {
            x: center.x - badgeW / 2,
            y: center.y - badgeH / 2,
            width: badgeW,
            height: badgeH,
            rx: 6,
            fill: "rgba(15, 23, 42, 0.86)",
            stroke: "#FFFFFF",
            "stroke-width": 1.2
          })
        );
        const txt = createSvgEl("text", {
          x: center.x,
          y: center.y,
          fill: "#FFFFFF",
          "font-size": 10.5,
          "font-weight": 700,
          class: "tile-label"
        });
        txt.textContent = shortPref;
        g.appendChild(txt);
        g.addEventListener("click", (e) => {
          e.stopPropagation();
          goToL3(p.prefCode);
        });
        labelsLayer.appendChild(g);
      });
    } else if (state.zoomLevel === 3 && state.activePrefCode) {
      // L3：多語言細分區名稱與三級都市標示（英文模式適度縮減字級並維持上下錯位防重疊）
      const activePref = PREF_MAP[state.activePrefCode];
      const isEn = state.lang === "en";
      activePref.regions.forEach((r) => {
        const tTile = LAYOUT.tiles[r.id];
        if (!tTile) return;
        const [c, row, cw, ch] = tTile;
        const lvl = state.mode === "detail" ? getSubRegionLevel(r.id) : getPrefEffectiveLevel(r.prefCode);
        const lvlInfo = LEVEL_MAP[lvl];
        const shortName = tRegionShort(r);
        const x0 = c * G;
        const y0 = row * G;
        const w = cw * G;
        const h = ch * G;
        const cityList = (LAYOUT.cities && LAYOUT.cities[r.id]) || [];
        const hasCities = cityList.length > 0;

        // 分區名稱與分數：英文模式支援智慧換行並放大字級（+30%），避免長字被過度壓縮
        const fullTitleText = state.mode === "detail" ? `${shortName} (${lvl})` : shortName;
        if (isEn) {
          const maxChars = Math.max(8, Math.floor((w - 5) / 2.9));
          const words = fullTitleText.split(/\s+/);
          const lines = [];
          let cur = "";
          words.forEach((word) => {
            if (!cur) cur = word;
            else if ((cur + " " + word).length <= maxChars) cur += " " + word;
            else {
              lines.push(cur);
              cur = word;
            }
          });
          if (cur) lines.push(cur);

          const baseSize = w <= 24 ? 4.2 : lines.length >= 3 ? 4.3 : 5.2;
          const lineH = baseSize * 1.18;
          const startY = hasCities
            ? y0 + 4.8
            : y0 + h / 2 - ((lines.length - 1) * lineH) / 2;

          const text = createSvgEl("text", {
            x: hasCities ? x0 + 2.8 : x0 + w / 2,
            y: startY,
            fill: lvlInfo.textColor,
            "font-size": baseSize,
            "font-weight": 700,
            "text-anchor": hasCities ? "start" : "middle",
            "dominant-baseline": "central",
            style: "pointer-events:none"
          });
          lines.forEach((ln, li) => {
            const tspan = createSvgEl("tspan", {
              x: hasCities ? x0 + 2.8 : x0 + w / 2,
              dy: li === 0 ? 0 : lineH
            });
            tspan.textContent = ln;
            text.appendChild(tspan);
          });
          labelsLayer.appendChild(text);
        } else {
          const titleFontSize = w <= 24 ? 4.5 : 5.6;
          const text = createSvgEl("text", {
            x: hasCities ? x0 + 2.8 : x0 + w / 2,
            y: hasCities ? y0 + 5 : y0 + h / 2,
            fill: lvlInfo.textColor,
            "font-size": titleFontSize,
            "font-weight": 700,
            "text-anchor": hasCities ? "start" : "middle",
            "dominant-baseline": "central",
            style: "pointer-events:none"
          });
          text.textContent = state.mode === "detail" ? `${shortName}(${lvl})` : shortName;
          labelsLayer.appendChild(text);
        }

        // L3 主要都市三級符號：錯開於區塊中下區域，英文模式放大約 30% 提升可讀性
        if (hasCities) {
          cityList.forEach((city, idx) => {
            const cityLabel = tCityName(city.name);
            const safeMinY = y0 + Math.max(isEn ? 15 : 12, h * (isEn ? 0.56 : 0.48));
            const safeMaxY = y0 + h - 4.5;
            let cy = y0 + h * city.ry;
            if (cityList.length >= 2) {
              const frac = idx === 0 ? 0.56 : 0.82;
              cy = y0 + h * frac;
            }
            cy = Math.min(safeMaxY, Math.max(safeMinY, cy));

            const charUnit = isEn ? 3.0 : 4.8;
            const estLabelW = cityLabel.length * charUnit + 6;
            const minCx = x0 + 4;
            const maxCx = Math.max(minCx, x0 + w - estLabelW - 1.5);
            const cx = Math.min(maxCx, Math.max(minCx, x0 + w * city.rx - estLabelW * 0.3));

            const cg = createSvgEl("g", { class: "city-marker", style: "pointer-events:none" });

            if (city.tier === 1) {
              cg.appendChild(createSvgEl("circle", { cx, cy, r: 2.3, fill: "#FFFFFF", stroke: "#0F172A", "stroke-width": 0.9 }));
              cg.appendChild(createSvgEl("circle", { cx, cy, r: 0.95, fill: "#DC2626" }));
              const ct = createSvgEl("text", {
                x: cx + 3.4,
                y: cy,
                fill: "#0F172A",
                "font-size": isEn ? 5.2 : 5.2,
                "font-weight": 800,
                class: "city-label"
              });
              ct.textContent = cityLabel;
              cg.appendChild(ct);
            } else if (city.tier === 2) {
              cg.appendChild(createSvgEl("circle", { cx, cy, r: 1.55, fill: "#0F172A", stroke: "#FFFFFF", "stroke-width": 0.55 }));
              const ct = createSvgEl("text", {
                x: cx + 2.7,
                y: cy,
                fill: "#1E293B",
                "font-size": isEn ? 4.7 : 4.6,
                "font-weight": 700,
                class: "city-label"
              });
              ct.textContent = cityLabel;
              cg.appendChild(ct);
            } else {
              cg.appendChild(createSvgEl("circle", { cx, cy, r: 1.3, fill: "#FFFFFF", stroke: "#334155", "stroke-width": 0.7 }));
              const ct = createSvgEl("text", {
                x: cx + 2.4,
                y: cy,
                fill: "#334155",
                "font-size": isEn ? 4.3 : 4.1,
                "font-weight": 600,
                class: "city-label"
              });
              ct.textContent = cityLabel;
              cg.appendChild(ct);
            }
            labelsLayer.appendChild(cg);
          });
        }
      });

      // 鄰接都道府縣顯示縣名作為方位參考
      const adjPrefs = PREF_ADJACENCY[state.activePrefCode] || new Set();
      adjPrefs.forEach((pCode) => {
        const p = PREF_MAP[pCode];
        if (!p) return;
        const center = getPrefAnchorCenter(pCode);
        const shortPref = tPref(pCode);
        const text = createSvgEl("text", {
          x: center.x,
          y: center.y,
          fill: "#1E293B",
          opacity: 0.65,
          "font-size": state.lang === "en" ? 8 : 10,
          class: "tile-label"
        });
        text.textContent = shortPref;
        labelsLayer.appendChild(text);
      });
    }

    viewport.appendChild(labelsLayer);
  }

  function renderMapAndNav() {
    renderBreadcrumb();
    renderMap();
  }

  // ==================== Stats & Legend ====================
  function computeStats() {
    const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0, 0: 0 };
    let totalScore = 0;
    let totalUnits = 0;

    if (state.mode === "detail") {
      totalUnits = REGIONS.length; // 146
      REGIONS.forEach((r) => {
        const lvl = getSubRegionLevel(r.id);
        counts[lvl]++;
        totalScore += lvl;
      });
    } else {
      totalUnits = PREFECTURES.length; // 47
      PREFECTURES.forEach((p) => {
        const lvl = getPrefEffectiveLevel(p.prefCode);
        counts[lvl]++;
        totalScore += lvl;
      });
    }

    const visited = totalUnits - counts[0];
    const stayed = counts[5] + counts[4];
    const maxScore = totalUnits * 5; // 730 or 235
    const rate = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

    return { counts, totalScore, maxScore, totalUnits, visited, stayed, rate };
  }

  function renderStatsAndLegend() {
    const stats = computeStats();
    document.getElementById("score-mode-label").textContent =
      state.mode === "detail" ? t("scoreModeDetail") : t("scoreModePref");
    document.getElementById("stat-score").textContent = stats.totalScore;
    document.getElementById("stat-max-score").textContent = `/ ${stats.maxScore}`;
    document.getElementById("stat-rate").textContent = `${stats.rate}%`;
    document.getElementById("stat-visited").textContent = `${stats.visited} / ${stats.totalUnits}`;
    document.getElementById("stat-stayed").textContent = `${stats.stayed}`;
    const badgeMax = document.getElementById("badge-detail-max");
    if (badgeMax) badgeMax.textContent = `${REGIONS.length * 5}`;

    const legendList = document.getElementById("legend-list");
    legendList.innerHTML = "";
    LEVELS.forEach((lvl) => {
      const tLvl = tLevel(lvl.level);
      const item = document.createElement("button");
      item.type = "button";
      item.className = `legend-item${state.highlightLevel === lvl.level ? " active" : ""}`;
      item.innerHTML = `
        <div class="legend-left">
          <span class="legend-swatch" style="background:${lvl.color}"></span>
          <div>
            <div class="legend-name">${tLvl.label}</div>
            <div class="legend-pts">${t("levelPts", lvl.level)}</div>
          </div>
        </div>
        <span class="legend-count">${stats.counts[lvl.level]}</span>
      `;
      item.addEventListener("click", () => {
        state.highlightLevel = state.highlightLevel === lvl.level ? null : lvl.level;
        updateHighlightPill();
        renderMap();
        renderStatsAndLegend();
        showToast(t("toastSaved"));
      });
      legendList.appendChild(item);
    });
  }

  function updateHighlightPill() {
    const pill = document.getElementById("highlight-indicator");
    const label = document.getElementById("highlight-label");
    if (state.highlightLevel === null) {
      pill.classList.add("hidden");
    } else {
      const info = LEVEL_MAP[state.highlightLevel];
      label.textContent = `等級 ${info.level}・${info.shortLabel}`;
      pill.classList.remove("hidden");
    }
  }

  // ==================== Level Picker ====================
  function openPicker(target, clientX, clientY) {
    state.pickerTarget = target;
    let currentLvl = 0;

    if (target.type === "region") {
      const r = REGION_MAP[target.id];
      const tr = tRegion(r);
      currentLvl = getSubRegionLevel(r.id);
      pickerTitle.textContent = `${tPref(r.prefCode)} - ${tr.name}`;
      pickerLandmarks.textContent = t("pickerLandmarks", tr.landmarks);
      pickerNote.textContent = `${r.id}｜${tr.note}`;
    } else {
      const pref = PREF_MAP[target.prefCode];
      const directLvl = getPrefDirectLevel(pref.prefCode);
      const subMax = getPrefSubMaxLevel(pref.prefCode);
      currentLvl = directLvl;
      pickerTitle.textContent = t("pickerPrefTitle", tPref(pref.prefCode));
      pickerLandmarks.textContent = t("pickerPrefSub", pref.regions.length, pref.regions.map((x) => tRegion(x).name).join(state.lang === "en" ? ", " : "、"));
      pickerNote.textContent = subMax > 0 ? t("pickerPrefNoteSub", subMax) : t("pickerPrefNoteClean");
    }

    pickerOptions.innerHTML = "";
    LEVELS.forEach((lvl) => {
      const tLvl = tLevel(lvl.level);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `picker-btn${lvl.level === currentLvl ? " selected" : ""}`;
      btn.style.background = lvl.color;
      btn.style.color = lvl.textColor;
      btn.innerHTML = `<span>${t("pickerPts", lvl.level, tLvl.label)}</span><span>${lvl.level === currentLvl ? "✓" : ""}</span>`;
      btn.addEventListener("click", () => {
        if (target.type === "region") {
          state.subRegionScores[target.id] = lvl.level;
          saveSubRegionScores();
        } else {
          state.prefectureScores[target.prefCode] = lvl.level;
          savePrefectureScores();
        }
        closePicker();
        renderAll();
        showToast(t("toastSaved"));
      });
      pickerOptions.appendChild(btn);
    });

    pickerBackdrop.classList.remove("hidden");
    pickerEl.classList.remove("hidden");

    if (window.innerWidth > 640) {
      const pw = 300;
      const ph = pickerEl.offsetHeight || 330;
      let left = clientX + 14;
      let top = clientY - 20;
      if (left + pw > window.innerWidth - 12) left = clientX - pw - 14;
      if (top + ph > window.innerHeight - 12) top = window.innerHeight - ph - 12;
      if (top < 12) top = 12;
      if (left < 12) left = 12;
      pickerEl.style.left = `${left}px`;
      pickerEl.style.top = `${top}px`;
    }
  }

  function closePicker() {
    pickerBackdrop.classList.add("hidden");
    pickerEl.classList.add("hidden");
    state.pickerTarget = null;
  }

  // ==================== Page 2: Table ====================
  function renderRegionTabs() {
    const groups = ["全部", "北海道", "東北", "關東", "中部", "近畿", "中國", "四國", "九州・沖繩"];
    const tabsEl = document.getElementById("region-tabs");
    tabsEl.innerHTML = "";

    groups.forEach((g) => {
      const count = g === "全部" ? REGIONS.length : REGIONS.filter((r) => r.group === g).length;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `region-tab${state.tableGroup === g ? " active" : ""}`;
      btn.textContent = `${g === "全部" ? t("allGroup") : tGroup(g)}（${count}）`;
      btn.addEventListener("click", () => {
        state.tableGroup = g;
        renderRegionTabs();
        renderTable();
      });
      tabsEl.appendChild(btn);
    });
  }

  function renderTable() {
    const kw = state.tableSearch.trim().toLowerCase();
    const filtered = REGIONS.filter((r) => {
      if (state.tableGroup !== "全部" && r.group !== state.tableGroup) return false;
      if (state.onlyCustomSplit && !r.customSplit) return false;
      if (kw) {
        const tr = tRegion(r);
        const hay = `${r.id} ${r.group} ${tGroup(r.group)} ${r.prefName} ${tPref(r.prefCode)} ${r.name} ${tr.name} ${r.landmarks} ${tr.landmarks} ${tr.note}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    document.getElementById("table-result-count").textContent = t("resultCount", filtered.length, REGIONS.length);

    const tbody = document.getElementById("region-table-body");
    tbody.innerHTML = "";

    if (filtered.length === 0) {
      const emptyTr = document.createElement("tr");
      emptyTr.innerHTML = `<td colspan="7" class="table-empty-cell">${t("tableEmpty")}</td>`;
      tbody.appendChild(emptyTr);
      return;
    }

    filtered.forEach((r) => {
      const lvl = getSubRegionLevel(r.id);
      const lvlInfo = LEVEL_MAP[lvl];
      const trData = tRegion(r);
      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td><span class="code-badge">${r.id}</span></td>
        <td>${tGroup(r.group)}</td>
        <td><strong>${tPref(r.prefCode)}</strong></td>
        <td>
          ${trData.name}
          ${r.customSplit ? `<span class="custom-tag">${t("customTag")}</span>` : ""}
        </td>
        <td>${trData.landmarks}</td>
        <td>${trData.note}</td>
        <td></td>
      `;

      const select = document.createElement("select");
      select.className = "level-select";
      select.style.background = lvlInfo.color;
      select.style.color = lvlInfo.textColor;

      LEVELS.forEach((l) => {
        const tLvl = tLevel(l.level);
        const opt = document.createElement("option");
        opt.value = l.level;
        opt.textContent = t("selectOpt", l.level, tLvl.short);
        opt.style.background = "#ffffff";
        opt.style.color = "#0f172a";
        if (l.level === lvl) opt.selected = true;
        select.appendChild(opt);
      });

      select.addEventListener("change", (e) => {
        const newLvl = Number(e.target.value);
        state.subRegionScores[r.id] = newLvl;
        saveSubRegionScores();
        const info = LEVEL_MAP[newLvl];
        select.style.background = info.color;
        select.style.color = info.textColor;
        renderMap();
        renderStatsAndLegend();
        showToast(t("toastSaved"));
      });

      tr.lastElementChild.appendChild(select);
      tbody.appendChild(tr);
    });
  }

  // ==================== Export PNG ====================
  function exportPNG() {
    closeSettingsPopover();
    const stats = computeStats();
    const titleText = state.nickname.trim()
      ? `${state.nickname.trim()} 的日本制縣PLUS`
      : "日本制縣PLUS";
    const modeText = state.mode === "detail" ? "146 細分區模式" : "47 都道府縣彙總模式";

    // 暫時以 L1 固定畫布渲染供匯出
    const prev = {
      zoomLevel: state.zoomLevel,
      activeGroup: state.activeGroup,
      activePrefCode: state.activePrefCode,
      w: state.containerW,
      h: state.containerH
    };
    state.zoomLevel = 1;
    state.activeGroup = null;
    state.activePrefCode = null;
    state.containerW = 1120;
    state.containerH = 1100;
    renderMap();

    const clone = svgEl.cloneNode(true);
    clone.setAttribute("width", 1120);
    clone.setAttribute("height", 1100);

    // 還原使用者視角
    state.zoomLevel = prev.zoomLevel;
    state.activeGroup = prev.activeGroup;
    state.activePrefCode = prev.activePrefCode;
    state.containerW = prev.w;
    state.containerH = prev.h;
    renderMap();

    const style = createSvgEl("style");
    style.textContent = `
      .tile-label { font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif; font-weight: 600; text-anchor: middle; dominant-baseline: central; }
      .l1-pref-label { font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif; font-weight: 800; text-anchor: middle; dominant-baseline: central; fill: #0F172A; paint-order: stroke; stroke: rgba(255,255,255,0.92); stroke-width: 3.5px; stroke-linejoin: round; }
      .pref-border { stroke: #1E293B; stroke-width: 2.2; stroke-linecap: square; }
      .sub-border { stroke: #64748B; stroke-width: 0.85; }
    `;
    clone.insertBefore(style, clone.firstChild);

    const svgStr = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const cw = 1220;
      const ch = 1300;
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext("2d");

      ctx.fillStyle = "#8EC5FC";
      ctx.fillRect(0, 0, cw, ch);

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, cw, 92);
      ctx.fillStyle = "#0F172A";
      ctx.font = 'bold 28px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.fillText(titleText, 32, 46);
      ctx.fillStyle = "#475569";
      ctx.font = '600 16px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.fillText(
        `${modeText}｜總分：${stats.totalScore} / ${stats.maxScore}｜制霸率：${stats.rate}%（${stats.visited}/${stats.totalUnits}）｜住宿以上：${stats.stayed}`,
        32,
        76
      );

      ctx.drawImage(img, 50, 102, 1120, 1100);

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 1210, cw, 90);
      let lx = 32;
      LEVELS.forEach((lvl) => {
        ctx.fillStyle = lvl.color;
        ctx.fillRect(lx, 1236, 26, 26);
        ctx.strokeStyle = "#334155";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(lx, 1236, 26, 26);

        ctx.fillStyle = "#0F172A";
        ctx.font = 'bold 15px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
        ctx.fillText(`${lvl.shortLabel}(${lvl.level})`, lx + 34, 1250);
        ctx.fillStyle = "#475569";
        ctx.font = '600 13px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
        ctx.fillText(`${stats.counts[lvl.level]} 區`, lx + 34, 1268);
        lx += 196;
      });

      URL.revokeObjectURL(url);
      const link = document.createElement("a");
      link.download = `japan-seiken-${state.mode}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      showToast("已匯出完整日本全圖 (PNG)！");
    };
    img.src = url;
  }

  // ==================== JSON Backup / Import / Reset ====================
  function exportJSON() {
    closeSettingsPopover();
    const payload = {
      version: "2.1.0",
      exportedAt: new Date().toISOString(),
      nickname: state.nickname,
      subRegionScores: state.subRegionScores,
      prefectureScores: state.prefectureScores
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "japan-seiken-backup.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("已匯出雙軌 JSON 備份檔");
  }

  function importJSON(file) {
    closeSettingsPopover();
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target.result);
        const subSrc = parsed.subRegionScores || parsed.scores || parsed;
        const prefSrc = parsed.prefectureScores || {};

        const cleanSub = {};
        for (const r of REGIONS) {
          const v = Number(subSrc[r.id]);
          if (Number.isInteger(v) && v >= 0 && v <= 5) cleanSub[r.id] = v;
        }
        const cleanPref = {};
        for (const p of PREFECTURES) {
          const v = Number(prefSrc[p.prefCode]);
          if (Number.isInteger(v) && v >= 0 && v <= 5) cleanPref[p.prefCode] = v;
        }

        state.subRegionScores = cleanSub;
        state.prefectureScores = cleanPref;
        if (typeof parsed.nickname === "string") {
          state.nickname = truncateHalfWidth(parsed.nickname);
          nicknameInput.value = state.nickname;
          updateNicknameCounter();
          localStorage.setItem(NICKNAME_KEY, state.nickname);
        }
        saveSubRegionScores();
        savePrefectureScores();
        renderAll();
        showToast("已成功匯入備份資料！");
      } catch {
        showToast("匯入失敗：JSON 格式不正確");
      }
    };
    reader.readAsText(file);
  }

  function closeSettingsPopover() {
    // No-op in floating glass panel layout
  }

  function renderAll() {
    renderMapAndNav();
    renderStatsAndLegend();
    renderTable();
  }

  // ==================== ResizeObserver & Events ====================
  function initResizeObserver() {
    const updateSize = () => {
      const rect = mapWrapEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        state.containerW = Math.round(rect.width);
        state.containerH = Math.round(rect.height);
        renderMap();
      }
    };

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateSize);
      ro.observe(mapWrapEl);
    } else {
      window.addEventListener("resize", updateSize);
    }
    updateSize();
  }

  function initEvents() {
    // 左右懸浮毛玻璃面板收摺／展開（1024px 以下預設雙面板收合，避免遮擋地圖與表格）
    let rightWasHidden = window.innerWidth <= 1024;
    const setLeftCollapsed = (collapsed) => {
      panelLeft.classList.toggle("hidden", collapsed);
      btnShowLeft.classList.toggle("hidden", !collapsed);
    };
    const setRightCollapsed = (collapsed) => {
      rightWasHidden = collapsed;
      panelRight.classList.toggle("hidden", collapsed);
      btnShowRight.classList.toggle("hidden", !collapsed);
    };
    if (window.innerWidth <= 1024) {
      setLeftCollapsed(true);
      setRightCollapsed(true);
    }

    document.getElementById("btn-hide-left").addEventListener("click", () => setLeftCollapsed(true));
    btnShowLeft.addEventListener("click", () => setLeftCollapsed(false));
    document.getElementById("btn-hide-right").addEventListener("click", () => setRightCollapsed(true));
    btnShowRight.addEventListener("click", () => setRightCollapsed(false));

    // 地圖右下角微調縮放控制（+ / - / Fit）
    document.getElementById("btn-map-zoom-in").addEventListener("click", () => {
      state.userZoomMul = Math.min(2.4, +(state.userZoomMul * 1.2).toFixed(2));
      renderMap();
    });
    document.getElementById("btn-map-zoom-out").addEventListener("click", () => {
      state.userZoomMul = Math.max(0.65, +(state.userZoomMul / 1.2).toFixed(2));
      renderMap();
    });
    document.getElementById("btn-map-zoom-fit").addEventListener("click", () => {
      state.userZoomMul = 1;
      renderMap();
    });

    // Nav tabs
    document.querySelectorAll(".nav-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.page;
        state.activePage = target;
        const isMap = target === "map";
        document.querySelectorAll(".nav-tab").forEach((t) => {
          t.classList.toggle("active", t.dataset.page === target);
          t.setAttribute("aria-selected", t.dataset.page === target ? "true" : "false");
        });
        document.getElementById("page-map").classList.toggle("active", isMap);
        document.getElementById("page-table").classList.toggle("active", !isMap);
        document.getElementById("map-zoom-nav").classList.toggle("hidden", !isMap);
        panelRight.classList.toggle("hidden", !isMap || rightWasHidden);
        btnShowRight.classList.toggle("hidden", !isMap || !rightWasHidden);
        if (isMap) {
          const rect = mapWrapEl.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            state.containerW = Math.round(rect.width);
            state.containerH = Math.round(rect.height);
            renderMap();
          }
        }
      });
    });

    // 語言切換三顆並列按鈕
    document.querySelectorAll(".lang-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.lang = pill.dataset.lang;
        localStorage.setItem(LANG_KEY, state.lang);
        applyStaticI18n();
        renderRegionTabs();
        renderAll();
      });
    });

    // Mode switch
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mode = btn.dataset.mode;
        state.highlightLevel = null;
        updateHighlightPill();
        document.querySelectorAll(".mode-btn").forEach((b) => {
          b.classList.toggle("active", b.dataset.mode === state.mode);
        });
        renderMapAndNav();
        renderStatsAndLegend();
      });
    });

    // Step buttons
    document.getElementById("btn-level-up").addEventListener("click", () => {
      if (state.zoomLevel === 3) goToL2(state.activeGroup);
      else if (state.zoomLevel === 2) goToL1();
    });

    document.getElementById("btn-level-down").addEventListener("click", () => {
      if (state.zoomLevel === 1) {
        goToL2(state.lastGroup || "關東");
      } else if (state.zoomLevel === 2 && state.activeGroup) {
        const savedPref = state.lastPrefByGroup[state.activeGroup];
        const firstPref = PREFECTURES.find((p) => p.group === state.activeGroup)?.prefCode;
        if (savedPref || firstPref) goToL3(savedPref || firstPref);
      }
    });

    let isComposing = false;
    nicknameInput.value = state.nickname;
    updateNicknameCounter();

    const syncNickname = () => {
      const truncated = truncateHalfWidth(nicknameInput.value, MAX_NICKNAME_UNITS);
      if (nicknameInput.value !== truncated) {
        nicknameInput.value = truncated;
      }
      state.nickname = truncated;
      updateNicknameCounter();
      if (!state.isViewingShared) {
        localStorage.setItem(NICKNAME_KEY, state.nickname);
      }
      if (state.zoomLevel === 1) renderMap();
    };

    nicknameInput.addEventListener("compositionstart", () => {
      isComposing = true;
    });
    nicknameInput.addEventListener("compositionend", () => {
      isComposing = false;
      syncNickname();
    });
    nicknameInput.addEventListener("input", () => {
      if (!isComposing) syncNickname();
    });

    // 分享網址按鈕
    shareUrlBtn.addEventListener("click", copyShareUrl);

    // 分享地圖左下角提示面板：收摺／展開與套用／返回操作
    document.getElementById("btn-hide-shared").addEventListener("click", () => {
      sharedBannerEl.classList.add("hidden");
      if (state.isViewingShared) btnShowShared.classList.remove("hidden");
    });

    btnShowShared.addEventListener("click", () => {
      btnShowShared.classList.add("hidden");
      if (state.isViewingShared) sharedBannerEl.classList.remove("hidden");
    });

    document.getElementById("btn-apply-shared").addEventListener("click", () => {
      state.isViewingShared = false;
      saveSubRegionScores();
      savePrefectureScores();
      localStorage.setItem(NICKNAME_KEY, state.nickname);
      sharedBannerEl.classList.add("hidden");
      btnShowShared.classList.add("hidden");
      showToast(t("toastApplied"));
    });

    document.getElementById("btn-exit-shared").addEventListener("click", () => {
      state.isViewingShared = false;
      state.subRegionScores = loadJsonObject(SUB_STORAGE_KEY, LEGACY_STORAGE_KEY);
      state.prefectureScores = loadJsonObject(PREF_STORAGE_KEY);
      state.nickname = truncateHalfWidth(localStorage.getItem(NICKNAME_KEY) || "");
      nicknameInput.value = state.nickname;
      updateNicknameCounter();
      sharedBannerEl.classList.add("hidden");
      btnShowShared.classList.add("hidden");
      try {
        history.replaceState(null, "", window.location.href.split("#")[0]);
      } catch {
        window.location.hash = "";
      }
      renderAll();
      showToast(t("toastExited"));
    });

    window.addEventListener("hashchange", () => {
      if (decodeHash(window.location.hash)) {
        applyHashFromUrl();
        renderAll();
      }
    });

    document.getElementById("btn-clear-highlight").addEventListener("click", () => {
      state.highlightLevel = null;
      updateHighlightPill();
      renderMap();
      renderStatsAndLegend();
    });

    document.getElementById("btn-export-png").addEventListener("click", exportPNG);
    document.getElementById("btn-export-json").addEventListener("click", exportJSON);
    document.getElementById("input-import-json").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) importJSON(file);
      e.target.value = "";
    });
    document.getElementById("btn-reset").addEventListener("click", () => {
      closeSettingsPopover();
      if (window.confirm(t("confirmReset"))) {
        state.isViewingShared = false;
        sharedBannerEl.classList.add("hidden");
        btnShowShared.classList.add("hidden");
        state.subRegionScores = {};
        state.prefectureScores = {};
        localStorage.removeItem(SUB_STORAGE_KEY);
        localStorage.removeItem(PREF_STORAGE_KEY);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        try {
          history.replaceState(null, "", window.location.href.split("#")[0]);
        } catch {
          window.location.hash = "";
        }
        state.highlightLevel = null;
        updateHighlightPill();
        renderAll();
        showToast(t("toastReset"));
      }
    });

    // 意見留言板彈窗邏輯
    const fbBackdrop = document.getElementById("feedback-backdrop");
    const fbModal = document.getElementById("feedback-modal");
    const fbNick = document.getElementById("fb-nick");
    const fbType = document.getElementById("fb-type");
    const fbMsg = document.getElementById("fb-msg");
    const fbList = document.getElementById("fb-list");

    const loadFeedbackList = () => {
      try {
        const raw = localStorage.getItem(FEEDBACK_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    };

    const renderFeedbackList = () => {
      const items = loadFeedbackList();
      fbList.innerHTML = "";
      if (items.length === 0) {
        fbList.innerHTML = `<div class="fb-empty">${t("fbEmpty")}</div>`;
        return;
      }
      items.slice(0, 20).forEach((item) => {
        const div = document.createElement("div");
        div.className = "fb-item";
        div.innerHTML = `<div class="fb-item-meta"><span>${item.nick}｜${item.typeLabel}</span><span>${item.time}</span></div><div class="fb-item-msg"></div>`;
        div.querySelector(".fb-item-msg").textContent = item.msg;
        fbList.appendChild(div);
      });
    };

    const openFeedback = () => {
      fbNick.value = truncateHalfWidth(state.nickname || "");
      renderFeedbackList();
      fbBackdrop.classList.remove("hidden");
      fbModal.classList.remove("hidden");
    };

    const closeFeedback = () => {
      fbBackdrop.classList.add("hidden");
      fbModal.classList.add("hidden");
    };

    document.getElementById("btn-open-feedback").addEventListener("click", openFeedback);
    document.getElementById("feedback-close").addEventListener("click", closeFeedback);
    fbBackdrop.addEventListener("click", closeFeedback);

    fbNick.addEventListener("input", () => {
      const tr = truncateHalfWidth(fbNick.value, MAX_NICKNAME_UNITS);
      if (fbNick.value !== tr) fbNick.value = tr;
    });

    document.getElementById("btn-fb-submit").addEventListener("click", () => {
      const msg = fbMsg.value.trim();
      if (!msg) {
        showToast(t("toastFbEmpty"));
        return;
      }
      const nick = truncateHalfWidth(fbNick.value.trim()) || t("defaultDisplayName");
      const typeLabel = fbType.options[fbType.selectedIndex]?.textContent || fbType.value;
      const now = new Date().toLocaleString();
      const items = loadFeedbackList();
      items.unshift({ nick, typeLabel, msg, time: now });
      localStorage.setItem(FEEDBACK_KEY, JSON.stringify(items.slice(0, 30)));
      fbMsg.value = "";
      renderFeedbackList();
      showToast(t("toastFbSent"));
    });

    document.getElementById("btn-fb-copy").addEventListener("click", () => {
      const msg = fbMsg.value.trim();
      if (!msg) {
        showToast(t("toastFbEmpty"));
        return;
      }
      const nick = truncateHalfWidth(fbNick.value.trim()) || t("defaultDisplayName");
      const typeLabel = fbType.options[fbType.selectedIndex]?.textContent || fbType.value;
      const text = `[日本制縣PLUS ${typeLabel}] ${nick}: ${msg}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => showToast(t("toastFbCopied"))).catch(() => fallbackCopy(text, () => showToast(t("toastFbCopied"))));
      } else {
        fallbackCopy(text, () => showToast(t("toastFbCopied")));
      }
    });

    pickerBackdrop.addEventListener("click", closePicker);
    document.getElementById("picker-close").addEventListener("click", closePicker);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closePicker();
        closeFeedback();
        closeSettingsPopover();
      }
    });

    document.getElementById("table-search").addEventListener("input", (e) => {
      state.tableSearch = e.target.value;
      renderTable();
    });
    document.getElementById("filter-custom-split").addEventListener("change", (e) => {
      state.onlyCustomSplit = e.target.checked;
      renderTable();
    });
  }

  applyHashFromUrl();
  applyStaticI18n();
  initEvents();
  renderRegionTabs();
  renderAll();
  initResizeObserver();
})();
