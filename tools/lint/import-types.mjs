import { builtinRules } from "eslint/use-at-your-own-risk";

export const MISSING_LISTENER =
  "no-restricted-imports no longer has a TSImportEqualsDeclaration listener, so inline import types would go unchecked. Update tools/lint/import-types.mjs for this ESLint version.";

function literalSource(node) {
  const literal = Object.hasOwn(node, "source") ? node.source : node.argument?.literal;
  return literal?.type === "Literal" && typeof literal.value === "string" ? literal : undefined;
}

export function importTypesRule(restrictedImports) {
  return {
    meta: {
      type: "problem",
      docs: { description: "Applies the no-restricted-imports options to inline import types, such as type T = import(\"x\").T, which no-restricted-imports does not see." },
      schema: restrictedImports.meta.schema,
      messages: restrictedImports.meta.messages,
    },
    create(context) {
      const listeners = restrictedImports.create(context);
      if (Object.keys(listeners).length === 0) return {};
      const check = listeners.TSImportEqualsDeclaration;
      if (typeof check !== "function") throw new Error(MISSING_LISTENER);
      return {
        TSImportType(node) {
          const source = literalSource(node);
          if (source === undefined) return;
          check({
            type: "TSImportEqualsDeclaration",
            moduleReference: { type: "TSExternalModuleReference", expression: source },
            loc: node.loc,
            range: node.range,
            parent: node.parent,
          });
        },
      };
    },
  };
}

const plugin = { rules: { "import-types": importTypesRule(builtinRules.get("no-restricted-imports")) } };

export default plugin;
