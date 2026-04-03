const { contextBridge, ipcRenderer } = require("electron");

const chromeVer = process.versions.chrome || "131.0.0.0";
const webviewUserAgent = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`;

contextBridge.exposeInMainWorld("comradeium", {
  version: "1.0.0",
  webviewUserAgent,
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (partial) => ipcRenderer.invoke("settings:set", partial),
  clearBrowsingData: () => ipcRenderer.invoke("settings:clear-browsing-data"),
  getNewTabHtml: (searchUrl) => ipcRenderer.invoke("newtab:getHtml", searchUrl),
});
