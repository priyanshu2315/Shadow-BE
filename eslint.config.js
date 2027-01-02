import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "coverage/**"] },
  js.configs.recommended,
  { files: ["public/**/*.js", "tests/photo-studio.test.js"], languageOptions: { globals: globals.browser } },
  {
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "Read settings from src/config/env.js." },
      ],
    },
  },
  {
    files: ["src/config/env.js", "prisma.config.js", "scripts/run-tests.js", "tests/**"],
    rules: { "no-restricted-properties": "off" },
  },
];
