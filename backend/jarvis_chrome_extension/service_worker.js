const FIRST_PORT = 47865;
const LAST_PORT = 47884;
const JARVIS_TAB_KEY = "jarvisTabId";
const JARVIS_WINDOW_KEY = "jarvisWindowId";
let bridgePort = null;
let polling = false;

chrome.alarms.create("jarvis-bridge-poll", { periodInMinutes: 0.5 });

chrome.runtime.onInstalled.addListener(() => {
  void injectAutoSkipIntoOpenYouTubeTabs();
  void pollBridge();
});

chrome.runtime.onStartup.addListener(() => {
  void injectAutoSkipIntoOpenYouTubeTabs();
  void pollBridge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "jarvis-bridge-poll") {
    void pollBridge();
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (
    message &&
    message.type === "JARVIS_SKIP_CLICK" &&
    typeof message.x === "number" &&
    typeof message.y === "number"
  ) {
    void sendSkipClickToBridge(message.x, message.y);
  }
});

async function sendSkipClickToBridge(x, y) {
  if (bridgePort === null) {
    bridgePort = await findBridgePort();
  }
  if (bridgePort === null) return;
  try {
    await fetch(`http://127.0.0.1:${bridgePort}/click-skip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ x, y }),
    });
  } catch {
    // ignore
  }
}

async function injectAutoSkipIntoOpenYouTubeTabs() {
  if (!chrome.scripting) return;
  try {
    const tabs = await chrome.tabs.query({ url: ["*://*.youtube.com/*"] });
    for (const tab of tabs) {
      if (tab.id) {
        await chrome.scripting
          .executeScript({
            target: { tabId: tab.id },
            files: ["youtube_autoskip.js"],
          })
          .catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

async function findBridgePort() {
  for (let port = FIRST_PORT; port <= LAST_PORT; port += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        continue;
      }
      const health = await response.json();
      if (health.service === "jarvis-browser-bridge" && health.version === 1) {
        return port;
      }
    } catch {
      // Keep searching the local port range while the Jarvis bridge starts.
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

async function pollBridge() {
  if (polling) {
    return;
  }
  polling = true;
  try {
    while (true) {
      if (bridgePort === null) {
        bridgePort = await findBridgePort();
        if (bridgePort === null) {
          await pause(1000);
          continue;
        }
      }

      let response;
      try {
        let query = "";
        try {
          const allTabs = await chrome.tabs.query({});
          const activeTab =
            allTabs.find((t) => t.active) || allTabs[0] || null;

          const gmailTab =
            allTabs.find(
              (t) =>
                t.url &&
                t.url.includes("mail.google.com") &&
                t.active
            ) ||
            allTabs.find(
              (t) => t.url && t.url.includes("mail.google.com")
            ) ||
            null;

          const params = new URLSearchParams();
          params.set("v", "3");
          if (activeTab && activeTab.url) {
            params.set("active_url", activeTab.url);
            params.set("active_title", activeTab.title || "");
          }
          if (gmailTab && gmailTab.url) {
            params.set("gmail_url", gmailTab.url);
            params.set("gmail_title", gmailTab.title || "");
          }
          const qs = params.toString();
          if (qs) {
            query = `?${qs}`;
          }
        } catch {
          // ignore tab query errors
        }
        response = await fetch(`http://127.0.0.1:${bridgePort}/next${query}`, {
          cache: "no-store",
        });
      } catch {
        bridgePort = null;
        await pause(600);
        continue;
      }
      if (!response.ok) {
        bridgePort = null;
        await pause(600);
        continue;
      }

      const command = await response.json();
      if (!command.request_id || (!command.url && !command.action)) {
        continue;
      }
      await handleCommand(command);
    }
  } catch (error) {
    console.error("Falha na conexão local com a Jarvis:", error);
  } finally {
    polling = false;
  }
}

