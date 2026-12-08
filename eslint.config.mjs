import js from "@eslint/js";
import tseslint from "typescript-eslint";
import noUnsanitized from "eslint-plugin-no-unsanitized";
import security from "eslint-plugin-security";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["build.mjs"]
        },
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: {
      "no-unsanitized": noUnsanitized,
      security
    },
    rules: {
      "no-unsanitized/method": "error",
      "no-unsanitized/property": "error",
      "security/detect-eval-with-expression": "error",
      "security/detect-new-buffer": "error",
      "security/detect-non-literal-regexp": "warn",
      "security/detect-unsafe-regex": "error",
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-restricted-properties": [
        "error",
        {
          property: "innerHTML",
          message: "Use textContent and safe DOM APIs instead of innerHTML."
        },
        {
          property: "outerHTML",
          message: "Use textContent and safe DOM APIs instead of outerHTML."
        },
        {
          property: "insertAdjacentHTML",
          message: "Use createElement and appendChild instead of insertAdjacentHTML."
        },
        {
          object: "document",
          property: "write",
          message: "document.write is forbidden."
        },
        {
          object: "document",
          property: "writeln",
          message: "document.writeln is forbidden."
        }
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='setTimeout'] > Literal:first-child[value]",
          message: "String arguments to setTimeout are forbidden."
        },
        {
          selector: "CallExpression[callee.name='setInterval'] > Literal:first-child[value]",
          message: "String arguments to setInterval are forbidden."
        }
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error"
    }
  },
  {
    files: ["build.mjs"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      globals: {
        console: "readonly"
      }
    }
  },
  {
    files: ["tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off"
    }
  }
);
