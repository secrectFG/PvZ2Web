"use strict";
const collectedFiles = new Map();
let hasPak = !1,
  hasProperties = !1,
  savesMounted = !1,
  gameStarted = !1,
  gameStarting = !1,
  saveOperationInProgress = !1,
  saveSyncIntervalId = null,
  saveSyncInFlight = null,
  saveSyncQueued = !1,
  lastSaveSyncAt = 0,
  saveFsReadyPromise = null;
const SAVE_SYNC_INTERVAL_MS = 5e3,
  SAVE_CLOSE_WARNING_MS = 7e3,
  dropZone = document.getElementById("drop-zone"),
  fileInput = document.getElementById("file-input"),
  browseFolderBtn = document.getElementById("browse-folder-btn"),
  browseZipBtn = document.getElementById("browse-zip-btn"),
  resourceZipInput = document.getElementById("resource-zip-input"),
  fileListDiv = document.getElementById("file-list"),
  loadStatus = document.getElementById("loading-drop-zone"),
  uploadSaveImportBtn = document.getElementById("upload-save-import-btn"),
  uploadSaveImportDirBtn = document.getElementById(
    "upload-save-import-dir-btn",
  ),
  uploadSaveExportBtn = document.getElementById("upload-save-export-btn"),
  uploadSaveClearBtn = document.getElementById("upload-save-clear-btn"),
  uploadSaveImportInput = document.getElementById("upload-save-import-input"),
  uploadSaveImportDirInput = document.getElementById(
    "upload-save-import-dir-input",
  ),
  reselectLink = document.getElementById("reselect-link");
