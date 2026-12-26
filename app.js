(function () {
  "use strict";

  var cfg = window.LOADING_CONFIG || {};
  var isGModEnv = /gmod|awesomium/i.test(navigator.userAgent);

  // ES5 安全对象合并（兼容 GMod 32位 Awesomium / Chrome 18，避免 Object.assign 崩溃）
  function mergeObj(target, source) {
    if (!source || typeof source !== "object") return target;
    for (var k in source) {
      if (Object.prototype.hasOwnProperty.call(source, k)) {
        target[k] = source[k];
      }
    }
    return target;
  }

  // 运行时模式数据（优先由 /api/modes 实时同步）
  var store = {
    serverHostname: "",
    brandEyebrow: cfg.brandEyebrow || "MULTIMODE GMOD",
    activeMode: cfg.defaultPreviewMode || "sandbox",
    modesList: [],
    modesById: {},
    mapTitles: mergeObj({}, cfg.mapTitles || {}),
    mapImages: mergeObj({}, cfg.mapImages || {}),
    mapToMode: mergeObj({}, cfg.mapToMode || {}),
    modeAliases: mergeObj({}, cfg.modeAliases || {}),
    liveSynced: false
  };

  // DOM 引用
  var els = {
    bgImage: document.getElementById("bg-image"),
    eyebrow: document.getElementById("server-eyebrow"),
    modeTitle: document.getElementById("mode-title"),
    mapSubtitle: document.getElementById("map-subtitle"),
    modeDescription: document.getElementById("mode-description"),
    tipLabel: document.getElementById("tip-label"),
    tipText: document.getElementById("tip-text"),
    previewImg: document.getElementById("preview-img"),
    modeBadge: document.getElementById("mode-badge"),
    commandBar: document.getElementById("command-bar"),
    stageItems: Array.prototype.slice.call(document.querySelectorAll(".stage-item")),
    progressTrack: document.querySelector(".progress-track"),
    progressFill: document.getElementById("progress-fill"),
    progressPercent: document.getElementById("progress-percent"),
    statusDetail: document.getElementById("status-detail")
  };

  var state = {
    gmodConnected: false,
    gmodOverride: null,
    urlInitMode: "",
    filesTotal: 0,
    filesNeeded: 0,
    filesCompleted: 0,
    currentStage: 0,
    progress: 6,
    currentModeId: cfg.defaultPreviewMode || "sandbox",
    currentMap: "",
    tipEntries: [],
    tipIndex: 0,
    tipTimer: null,
    demoTimers: []
  };

  // ===== 5x5 像素点阵字形 =====
  var PIXEL_FONT = {
    A: ["01110", "10001", "11111", "10001", "10001"],
    B: ["11110", "10001", "11110", "10001", "11110"],
    C: ["01111", "10000", "10000", "10000", "01111"],
    D: ["11110", "10001", "10001", "10001", "11110"],
    E: ["11111", "10000", "11110", "10000", "11111"],
    F: ["11111", "10000", "11110", "10000", "00000"],
    G: ["01111", "10000", "10011", "10001", "01111"],
    H: ["10001", "10001", "11111", "10001", "10001"],
    I: ["11111", "00100", "00100", "00100", "11111"],
    J: ["00111", "00010", "00010", "10010", "01100"],
    K: ["10001", "10010", "11100", "10010", "10001"],
    L: ["10000", "10000", "10000", "10000", "11111"],
    M: ["10001", "11011", "10101", "10001", "10001"],
    N: ["10001", "11001", "10101", "10011", "10001"],
    O: ["01110", "10001", "10001", "10001", "01110"],
    P: ["11110", "10001", "11110", "10000", "10000"],
    Q: ["01110", "10001", "10101", "10010", "01101"],
    R: ["11110", "10001", "11110", "10010", "10001"],
    S: ["01111", "10000", "01110", "00001", "11110"],
    T: ["11111", "00100", "00100", "00100", "00100"],
    U: ["10001", "10001", "10001", "10001", "01110"],
    V: ["10001", "10001", "10001", "01010", "00100"],
    W: ["10001", "10001", "10101", "11011", "10001"],
    X: ["10001", "01010", "00100", "01010", "10001"],
    Y: ["10001", "01010", "00100", "00100", "00100"],
    Z: ["11111", "00010", "00100", "01000", "11111"],
    0: ["01110", "10011", "10101", "11001", "01110"],
    1: ["00100", "01100", "00100", "00100", "01110"],
    2: ["11110", "00001", "01110", "10000", "11111"],
    3: ["11110", "00001", "01110", "00001", "11110"],
    4: ["10010", "10010", "11111", "00010", "00010"],
    5: ["11111", "10000", "11110", "00001", "11110"],
    6: ["01111", "10000", "11110", "10001", "01110"],
    7: ["11111", "00001", "00010", "00100", "00100"],
    8: ["01110", "10001", "01110", "10001", "01110"],
    9: ["01110", "10001", "01111", "00001", "11110"]
  };

  function renderPixelBadge(code) {
    var letters = String(code || "GM")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 2);
    if (!letters) letters = "GM";

    var cell = 4;
    var gap = 4;
    var glyphW = 5 * cell;
    var totalW = letters.length * glyphW + (letters.length - 1) * gap;
    var totalH = 5 * cell;
    var padX = 4;
    var padY = 8;
    var vbW = totalW + padX * 2;
    var vbH = totalH + padY * 2;

    var rects = [];
    for (var i = 0; i < letters.length; i++) {
      var grid = PIXEL_FONT[letters[i]] || PIXEL_FONT.G;
      var offsetX = padX + i * (glyphW + gap);
      for (var r = 0; r < grid.length; r++) {
        for (var c = 0; c < grid[r].length; c++) {
          if (grid[r][c] === "1") {
            var x = offsetX + c * cell;
            var y = padY + r * cell;
            var fill = r < 2 ? "#f8f7ff" : r === 2 ? "#dac4ff" : "#a855f7";
            rects.push(
              '<rect x="' + x + '" y="' + y + '" width="' + cell + '" height="' + cell + '" rx="0.8" fill="' + fill + '" />'
            );
          }
        }
      }
    }

    els.modeBadge.innerHTML =
      '<svg viewBox="0 0 ' + vbW + " " + vbH + '" xmlns="http://www.w3.org/2000/svg">' +
      rects.join("") +
      "</svg>";
  }

  // ===== 模式数据装填 =====
  function seedFromStaticConfig() {
    var staticModes = cfg.modes || {};
    var ids = Object.keys(staticModes);
    store.modesList = [];
    store.modesById = {};
    for (var i = 0; i < ids.length; i++) {
      var m = staticModes[ids[i]];
      store.modesList.push(m);
      store.modesById[m.id] = m;
    }
  }

  function hydrateFromServerPayload(payload) {
    if (!payload || !Array.isArray(payload.modes) || !payload.modes.length) return;

    store.liveSynced = true;
    var srv = payload.server || {};
    store.serverHostname = srv.hostname || "";
    store.brandEyebrow = srv.brandEyebrow || cfg.brandEyebrow || "MULTIMODE GMOD";
    store.activeMode = srv.activeMode || store.activeMode;

    store.modesList = payload.modes;
    store.modesById = {};
    for (var i = 0; i < payload.modes.length; i++) {
      var m = payload.modes[i];
      store.modesById[m.id] = m;
    }

    if (payload.mapTitles) mergeObj(store.mapTitles, payload.mapTitles);
    if (payload.mapImages) mergeObj(store.mapImages, payload.mapImages);
    if (payload.mapToMode) mergeObj(store.mapToMode, payload.mapToMode);
    if (payload.modeAliases) mergeObj(store.modeAliases, payload.modeAliases);
  }

  function parseQueryParams() {
    var params = {};
    var query = window.location.search.replace(/^\?/, "");
    if (!query) return params;
    var parts = query.split("&");
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split("=");
      if (!kv[0]) continue;
      params[decodeURIComponent(kv[0]).toLowerCase()] = decodeURIComponent((kv[1] || "").replace(/\+/g, " "));
    }
    return params;
  }

  function matchGamemodeKey(rawGamemode) {
    var gm = String(rawGamemode || "").trim().toLowerCase();
    if (!gm) return null;
    if (store.modeAliases[gm] && store.modesById[store.modeAliases[gm]]) {
      return store.modeAliases[gm];
    }
    if (store.modesById[gm]) {
      return gm;
    }
    return null;
  }

  function resolveModeId(gamemode, mapname) {
    var byGm = matchGamemodeKey(gamemode);
    if (byGm) return byGm;

    // 若 GMod 回调未传入有效模式名，但 URL 已携带 ?mode=<activeGamemode>，优先相信 URL 模式（避免如谋杀模式加载 ttt_* 地图被误判为 TTT）
    var byUrl = matchGamemodeKey(state.urlInitMode);
    if (byUrl) return byUrl;

    var map = String(mapname || "").trim().toLowerCase();
    if (map && store.mapToMode[map] && store.modesById[store.mapToMode[map]]) {
      return store.mapToMode[map];
    }
    if (map && Array.isArray(cfg.mapPrefixToMode)) {
      for (var i = 0; i < cfg.mapPrefixToMode.length; i++) {
        var rule = cfg.mapPrefixToMode[i];
        if (rule.prefix && map.indexOf(rule.prefix) === 0 && store.modesById[rule.mode]) {
          return rule.mode;
        }
        if (rule.contains && map.indexOf(rule.contains) !== -1 && store.modesById[rule.mode]) {
          return rule.mode;
        }
      }
    }
    return null;
  }

  function makeFallbackMode(gamemode, mapname) {
    var rawName = String(gamemode || "").trim();
    var title = rawName || "Garry's Mod 联机服";
    var badge = rawName ? rawName.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() : "GM";
    var mapKey = String(mapname || "").trim().toLowerCase();
    var mappedThumb = store.mapImages[mapKey] || "assets/images/thumb/sandbox_construct.jpg";
    var mappedBg = mappedThumb.replace("/thumb/", "/");
    return {
      id: rawName || "custom",
      badge: badge || "GM",
      name: title,
      category: "联机模式",
      accent: "#a78bfa",
      recPlayers: "",
      entryMap: mapname || "gm_construct",
      availableMaps: mapname ? [mapname] : [],
      description: "资源加载完成后将自动进入对局，可随时输入 !rtv 投票切换其他模式。",
      commands: cfg.globalCommands || [
        { key: "!rtv", label: "换模式" },
        { key: "F6", label: "模式中心" }
      ],
      tips: cfg.globalTips || [],
      previewImage: mappedThumb,
      backgroundImage: mappedBg
    };
  }

  function formatMapSubtitle(mapname) {
    var raw = String(mapname || "").trim();
    if (!raw) return "正在准备游戏场景";
    var friendly = store.mapTitles[raw.toLowerCase()];
    if (friendly) {
      // 去掉多余重复点号，保留简洁干净的“正在加载 地图中文名 (地图id)”
      var clean = friendly.replace(/\s*·\s*/, " · ");
      return "正在加载 " + clean;
    }
    return "正在加载 " + raw;
  }

  function renderCommands(modeObj) {
    var list = Array.isArray(modeObj.commands) && modeObj.commands.length
      ? modeObj.commands.slice(0, 3)
      : (cfg.globalCommands || []);

    els.commandBar.innerHTML = "";
    for (var i = 0; i < list.length; i++) {
      var item = document.createElement("span");
      item.className = "cmd-item";

      var keyEl = document.createElement("code");
      keyEl.className = "cmd-key";
      keyEl.textContent = list[i].key;

      var labelEl = document.createElement("span");
      labelEl.className = "cmd-label";
      labelEl.textContent = list[i].label || list[i].desc || "";

      item.appendChild(keyEl);
      item.appendChild(labelEl);
      els.commandBar.appendChild(item);
    }
  }

  var lastPreviewSrc = "";
  var lastBgSrc = "";

  function setPreviewAndBackground(modeObj, mapname) {
    var mapKey = String(mapname || "").trim().toLowerCase();
    // 右上角卡片优先显示当前正在加载的地图实景缩略图；全屏背景始终同步为当前模式封面
    var previewSrc = store.mapImages[mapKey] || modeObj.previewImage || "assets/images/thumb/cover_sandbox.jpg";
    var bgSrc = modeObj.backgroundImage || modeObj.previewImage || "assets/images/covers/sandbox.jpg";

    // 卡片缩略图异步无阻塞加载，完成后淡入
    if (previewSrc !== lastPreviewSrc) {
      lastPreviewSrc = previewSrc;
      var thumbImg = new Image();
      thumbImg.onload = function () {
        if (lastPreviewSrc !== previewSrc) return;
        els.previewImg.src = previewSrc;
        els.previewImg.classList.remove("is-loading");
      };
      thumbImg.onerror = function () {
        if (lastPreviewSrc !== previewSrc) return;
        els.previewImg.src = modeObj.previewImage || "assets/images/thumb/cover_sandbox.jpg";
        els.previewImg.classList.remove("is-loading");
      };
      thumbImg.src = previewSrc;
    }

    // 背景图在首屏绘制后再异步解码淡入，杜绝加载阻塞黑屏
    if (bgSrc !== lastBgSrc) {
      lastBgSrc = bgSrc;
      var loadBg = function () {
        var bgImg = new Image();
        bgImg.onload = function () {
          if (lastBgSrc !== bgSrc) return;
          els.bgImage.style.backgroundImage = "url('" + bgSrc + "')";
          els.bgImage.classList.add("is-loaded");
        };
        bgImg.onerror = function () {
          if (lastBgSrc !== bgSrc) return;
          var fallbackBg = previewSrc || "assets/images/covers/sandbox.jpg";
          els.bgImage.style.backgroundImage = "url('" + fallbackBg + "')";
          els.bgImage.classList.add("is-loaded");
        };
        bgImg.src = bgSrc;
      };
      if (window.requestAnimationFrame) {
        window.requestAnimationFrame(loadBg);
      } else {
        setTimeout(loadBg, 16);
      }
    }
  }

  function startTipRotation(modeObj) {
    if (state.tipTimer) {
      clearInterval(state.tipTimer);
      state.tipTimer = null;
    }

    var entries = [];
    if (Array.isArray(modeObj.tips)) {
      for (var i = 0; i < modeObj.tips.length; i++) {
        entries.push({ label: "提示", text: modeObj.tips[i] });
      }
    }
    var globals = cfg.globalTips || [];
    for (var g = 0; g < globals.length; g++) {
      entries.push({ label: "提示", text: globals[g] });
    }
    if (!entries.length) {
      entries.push({ label: "提示", text: "在聊天框输入 !rtv 可发起全服投票，随时切换其他玩法模式。" });
    }

    state.tipEntries = entries;
    state.tipIndex = 0;
    els.tipLabel.textContent = entries[0].label;
    els.tipText.textContent = entries[0].text;

    if (entries.length > 1) {
      var interval = cfg.tipRotateIntervalMs || 6500;
      state.tipTimer = setInterval(function () {
        state.tipIndex = (state.tipIndex + 1) % state.tipEntries.length;
        els.tipText.classList.add("is-fading");
        setTimeout(function () {
          els.tipLabel.textContent = state.tipEntries[state.tipIndex].label;
          els.tipText.textContent = state.tipEntries[state.tipIndex].text;
          els.tipText.classList.remove("is-fading");
        }, 240);
      }, interval);
    }
  }

  function applyScene(options) {
    var servername = options.servername || store.serverHostname || "";
    var gamemode = options.gamemode || "";
    var mapname = options.mapname || "";

    var resolvedId = resolveModeId(gamemode, mapname);
    var modeObj = resolvedId ? store.modesById[resolvedId] : makeFallbackMode(gamemode, mapname);

    state.currentModeId = modeObj.id;
    state.currentMap = mapname || modeObj.entryMap || (modeObj.availableMaps && modeObj.availableMaps[0]) || "";

    if (document.documentElement && document.documentElement.style && document.documentElement.style.setProperty) {
      try {
        document.documentElement.style.setProperty("--mode-accent", modeObj.accent || "#a78bfa");
      } catch (e) {}
    }

    // 精简眉标：服务器名 · 模式分类
    var brand = (cfg.preferCustomEyebrow || !servername) ? (store.brandEyebrow || "MULTIMODE GMOD") : servername;
    els.eyebrow.textContent = modeObj.category ? (brand + "  ·  " + modeObj.category) : brand;

    els.modeTitle.textContent = modeObj.name;
    els.mapSubtitle.textContent = formatMapSubtitle(state.currentMap, modeObj);
    els.modeDescription.textContent = modeObj.summary || modeObj.description || modeObj.overview || "";

    renderPixelBadge(modeObj.badge);
    renderCommands(modeObj);
    if (!options.skipImages) {
      setPreviewAndBackground(modeObj, state.currentMap);
    }
    startTipRotation(modeObj);
  }

  // ===== 进度条与四阶段控制 =====
  function setStage(stageIndex) {
    var clamped = Math.max(0, Math.min(3, stageIndex));
    if (clamped < state.currentStage) clamped = state.currentStage;
    state.currentStage = clamped;

    for (var i = 0; i < els.stageItems.length; i++) {
      var el = els.stageItems[i];
      el.classList.remove("is-done", "is-active", "is-pending");
      if (i < clamped) el.classList.add("is-done");
      else if (i === clamped) el.classList.add("is-active");
      else el.classList.add("is-pending");
    }
  }

  function setProgress(percent) {
    var p = Math.max(4, Math.min(100, Number(percent) || 0));
    if (p > state.progress) state.progress = p;
    els.progressFill.style.width = state.progress.toFixed(1) + "%";
    var rounded = Math.round(state.progress);
    if (els.progressPercent) els.progressPercent.textContent = rounded + "%";
    if (els.progressTrack) els.progressTrack.setAttribute("aria-valuenow", String(rounded));
  }

  function setStatusText(text) {
    if (text) els.statusDetail.textContent = text;
  }

  function translateEngineStatus(raw) {
    var s = String(raw || "").trim();
    if (!s) return { text: "正在连接服务器...", stage: 0, minProgress: 8 };
    var lower = s.toLowerCase();

    if (lower.indexOf("retrieving server info") !== -1) return { text: "正在获取服务器信息...", stage: 0, minProgress: 10 };
    if (lower.indexOf("receiving server info") !== -1) return { text: "正在接收服务器信息...", stage: 0, minProgress: 14 };
    if (lower.indexOf("parsing game info") !== -1) return { text: "正在解析游戏配置...", stage: 0, minProgress: 18 };
    if (lower.indexOf("getting addon info") !== -1) return { text: "正在获取创意工坊插件列表...", stage: 1, minProgress: 24 };
    if (lower.indexOf("mounting addons") !== -1 || lower.indexOf("mounting workshop") !== -1) {
      return { text: "正在挂载创意工坊插件...", stage: 1, minProgress: 48 };
    }
    if (lower.indexOf("workshop complete") !== -1) return { text: "创意工坊资源已准备就绪", stage: 1, minProgress: 60 };

    var matchDownloaded = s.match(/downloaded!?\s*['"](.+)['"]/i);
    if (matchDownloaded) return { text: "已完成下载「" + matchDownloaded[1] + "」", stage: 1, minProgress: 42 };
    var matchDownloading = s.match(/downloading\s+['"]?(.+?)['"]?$/i);
    if (matchDownloading) return { text: "正在下载「" + matchDownloading[1] + "」", stage: 1, minProgress: 30 };
    var matchExtracting = s.match(/extracting\s+['"]?(.+?)['"]?$/i);
    if (matchExtracting) return { text: "正在解压「" + matchExtracting[1] + "」", stage: 1, minProgress: 45 };
    var matchChecking = s.match(/checking\s+['"]?(.+?)['"]?$/i);
    if (matchChecking) return { text: "正在校验「" + matchChecking[1] + "」", stage: 1, minProgress: 26 };

    if (lower.indexOf("loading resources") !== -1) return { text: "正在加载地图与材质资源...", stage: 2, minProgress: 68 };
    if (lower.indexOf("initializing world") !== -1 || lower.indexOf("loading map") !== -1) {
      return { text: "正在初始化地图场景...", stage: 2, minProgress: 74 };
    }
    if (lower.indexOf("starting lua") !== -1) return { text: "正在启动客户端 Lua 脚本...", stage: 2, minProgress: 82 };
    if (lower.indexOf("lua started") !== -1) return { text: "Lua 脚本加载完成，准备进入...", stage: 3, minProgress: 90 };
    if (lower.indexOf("sending client info") !== -1) return { text: "正在同步玩家客户端信息...", stage: 3, minProgress: 92 };
    if (lower.indexOf("client info sent") !== -1) return { text: "即将进入游戏，祝你玩得开心！", stage: 3, minProgress: 100 };

    return { text: s, stage: state.currentStage, minProgress: state.progress };
  }

  function updateDownloadProgress(extraLabel) {
    if (state.filesTotal > 0) {
      var done = Math.max(0, state.filesTotal - state.filesNeeded);
      state.filesCompleted = done;
      var ratio = Math.min(1, done / state.filesTotal);
      setStage(1);
      setProgress(22 + ratio * 42);
      var prefix = done + "/" + state.filesTotal;
      setStatusText(extraLabel ? prefix + " - " + extraLabel : prefix + " - 正在下载服务器资源...");
    } else if (extraLabel) {
      setStatusText(extraLabel);
    }
  }

  function stopDemo() {
    for (var i = 0; i < state.demoTimers.length; i++) clearTimeout(state.demoTimers[i]);
    state.demoTimers = [];
  }

  // ===== GMod 官方回调接口 =====
  window.GameDetails = function (servername, serverurl, mapname, maxplayers, steamid, gamemode, volume, language) {
    state.gmodConnected = true;
    state.gmodOverride = {
      servername: servername,
      gamemode: gamemode || state.urlInitMode,
      mapname: mapname
    };
    stopDemo();
    applyScene(state.gmodOverride);
    setStage(0);
    setProgress(12);
    setStatusText("已连接到服务器，正在读取资源列表...");
  };

  window.SetFilesTotal = function (total) {
    state.gmodConnected = true;
    stopDemo();
    state.filesTotal = Math.max(0, parseInt(total, 10) || 0);
    if (state.filesTotal > 0) updateDownloadProgress();
  };

  window.SetFilesNeeded = function (needed) {
    state.gmodConnected = true;
    stopDemo();
    state.filesNeeded = Math.max(0, parseInt(needed, 10) || 0);
    if (state.filesTotal > 0) updateDownloadProgress();
  };

  window.DownloadingFile = function (fileName) {
    state.gmodConnected = true;
    stopDemo();
    updateDownloadProgress("正在下载 '" + String(fileName || "").trim() + "'");
  };

  window.SetStatusChanged = function (status) {
    state.gmodConnected = true;
    stopDemo();
    var info = translateEngineStatus(status);
    setStage(info.stage);
    setProgress(info.minProgress);
    if (state.filesTotal > 0 && info.stage === 1 && state.filesCompleted < state.filesTotal) {
      setStatusText(state.filesCompleted + "/" + state.filesTotal + " - " + info.text);
    } else {
      setStatusText(info.text);
    }
  };

  function fetchLiveModes(onDone) {
    if (cfg.enableLiveApi === false || window.location.protocol === "file:") {
      onDone();
      return;
    }
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "api/modes?_t=" + Date.now(), true);
    xhr.timeout = 2500;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          hydrateFromServerPayload(JSON.parse(xhr.responseText));
        } catch (e) {}
      }
      onDone();
    };
    xhr.ontimeout = onDone;
    xhr.onerror = onDone;
    xhr.send();
  }

  function runBrowserPreviewSimulation() {
    var steps = [
      { delay: 200, stage: 0, progress: 12, text: "正在获取服务器信息..." },
      { delay: 900, stage: 1, progress: 26, text: "2/8 - 正在下载 'MultiMode Hub 核心界面资源'" },
      { delay: 1900, stage: 1, progress: 44, text: "5/8 - 正在下载 '当前模式地图材质与音效包'" },
      { delay: 3000, stage: 1, progress: 60, text: "8/8 - 创意工坊资源已准备就绪" },
      { delay: 4200, stage: 2, progress: 76, text: "正在加载地图与场景光照..." },
      { delay: 5400, stage: 2, progress: 86, text: "正在启动客户端 Lua 脚本..." },
      { delay: 6500, stage: 3, progress: 96, text: "正在同步玩家客户端信息..." }
    ];
    for (var i = 0; i < steps.length; i++) {
      (function (step) {
        var id = setTimeout(function () {
          if (state.gmodConnected) return;
          setStage(step.stage);
          setProgress(step.progress);
          setStatusText(step.text);
        }, step.delay);
        state.demoTimers.push(id);
      })(steps[i]);
    }
  }

  function init() {
    seedFromStaticConfig();

    var params = parseQueryParams();
    var initMode = params.mode || params.gamemode || "";
    var initMap = params.map || params.mapname || "";
    var initServer = params.servername || params.server || "";
    state.urlInitMode = initMode;

    var hasExplicitTarget = Boolean(initMode || initMap);
    applyScene({
      servername: initServer,
      gamemode: initMode || store.activeMode,
      mapname: initMap,
      skipImages: !hasExplicitTarget && window.location.protocol !== "file:"
    });

    fetchLiveModes(function () {
      if (state.gmodOverride) {
        applyScene(state.gmodOverride);
      } else {
        applyScene({
          servername: initServer || store.serverHostname,
          gamemode: initMode || (!initMap ? store.activeMode : ""),
          mapname: initMap
        });
      }
    });

    if (params.stage !== undefined || params.progress !== undefined) {
      if (params.stage !== undefined) setStage(parseInt(params.stage, 10) || 0);
      if (params.progress !== undefined) setProgress(parseFloat(params.progress) || 0);
      if (params.status) setStatusText(params.status);
      return;
    }

    if (!isGModEnv) {
      var startTimer = setTimeout(function () {
        if (!state.gmodConnected) runBrowserPreviewSimulation();
      }, 600);
      state.demoTimers.push(startTimer);

      // 浏览器端仍可用左右方向键切换预览不同模式，页面保持纯净无额外顶栏
      window.addEventListener("keydown", function (e) {
        if (state.gmodConnected || !store.modesList.length) return;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          var idx = -1;
          for (var i = 0; i < store.modesList.length; i++) {
            if (store.modesList[i].id === state.currentModeId) {
              idx = i;
              break;
            }
          }
          if (idx === -1) idx = 0;
          idx = e.key === "ArrowRight"
            ? (idx + 1) % store.modesList.length
            : (idx - 1 + store.modesList.length) % store.modesList.length;
          var nextMode = store.modesList[idx];
          applyScene({
            servername: initServer || store.serverHostname,
            gamemode: nextMode.id,
            mapname: nextMode.entryMap || (nextMode.availableMaps && nextMode.availableMaps[0]) || ""
          });
        }
      });
    }
  }

  init();
})();
