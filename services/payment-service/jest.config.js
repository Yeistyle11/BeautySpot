module.exports = {
  preset: "ts-jest",
  setupFiles: ["<rootDir>/../../packages/nest-common/test-setup.ts"],
  moduleFileExtensions: ["js", "json", "ts"],
  rootDir: ".",
  testRegex: ".*\.spec\.ts$",
  transform: {
    // Las dependencias de pdfkit (fontkit y compañía) solo se publican como
    // ESM, que el cargador de Jest no admite: se pasan a CommonJS sin
    // comprobar tipos.
    "node_modules/.+\.js$": [
      "ts-jest",
      { tsconfig: { allowJs: true }, isolatedModules: true },
    ],
    "^.+\.(t|j)s$": "ts-jest",
  },
  transformIgnorePatterns: [
    "node_modules/(?!(uuid|glob|path-scurry|lru-cache|minipass|rimraf|brace-expansion|@nestjs|@nestjs|@golevelup|@beautyspot|fontkit|@noble/ciphers|brotli|dfa|restructure|unicode-properties|unicode-trie|linebreak|png-js))",
  ],
  collectCoverageFrom: [
    "src/**/*.(t|j)s",
    "!src/**/*.dto.ts",
    "!src/**/*.entity.ts",
    "!src/orm-entities.ts",
    // Las migraciones son DDL: se validan ejecutándolas contra Postgres en los
    // tests de integración, no invocando up()/down() desde un unit test.
    "!src/migrations/**",
    "!src/data-source.ts",
    "!src/**/*.interface.ts",
    "!src/**/main.ts",
    "!src/**/common/**",
  ],
  coverageDirectory: "coverage",
  testEnvironment: "node",
  moduleDirectories: ["node_modules", "<rootDir>/../../node_modules"],
  moduleNameMapper: {
    "^@beautyspot/database$": "<rootDir>/../../packages/database/src",
    "^@beautyspot/shared-types$": "<rootDir>/../../packages/shared-types/src",
    "^@beautyspot/shared-utils$": "<rootDir>/../../packages/shared-utils/src",
    "^@beautyspot/event-types$": "<rootDir>/../../packages/event-types/src",
    "^@beautyspot/shared-constants$":
      "<rootDir>/../../packages/shared-constants/src",
    "^@beautyspot/nest-common$": "<rootDir>/../../packages/nest-common/src",
    "^@/(.*)$": "<rootDir>/$1",
    // La variante de Node lee sus datos con import.meta, que no se puede pasar
    // a CommonJS; la de navegador trae los mismos datos dentro del código.
    "^#binary-trie$":
      "<rootDir>/../../node_modules/unicode-properties/binaryTrie.browser.js",
  },
  setupFilesAfterEnv: ["<rootDir>/src/test/setup.ts"],
};
