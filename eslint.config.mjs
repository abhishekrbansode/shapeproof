import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["**/dist/**", "node_modules/**"],
  },
  {
    files: [
      "packages/*/src/**/*.{ts,tsx}",
      "packages/*/test/**/*.{ts,tsx}",
      "apps/web/src/**/*.{ts,tsx}",
      "apps/web/test/**/*.{ts,tsx}",
    ],
    extends: [eslint.configs.recommended, ...tseslint.configs.strict],
  },
);
