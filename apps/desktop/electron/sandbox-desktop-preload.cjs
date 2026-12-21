const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("rocketSandbox", {
  models: () => ipcRenderer.invoke("rocket:sandbox", "models"),
  sessions: () => ipcRenderer.invoke("rocket:sandbox", "sessions"),
  importFile: () => ipcRenderer.invoke("rocket:sandbox", "importFile"),
  exportFile: name => ipcRenderer.invoke("rocket:sandbox", "exportFile", { name }),
  create: model => ipcRenderer.invoke("rocket:sandbox", "create", model),
  messages: sessionId => ipcRenderer.invoke("rocket:sandbox", "messages", { sessionId }),
  prompt: (sessionId, text) => ipcRenderer.invoke("rocket:sandbox", "prompt", { sessionId, text }),
});
