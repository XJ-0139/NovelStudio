const { build, Platform, Arch } = require("electron-builder");
const { createHash } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { version, devDependencies } = require("./package.json");

const root = path.resolve(__dirname, "..");
const cache = path.join(root, ".desktop-build");
const release = "20261201";
const pythonVersion = "3.13.18";
const runtimes = {
  "win32-x64": ["x86_64-pc-windows-msvc", "cf57a88854708ab4db73fbc025cad94bc690edf199302e64c6dcad5723417382"],
  "darwin-arm64": ["aarch64-apple-darwin", "268742d897c489ab565f7d6d00079ddf27cf5960abae4901dfb9abe51a774474"],
  "darwin-x64": ["x86_64-apple-darwin", "da5273ffab2c8ea9dcade58c3f9fbf9df8cc43c7838b7d1e65b0a00b8c2e4e06"]
};

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} 已退出（${result.status ?? result.signal}）。`);
}

async function runtimeFor(target) {
  const [triple, checksum] = runtimes[target];
  const filename = `cpython-${pythonVersion}+${release}-${triple}-install_only_stripped.tar.gz`;
  const destination = path.join(cache, "runtime", target);
  const marker = path.join(destination, ".sha256");
  if (await fs.readFile(marker, "utf8").catch(() => "") === checksum) return path.join(destination, "python");

  const downloads = path.join(cache, "downloads");
  await fs.mkdir(downloads, { recursive: true });
  const archive = path.join(downloads, filename);
  if (await sha256(archive).catch(() => null) !== checksum) {
    const partial = `${archive}.part`;
    const url = `https://github.com/astral-sh/python-build-standalone/releases/download/${release}/${encodeURIComponent(filename)}`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!response.ok) throw new Error(`Python 下载失败（HTTP ${response.status}）。`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
      if (await sha256(partial) !== checksum) throw new Error("Python 运行时校验失败。");
      await fs.rename(partial, archive);
    } finally {
      await fs.rm(partial, { force: true });
    }
  }
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const stage = await fs.mkdtemp(`${destination}-`);
  try {
    run("tar", ["-xf", archive, "-C", stage]);
    await fs.writeFile(path.join(stage, ".sha256"), checksum);
    await fs.rm(destination, { recursive: true, force: true });
    await fs.rename(stage, destination);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
  return path.join(destination, "python");
}

async function main() {
  const args = process.argv.slice(2);
  const os = process.platform;
  const arch = process.arch;
  const target = `${os}-${arch}`;
  if (!(target in runtimes)) throw new Error(`暂不支持在 ${target} 上构建桌面版。`);
  const backendVersion = await fs.readFile(path.join(root, "studio", "__init__.py"), "utf8");
  if (backendVersion.match(/^__version__ = "([^"]+)"/m)?.[1] !== version) {
    throw new Error("桌面端与 Python 后端的版本号不一致。");
  }

  const runtime = await runtimeFor(target);
  if (args[0] === "--start") {
    run(require("electron"), [__dirname, ...args.slice(1)]);
    return;
  }
  const python = path.join(runtime, os === "win32" ? "python.exe" : "bin/python3");
  run(python, ["-B", "-m", "unittest", "discover", "-s", "tests", "-v"]);

  const platform = os === "win32" ? Platform.WINDOWS : Platform.MAC;
  const macDeveloperSigning = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
  await build({
    projectDir: __dirname,
    targets: platform.createTarget(os === "win32" ? ["nsis"] : ["dmg"], Arch[arch]),
    publish: "never",
    config: {
      appId: "io.github.xj0139.novelstudio",
      electronVersion: devDependencies.electron,
      directories: { output: path.join(root, "dist", target) },
      files: ["main.cjs", "package.json"],
      extraResources: [
        { from: runtime, to: "python" },
        { from: path.join(root, "studio"), to: "studio", filter: ["**/*.py"] },
        { from: path.join(root, "web"), to: "web" }
      ],
      artifactName: "Novel-Studio-${version}-${os}-${arch}.${ext}",
      nsis: { oneClick: false, perMachine: false },
      mac: { identity: macDeveloperSigning ? undefined : "-", hardenedRuntime: macDeveloperSigning }
    }
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