let runtimeReloadScheduled = !1;
function refreshStartButton() {
  const button = document.getElementById("start-game-btn");
  button.disabled =
    !hasPak ||
    !hasProperties ||
    gameStarting ||
    gameStarted ||
    saveOperationInProgress;
  button.textContent = gameStarting
    ? "正在启动…"
    : saveOperationInProgress
      ? "正在处理存档…"
      : "▶ 开始游戏";
  for (const control of [
    uploadSaveImportBtn,
    uploadSaveImportDirBtn,
    uploadSaveExportBtn,
    uploadSaveClearBtn,
  ]) {
    control.disabled = gameStarting || gameStarted || saveOperationInProgress;
  }
  if (window.serverSaves) window.serverSaves.updateControls();
}
function setSaveStatus(message, isError = false) {
  const status = document.getElementById("save-import-status");
  status.hidden = !message;
  status.textContent = message;
  status.classList.toggle("has-error", isError);
}
function beginSaveOperation(message) {
  if (gameStarting || gameStarted || saveOperationInProgress) return false;
  saveOperationInProgress = true;
  setSaveStatus(message);
  refreshStartButton();
  return true;
}
function endSaveOperation() {
  saveOperationInProgress = false;
  refreshStartButton();
}
function normalizeResourcePath(e) {
  const t = e
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  return 0 === t.length
    ? ""
    : "main.pak" === t[0] || "properties" === t[0]
      ? t.join("/")
      : t.length > 1
        ? t.slice(1).join("/")
        : t[0];
}
function normalizeSaveImportPath(e) {
  const t = e
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  if (0 === t.length) return "";
  const n = t.indexOf("userdata");
  return n >= 0
    ? t.slice(n + 1).join("/")
    : t.length > 1
      ? t.slice(1).join("/")
      : t[0];
}
async function traverseEntry(e, t) {
  if (e.isFile) {
    const n = await new Promise((t) => e.file(t)),
      a = normalizeResourcePath(t ? t + "/" + e.name : e.name);
    if (!a) return;
    collectedFiles.set(a, n);
  } else if (e.isDirectory) {
    const n = t ? t + "/" + e.name : e.name,
      a = e.createReader();
    let o;
    do {
      o = await new Promise((e, t) => a.readEntries(e, t));
      for (const e of o) await traverseEntry(e, n);
    } while (o.length > 0);
  }
}
function handleFileList(e) {
  for (const t of e) {
    const e = normalizeResourcePath(t.webkitRelativePath || t.name);
    e && collectedFiles.set(e, t);
  }
}
async function importResourceZip(e, t) {
  t.disabled = !0;
  const n = t.innerHTML;
  t.textContent = "⏳ Importing ZIP…";
  try {
    const t = await JSZip.loadAsync(e),
      n = Object.keys(t.files).filter((e) => !t.files[e].dir);
    for (const e of n) {
      const n = normalizeResourcePath(e);
      if (!n) continue;
      const a = await t.files[e].async("uint8array");
      collectedFiles.set(n, new File([a], n.split("/").pop()));
    }
  } catch (e) {
    (console.error("Resource ZIP import failed:", e),
      alert("Resource ZIP import failed: " + e.message));
  } finally {
    ((t.disabled = !1), (t.innerHTML = n));
  }
}
function refreshUI() {
  ((hasPak = collectedFiles.has("main.pak")), (hasProperties = !1));
  for (const e of collectedFiles.keys())
    if (e.startsWith("properties/")) {
      hasProperties = !0;
      break;
    }
  const e = hasPak && hasProperties,
    t = collectedFiles.size > 0;
  if (((fileListDiv.innerHTML = ""), t)) {
    const e = (e, t) => {
      const n = document.createElement("div");
      ((n.textContent = (t ? "✓ " : "✗ ") + e),
        (n.className = t ? "ok" : "missing"),
        fileListDiv.appendChild(n));
    };
    (e("main.pak", hasPak), e("properties/", hasProperties));
  }
  (fileListDiv.classList.toggle("has-items", t),
    dropZone.classList.toggle("ready", e),
    refreshStartButton());
}
function resizeCanvas() {
  var e = document.getElementById("canvas"),
    t = document.getElementById("canvas-container"),
    n = t.clientWidth,
    a = t.clientHeight,
    o = Math.min(n / 800, a / 600);
  ((e.style.width = Math.floor(800 * o) + "px"),
    (e.style.height = Math.floor(600 * o) + "px"));
}
function canSyncSaves() {
  return savesMounted && Module.FS && "function" == typeof Module.FS.syncfs;
}
function reportSaveSyncError(e) {
  console.warn("IDBFS persist error:", e);
}
async function ensureSaveFsReady() {
  return (
    saveFsReadyPromise ||
    ((saveFsReadyPromise = (async () => {
      await window.moduleReadyPromise;
      try {
        Module.FS.mkdir("/saves");
      } catch (e) {}
      (Module.FS.mount(Module.IDBFS, {}, "/saves"),
        (savesMounted = !0),
        await new Promise((e, t) =>
          Module.FS.syncfs(!0, (n) => {
            n ? (console.warn("IDBFS initial sync error:", n), t(n)) : e();
          }),
        ),
        (lastSaveSyncAt = Date.now()));
    })()),
    saveFsReadyPromise)
  );
}
async function persistLocalSaves() {
  if (canSyncSaves()) {
    if (saveSyncInFlight) return ((saveSyncQueued = !0), saveSyncInFlight);
    saveSyncInFlight = new Promise((e, t) =>
      Module.FS.syncfs(!1, (n) => {
        n ? t(n) : ((lastSaveSyncAt = Date.now()), e());
      }),
    );
    try {
      await saveSyncInFlight;
    } finally {
      ((saveSyncInFlight = null),
        saveSyncQueued &&
          ((saveSyncQueued = !1),
          persistLocalSaves().catch(reportSaveSyncError)));
    }
  }
}
async function syncSaves() {
  await persistLocalSaves();
  if (gameStarted && window.serverSaves) await window.serverSaves.autosync();
}
function startSaveAutosync() {
  null === saveSyncIntervalId &&
    (saveSyncIntervalId = window.setInterval(() => {
      syncSaves().catch(reportSaveSyncError);
    }, 5e3));
}
async function startGame() {
  if (
    gameStarted ||
    gameStarting ||
    saveOperationInProgress ||
    !hasPak ||
    !hasProperties
  )
    return;
  gameStarting = !0;
  refreshStartButton();
  (dropZone.classList.remove("ready"),
    dropZone.classList.add("loading"),
    (dropZone.style.pointerEvents = "none"),
    (loadStatus.style.display = "block"),
    loadStatus.classList.remove("has-error"));
  try {
    ((loadStatus.textContent = "Preparing WebAssembly runtime…"),
      await window.moduleReadyPromise);
    const e = Array.from(collectedFiles.entries());
    let t = 0;
    const n = e.reduce((e, [, t]) => e + t.size, 0);
    for (let a = 0; a < e.length; a++) {
      const [o, s] = e[a];
      loadStatus.textContent =
        "Writing resources… " +
        (a + 1) +
        "/" +
        e.length +
        ", " +
        (t / 1048576).toFixed(1) +
        "/" +
        (n / 1048576).toFixed(1) +
        " MiB";
      const r = new Uint8Array(await s.arrayBuffer()),
        i = o.split("/");
      let l = "/";
      for (let e = 0; e < i.length - 1; e++) {
        l += ("/" === l ? "" : "/") + i[e];
        try {
          Module.FS.mkdir(l);
        } catch (e) {}
      }
      (Module.FS.writeFile("/" + o, r),
        (t += s.size),
        (a + 1) % 4 == 0 && (await new Promise((e) => setTimeout(e, 0))));
    }
    ((loadStatus.textContent = "Restoring saved data…"),
      await ensureSaveFsReady(),
      await window.serverSaves?.prepareStart(),
      document.body.classList.remove("upload-mode"),
      document.body.classList.add("game-mode"),
      (document.getElementById("upload-screen").style.display = "none"),
      (document.getElementById("canvas-container").style.display = "flex"),
      resizeCanvas(),
      window.addEventListener("resize", resizeCanvas),
      (loadStatus.style.display = "none"),
      (gameStarted = !0),
      (lastSaveSyncAt = Date.now()),
      startSaveAutosync(),
      Module.callMain([]),
      collectedFiles.clear(),
      (fileInput.value = ""),
      (resourceZipInput.value = ""));
  } catch (e) {
    (console.error("Failed to start game:", e),
      (gameStarted = !1),
      null !== saveSyncIntervalId &&
        (clearInterval(saveSyncIntervalId), (saveSyncIntervalId = null)),
      (loadStatus.textContent = "Error: " + (e.message || e)),
      loadStatus.classList.add("has-error"),
      (document.getElementById("canvas-container").style.display = "none"),
      (document.getElementById("upload-screen").style.display = ""),
      document.body.classList.remove("game-mode"),
      document.body.classList.add("upload-mode"),
      dropZone.classList.remove("loading"),
      dropZone.classList.add("ready"),
      (dropZone.style.pointerEvents = ""));
  } finally {
    gameStarting = !1;
    refreshStartButton();
  }
}
function collectSaveFiles(e) {
  const t = [];
  let n;
  try {
    n = Module.FS.readdir(e);
  } catch (e) {
    return t;
  }
  for (const a of n) {
    if ("." === a || ".." === a) continue;
    const n = e + "/" + a,
      o = Module.FS.stat(n);
    Module.FS.isDir(o.mode) ? t.push(...collectSaveFiles(n)) : t.push(n);
  }
  return t;
}
async function exportSaves(button) {
  const beforeGame = !gameStarted;
  if (beforeGame && !beginSaveOperation("正在导出本机存档…")) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "⏳ 正在导出…";
  try {
    (await ensureSaveFsReady(), await syncSaves());
    const e = collectSaveFiles("/saves/userdata");
    if (0 === e.length) {
      if (beforeGame) setSaveStatus("没有可导出的本机存档。");
      else alert("No save data found.");
      return;
    }
    const t = new JSZip();
    for (const n of e)
      t.file(n.replace(/^\/saves\//, ""), Module.FS.readFile(n));
    const n = await t.generateAsync({ type: "blob" }),
      a = document.createElement("a");
    ((a.href = URL.createObjectURL(n)),
      (a.download = "pvz-portable-savedata.zip"),
      a.click(),
      URL.revokeObjectURL(a.href));
    if (beforeGame) setSaveStatus("本机存档已导出为 ZIP。");
  } catch (error) {
    console.error("Export failed:", error);
    if (beforeGame)
      setSaveStatus("存档导出失败：" + (error.message || error), true);
    else alert("Export failed: " + error.message);
  } finally {
    button.textContent = label;
    if (beforeGame) endSaveOperation();
    else button.disabled = false;
  }
}
function safeSaveName(name) {
  const parts = name.replace(/\\/g, "/").split("/");
  if (
    parts.some((part) => part === ".." || part === "." || !part) ||
    name.includes("\0")
  ) {
    throw new Error("存档文件路径无效。");
  }
  const userdata = parts.indexOf("userdata");
  return (userdata >= 0 ? parts.slice(userdata + 1) : parts).join("/");
}
function writeSaveFiles(files) {
  for (const [name, bytes] of files) {
    const path = "/saves/userdata/" + name;
    Module.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    Module.FS.writeFile(path, bytes);
  }
}
async function importSaves(file, button) {
  if (!beginSaveOperation("正在导入存档…")) return;
  const label = button.textContent;
  button.textContent = "⏳ 正在导入…";
  try {
    await ensureSaveFsReady();
    const zip = await JSZip.loadAsync(file);
    const files = [];
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const name = safeSaveName(entry.unsafeOriginalName || entry.name);
      if (name) files.push([name, await entry.async("uint8array")]);
    }
    if (!files.length) throw new Error("没有可导入的存档文件。");
    await window.serverSaves?.beforeLocalChange();
    writeSaveFiles(files);
    await persistLocalSaves();
    setSaveStatus(
      "已导入 " + files.length + " 个存档文件。准备好后点击「开始游戏」。",
    );
  } catch (error) {
    console.error("Import failed:", error);
    setSaveStatus("存档导入失败：" + (error.message || error), true);
  } finally {
    button.textContent = label;
    endSaveOperation();
  }
}
async function importSaveDirectory(selected, button) {
  if (!beginSaveOperation("正在导入存档…")) return;
  const label = button.textContent;
  button.textContent = "⏳ 正在导入…";
  try {
    await ensureSaveFsReady();
    const files = [];
    for (const file of selected) {
      const name = safeSaveName(
        normalizeSaveImportPath(file.webkitRelativePath || file.name),
      );
      if (name) files.push([name, new Uint8Array(await file.arrayBuffer())]);
    }
    if (!files.length) throw new Error("没有可导入的存档文件。");
    await window.serverSaves?.beforeLocalChange();
    writeSaveFiles(files);
    await persistLocalSaves();
    setSaveStatus(
      "已导入 " + files.length + " 个存档文件。准备好后点击「开始游戏」。",
    );
  } catch (error) {
    console.error("Save folder import failed:", error);
    setSaveStatus("存档文件夹导入失败：" + (error.message || error), true);
  } finally {
    button.textContent = label;
    endSaveOperation();
  }
}
async function clearSaves(e) {
  if (!beginSaveOperation("正在准备清空存档…")) return;
  const t = e.textContent;
  try {
    await ensureSaveFsReady();
    if (
      !confirm(
        "This will permanently delete ALL save data from your browser.\nThis cannot be undone. Continue?",
      )
    ) {
      setSaveStatus("");
      return;
    }
    await window.serverSaves?.beforeLocalChange();
    e.textContent = "⏳ Clearing…";
    const n = collectSaveFiles("/saves");
    for (const o of n)
      try {
        Module.FS.unlink(o);
      } catch (s) {}
    function a(e) {
      let t;
      try {
        t = Module.FS.readdir(e);
      } catch (e) {
        return;
      }
      for (const n of t) {
        if ("." === n || ".." === n) continue;
        const t = e + "/" + n;
        try {
          const e = Module.FS.stat(t);
          Module.FS.isDir(e.mode) && a(t);
        } catch (e) {}
      }
      if ("/saves" !== e)
        try {
          Module.FS.rmdir(e);
        } catch (e) {}
    }
    (a("/saves"), await syncSaves(), setSaveStatus("浏览器存档已清空。"));
  } catch (r) {
    (console.error("Clear failed:", r),
      setSaveStatus("清空存档失败：" + (r.message || r), true));
  } finally {
    e.textContent = t;
    endSaveOperation();
  }
}
(dropZone.addEventListener("dragover", (e) => {
  (e.preventDefault(), dropZone.classList.add("dragover"));
}),
  dropZone.addEventListener("dragleave", () =>
    dropZone.classList.remove("dragover"),
  ),
  dropZone.addEventListener("drop", async (e) => {
    (e.preventDefault(), dropZone.classList.remove("dragover"));
    const t = e.dataTransfer.items;
    if (!t) return;
    const n = [];
    for (const e of t) {
      const t = e.webkitGetAsEntry ? e.webkitGetAsEntry() : null;
      t && n.push(t);
    }
    for (const e of n) {
      if (e.isFile && e.name && e.name.toLowerCase().endsWith(".zip")) {
        const t = await new Promise((t) => e.file(t));
        await importResourceZip(t, browseZipBtn);
        continue;
      }
      await traverseEntry(e, "");
    }
    refreshUI();
  }),
  browseFolderBtn.addEventListener("click", () => fileInput.click()),
  fileInput.addEventListener("change", () => {
    (handleFileList(fileInput.files), refreshUI());
  }),
  browseZipBtn.addEventListener("click", () => resourceZipInput.click()),
  resourceZipInput.addEventListener("change", async () => {
    const e = resourceZipInput.files && resourceZipInput.files[0];
    e &&
      (await importResourceZip(e, browseZipBtn),
      (resourceZipInput.value = ""),
      refreshUI());
  }),
  document
    .getElementById("start-game-btn")
    .addEventListener("click", startGame),
  reselectLink.addEventListener("click", (e) => {
    (e.stopPropagation(),
      collectedFiles.clear(),
      (fileInput.value = ""),
      (resourceZipInput.value = ""),
      refreshUI());
  }),
  window.addEventListener("fullscreenchange", resizeCanvas),
  document
    .getElementById("save-export-btn")
    .addEventListener("click", () =>
      exportSaves(document.getElementById("save-export-btn")),
    ),
  uploadSaveExportBtn.addEventListener("click", () =>
    exportSaves(uploadSaveExportBtn),
  ),
  uploadSaveImportBtn.addEventListener("click", () => {
    uploadSaveImportInput.click();
  }),
  uploadSaveImportInput.addEventListener("change", (e) => {
    const t = e.target.files[0];
    (t && importSaves(t, uploadSaveImportBtn), (e.target.value = ""));
  }),
  uploadSaveImportDirBtn.addEventListener("click", () => {
    uploadSaveImportDirInput.click();
  }),
  uploadSaveImportDirInput.addEventListener("change", async (e) => {
    const t = e.target.files;
    (t &&
      t.length > 0 &&
      (await importSaveDirectory(t, uploadSaveImportDirBtn)),
      (e.target.value = ""));
  }),
  uploadSaveClearBtn.addEventListener("click", () => {
    clearSaves(uploadSaveClearBtn);
  }),
  document.addEventListener("visibilitychange", () => {
    "hidden" === document.visibilityState &&
      syncSaves().catch(reportSaveSyncError);
  }),
  window.addEventListener("pagehide", () => {
    syncSaves().catch(reportSaveSyncError);
  }),
  window.addEventListener("beforeunload", (e) => {
    gameStarted &&
      (syncSaves().catch(reportSaveSyncError),
      Date.now() - lastSaveSyncAt >= 7e3 &&
        (e.preventDefault(),
        (e.returnValue =
          "Recent save data may still be syncing. Wait a moment or export saves before leaving.")));
  }),
  (window.onGameExit = async function () {
    if (runtimeReloadScheduled) return;
    runtimeReloadScheduled = true;
    if (saveSyncIntervalId !== null) {
      clearInterval(saveSyncIntervalId);
      saveSyncIntervalId = null;
    }
    // The engine has finished writing; complete local/server persistence before reload.
    try {
      await syncSaves();
    } catch (error) {
      reportSaveSyncError(error);
    }
    gameStarted = false;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    window.location.reload();
  }));
