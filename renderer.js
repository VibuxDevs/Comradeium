(() => {
  const urlInput = document.getElementById("url-input");
  const urlForm = document.getElementById("url-form");
  const statusEl = document.getElementById("status");
  const progress = document.getElementById("progress");
  const tabStrip = document.getElementById("tab-strip");
  const webviewStack = document.getElementById("webview-stack");

  const PRESET_URLS = [
    "https://duckduckgo.com/?q={q}",
    "https://www.google.com/search?q={q}",
    "https://www.bing.com/search?q={q}",
  ];

  const backdrop = document.getElementById("settings-backdrop");
  const setHomepage = document.getElementById("set-homepage");
  const setSearchPreset = document.getElementById("set-search-preset");
  const setSearchCustom = document.getElementById("set-search-custom");
  const setSearchCustomLabel = document.getElementById("set-search-custom-label");
  const setZoom = document.getElementById("set-zoom");
  const setZoomValue = document.getElementById("set-zoom-value");

  const NEW_TAB_HOME = "comradeium://newtab/";

  let home = NEW_TAB_HOME;
  let searchUrl = "https://duckduckgo.com/?q={q}";
  let zoomFactor = 1;

  let tabSeq = 0;
  let activeId = null;
  /** @type {{ id: number, webview: HTMLElement, tabEl: HTMLElement, title: string, logicalOmniboxUrl: string | null }[]} */
  const tabs = [];

  function setStatus(text) {
    statusEl.textContent = text || "";
  }

  function newTabPageUrl() {
    const t = encodeURIComponent(searchUrl);
    return `comradeium://newtab/?t=${t}`;
  }

  function isNewTabUrl(url) {
    if (!url) return false;
    try {
      const u = new URL(url);
      return u.protocol === "comradeium:" && u.hostname === "newtab";
    } catch {
      return false;
    }
  }

  function titleFromUrl(url) {
    if (!url || url === "about:blank") return "New tab";
    if (
      typeof url === "string" &&
      (url.startsWith("data:text/html") || url.startsWith("blob:"))
    ) {
      return "New tab";
    }
    if (isNewTabUrl(url)) return "New tab";
    try {
      const u = new URL(url);
      return u.hostname.replace(/^www\./, "") || "Tab";
    } catch {
      return "Tab";
    }
  }

  function truncateTitle(s, max = 22) {
    if (!s) return "Tab";
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function tabById(id) {
    return tabs.find((t) => t.id === id);
  }

  function getActiveTab() {
    return activeId == null ? null : tabById(activeId);
  }

  function getActiveWebview() {
    const t = getActiveTab();
    return t ? t.webview : null;
  }

  function applyZoomToWebview(wv) {
    try {
      wv.setZoomFactor(zoomFactor);
    } catch {
      /* guest not ready */
    }
  }

  function applyZoomToAll() {
    for (const t of tabs) applyZoomToWebview(t.webview);
  }

  function syncOmniboxForActive() {
    const wv = getActiveWebview();
    const tab = getActiveTab();
    if (!wv) return;
    try {
      const current = wv.getURL() || "";
      if (current.startsWith("data:text/html") || current.startsWith("blob:")) {
        urlInput.value = tab && tab.logicalOmniboxUrl ? tab.logicalOmniboxUrl : NEW_TAB_HOME;
        return;
      }
      urlInput.value = current;
    } catch {
      /* not ready */
    }
  }

  async function resolveWebviewNavigationUrl(url) {
    const u = (url || "").trim();
    if (!u) return u;
    if (/^comradeium:\/\/newtab/i.test(u) || isNewTabUrl(u)) {
      try {
        const html = await window.comradeium.getNewTabHtml(searchUrl);
        /* Blob: URLs are created in the shell renderer; webview guests cannot load them (blank page). */
        return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
      } catch {
        return u;
      }
    }
    return u;
  }

  function setDocumentTitleFromActive() {
    const t = getActiveTab();
    if (!t) {
      document.title = "Comradeium";
      return;
    }
    document.title = `${t.title} — Comradeium`;
  }

  function normalizeUrl(raw) {
    const t = raw.trim();
    if (!t) return home;
    if (/^https?:\/\//i.test(t)) return t;
    if (t.startsWith("//")) return `https:${t}`;
    if (t.includes(".") && !t.includes(" ") && !t.startsWith("/")) {
      return `https://${t}`;
    }
    const q = encodeURIComponent(t);
    return searchUrl.replace("{q}", q);
  }

  /** Bare hostnames (e.g. google.com) are invalid for webview.loadURL — must include a scheme. */
  function coerceWebviewUrl(raw) {
    const fallback = NEW_TAB_HOME;
    const t = (raw || "").trim();
    if (!t) return home || fallback;
    if (isNewTabUrl(t)) return t;
    if (/^comradeium:/i.test(t)) return t;
    if (/^about:/i.test(t)) return t;
    if (t.startsWith("//")) return `https:${t}`;
    if (/^https?:\/\//i.test(t)) return t;
    if (t.includes(".") && !t.includes(" ") && !t.startsWith("/")) {
      return `https://${t}`;
    }
    const q = encodeURIComponent(t);
    return searchUrl.replace("{q}", q);
  }

  function updateTabElementTitle(tab) {
    const el = tab.tabEl.querySelector(".tab-item-title");
    if (el) el.textContent = truncateTitle(tab.title);
  }

  function setActiveTab(id) {
    if (!tabById(id)) return;
    activeId = id;
    for (const t of tabs) {
      const on = t.id === id;
      t.tabEl.classList.toggle("active", on);
      t.tabEl.setAttribute("aria-selected", on ? "true" : "false");
      t.webview.classList.toggle("is-visible", on);
    }
    syncOmniboxForActive();
    setDocumentTitleFromActive();
  }

  function attachWebviewListeners(wv, id) {
    wv.addEventListener("did-start-loading", () => {
      if (id !== activeId) return;
      progress.classList.add("loading");
      setStatus("Loading…");
    });

    wv.addEventListener("did-stop-loading", () => {
      const tab = tabById(id);
      if (tab) {
        try {
          const u = wv.getURL();
          if (isNewTabUrl(u) && (!tab.title || tab.title === "Tab")) {
            tab.title = "New tab";
            updateTabElementTitle(tab);
          }
        } catch {
          /* ignore */
        }
      }
      if (id !== activeId) return;
      progress.classList.remove("loading");
      syncOmniboxForActive();
      setStatus("");
      applyZoomToWebview(wv);
    });

    wv.addEventListener("did-fail-load", (e) => {
      if (id !== activeId) return;
      progress.classList.remove("loading");
      if (e.errorCode === -3) return;
      const code = typeof e.errorCode === "number" ? e.errorCode : "";
      const desc = e.errorDescription ? String(e.errorDescription).slice(0, 80) : "";
      setStatus(desc ? `Load failed: ${desc}` : `Load failed (${code})`);
    });

    wv.addEventListener("did-navigate", () => {
      if (id !== activeId) return;
      syncOmniboxForActive();
    });

    wv.addEventListener("did-navigate-in-page", () => {
      if (id !== activeId) return;
      syncOmniboxForActive();
    });

    wv.addEventListener("page-title-updated", (e) => {
      const tab = tabById(id);
      if (!tab) return;
      const next = e.title && e.title.trim() ? e.title.trim() : titleFromUrl(wv.getURL());
      tab.title = next;
      updateTabElementTitle(tab);
      if (id === activeId) setDocumentTitleFromActive();
    });

    /* Electron 22+ routes window.open / target=_blank through setWindowOpenHandler on the
     * guest WebContents; the webview "new-window" event often does not run before a new
     * BrowserWindow is created. Prefer the handler; keep "new-window" as fallback only. */
    wv.addEventListener(
      "dom-ready",
      () => {
        let usedHandler = false;
        try {
          const wc =
            typeof wv.getWebContents === "function" ? wv.getWebContents() : null;
          if (wc && typeof wc.setWindowOpenHandler === "function") {
            wc.setWindowOpenHandler((details) => {
              const raw = (details.url && String(details.url).trim()) || "";
              if (!raw || /^javascript:/i.test(raw)) {
                return { action: "deny" };
              }
              if (raw === "about:blank") {
                void addTab(newTabPageUrl());
                return { action: "deny" };
              }
              void addTab(raw);
              return { action: "deny" };
            });
            usedHandler = true;
          }
        } catch {
          /* ignore */
        }
        if (usedHandler) return;
        wv.addEventListener("new-window", (e) => {
          e.preventDefault();
          const { url } = e;
          if (url) void addTab(url);
        });
      },
      { once: true }
    );
  }

  function createWebview() {
    const wv = document.createElement("webview");
    wv.setAttribute("partition", "persist:comradeium");
    wv.setAttribute("allowpopups", "");
    wv.setAttribute(
      "webpreferences",
      "contextIsolation=yes,nodeIntegration=no,spellcheck=no"
    );
    wv.classList.add("tab-webview");
    webviewStack.appendChild(wv);
    return wv;
  }

  function loadWebviewUrl(wv, url) {
    const navigate = () => {
      try {
        if (typeof wv.loadURL === "function") {
          void wv.loadURL(url);
        } else {
          wv.setAttribute("src", url);
        }
      } catch {
        wv.setAttribute("src", url);
      }
    };
    requestAnimationFrame(() => {
      requestAnimationFrame(navigate);
    });
  }

  async function addTab(initialUrl) {
    const id = ++tabSeq;
    const wv = createWebview();
    const tabEl = document.createElement("div");
    tabEl.className = "tab-item";
    tabEl.setAttribute("role", "tab");
    tabEl.dataset.tabId = String(id);
    tabEl.innerHTML =
      '<span class="tab-item-title">…</span><button type="button" class="tab-item-close" aria-label="Close tab">×</button>';

    const tab = { id, webview: wv, tabEl, title: "…", logicalOmniboxUrl: null };
    tabs.push(tab);

    tabEl.addEventListener("click", (e) => {
      if (e.target.closest(".tab-item-close")) {
        e.stopPropagation();
        closeTab(id);
        return;
      }
      setActiveTab(id);
    });

    tabEl.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeTab(id);
      }
    });

    attachWebviewListeners(wv, id);
    tabStrip.appendChild(tabEl);

    setActiveTab(id);

    let load;
    if (!initialUrl) {
      load = newTabPageUrl();
    } else {
      const raw = initialUrl.trim();
      if (isNewTabUrl(raw) || /^comradeium:/i.test(raw)) {
        load = raw;
      } else {
        load = coerceWebviewUrl(raw);
      }
    }
    if (/^comradeium:\/\/newtab/i.test(load) || isNewTabUrl(load)) {
      tab.logicalOmniboxUrl = NEW_TAB_HOME;
    }
    tab.title = titleFromUrl(load);
    updateTabElementTitle(tab);

    const resolved = await resolveWebviewNavigationUrl(load);
    loadWebviewUrl(wv, resolved);
    applyZoomToWebview(wv);

    return id;
  }

  function closeTab(id) {
    const idx = tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;

    if (tabs.length === 1) {
      const t = tabs[0];
      t.title = "New tab";
      t.logicalOmniboxUrl = NEW_TAB_HOME;
      updateTabElementTitle(t);
      void (async () => {
        const resolved = await resolveWebviewNavigationUrl(newTabPageUrl());
        loadWebviewUrl(t.webview, resolved);
        syncOmniboxForActive();
      })();
      return;
    }

    const wasActive = id === activeId;
    const tab = tabs[idx];
    tab.tabEl.remove();
    tab.webview.remove();
    tabs.splice(idx, 1);

    if (wasActive) {
      const next = tabs[Math.min(idx, tabs.length - 1)];
      setActiveTab(next.id);
    }
  }

  function syncSearchPresetUi() {
    const preset = PRESET_URLS.includes(searchUrl) ? searchUrl : "custom";
    setSearchPreset.value = preset;
    const isCustom = preset === "custom";
    setSearchCustom.classList.toggle("hidden", !isCustom);
    setSearchCustomLabel.classList.toggle("hidden", !isCustom);
    if (isCustom) setSearchCustom.value = searchUrl;
  }

  function openSettings() {
    setHomepage.value = home;
    setZoom.value = String(Math.round(zoomFactor * 100));
    setZoomValue.textContent = `${Math.round(zoomFactor * 100)}%`;
    syncSearchPresetUi();
    backdrop.classList.remove("hidden");
    backdrop.focus();
  }

  function closeSettings() {
    backdrop.classList.add("hidden");
    document.getElementById("btn-settings").focus();
  }

  function currentSearchUrlFromForm() {
    if (setSearchPreset.value === "custom") {
      return setSearchCustom.value.trim() || searchUrl;
    }
    return setSearchPreset.value;
  }

  async function applySavedSettings(s) {
    searchUrl = s.searchUrl;
    home = coerceWebviewUrl(s.homepage);
    zoomFactor = s.zoomFactor;
    applyZoomToAll();
    urlInput.placeholder = "Enter objective or URL…";
  }

  document.getElementById("btn-back").addEventListener("click", () => {
    const wv = getActiveWebview();
    if (wv && wv.canGoBack()) wv.goBack();
  });

  document.getElementById("btn-forward").addEventListener("click", () => {
    const wv = getActiveWebview();
    if (wv && wv.canGoForward()) wv.goForward();
  });

  document.getElementById("btn-reload").addEventListener("click", () => {
    const wv = getActiveWebview();
    if (wv) wv.reload();
  });

  document.getElementById("btn-home").addEventListener("click", async () => {
    const wv = getActiveWebview();
    const tab = getActiveTab();
    if (!wv) return;
    const targetUrl = coerceWebviewUrl(home);
    if (/^comradeium:\/\/newtab/i.test(targetUrl) || isNewTabUrl(targetUrl)) {
      if (tab) tab.logicalOmniboxUrl = NEW_TAB_HOME;
      wv.loadURL(await resolveWebviewNavigationUrl(targetUrl));
    } else {
      if (tab) tab.logicalOmniboxUrl = null;
      wv.loadURL(targetUrl);
    }
    syncOmniboxForActive();
  });

  document.getElementById("btn-new-tab").addEventListener("click", () => {
    void addTab(newTabPageUrl());
  });

  urlForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const wv = getActiveWebview();
    const tab = getActiveTab();
    if (!wv) return;
    const raw = urlInput.value.trim();
    let target;
    if (/^comradeium:\/\/newtab/i.test(raw) || isNewTabUrl(raw)) {
      if (tab) tab.logicalOmniboxUrl = NEW_TAB_HOME;
      target = await resolveWebviewNavigationUrl(raw);
    } else {
      if (tab) tab.logicalOmniboxUrl = null;
      target = normalizeUrl(raw);
    }
    wv.loadURL(target);
  });

  setSearchPreset.addEventListener("change", syncSearchPresetUi);

  setZoom.addEventListener("input", () => {
    const pct = Number(setZoom.value);
    setZoomValue.textContent = `${pct}%`;
  });

  document.getElementById("btn-settings").addEventListener("click", openSettings);

  document.getElementById("set-cancel").addEventListener("click", closeSettings);

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeSettings();
  });

  backdrop.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeSettings();
    }
  });

  document.getElementById("set-save").addEventListener("click", async () => {
    const prevHome = home;
    const nextSearch = currentSearchUrlFromForm();
    const partial = {
      homepage: setHomepage.value.trim() || home,
      searchUrl: nextSearch,
      zoomFactor: Number(setZoom.value) / 100,
    };
    try {
      const saved = await window.comradeium.setSettings(partial);
      await applySavedSettings(saved);
      const wv = getActiveWebview();
      const tab = getActiveTab();
      if (home !== prevHome && wv) {
        if (/^comradeium:\/\/newtab/i.test(home) || isNewTabUrl(home)) {
          if (tab) tab.logicalOmniboxUrl = NEW_TAB_HOME;
          wv.loadURL(await resolveWebviewNavigationUrl(home));
        } else {
          if (tab) tab.logicalOmniboxUrl = null;
          wv.loadURL(home);
        }
        urlInput.value = /^comradeium:\/\/newtab/i.test(home) ? NEW_TAB_HOME : home;
      }
      closeSettings();
      setStatus("Directives saved");
      setTimeout(() => setStatus(""), 2000);
    } catch {
      setStatus("Could not save settings");
    }
  });

  document.getElementById("set-clear-data").addEventListener("click", async () => {
    if (
      !window.confirm(
        "Clear cookies, storage, and cache for all tabs in this browser?"
      )
    ) {
      return;
    }
    try {
      await window.comradeium.clearBrowsingData();
      for (const t of tabs) {
        try {
          t.webview.reload();
        } catch {
          /* ignore */
        }
      }
      setStatus("Browsing data cleared");
      setTimeout(() => setStatus(""), 2500);
    } catch {
      setStatus("Clear failed");
    }
  });

  document.querySelector(".settings-panel").addEventListener("click", (e) => {
    e.stopPropagation();
  });

  backdrop.tabIndex = -1;

  document.addEventListener("keydown", (e) => {
    if (backdrop.classList.contains("hidden") === false) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === "t") {
      e.preventDefault();
      void addTab(newTabPageUrl());
    }
    if (mod && e.key === "w") {
      e.preventDefault();
      const t = getActiveTab();
      if (t) closeTab(t.id);
    }
  });

  async function boot() {
    document.title = "Comradeium";
    try {
      const s = await window.comradeium.getSettings();
      await applySavedSettings(s);
      await addTab(home);
      urlInput.value = /^comradeium:\/\/newtab/i.test(home) ? NEW_TAB_HOME : home;
    } catch {
      await addTab(home);
      urlInput.value = /^comradeium:\/\/newtab/i.test(home) ? NEW_TAB_HOME : home;
    }
  }

  boot();
})();
