const { withGradleProperties } = require("expo/config-plugins");

// Every build runs a clean prebuild, which deletes android/ and the project's own build output, so
// each one used to compile every library from scratch. Gradle's build cache lives in ~/.gradle and
// survives that: a library whose inputs did not change is restored instead of compiled.
const KEY = "org.gradle.caching";

function setBuildCache(properties) {
  return [
    ...properties.filter((item) => !(item.type === "property" && item.key === KEY)),
    { type: "property", key: KEY, value: "true" },
  ];
}

module.exports = function withGradleBuildCache(config) {
  return withGradleProperties(config, (next) => {
    next.modResults = setBuildCache(next.modResults);
    return next;
  });
};
module.exports.setBuildCache = setBuildCache;
