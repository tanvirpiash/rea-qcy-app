import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import config from "../app.json";
import { signingProblem } from "./build-apk";

const { applySigning } = require("../plugins/withReleaseSigning");
const { setDarkWindowBackground } = require("../plugins/withQcyNative");
const { setBuildCache } = require("../plugins/withGradleBuildCache");

const GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
        }
    }
}
`;

test("release signing replaces the debug key, and only on release", () => {
  const signed = applySigning(GRADLE);
  expect(signed).toContain("signingConfig signingConfigs.release");
  expect(signed.match(/signingConfig signingConfigs\.debug/g)).toHaveLength(1);
});

test("release signing is idempotent", () => {
  const signed = applySigning(GRADLE);
  expect(applySigning(signed)).toBe(signed);
});

test("release signing still refuses a template it does not know", () => {
  expect(() => applySigning("android {}\n")).toThrow("template changed");
});

test("the dark window background goes in as activityBackground", () => {
  const colors = setDarkWindowBackground({ resources: {} });
  expect(colors.resources.color).toContainEqual({
    $: { name: "activityBackground" },
    _: "#0B0D10",
  });
});

test("backups are off: a reinstall has to be a clean slate", () => {
  expect(config.expo.android.allowBackup).toBe(false);
});

test("every embedded font exists and is named after its family token", () => {
  const entry = config.expo.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-font",
  ) as unknown as [string, { fonts: string[] }];
  const fonts = entry[1].fonts;
  expect(fonts.map((font) => font.split("/").at(-1))).toEqual([
    "Manrope_500Medium.ttf",
    "Manrope_600SemiBold.ttf",
    "Manrope_700Bold.ttf",
  ]);
  for (const font of fonts) expect(existsSync(join(import.meta.dir, "..", font))).toBe(true);
});

describe("signingProblem", () => {
  const dir = mkdtempSync(join(tmpdir(), "qcy-signing-"));
  const properties = join(dir, "signing.properties");
  const keystore = join(dir, "release.keystore");

  test("reports a missing file", () => {
    expect(signingProblem(join(dir, "nothing"))).toContain("not found");
  });

  test("reports missing keys by name, and no values", () => {
    writeFileSync(properties, `storeFile=${keystore}\nstorePassword=secret\n`);
    const problem = signingProblem(properties);
    expect(problem).toContain("keyAlias, keyPassword");
    expect(problem).not.toContain("secret");
  });

  test("reports a missing keystore", () => {
    writeFileSync(
      properties,
      `storeFile=${keystore}\nstorePassword=a\nkeyAlias=b\nkeyPassword=c\n`,
    );
    expect(signingProblem(properties)).toContain("Keystore not found");
  });

  test("passes a complete setup", () => {
    writeFileSync(keystore, "");
    expect(signingProblem(properties)).toBeNull();
  });
});

test("the Gradle build cache is on, set once, with the other properties kept", () => {
  const before = [
    { type: "comment", value: "Project-wide Gradle settings." },
    { type: "property", key: "org.gradle.parallel", value: "true" },
    { type: "property", key: "org.gradle.caching", value: "false" },
  ];
  const after = setBuildCache(before);
  expect(after.filter((p: { key?: string }) => p.key === "org.gradle.caching")).toEqual([
    { type: "property", key: "org.gradle.caching", value: "true" },
  ]);
  expect(after).toContainEqual(before[0]);
  expect(after).toContainEqual(before[1]);
});

test("the build cache plugin is in the app config", () => {
  expect(config.expo.plugins).toContain("./plugins/withGradleBuildCache");
});