async function handleCommand(command) {
  let result;
  try {
    if (command.action === "close_tab") {
      const count = await closeJarvisTab(command.target);
      result = { request_id: command.request_id, ok: true, closed_count: count };
    } else if (command.action === "minimize_tab") {
      const mode = await minimizeJarvisTab(command.target);
      result = { request_id: command.request_id, ok: Boolean(mode), mode };
    } else if (command.action === "focus_tab") {
      const mode = await focusOrMaximizeJarvisTab(command.target);
      result = { request_id: command.request_id, ok: Boolean(mode), mode };
    } else if (command.action === "move_tab_to_monitor") {
      const moveRes = await moveJarvisTabToMonitor(
        command.target,
        command.left,
        command.top,
        command.width,
        command.height
      );
      result = {
        request_id: command.request_id,
        ok: Boolean(moveRes && moveRes.mode),
        mode: moveRes ? moveRes.mode : "",
        title: moveRes ? moveRes.title : "",
      };
    } else if (command.action === "zoom_tab") {
      const zoomRes = await zoomJarvisTab(
        command.target,
        command.zoom_action,
        command.zoom_value,
        command.steps
      );
      result = {
        request_id: command.request_id,
        ok: Boolean(zoomRes),
        error: zoomRes ? "" : "sem_aba",
        zoom: zoomRes ? zoomRes.zoom : 0,
        title: zoomRes ? zoomRes.title : "",
      };
    } else if (command.action === "tab_control") {
      const mode = await tabControl(command.target, command.zoom_action);
      result = { request_id: command.request_id, ok: Boolean(mode), mode };
    } else if (command.url) {
      await openInJarvisTab(command.url, Boolean(command.nova_aba));
      result = { request_id: command.request_id, ok: true };
    } else {
      result = { request_id: command.request_id, ok: false, error: "ação desconhecida" };
    }
  } catch (error) {
    result = {
      request_id: command.request_id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  await fetch(`http://127.0.0.1:${bridgePort}/result`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(result),
  });
}

async function closeJarvisTab(target) {
  const allTabs = await chrome.tabs.query({});
  const rawTarget = String(target || "atual").trim().toLowerCase();

  // NUNCA FECHA O JARVIS LOCALHOST (PROTEÇÃO TOTAL)
  const isProtected = (tab) => {
    const url = (tab.url || "").toLowerCase();
    return url.includes("localhost:3000") || url.includes("127.0.0.1:3000");
  };

  // Se o alvo for "atual", "ativa", etc.
  if (["atual", "ativa", "ativo", "este", "esta", "esse", "essa", "selecionada", ""].includes(rawTarget)) {
    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tabToClose = activeTabs.find((t) => !isProtected(t)) || allTabs.find((t) => t.active && !isProtected(t));
    if (tabToClose && tabToClose.id) {
      await chrome.tabs.remove(tabToClose.id);
      return 1;
    }
    return 0;
  }

  // Mapeia termos comuns
  let searchTerms = [rawTarget];
  if (rawTarget.includes("drive")) {
    searchTerms.push("drive.google.com", "google drive", "meu drive");
  }
  if (rawTarget.includes("gmail") || rawTarget.includes("email") || rawTarget.includes("e-mail")) {
    searchTerms.push("mail.google.com", "gmail");
  }
  if (rawTarget.includes("youtube")) {
    searchTerms.push("youtube.com", "youtube");
  }
  if (rawTarget.includes("whatsapp")) {
    searchTerms.push("web.whatsapp.com", "whatsapp");
  }

  const matchingTabs = allTabs.filter((tab) => {
    if (isProtected(tab)) return false;
    const url = (tab.url || "").toLowerCase();
    const title = (tab.title || "").toLowerCase();
    return searchTerms.some((term) => url.includes(term) || title.includes(term));
  });

  if (matchingTabs.length === 0) {
    return 0;
  }

  for (const tab of matchingTabs) {
    if (tab.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch {
        // ignore
      }
    }
  }
  return matchingTabs.length;
}

async function minimizeJarvisTab(target) {
  const allTabs = await chrome.tabs.query({});
  const rawTarget = String(target || "atual").trim().toLowerCase();

  const isJarvisTab = (tab) => {
    const url = (tab.url || "").toLowerCase();
    const title = (tab.title || "").toLowerCase();
    return (
      url.includes("localhost:3000") ||
      url.includes("127.0.0.1:3000") ||
      title.includes("jarvis - assistente")
    );
  };

  const jarvisTab = allTabs.find((t) => isJarvisTab(t));

  // Se pediu para minimizar a janela inteira do navegador
  if (["navegador", "chrome", "google chrome", "janela"].includes(rawTarget)) {
    const win = await chrome.windows.getLastFocused();
    if (win && win.id) {
      await chrome.windows.update(win.id, { state: "minimized" });
      return "window_minimized";
    }
  }

  let searchTerms = [rawTarget];
  if (rawTarget.includes("drive")) {
    searchTerms.push("drive.google.com", "google drive", "meu drive");
  }
  if (rawTarget.includes("gmail") || rawTarget.includes("email") || rawTarget.includes("e-mail")) {
    searchTerms.push("mail.google.com", "gmail");
  }
  if (rawTarget.includes("youtube")) {
    searchTerms.push("youtube.com", "youtube");
  }
  if (rawTarget.includes("whatsapp")) {
    searchTerms.push("web.whatsapp.com", "whatsapp");
  }

  let targetTab = null;
  if (["atual", "ativa", "ativo", "este", "esta", "esse", "essa", "aba", "guia", "site", ""].includes(rawTarget)) {
    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    targetTab = activeTabs[0] || allTabs.find((t) => t.active);
  } else {
    targetTab = allTabs.find((tab) => {
      if (isJarvisTab(tab)) return false;
      const url = (tab.url || "").toLowerCase();
      const title = (tab.title || "").toLowerCase();
      return searchTerms.some((term) => url.includes(term) || title.includes(term));
    });
  }

  if (!targetTab) {
    return "";
  }

  // Se a aba alvo está na MESMA janela de outras abas, destaca apenas essa aba para uma janela própria e minimiza SÓ ela (preservando todas as outras abas abertas na tela!)
  const tabsInSameWindow = allTabs.filter((t) => t.windowId === targetTab.windowId);
  if (tabsInSameWindow.length > 1 && targetTab.id) {
    const newWin = await chrome.windows.create({ tabId: targetTab.id, focused: false });
    if (newWin && newWin.id) {
      await chrome.windows.update(newWin.id, { state: "minimized" });
      return "detached_and_minimized";
    }
  }

  // Se a aba já está sozinha em uma janela separada (e não é a janela do Jarvis), minimiza aquela janela!
  if (targetTab.windowId && (!jarvisTab || targetTab.windowId !== jarvisTab.windowId)) {
    await chrome.windows.update(targetTab.windowId, { state: "minimized" });
    return "window_minimized";
  }

  return "";
}

async function focusOrMaximizeJarvisTab(target) {
  const allTabs = await chrome.tabs.query({});
  const rawTarget = String(target || "atual").trim().toLowerCase();

  if (["navegador", "chrome", "google chrome", "janela", "atual", "ativa", ""].includes(rawTarget)) {
    const wins = await chrome.windows.getAll({ populate: false });
    const targetWin = wins.find((w) => w.state === "minimized") || wins[0];
    if (targetWin && targetWin.id) {
      await chrome.windows.update(targetWin.id, { state: "maximized", focused: true });
      return "window_maximized";
    }
  }

  let searchTerms = [rawTarget];
  if (rawTarget.includes("drive")) {
    searchTerms.push("drive.google.com", "google drive", "meu drive");
  }
  if (rawTarget.includes("gmail") || rawTarget.includes("email") || rawTarget.includes("e-mail")) {
    searchTerms.push("mail.google.com", "gmail");
  }
  if (rawTarget.includes("youtube")) {
    searchTerms.push("youtube.com", "youtube");
  }
  if (rawTarget.includes("whatsapp")) {
    searchTerms.push("web.whatsapp.com", "whatsapp");
  }
  if (rawTarget.includes("jarvis")) {
    searchTerms.push("localhost:3000", "127.0.0.1:3000", "jarvis - assistente");
  }

  const targetTab = allTabs.find((tab) => {
    const url = (tab.url || "").toLowerCase();
    const title = (tab.title || "").toLowerCase();
    return searchTerms.some((term) => url.includes(term) || title.includes(term));
  });

  if (!targetTab || !targetTab.id) {
    return "";
  }

  if (targetTab.windowId) {
    await chrome.windows.update(targetTab.windowId, { state: "maximized", focused: true });
  }
  await chrome.tabs.update(targetTab.id, { active: true });
  return "tab_focused_and_maximized";
}

async function moveJarvisTabToMonitor(target, left, top, width, height) {
  const allTabs = await chrome.tabs.query({});
  const rawTarget = String(target || "atual").trim().toLowerCase();

  const isJarvisTab = (tab) => {
    const url = (tab.url || "").toLowerCase();
    const title = (tab.title || "").toLowerCase();
    return (
      url.includes("localhost:3000") ||
      url.includes("127.0.0.1:3000") ||
      title.includes("jarvis - assistente")
    );
  };

  let searchTerms = [rawTarget];
  try {
    if (rawTarget.startsWith("http://") || rawTarget.startsWith("https://")) {
      const host = new URL(rawTarget).hostname.replace(/^www\./, "");
      if (host) searchTerms.push(host);
    }
  } catch {
    // ignore URL parse error
  }
  if (rawTarget.includes("drive")) {
    searchTerms.push("drive.google.com", "google drive", "meu drive");
  }
  if (rawTarget.includes("gmail") || rawTarget.includes("email") || rawTarget.includes("e-mail")) {
    searchTerms.push("mail.google.com", "gmail");
  }
  if (rawTarget.includes("youtube")) {
    searchTerms.push("youtube.com", "youtube");
  }
  if (rawTarget.includes("whatsapp")) {
    searchTerms.push("web.whatsapp.com", "whatsapp");
  }
  if (rawTarget.includes("fast")) {
    searchTerms.push("fast.com", "fast");
  }
  if (rawTarget.includes("jarvis")) {
    searchTerms.push("localhost:3000", "127.0.0.1:3000", "jarvis - assistente");
  }

  let targetTab = null;
  if ([
    "atual", "ativa", "ativo", "este", "esta", "esse", "essa",
    "aba", "aba atual", "essa aba", "esta aba", "a aba",
    "guia", "site", "janela", "essa janela", "esta janela",
    "navegador", "chrome", ""
  ].includes(rawTarget)) {
    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const candidate = activeTabs[0] || allTabs.find((t) => t.active);
    const stored = await chrome.storage.local.get([JARVIS_TAB_KEY]);
    const lastJarvisTabId = stored[JARVIS_TAB_KEY];
    if (candidate && !isJarvisTab(candidate) && candidate.id === lastJarvisTabId) {
      targetTab = candidate;
    } else if (lastJarvisTabId) {
      targetTab =
        allTabs.find((t) => t.id === lastJarvisTabId && !isJarvisTab(t)) ||
        (candidate && !isJarvisTab(candidate) ? candidate : null) ||
        allTabs.filter((t) => !isJarvisTab(t)).pop() ||
        candidate;
    } else if (candidate && !isJarvisTab(candidate)) {
      targetTab = candidate;
    } else {
      targetTab = allTabs.filter((t) => !isJarvisTab(t)).pop() || candidate;
    }
  } else {
    targetTab = allTabs.find((tab) => {
      if (!rawTarget.includes("jarvis") && isJarvisTab(tab)) return false;
      const url = (tab.url || "").toLowerCase();
      const title = (tab.title || "").toLowerCase();
      return searchTerms.some((term) => url.includes(term) || title.includes(term));
    });
  }

  if (!targetTab || !targetTab.id) {
    return null;
  }

  const safeLeft = Math.round(Number(left) || 0);
  const safeTop = Math.round(Number(top) || 0);
  const safeWidth = Math.max(800, Math.round((Number(width) || 1920) * 0.8));
  const safeHeight = Math.max(600, Math.round((Number(height) || 1080) * 0.8));

  const tabsInSameWindow = allTabs.filter((t) => t.windowId === targetTab.windowId);
  let targetWinId = targetTab.windowId;

  if (tabsInSameWindow.length > 1) {
    const newWin = await chrome.windows.create({
      tabId: targetTab.id,
      focused: true,
    });
    if (newWin && newWin.id) {
      targetWinId = newWin.id;
    }
  }

  if (targetWinId) {
    await chrome.storage.local.set({
      [JARVIS_TAB_KEY]: targetTab.id,
      [JARVIS_WINDOW_KEY]: targetWinId,
    });
    try {
      await chrome.windows.update(targetWinId, {
        state: "normal",
        left: safeLeft + 40,
        top: safeTop + 40,
        width: safeWidth,
        height: safeHeight,
        focused: true,
      });
    } catch {
      // ignore if coordinate clamping occurs on negative top, Python Win32 will reinforce
    }
    try {
      await chrome.windows.update(targetWinId, {
        state: "maximized",
        focused: true,
      });
    } catch {
      // ignore
    }
  }
  await chrome.tabs.update(targetTab.id, { active: true });
  let freshTitle = targetTab.title || targetTab.url || rawTarget;
  try {
    const freshTab = await chrome.tabs.get(targetTab.id);
    if (freshTab && freshTab.title) freshTitle = freshTab.title;
  } catch {
    // ignore
  }

  return {
    mode: tabsInSameWindow.length > 1 ? "detached_and_moved" : "window_moved",
    title: freshTitle,
  };
}

const ZOOM_LEVELS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5,
];

