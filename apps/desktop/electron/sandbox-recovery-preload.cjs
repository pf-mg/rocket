const { contextBridge, ipcRenderer } = require("electron");

let cancelled = false;
contextBridge.exposeInMainWorld("rocketRecovery", {
  finishWait() {
    const button = document.getElementById("cancel");
    if (button) button.disabled = true;
    return cancelled;
  },
});
window.addEventListener("DOMContentLoaded", () => {
  const button = document.getElementById("cancel");
  button.addEventListener("click", () => {
    cancelled = true;
    button.disabled = true;
    ipcRenderer.send("rocket:sandbox-cancel-wait");
  });
});
