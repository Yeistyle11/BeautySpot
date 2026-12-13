module.exports = {
  displayName: "dlq",
  preset: "ts-jest",
  rootDir: ".",
  testRegex: ".*\\.spec\\.ts$",
  moduleFileExtensions: ["js", "json", "ts"],
  testEnvironment: "node",
  // El CLI solo conecta y reparte; lo que decide está en mensajes.ts.
  collectCoverageFrom: ["src/**/*.ts", "!src/**/*.spec.ts", "!src/index.ts"],
  moduleNameMapper: {
    "^@beautyspot/event-types$": "<rootDir>/../../packages/event-types/src",
  },
};