function isJarvisUiTab(tab) {
  const url = (tab.url || "").toLowerCase();
  const title = (tab.title || "").toLowerCase();
  return (
    url.includes("localhost:3000") ||
    url.includes("127.0.0.1:3000") ||
    title.includes("jarvis - assistente")
  );
}

// Escolhe a aba alvo: nunca a interface do Jarvis (a menos que pedida explicitamente).
async function resolveTargetTab(target) {
  const allTabs = await chrome.tabs.query({});
  const rawTarget = String(target || "atual").trim().toLowerCase();
  const generic = [
    "atual", "ativa", "ativo", "este", "esta", "esse", "essa", "aba",
    "aba atual", "essa aba", "esta aba", "guia", "site", "pagina", "página",
    "janela", "navegador", "chrome", "tela", "",
  ];
  if (generic.includes(rawTarget)) {
    const stored = await chrome.storage.local.get([JARVIS_TAB_KEY]);
    const lastId = stored[JARVIS_TAB_KEY];
    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const candidate = activeTabs[0] || null;
    if (candidate && !isJarvisUiTab(candidate)) return candidate;
    return (
      allTabs.find((t) => t.id === lastId && !isJarvisUiTab(t)) ||
      allTabs.filter((t) => t.active && !isJarvisUiTab(t)).pop() ||
      allTabs.filter((t) => !isJarvisUiTab(t)).pop() ||
      null
    );
  }
  const terms = [rawTarget];
  if (rawTarget.includes("youtube")) terms.push("youtube.com");
  if (rawTarget.includes("gmail") || rawTarget.includes("email")) terms.push("mail.google.com");
  if (rawTarget.includes("drive")) terms.push("drive.google.com");
  if (rawTarget.includes("whatsapp")) terms.push("web.whatsapp.com");
  if (rawTarget.includes("jarvis")) terms.push("localhost:3000", "127.0.0.1:3000");
  return (
    allTabs.find((tab) => {
      if (!rawTarget.includes("jarvis") && isJarvisUiTab(tab)) return false;
      const url = (tab.url || "").toLowerCase();
      const title = (tab.title || "").toLowerCase();
      return terms.some((t) => url.includes(t) || title.includes(t));
    }) || null
  );
}

