import { builtinRules } from "eslint/use-at-your-own-risk";

const restrictedImports = builtinRules.get("no-restricted-imports");

function literalSource(node) {
  const literal = Object.hasOwn(node, "source") ? node.source : node.argument?.literal;
  return literal?.type === "Literal" && typeof literal.value === "string" ? literal : undefined;
}

const importTypes = {
  meta: {
    type: "problem",
    docs: { description: "Applies the no-restricted-imports options to inline import types, such as type T = import(\"x\").T, which no-restricted-imports does not see." },
    schema: restrictedImports.meta.schema,
    messages: restrictedImports.meta.messages,
  },
  create(context) {
    const check = restrictedImports.create(context).TSImportEqualsDeclaration;
    if (check === undefined) return {};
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

const plugin = { rules: { "import-types": importTypes } };

export default plugin;
