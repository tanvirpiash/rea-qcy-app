/**
 * Every name a test may mock on a shared module. `mock.module` lasts for the whole `bun test`
 * process and the first mock of a module fixes its export list, so a later file naming anything
 * else fails to load. Each mock spreads its shape and overrides what it needs.
 */

const unused = (): never => {
  throw new Error("Not mocked by this test");
};

export const fileSystemShape = { Directory: {}, File: class {}, Paths: {} };

export const dbShape = {
  getRepos: unused,
  getWireDb: unused,
  onDatabaseReplaced: (_listener: () => unknown) => undefined as void,
};
