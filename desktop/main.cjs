const { app, BrowserWindow, dialog, Menu, protocol, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { realpathSync } = require("node:fs");
const path = require("node:path");
const { createInterface } = require("node:readline");

const title = "Novel Studio 小说工作台";
const origin = "studio://workspace";
protocol.registerSchemesAsPrivileged([{ scheme: "studio", privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true
} }]);
app.setName("Novel Studio");

let window;
let backend;
let workspace;
let closing = false;
let allowClose = false;
let discardChanges = false;
let stopping;

function focusWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.focus();
}

function pythonEnvironment() {
  const env = { ...process.env };
  if (process.platform === "darwin") {
    env.PATH = [env.PATH, "/opt/homebrew/bin", "/usr/local/bin", path.join(app.getPath("home"), ".local", "bin")]
      .filter(Boolean).join(path.delimiter);
  }
  return env;
}

function startBackend(args) {
  const resources = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "..");
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const runtime = app.isPackaged ? path.join(resources, "python")
    : path.join(resources, ".desktop-build", "runtime", `${process.platform}-${arch}`, "python");
  const python = path.join(runtime, process.platform === "win32" ? "python.exe" : "bin/python3");
  const dataOption = args.indexOf("--data");
  if (dataOption >= 0 && (!args[dataOption + 1] || args[dataOption + 1].startsWith("--"))) {
    throw new Error("请在 --data 后指定工作区目录。");
  }
  workspace = dataOption < 0 ? path.join(app.getPath("userData"), "workspace") : path.resolve(args[dataOption + 1]);
  const pythonArgs = ["-E", "-B", "-s", "-u", "-X", "utf8", "-m", "studio.desktop", "--data", workspace];
  if (args.includes("--no-sample")) pythonArgs.push("--no-sample");
  backend = spawn(python, pythonArgs, { cwd: resources, env: pythonEnvironment(), windowsHide: true });
  const child = backend;
  child.stdin.on("error", () => {});
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", text => { stderr = (stderr + text).slice(-4096); });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  return new Promise((resolve, reject) => {
    let ready = false;
    const timer = setTimeout(() => reject(new Error("本地服务启动超时。")), 15000);
    child.on("error", reject);
    child.once("close", code => {
      clearTimeout(timer);
      lines.close();
      backend = null;
      if (!ready) reject(new Error(stderr.trim() || `本地服务启动失败（${code}）。`));
      else if (!stopping && window) dialog.showErrorBox(title, "本地服务已退出，请保存仍在编辑的文字并重新打开工作台。");
    });
    lines.once("line", line => {
      clearTimeout(timer);
      try {
        const result = JSON.parse(line);
        if (!Number.isInteger(result.port) || result.port < 1 || result.port > 65535 ||
            typeof result.token !== "string" || !/^[\w-]{43}$/.test(result.token)) {
          throw new Error("本地服务返回了无效的启动信息。");
        }
        ready = true;
        resolve(result);
      } catch (error) {
        reject(error);
      }
    });
  });
}

function stopBackend() {
  if (!backend) return Promise.resolve();
  if (stopping) return stopping;
  const child = backend;
  stopping = new Promise(resolve => {
    const timer = setTimeout(() => child.kill(), 8000);
    child.once("close", () => { clearTimeout(timer); resolve(); });
    child.stdin.end();
  });
  return stopping;
}

function isWorkspaceUrl(url) {
  return url.startsWith(`${origin}/`);
}

function registerWorkspace(browserSession, { port, token }) {
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({ title: "导出到文件" });
  });
  browserSession.protocol.handle("studio", async request => {
    const { pathname, search } = new URL(request.url);
    const requester = request.headers.get("Origin");
    if (!isWorkspaceUrl(request.url) || (requester && requester !== origin) ||
        !["GET", "POST"].includes(request.method)) return new Response(null, { status: 403 });

    const headers = new Headers({ "X-Novel-Studio-Desktop": token });
    for (const name of ["Content-Type", "X-Novel-Studio"]) {
      if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    }
    try {
      return await fetch(`http://127.0.0.1:${port}${pathname}${search}`, {
        method: request.method,
        headers,
        body: request.body ? await request.arrayBuffer() : undefined,
        redirect: "error"
      });
    } catch {
      return new Response(JSON.stringify({ error: "本地服务暂时不可用。" }), {
        status: 503, headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
  });
}

async function closeWindow() {
  if (closing) return;
  closing = true;
  try {
    if (isWorkspaceUrl(window.webContents.getURL())) {
      await window.webContents.executeJavaScript("window.novelStudioFlush?.()");
    }
  } catch {
    const { response } = await dialog.showMessageBox(window, {
      type: "warning", title, message: "正文未能保存。", buttons: ["继续编辑", "关闭窗口"],
      defaultId: 0, cancelId: 0
    });
    if (response !== 1) { closing = false; return; }
    discardChanges = true;
  }
  allowClose = true;
  window.close();
}

function createWindow(connection) {
  workspace = realpathSync(workspace);
  const partition = `persist:workspace-${createHash("sha256").update(workspace).digest("hex")}`;
  const browserSession = session.fromPartition(partition);
  registerWorkspace(browserSession, connection);

  window = new BrowserWindow({
    title, width: 1440, height: 920, minWidth: 680, minHeight: 520, backgroundColor: "#fbfaf8",
    webPreferences: {
      session: browserSession, sandbox: true, contextIsolation: true, nodeIntegration: false,
      devTools: !app.isPackaged
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!isWorkspaceUrl(url)) event.preventDefault();
  });
  window.webContents.on("will-prevent-unload", event => {
    if (discardChanges) event.preventDefault();
    else { closing = false; allowClose = false; }
  });
  window.on("close", event => {
    if (!allowClose) { event.preventDefault(); void closeWindow(); }
  });
  window.once("closed", () => { window = null; });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
    { label: "文件", submenu: [
      { label: "打开数据目录", click: async () => {
        const error = await shell.openPath(workspace);
        if (error) dialog.showErrorBox(title, error);
      } },
      { role: process.platform === "darwin" ? "close" : "quit", label: "退出窗口" }
    ] },
    { label: "编辑", role: "editMenu" },
    { label: "窗口", submenu: [{ role: "minimize" }, { role: "togglefullscreen" }] }
  ]));
  return window.loadURL(`${origin}/`);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", focusWindow);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", event => {
    if (window && !allowClose) { event.preventDefault(); window.close(); }
    else if (backend) { event.preventDefault(); stopBackend().then(() => app.quit()); }
  });
  app.whenReady().then(() => startBackend(process.argv.slice(app.isPackaged ? 1 : 2)))
    .then(createWindow).catch(error => {
      dialog.showErrorBox(title, error.message);
      if (window) window.destroy();
      app.quit();
    });
}
