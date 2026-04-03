const { app, BrowserWindow, session, ipcMain, protocol } = require("electron");
const fs = require("fs");
const path = require("path");

const isDev = process.env.COMRADEIUM_DEV === "1";

const WEBVIEW_PARTITION = "persist:comradeium";

const NEWTAB_HTML = path.join(__dirname, "newtab.html");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "comradeium",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true,
    },
  },
]);

function isComradeiumNewtabRequest(urlString) {
  if (!urlString || typeof urlString !== "string") return false;
  const lower = urlString.toLowerCase();
  if (!lower.startsWith("comradeium://")) return false;
  try {
    const u = new URL(urlString);
    if (u.protocol.toLowerCase() !== "comradeium:") return false;
    const host = (u.hostname || "").toLowerCase();
    return host === "newtab";
  } catch {
    return (
      lower.startsWith("comradeium://newtab/") ||
      lower.startsWith("comradeium://newtab?") ||
      lower === "comradeium://newtab"
    );
  }
}

function resolveNewtabSearchTemplate(requestUrl) {
  const fallback = "https://duckduckgo.com/?q={q}";
  let template = fallback;
  try {
    const s = loadSettings();
    if (s.searchUrl && s.searchUrl.includes("{q}")) {
      template = s.searchUrl;
    }
  } catch {
    /* ignore */
  }
  try {
    const u = new URL(requestUrl);
    const t = u.searchParams.get("t");
    if (t) {
      const dec = decodeURIComponent(t);
      if (dec.includes("{q}")) {
        template = dec;
      }
    }
  } catch {
    /* ignore */
  }
  return template;
}

function buildNewTabHtmlForTemplate(template) {
  let html = fs.readFileSync(NEWTAB_HTML, "utf8");
  const inject = `<script>window.__COMRADEIUM_SEARCH_TEMPLATE__=${JSON.stringify(template)}<\/script>`;
  const marker = "<!--comradeium-inject-->";
  if (html.includes(marker)) {
    html = html.replace(marker, inject);
  } else {
    html = html.replace("<head>", `<head>${inject}`);
  }
  return html;
}

function comradeiumHandler(request) {
  if (!isComradeiumNewtabRequest(request.url)) {
    return new Response("", { status: 404 });
  }
  const template = resolveNewtabSearchTemplate(request.url);
  let html;
  try {
    html = buildNewTabHtmlForTemplate(template);
  } catch {
    return new Response("Comradeium: could not read newtab.html", {
      status: 500,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function registerComradeiumProtocol(sess) {
  sess.protocol.handle("comradeium", comradeiumHandler);
}

const DEFAULT_SETTINGS = {
  homepage: "comradeium://newtab/",
  searchUrl: "https://duckduckgo.com/?q={q}",
  zoomFactor: 1,
};

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function isGoogleOnlyHomepage(homepage) {
  if (typeof homepage !== "string") return false;
  const s = homepage.trim().toLowerCase().replace(/\/+$/, "");
  const bare = s.replace(/^https?:\/\//, "").replace(/^www\./, "");
  return bare === "google.com";
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), "utf8");
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if (isGoogleOnlyHomepage(merged.homepage)) {
      merged.homepage = DEFAULT_SETTINGS.homepage;
      saveSettings(merged);
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(next) {
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), "utf8");
}

/** Route window.open / target=_blank from <webview> guests into in-window tabs (renderer). */
function installGuestOpenInTabRouting(win) {
  win.webContents.on("did-attach-webview", (_event, guest) => {
    try {
      if (typeof guest.getType === "function" && guest.getType() !== "webview") {
        return;
      }
    } catch {
      /* ignore */
    }
    guest.setWindowOpenHandler((details) => {
      const raw = (details.url && String(details.url).trim()) || "";
      if (!raw || /^javascript:/i.test(raw)) {
        return { action: "deny" };
      }
      if (!win.isDestroyed()) {
        win.webContents.send("comradeium:guest-open-url", raw);
      }
      return { action: "deny" };
    });
  });
}

function normalizeSettings(partial) {
  const cur = loadSettings();
  const merged = { ...cur, ...partial };
  if (typeof merged.homepage !== "string" || !merged.homepage.trim()) {
    merged.homepage = DEFAULT_SETTINGS.homepage;
  } else {
    merged.homepage = merged.homepage.trim();
    if (
      !/^https?:\/\//i.test(merged.homepage) &&
      !/^comradeium:/i.test(merged.homepage) &&
      !/^about:/i.test(merged.homepage) &&
      merged.homepage.includes(".") &&
      !merged.homepage.includes(" ") &&
      !merged.homepage.startsWith("/")
    ) {
      merged.homepage = `https://${merged.homepage}`;
    }
  }
  if (typeof merged.searchUrl !== "string" || !merged.searchUrl.includes("{q}")) {
    merged.searchUrl = DEFAULT_SETTINGS.searchUrl;
  } else {
    merged.searchUrl = merged.searchUrl.trim();
  }
  let z = Number(merged.zoomFactor);
  if (!Number.isFinite(z)) z = 1;
  merged.zoomFactor = Math.min(2, Math.max(0.5, z));
  return merged;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 640,
    minHeight: 480,
    title: "Comradeium",
    backgroundColor: "#1a0a0a",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      /* Sandboxed *parent* renderer breaks <webview> guest attachment / painting on many Electron builds. */
      sandbox: false,
      webviewTag: true,
    },
  });

  installGuestOpenInTabRouting(win);

  win.loadFile("index.html");

  if (isDev) {
    win.webContents.openDevTools({ mode: "detach" });
  }
}

app.whenReady().then(() => {
  app.setName("Comradeium");

  ipcMain.handle("settings:get", () => loadSettings());

  ipcMain.handle("settings:set", (_event, partial) => {
    const next = normalizeSettings(partial);
    saveSettings(next);
    return next;
  });

  ipcMain.handle("settings:clear-browsing-data", async () => {
    const s = session.fromPartition(WEBVIEW_PARTITION);
    await s.clearStorageData();
    await s.clearCache();
  });

  ipcMain.handle("newtab:getHtml", (_event, searchUrlFromRenderer) => {
    let template = DEFAULT_SETTINGS.searchUrl;
    try {
      const s = loadSettings();
      if (s.searchUrl && s.searchUrl.includes("{q}")) {
        template = s.searchUrl;
      }
    } catch {
      /* ignore */
    }
    if (
      typeof searchUrlFromRenderer === "string" &&
      searchUrlFromRenderer.includes("{q}")
    ) {
      template = searchUrlFromRenderer.trim();
    }
    return buildNewTabHtmlForTemplate(template);
  });

  registerComradeiumProtocol(session.defaultSession);
  registerComradeiumProtocol(session.fromPartition(WEBVIEW_PARTITION));

  // Harden default session for the shell UI; webview pages use a separate partition.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(false);
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
