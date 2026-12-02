(function () {
  "use strict";

  const source = document.getElementById("save-source");
  const checkbox = document.getElementById("server-sync-enabled");
  const device = document.getElementById("save-device-name");
  const refresh = document.getElementById("server-save-refresh");
  const uploadButton = document.getElementById("server-save-upload");
  const restoreButton = document.getElementById("server-save-restore");
  const gameUpload = document.getElementById("save-server-btn");
  const copyButtons = [
    document.getElementById("server-save-copy"),
    document.getElementById("save-server-copy-btn"),
  ];
  const bindingPath = "/saves/.server-binding.json";
  const backupPath = "/saves/.previous-userdata";
  const backupBindingPath = "/saves/.previous-binding.json";
  let slots = [],
    binding = null,
    inFlight = null,
    lastArchive = null;
  let conflict = false,
    manualBusy = false,
    listBusy = false,
    backupAvailable = false;

  function preference(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (error) {
      console.warn("Cannot store save preference:", error);
    }
    return null;
  }
  function defaultDevice() {
    if (
      /iPad/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    )
      return "iPad";
    if (/iPhone/.test(navigator.userAgent)) return "iPhone";
    if (/Android/.test(navigator.userAgent)) return "Android";
    if (/Win/.test(navigator.platform)) return "Windows";
    if (/Mac/.test(navigator.platform)) return "Mac";
    return "Linux";
  }
  device.value = preference("pvz-device-name") || defaultDevice();
  checkbox.checked = preference("pvz-server-sync") !== "false";

  function status(message, error = false) {
    for (const id of ["server-save-status", "game-server-save-status"]) {
      const element = document.getElementById(id);
      element.textContent = message;
      element.classList.toggle("has-error", error);
    }
  }
  function updateControls() {
    document
      .getElementById("save-toolbar")
      .classList.toggle("has-save-conflict", conflict);
    if (savesMounted)
      backupAvailable = Module.FS.analyzePath(backupPath).exists;
    const busy = gameStarting || saveOperationInProgress || manualBusy;
    source.disabled = busy || gameStarted;
    refresh.disabled = busy || listBusy || gameStarted;
    device.disabled = busy || gameStarted;
    checkbox.disabled = busy;
    uploadButton.disabled = busy || !!inFlight || gameStarted;
    gameUpload.disabled = !!inFlight || manualBusy || gameStarting;
    restoreButton.hidden = !backupAvailable;
    restoreButton.disabled = busy || gameStarted;
    for (const button of copyButtons) {
      button.hidden = !conflict;
      button.disabled = busy || !!inFlight;
    }
  }
  function describeSelection() {
    const slot = slots.find((item) => item.id === source.value);
    document.getElementById("server-save-details").textContent = slot
      ? "玩家：" +
        slot.playerName +
        " · 设备：" +
        slot.deviceName +
        " · 更新：" +
        new Date(slot.updatedAt).toLocaleString("zh-CN")
      : "使用本机当前存档；也可以先导入 ZIP 或存档文件夹。";
  }
  async function request(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(path, {
        cache: "no-store",
        ...options,
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const error = new Error(
          body.error ||
            (response.status === 404
              ? "服务器尚未启用存档功能，请使用新版启动脚本。"
              : "服务器请求失败（" + response.status + "）。"),
        );
        error.status = response.status;
        throw error;
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }
  async function refreshList() {
    listBusy = true;
    updateControls();
    try {
      const data = await (await request("api/saves")).json();
      slots = data.saves;
      const selected = source.value;
      source.replaceChildren(new Option("本机存档（最近一次游戏）", "local"));
      for (const slot of slots) source.add(new Option(slot.name, slot.id));
      source.value = slots.some((slot) => slot.id === selected)
        ? selected
        : "local";
      describeSelection();
      return true;
    } catch (error) {
      status(
        "无法连接服务器存档：" + error.message + " 本机存档仍可使用。",
        true,
      );
      return false;
    } finally {
      listBusy = false;
      updateControls();
    }
  }
  function readJSON(path, fallback = null) {
    try {
      return JSON.parse(Module.FS.readFile(path, { encoding: "utf8" }));
    } catch (error) {
      return fallback;
    }
  }
  function writeJSON(path, value) {
    Module.FS.writeFile(path, JSON.stringify(value));
  }
  function readBinding() {
    binding = readJSON(bindingPath);
  }
  function resetBinding() {
    binding = null;
    lastArchive = null;
    conflict = false;
    try {
      Module.FS.unlink(bindingPath);
    } catch (error) {}
    updateControls();
  }
  function writeFile(path, data) {
    Module.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    Module.FS.writeFile(path, data);
  }
  function snapshot(directory) {
    return collectSaveFiles(directory)
      .sort()
      .map((path) => [
        path.slice(directory.length + 1),
        Module.FS.readFile(path),
      ]);
  }
  function removeTree(path) {
    let entries;
    try {
      entries = Module.FS.readdir(path);
    } catch (error) {
      return;
    }
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      const child = path + "/" + name;
      if (Module.FS.isDir(Module.FS.stat(child).mode)) removeTree(child);
      else Module.FS.unlink(child);
    }
    Module.FS.rmdir(path);
  }
  function replaceFiles(directory, files) {
    removeTree(directory);
    Module.FS.mkdirTree(directory);
    for (const [name, bytes] of files) writeFile(directory + "/" + name, bytes);
  }
  async function archiveLocal() {
    const files = snapshot("/saves/userdata");
    if (!files.length) return null;
    const zip = new JSZip();
    for (const [name, bytes] of files)
      zip.file("userdata/" + name, bytes, {
        date: new Date(1980, 0, 1),
        createFolders: false,
      });
    return zip.generateAsync({ type: "base64", compression: "DEFLATE" });
  }
  function uploadError(error) {
    if (error.status === 409) {
      conflict = true;
      status(
        "另一台设备已更新此存档，已暂停同步。本机进度已保留，可「另存为新存档」。",
        true,
      );
    } else {
      status(
        "服务器同步失败，本机进度已保留。" +
          (gameStarted && checkbox.checked ? "将自动重试。" : "可稍后手动重试。") + error.message,
        true,
      );
    }
    updateControls();
  }
  async function upload() {
    if (inFlight) return inFlight;
    if (conflict) return;
    inFlight = (async () => {
      await ensureSaveFsReady();
      readBinding();
      const archive = await archiveLocal();
      if (!archive) return false;
      if (archive === lastArchive) return true;
      if (!binding) {
        binding = {
          creationKey:
            Date.now().toString(36) +
            "-" +
            Math.random().toString(36).slice(2) +
            "-" +
            Math.random().toString(36).slice(2),
        };
        writeJSON(bindingPath, binding);
        await persistLocalSaves();
      }
      status("正在同步存档到服务器…");
      const payload = {
        archive,
        deviceName: device.value.trim() || defaultDevice(),
        creationKey: binding.creationKey,
        revision: binding.revision,
      };
      const path = "api/saves" + (binding.id ? "/" + binding.id : "");
      const data = await (
        await request(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      ).json();
      binding = { ...binding, ...data.save };
      writeJSON(bindingPath, binding);
      await persistLocalSaves();
      lastArchive = archive;
      status(
        "已同步：" +
          binding.name +
          " · " +
          new Date().toLocaleTimeString("zh-CN"),
      );
      return true;
    })();
    updateControls();
    try {
      return await inFlight;
    } catch (error) {
      uploadError(error);
      throw error;
    } finally {
      inFlight = null;
      updateControls();
    }
  }
  async function autosync() {
    if (!checkbox.checked || conflict) return;
    try {
      await upload();
    } catch (error) {
      console.warn("Server save sync:", error);
    }
  }
  async function loadSelectedSave() {
    await ensureSaveFsReady();
    if (source.value === "local") {
      if (checkbox.checked) await autosync();
      return;
    }
    const id = source.value;
    status("正在载入服务器存档…");
    const response = await request("api/saves/" + encodeURIComponent(id));
    const revision = Number(response.headers.get("X-Save-Revision"));
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const files = [];
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      if (
        !name.startsWith("userdata/") ||
        name.split("/").some((part) => part === "..") ||
        name.includes("\\")
      )
        throw new Error("服务器存档路径无效。");
      files.push([
        name.slice("userdata/".length),
        await entry.async("uint8array"),
      ]);
    }
    if (!files.length || !Number.isInteger(revision) || revision < 1)
      throw new Error("服务器存档为空或版本无效。");
    // Back up the local working copy before replacing it with a selected slot.
    replaceFiles(backupPath, snapshot("/saves/userdata"));
    writeJSON(backupBindingPath, readJSON(bindingPath));
    backupAvailable = true;
    replaceFiles("/saves/userdata", files);
    binding = { ...slots.find((slot) => slot.id === id), id, revision };
    writeJSON(bindingPath, binding);
    lastArchive = null;
    conflict = false;
    await persistLocalSaves();
    status("已载入服务器存档：" + (binding.name || "所选存档"));
    updateControls();
  }
  async function prepareStart() {
    try {
      await loadSelectedSave();
    } catch (error) {
      status(
        "载入服务器存档失败，本机存档已保留。可刷新列表后重试。" +
          error.message,
        true,
      );
      throw error;
    }
  }
  async function beforeLocalChange() {
    replaceFiles(backupPath, snapshot("/saves/userdata"));
    writeJSON(backupBindingPath, readJSON(bindingPath));
    backupAvailable = true;
    replaceFiles("/saves/userdata", []);
    resetBinding();
    source.value = "local";
    describeSelection();
    status("本机存档已变更，将按玩家名保存为新的服务器存档。");
  }
  async function manualUpload(copy = false) {
    if (gameStarting || manualBusy || saveOperationInProgress) return;
    const inGame = gameStarted;
    if (!inGame && !beginSaveOperation("正在保存到服务器…")) return;
    manualBusy = true;
    updateControls();
    try {
      if (inFlight) await inFlight.catch(() => {});
      await ensureSaveFsReady();
      await persistLocalSaves();
      if (copy) resetBinding();
      if ((await upload()) === false)
        status("本机还没有存档，请先导入存档或开始游戏创建玩家。", true);
      await refreshList();
    } catch (error) {
      console.warn("Manual server save:", error);
    } finally {
      manualBusy = false;
      if (!inGame) {
        setSaveStatus("");
        endSaveOperation();
      }
      updateControls();
    }
  }
  async function restoreLocal() {
    if (!beginSaveOperation("正在恢复本机存档…")) return;
    try {
      await ensureSaveFsReady();
      replaceFiles("/saves/userdata", snapshot(backupPath));
      const previous = readJSON(backupBindingPath);
      resetBinding();
      if (previous) {
        binding = previous;
        writeJSON(bindingPath, binding);
      }
      await persistLocalSaves();
      source.value = "local";
      describeSelection();
      setSaveStatus("已恢复切换服务器存档前的本机存档。");
      status("本机存档已恢复，点击「开始游戏」即可继续。");
    } catch (error) {
      setSaveStatus("恢复失败：" + error.message, true);
    } finally {
      endSaveOperation();
    }
  }

  source.addEventListener("change", describeSelection);
  device.addEventListener("change", () =>
    preference("pvz-device-name", device.value.trim()),
  );
  checkbox.addEventListener("change", () => {
    preference("pvz-server-sync", String(checkbox.checked));
    status(
      checkbox.checked
        ? "已开启自动同步，游戏进度会同时保存在本机和服务器。"
        : "已关闭自动同步，进度保存在本机。",
    );
  });
  refresh.addEventListener("click", refreshList);
  uploadButton.addEventListener("click", () => manualUpload());
  gameUpload.addEventListener("click", () => manualUpload());
  restoreButton.addEventListener("click", restoreLocal);
  for (const button of copyButtons)
    button.addEventListener("click", () => manualUpload(true));
  window.serverSaves = {
    updateControls,
    prepareStart,
    beforeLocalChange,
    autosync,
  };
  refreshList().then((available) => {
    if (available)
      status(
        checkbox.checked
          ? "已开启自动同步；选择存档后点击「开始游戏」。"
          : "自动同步已关闭，可手动保存到服务器。",
      );
  });
  ensureSaveFsReady()
    .then(() => {
      readBinding();
      backupAvailable = !!Module.FS.analyzePath(backupPath).exists;
      updateControls();
    })
    .catch((error) => status("无法读取本机存档：" + error.message, true));
})();