async function zoomJarvisTab(target, zoomAction, zoomValue, steps) {
  const tab = await resolveTargetTab(target);
  if (!tab || !tab.id) return null;

  const current = await chrome.tabs.getZoom(tab.id);
  const count = Math.max(1, Math.min(10, Math.round(Number(steps) || 1)));
  let next = current;

  if (zoomAction === "reset") {
    next = 1;
  } else if (zoomAction === "set") {
    next = Math.min(5, Math.max(0.25, Number(zoomValue) || 1));
  } else if (zoomAction === "in" || zoomAction === "out") {
    let idx = 0;
    let best = Infinity;
    ZOOM_LEVELS.forEach((lvl, i) => {
      const d = Math.abs(lvl - current);
      if (d < best) {
        best = d;
        idx = i;
      }
    });
    idx += zoomAction === "in" ? count : -count;
    idx = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, idx));
    next = ZOOM_LEVELS[idx];
  } else {
    return null;
  }

  await chrome.tabs.setZoom(tab.id, next);
  return { zoom: next, title: tab.title || tab.url || "" };
}

// Controles gerais da aba: voltar, avançar, recarregar, próxima/anterior, tela cheia, topo, fim.
async function tabControl(target, action) {
  const tab = await resolveTargetTab(target);
  if (!tab || !tab.id) return "";
  switch (action) {
    case "voltar":
      await chrome.tabs.goBack(tab.id);
      return "back";
    case "avancar":
      await chrome.tabs.goForward(tab.id);
      return "forward";
    case "recarregar":
      await chrome.tabs.reload(tab.id);
      return "reload";
    case "proxima_aba":
    case "aba_anterior": {
      const tabs = (await chrome.tabs.query({ windowId: tab.windowId })).filter(
        (t) => !isJarvisUiTab(t)
      );
      if (tabs.length === 0) return "";
      const idx = Math.max(0, tabs.findIndex((t) => t.id === tab.id));
      const delta = action === "proxima_aba" ? 1 : -1;
      const nextTab = tabs[(idx + delta + tabs.length) % tabs.length];
      await chrome.tabs.update(nextTab.id, { active: true });
      return "tab_switched";
    }
    case "tela_cheia": {
      const win = await chrome.windows.get(tab.windowId);
      const entering = win.state !== "fullscreen";
      await chrome.windows.update(tab.windowId, {
        state: entering ? "fullscreen" : "maximized",
        focused: true,
      });
      return entering ? "fullscreen_on" : "fullscreen_off";
    }
    case "topo":
    case "fim":
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (toTop) => {
          const y = toTop ? 0 : Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
          window.scrollTo({ top: y, behavior: "smooth" });
        },
        args: [action === "topo"],
      });
      return action === "topo" ? "scrolled_top" : "scrolled_bottom";
    default:
      return "";
  }
}

