/**
 * The only way to build. Bumps the patch version and versionCode in app.json, sets package.json to
 * the same version, runs a clean prebuild and Gradle, all on Bun, then copies the APK to
 * ../dist/qcy-app-v<version>.apk.
 *
 *   bun run build:apk   release
 *   bun run build:dev   development build, ../dist/qcy-app-v<version>-dev.apk
 *
 * A failed build keeps the bumped version, since every attempt that produced nothing is harmless
 * and a skipped number is better than two different APKs sharing one.
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const APP = join(import.meta.dir, "..");
const CONFIG = join(APP, "app.json");
const PACKAGE = join(APP, "package.json");
const JDK = "/home/linuxbrew/.linuxbrew/opt/openjdk@17";
const SDK = join(homedir(), "Android/Sdk");
const SIGNING = join(homedir(), ".config/qcy-app/signing.properties");
const SIGNING_KEYS = ["storeFile", "storePassword", "keyAlias", "keyPassword"];

export function bumpPatch(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Unexpected version: ${version}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

/**
 * Why a release cannot be signed, null when it can. The Gradle block skips a missing file so debug
 * builds work, which would otherwise only show up as a missing APK at the very end.
 */
export function signingProblem(path = SIGNING): string | null {
  if (!existsSync(path)) return `Signing file not found: ${path}`;
  const entries = new Map(
    readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.split("=", 2).map((part) => part.trim()))
      .filter(([key, value]) => key && value)
      .map(([key, value]) => [key, value]),
  );
  const missing = SIGNING_KEYS.filter((key) => !entries.has(key));
  if (missing.length > 0) return `${path} is missing: ${missing.join(", ")}`;
  const keystore = entries.get("storeFile")!;
  return existsSync(keystore) ? null : `Keystore not found: ${keystore}`;
}

/**
 * A `node` that runs Bun, first on the build's PATH, so the CLI's shebang and every `node` call
 * Gradle and its plugins make (autolinking, codegen, the JS bundle) run on Bun. A script, not a
 * symlink: Bun started under the name `node` drops the first argument after `-e`, which is where
 * Gradle passes the project root, while plain `bun -e` gives Node's argv. `--version` answers with
 * the Node version Bun implements, since Bun's own version would fail a Node version check.
 */
export function bunAsNode(dir = join(tmpdir(), "qcy-build-node"), bun = process.execPath): string {
  mkdirSync(dir, { recursive: true });
  const shim = join(dir, "node");
  writeFileSync(
    shim,
    `#!/bin/sh\ncase "$1" in --version|-v) exec "${bun}" -p process.version ;; esac\nexec "${bun}" "$@"\n`,
  );
  chmodSync(shim, 0o755);
  return dir;
}

function run(command: string[], cwd: string, node: string): void {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
    env: {
      ...process.env,
      JAVA_HOME: JDK,
      ANDROID_HOME: SDK,
      ANDROID_SDK_ROOT: SDK,
      PATH: `${JDK}/bin:${node}:${process.env.PATH}`,
    },
  });
  if (result.exitCode !== 0) throw new Error(`Failed: ${command.join(" ")}`);
}

if (import.meta.main) {
  const dev = process.argv.includes("--dev");
  // Before the version bump, so a build that cannot sign changes nothing.
  const problem = dev ? null : signingProblem();
  if (problem) throw new Error(problem);
  const node = bunAsNode();

  const config = JSON.parse(readFileSync(CONFIG, "utf8"));
  const version = bumpPatch(config.expo.version);
  config.expo.version = version;
  config.expo.android.versionCode = (config.expo.android.versionCode ?? 1) + 1;
  writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  // The owner wants both files on one version, always.
  const pkg = JSON.parse(readFileSync(PACKAGE, "utf8"));
  pkg.version = version;
  writeFileSync(PACKAGE, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`Building v${version} (${config.expo.android.versionCode})`);

  run(
    ["bunx", "--bun", "expo", "prebuild", "--platform", "android", "--clean", "--no-install"],
    APP,
    node,
  );
  const variant = dev ? "debug" : "release";
  const task = dev ? "assembleDebug" : "assembleRelease";
  // The daemon stays up between builds, so the next one skips starting and warming a JVM. It sees
  // this build's environment each time, so the JDK and the Bun shim still apply.
  run(["./gradlew", task, "--console=plain"], join(APP, "android"), node);

  const output = join(APP, `android/app/build/outputs/apk/${variant}/app-${variant}.apk`);
  const dist = join(APP, "..", "dist");
  const target = join(dist, `qcy-app-v${version}${dev ? "-dev" : ""}.apk`);
  mkdirSync(dist, { recursive: true });
  copyFileSync(output, target);
  console.log(`${target} (${(statSync(target).size / 1e6).toFixed(1)} MB)`);
}
