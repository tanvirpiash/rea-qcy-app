/**
 * The only way to build a release. Bumps the patch version and versionCode in app.json, runs a
 * clean prebuild and Gradle, then copies the APK to ../dist/qcy-app-v<version>.apk.
 *
 *   bun run build:apk
 *
 * A failed build keeps the bumped version, since every attempt that produced nothing is harmless
 * and a skipped number is better than two different APKs sharing one.
 */
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const APP = join(import.meta.dir, "..");
const CONFIG = join(APP, "app.json");
const JDK = "/home/linuxbrew/.linuxbrew/opt/openjdk@17";
const SDK = join(homedir(), "Android/Sdk");

export function bumpPatch(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Unexpected version: ${version}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
    env: {
      ...process.env,
      JAVA_HOME: JDK,
      ANDROID_HOME: SDK,
      ANDROID_SDK_ROOT: SDK,
      PATH: `${JDK}/bin:${process.env.PATH}`,
    },
  });
  if (result.exitCode !== 0) throw new Error(`Failed: ${command.join(" ")}`);
}

if (import.meta.main) {
  const config = JSON.parse(readFileSync(CONFIG, "utf8"));
  const version = bumpPatch(config.expo.version);
  config.expo.version = version;
  config.expo.android.versionCode = (config.expo.android.versionCode ?? 1) + 1;
  writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`Building v${version} (${config.expo.android.versionCode})`);

  run(["bunx", "expo", "prebuild", "--platform", "android", "--clean", "--no-install"], APP);
  run(["./gradlew", "assembleRelease", "--no-daemon", "--console=plain"], join(APP, "android"));

  const output = join(APP, "android/app/build/outputs/apk/release/app-release.apk");
  const dist = join(APP, "..", "dist");
  const target = join(dist, `qcy-app-v${version}.apk`);
  mkdirSync(dist, { recursive: true });
  copyFileSync(output, target);
  console.log(`${target} (${(statSync(target).size / 1e6).toFixed(1)} MB)`);
}