function isBlankOrNewTabUrl(u) {
  const s = (u || "").trim().toLowerCase();
  return (
    s === "" ||
    s === "about:blank" ||
    s === "chrome://newtab/" ||
    s === "chrome://newtab" ||
    s === "chrome://new-tab-page/" ||
    s === "chrome://new-tab-page"
  );
}

function isGoogleRootUrl(u) {
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname || "/";
    return host === "google.com" && (path === "/" || path === "") && !parsed.search;
  } catch {
    return false;
  }
}

async function openInJarvisTab(url, novaAba = false) {
  // Se o destino for a página inicial do Google (ex.: "abre o meu navegador"),
  // reutiliza aba vazia ou aba do Google já aberta para nunca empilhar várias abas Google.
  if (isGoogleRootUrl(url)) {
    try {
      const winTabs = await chrome.tabs.query({ lastFocusedWindow: true });
      const activeTab = winTabs.find((t) => t.active);
      if (activeTab && isBlankOrNewTabUrl(activeTab.url)) {
        await chrome.tabs.update(activeTab.id, { url, active: true });
        if (activeTab.windowId) {
          await chrome.windows.update(activeTab.windowId, { focused: true });
        }
        return;
      }
      const existingGoogle = winTabs.find((t) => isGoogleRootUrl(t.url));
      if (existingGoogle && existingGoogle.id) {
        await chrome.tabs.update(existingGoogle.id, { active: true });
        if (existingGoogle.windowId) {
          await chrome.windows.update(existingGoogle.windowId, { focused: true });
        }
        return;
      }
    } catch {
      // fallback
    }
  }

  // Se novaAba for true, reaproveita a aba ativa caso ela esteja em branco (Nova guia / about:blank);
  // caso contrário abre apenas UMA nova aba para o site solicitado.
  if (novaAba) {
    try {
      const activeTabs = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      const activeTab = activeTabs[0];
      if (activeTab && activeTab.id && isBlankOrNewTabUrl(activeTab.url)) {
        await chrome.tabs.update(activeTab.id, { url, active: true });
        await chrome.storage.local.set({
          [JARVIS_TAB_KEY]: activeTab.id,
          [JARVIS_WINDOW_KEY]: activeTab.windowId,
        });
        if (activeTab.windowId) {
          await chrome.windows.update(activeTab.windowId, { focused: true });
        }
        return;
      }
      let windowId = activeTab ? activeTab.windowId : undefined;
      const options = { url, active: true };
      if (Number.isInteger(windowId)) {
        options.windowId = windowId;
      }
      if (activeTab && activeTab.windowId === windowId) {
        options.index = activeTab.index + 1;
      }
      const newTab = await chrome.tabs.create(options);
      if (newTab && newTab.id) {
        await chrome.storage.local.set({
          [JARVIS_TAB_KEY]: newTab.id,
          [JARVIS_WINDOW_KEY]: newTab.windowId,
        });
      }
      if (newTab && newTab.windowId) {
        await chrome.windows.update(newTab.windowId, { focused: true });
      }
      return;
    } catch {
      // fallback
    }
  }

  // Se for uma ação dentro do Google Mail, reutiliza SEMPRE a mesma aba do Gmail
  if (typeof url === "string" && url.includes("mail.google.com")) {
    try {
      const allTabs = await chrome.tabs.query({});
      const gmailTabs = allTabs.filter(
        (t) => t.url && t.url.includes("mail.google.com")
      );
      if (gmailTabs.length > 0) {
        const targetGmailTab =
          gmailTabs.find((t) => t.active) || gmailTabs[0];

        // Fecha abas extras duplicadas do Gmail para manter rigorosamente apenas UMA
        for (const extra of gmailTabs) {
          if (extra.id && extra.id !== targetGmailTab.id) {
            try {
              await chrome.tabs.remove(extra.id);
            } catch {
              // ignore
            }
          }
        }

        await chrome.storage.local.set({
          [JARVIS_TAB_KEY]: targetGmailTab.id,
          [JARVIS_WINDOW_KEY]: targetGmailTab.windowId,
        });

        if (targetGmailTab.url !== url) {
          await chrome.tabs.update(targetGmailTab.id, { url, active: true });
        } else {
          await chrome.tabs.update(targetGmailTab.id, { active: true });
        }
        await chrome.windows.update(targetGmailTab.windowId, { focused: true });
        return;
      }
    } catch {
      // fallback to standard behavior
    }
  }

  const activeTabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  const activeTab = activeTabs[0];
  let windowId = activeTab ? activeTab.windowId : undefined;

  if (!Number.isInteger(windowId)) {
    const stored = await chrome.storage.local.get([JARVIS_WINDOW_KEY]);
    if (Number.isInteger(stored[JARVIS_WINDOW_KEY])) {
      try {
        await chrome.windows.get(stored[JARVIS_WINDOW_KEY]);
        windowId = stored[JARVIS_WINDOW_KEY];
      } catch {
        windowId = undefined;
      }
    }
  }

  const options = { url, active: true };
  if (Number.isInteger(windowId)) {
    options.windowId = windowId;
  }
  if (activeTab && activeTab.windowId === windowId) {
    options.index = activeTab.index + 1;
  }

  const tab = await chrome.tabs.create(options);
  if (tab && Number.isInteger(tab.windowId)) {
    try {
      const win = await chrome.windows.get(tab.windowId);
      if (win && win.state === "minimized") {
        await chrome.windows.update(tab.windowId, { state: "maximized", focused: true });
      } else {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    } catch {
      // ignore
    }
  }
  await chrome.storage.local.set({
    [JARVIS_TAB_KEY]: tab.id,
    [JARVIS_WINDOW_KEY]: tab.windowId,
  });
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}