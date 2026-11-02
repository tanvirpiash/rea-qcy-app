const { withAppBuildGradle } = require("expo/config-plugins");

// The key must never change: an APK signed differently cannot update the installed app, and the
// uninstall that forces wipes the health database. So the release build reads one keystore kept
// outside the project, and fails rather than fall back to the template's debug key.
const SIGNING_CONFIG = `        release {
            def signingFile = new File(System.getProperty("user.home"), ".config/qcy-app/signing.properties")
            if (signingFile.exists()) {
                def signing = new Properties()
                signingFile.withInputStream { signing.load(it) }
                storeFile new File(signing.getProperty("storeFile"))
                storePassword signing.getProperty("storePassword")
                keyAlias signing.getProperty("keyAlias")
                keyPassword signing.getProperty("keyPassword")
            }
        }
`;

function applySigning(gradle) {
  // Already done: a prebuild without --clean runs this on its own earlier output.
  if (gradle.includes("signingConfig signingConfigs.release")) {
    return gradle;
  }
  const withConfig = gradle.replace(/signingConfigs \{\n/, (match) => match + SIGNING_CONFIG);
  const release = /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (withConfig === gradle || !release.test(withConfig)) {
    throw new Error("withReleaseSigning: the app build.gradle template changed");
  }
  return withConfig.replace(release, "$1signingConfig signingConfigs.release");
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (next) => {
    next.modResults.contents = applySigning(next.modResults.contents);
    return next;
  });
};
module.exports.applySigning = applySigning;
