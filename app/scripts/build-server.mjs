// Packs the API into src-tauri/server, so the desktop app can run it without Python on the founder's computer.
//
//   pnpm build:server
//
// Needs Python 3.12 or newer on this computer. Set PYTHON to choose which one.
// The result only runs on the kind of computer it was built on.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const windows = process.platform === "win32";
const root = fileURLToPath(new URL("../..", import.meta.url));
const api = join(root, "api");
const work = join(api, "build");
const venv = join(work, "venv");
const out = join(root, "app/src-tauri/server");

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

function run(command, args, step) {
  console.log(`\n${step}…`);
  try {
    execFileSync(command, args, { cwd: api, stdio: "inherit" });
  } catch {
    fail(`${step} failed. The reason is above.`);
  }
}

const CHECK = "import sys; print('%d.%d' % sys.version_info[:2]); sys.exit(sys.version_info < (3, 12))";
const candidates = process.env.PYTHON ? [process.env.PYTHON] : ["python3.12", "python3.13", "python3", "python"];
const python = candidates.find((c) => spawnSync(c, ["-c", CHECK]).status === 0);
if (!python) fail(`Python 3.12 or newer is needed, and none was found (tried ${candidates.join(", ")}).\nGet it from https://www.python.org/downloads/ or set PYTHON to its path.`);

// Start clean, so a file from an older build can't end up in the app.
rmSync(work, { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

// cryptography has no ready-made download for Intel Macs, so pip compiles it there. OpenSSL goes inside it,
// because the packed server would otherwise hand it Python's older copy, and it wouldn't start.
if (process.platform === "darwin" && process.arch === "x64") process.env.OPENSSL_STATIC = "1";

// FundaOS as registered with Google and GitHub, so people who download the app can sign in to them. It ends up inside the
// installer, where anyone can read it. Both companies expect that of desktop apps.
const clients = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"].filter((name) => process.env[name]);
for (const name of clients) if (!/^[\w.-]+$/.test(process.env[name])) fail(`${name} doesn't look right. Copy it again.`);
writeFileSync(join(work, "clients.env"), clients.map((name) => `${name}=${process.env[name]}\n`).join(""));

const venvPython = join(venv, windows ? "Scripts/python.exe" : "bin/python");
run(python, ["-m", "venv", venv], "Preparing Python");
run(venvPython, ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", "requirements-local.txt", "pyinstaller==6.22.3"], "Installing what the server needs");
run(
  venvPython,
  [
    "-m", "PyInstaller", "--noconfirm", "--log-level", "WARN",
    "--name", "fundaos-server",
    "--paths", ".",
    "--collect-submodules", "app",
    "--hidden-import", "aiosqlite",
    "--hidden-import", "sqlalchemy.dialects.sqlite.aiosqlite",
    "--collect-data", "tzdata",
    "--collect-data", "app.logos",
    "--collect-data", "app.market",
    "--add-data", `${join(work, "clients.env")}:app`,
    "--exclude-module", "tkinter",
    "--distpath", join(work, "dist"), "--workpath", join(work, "work"), "--specpath", work,
    join(api, "app/local.py"),
  ],
  "Packing the server",
);
const built = join(work, "dist/fundaos-server");
if (!existsSync(join(built, windows ? "fundaos-server.exe" : "fundaos-server"))) fail("The packed server is missing.");
cpSync(built, out, { recursive: true, verbatimSymlinks: true });
rmSync(work, { recursive: true, force: true });

// Start it once from its final place, so a broken build fails here and not on a founder's computer.
const data = mkdtempSync(join(tmpdir(), "fundaos-check-"));
const check = spawnSync(join(out, windows ? "fundaos-server.exe" : "fundaos-server"), ["--data-dir", data, "--mode", "demo"], { input: "", encoding: "utf8", timeout: 120_000 });
rmSync(data, { recursive: true, force: true });
if (!/"port"/.test(check.stdout ?? "")) fail(`The packed server doesn't start:\n${check.stderr}`);
console.log(`\nServer ready in ${out}`);
