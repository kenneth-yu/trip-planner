const LOGGER_OBJECT = /^(logger|log)$|Logger$/;
const LOGGER_METHOD = new Set(["trace", "debug", "info", "log", "warn", "error", "fatal", "child"]);
const ID_NAME = /^(id|ids)$|[a-z0-9](Id|Ids)$/;
const COUNT_NAME = /^(count|length)$|[a-z0-9]Count$/;
const ERROR_FIELD_NAME = /^error(Name|Code)$/;
const ERROR_FIELD = new Set(["name", "code"]);
const ERROR_TEXT = new Set(["message", "stack"]);
const PASS_THROUGH = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "ChainExpression", "ParenthesizedExpression"]);

const ALLOWED =
  "fixed text, ids (a name that is id or ends in Id), counts (count, length or a name ending in Count), and an error's name or code (e.name or e.code of a caught error, or a field named errorName or errorCode)";

const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self", "global"]);
const STREAMS = new Set(["stdout", "stderr"]);
const SPY = new Set(["vi", "jest"]);
const CONSOLE_MODULES = new Set(["console", "node:console"]);
const PROCESS_MODULES = new Set(["process", "node:process"]);
const PROCESS_LOGGERS = new Set(["stdout", "stderr", "emitWarning"]);

function isGlobalName(node, name) {
  if (node.type === "Identifier") return node.name === name;
  return node.type === "MemberExpression" && !node.computed && node.object.type === "Identifier" && GLOBAL_OBJECTS.has(node.object.name) && node.property.type === "Identifier" && node.property.name === name;
}

function loggerName(object) {
  if (isGlobalName(object, "console")) return "console";
  if (object.type === "Identifier") return object.name;
  return object.type === "MemberExpression" && !object.computed && object.property.type === "Identifier" ? object.property.name : undefined;
}

function isStreamWrite(callee) {
  const stream = callee.object;
  return (
    callee.property.name === "write" &&
    stream.type === "MemberExpression" &&
    !stream.computed &&
    isGlobalName(stream.object, "process") &&
    stream.property.type === "Identifier" &&
    STREAMS.has(stream.property.name)
  );
}

function isWarning(callee) {
  return callee.property.name === "emitWarning" && isGlobalName(callee.object, "process");
}

function isLogCall(node, streams) {
  const callee = node.callee;
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return false;
  if (streams && (isStreamWrite(callee) || isWarning(callee))) return true;
  const name = loggerName(callee.object);
  if (name === "console") return true;
  return name !== undefined && LOGGER_OBJECT.test(name) && LOGGER_METHOD.has(callee.property.name);
}

function isCalleeOf(member) {
  return member.parent.type === "CallExpression" && member.parent.callee === member;
}

function isNonComputedMember(node, object) {
  return node.type === "MemberExpression" && node.object === object && !node.computed && node.property.type === "Identifier";
}

function isSpiedOn(node) {
  const call = node.parent;
  if (call.type !== "CallExpression" || call.arguments[0] !== node) return false;
  const callee = call.callee;
  return isNonComputedMember(callee, callee.object) && callee.object.type === "Identifier" && SPY.has(callee.object.name) && callee.property.name === "spyOn";
}

function isDirectConsoleCall(node) {
  const member = node.parent;
  return isNonComputedMember(member, node) && isCalleeOf(member);
}

function isDirectStreamUse(node) {
  const member = node.parent;
  if (member.type !== "MemberExpression" || member.object !== node) return false;
  if (member.computed) return false;
  if (member.property.type !== "Identifier" || !PROCESS_LOGGERS.has(member.property.name)) return true;
  if (member.property.name === "emitWarning") return isCalleeOf(member);
  const write = member.parent;
  return isNonComputedMember(write, member) && write.property.name === "write" && isCalleeOf(write);
}

function isStreamSafeDeclaration(declarator) {
  if (declarator.id.type !== "ObjectPattern") return false;
  return declarator.id.properties.every((p) => p.type === "Property" && !p.computed && p.key.type === "Identifier" && !PROCESS_LOGGERS.has(p.key.name));
}

function isDirectProcessUse(node) {
  const parent = node.parent;
  if (parent.type === "VariableDeclarator" && parent.init === node) return isStreamSafeDeclaration(parent);
  return isDirectStreamUse(node) || isSpiedOn(node);
}

function propertyName(member) {
  return !member.computed && member.property.type === "Identifier" ? member.property.name : undefined;
}

const logCalls = {
  meta: {
    type: "problem",
    docs: { description: `A log call carries only ${ALLOWED}. Never an error's message or stack, a caught error passed whole, or any other value, which can be stored or typed text.` },
    messages: {
      errorText:
        "Do not log an error's message or stack: it can carry stored text, typed text or query values. Log the error name and an id, never its message, for example `Delete failed`, { tripId, error: e instanceof Error ? e.name : \"unknown\" }. See docs/SECURITY.md, rule 4.",
      wholeError:
        "Do not log a caught error whole: Next prints its message, cause and query values. Log the error name and an id, never its message, for example e instanceof Error ? e.name : \"unknown\". See docs/SECURITY.md, rule 4.",
      indirect:
        'Call the logger directly, as console.error("fixed text", { tripId }) (or process.stderr.write("fixed text") where stream writes are checked). Importing or re-exporting console (or process, where streams are checked), passing it as a value, aliasing or destructuring it (also from globalThis), computed access, .call, .apply, .bind or Reflect.apply hide the call from this check, so its arguments could carry an error or typed text. Harmless reads such as process.stdout.isTTY or typeof console are reported too: restructure the code rather than work around the rule. See docs/SECURITY.md, rule 4.',
      data: `A log call carries only ${ALLOWED}. This value could be stored or typed text: log an id or a count instead, or write the words out as fixed text. See docs/SECURITY.md, rule 4.`,
    },
    schema: [
      {
        type: "object",
        properties: {
          streams: { type: "boolean" },
          formatters: {
            type: "array",
            items: {
              type: "object",
              properties: { name: { type: "string" }, from: { type: "string" }, formats: { type: "integer", minimum: 0 } },
              required: ["name", "from", "formats"],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const streams = context.options[0]?.streams ?? false;
    const formatters = context.options[0]?.formatters ?? [];

    function vettedFormatter(call) {
      const callee = call.callee;
      if (callee.type !== "Identifier") return undefined;
      const formatter = formatters.find((f) => f.name === callee.name);
      if (!formatter) return undefined;
      for (let scope = context.sourceCode.getScope(callee); scope; scope = scope.upper) {
        const variable = scope.set.get(callee.name);
        if (!variable) continue;
        const imported = variable.defs.some((d) => {
          if (d.type !== "ImportBinding" || d.node.type !== "ImportSpecifier" || d.node.imported.type !== "Identifier" || d.node.imported.name !== formatter.name) return false;
          return d.parent.source.value === formatter.from;
        });
        return imported ? formatter : undefined;
      }
      return undefined;
    }

    function isCaughtError(identifier) {
      for (let scope = context.sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const variable = scope.set.get(identifier.name);
        if (variable) return variable.defs.some((d) => d.type === "CatchClause");
      }
      return false;
    }

    function isAllowedName(name) {
      return ID_NAME.test(name) || COUNT_NAME.test(name) || ERROR_FIELD_NAME.test(name);
    }

    function check(node) {
      if (PASS_THROUGH.has(node.type)) return check(node.expression);
      switch (node.type) {
        case "Literal":
          return;
        case "TemplateLiteral":
          for (const expression of node.expressions) check(expression);
          return;
        case "BinaryExpression":
          if (node.operator !== "+") break;
          check(node.left);
          check(node.right);
          return;
        case "ConditionalExpression":
          check(node.consequent);
          check(node.alternate);
          return;
        case "LogicalExpression":
          check(node.left);
          check(node.right);
          return;
        case "ObjectExpression":
          for (const property of node.properties) {
            if (property.type !== "Property" || property.computed) context.report({ node: property, messageId: "data" });
            else check(property.value);
          }
          return;
        case "Identifier":
          if (isCaughtError(node)) context.report({ node, messageId: "wholeError" });
          else if (!isAllowedName(node.name)) context.report({ node, messageId: "data" });
          return;
        case "CallExpression": {
          const formatter = vettedFormatter(node);
          if (!formatter) break;
          node.arguments.forEach((argument, index) => {
            if (index !== formatter.formats) check(argument);
          });
          return;
        }
        case "MemberExpression": {
          const name = propertyName(node);
          if (name !== undefined && ERROR_TEXT.has(name)) context.report({ node, messageId: "errorText" });
          else if (name !== undefined && ERROR_FIELD.has(name) && node.object.type === "Identifier" && isCaughtError(node.object)) return;
          else if (name === undefined || !isAllowedName(name)) context.report({ node, messageId: "data" });
          return;
        }
      }
      context.report({ node, messageId: "data" });
    }

    function globalUses(scope, name) {
      const uses = scope.through.filter((r) => r.identifier.name === name).map((r) => r.identifier);
      const declared = scope.set.get(name);
      if (declared && declared.defs.length === 0) uses.push(...declared.references.map((r) => r.identifier));
      return uses;
    }

    function usesOf(scope, watched) {
      const uses = new Map(watched.map((name) => [name, globalUses(scope, name)]));
      const indirect = (node) => context.report({ node, messageId: "indirect" });
      for (const globalObject of GLOBAL_OBJECTS) {
        for (const identifier of globalUses(scope, globalObject)) {
          const parent = identifier.parent;
          if (parent.type === "MemberExpression" && parent.object === identifier) {
            const key = parent.property;
            if (!parent.computed) {
              if (key.type === "Identifier" && uses.has(key.name)) uses.get(key.name).push(parent);
            } else if (key.type !== "Literal" || typeof key.value !== "string" || uses.has(key.value)) indirect(parent);
          } else if (parent.type === "VariableDeclarator" && parent.init === identifier) {
            const pattern = parent.id;
            if (pattern.type !== "ObjectPattern" || pattern.properties.some((p) => p.type !== "Property" || p.computed || (p.key.type === "Identifier" && uses.has(p.key.name)))) indirect(identifier);
          } else if (parent.type === "AssignmentExpression" && parent.right === identifier) indirect(identifier);
        }
      }
      return uses;
    }

    function isWatchedModule(source) {
      return typeof source === "string" && (CONSOLE_MODULES.has(source) || (streams && PROCESS_MODULES.has(source)));
    }

    function checkProcessImport(node) {
      if (!streams || !PROCESS_MODULES.has(node.source.value)) return false;
      return node.specifiers.some((s) => s.type !== "ImportSpecifier" || s.imported.type !== "Identifier" || PROCESS_LOGGERS.has(s.imported.name));
    }

    function isTypeOnly(node) {
      return node.importKind === "type" || node.exportKind === "type";
    }

    function reexportsLogger(node) {
      if (!node.source || isTypeOnly(node)) return false;
      const source = node.source.value;
      if (CONSOLE_MODULES.has(source)) return true;
      if (!streams || !PROCESS_MODULES.has(source)) return false;
      if (node.type === "ExportAllDeclaration") return true;
      return node.specifiers.some((s) => s.exportKind !== "type" && (s.local.type !== "Identifier" || s.local.name === "default" || PROCESS_LOGGERS.has(s.local.name)));
    }

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === "Identifier" && callee.name === "require" && node.arguments[0]?.type === "Literal" && isWatchedModule(node.arguments[0].value)) {
          context.report({ node, messageId: "indirect" });
          return;
        }
        if (!isLogCall(node, streams)) return;
        for (const argument of node.arguments) check(argument);
      },
      ImportDeclaration(node) {
        if (isTypeOnly(node)) return;
        if (CONSOLE_MODULES.has(node.source.value) || checkProcessImport(node)) context.report({ node, messageId: "indirect" });
      },
      ExportNamedDeclaration(node) {
        if (reexportsLogger(node)) context.report({ node, messageId: "indirect" });
      },
      ExportAllDeclaration(node) {
        if (reexportsLogger(node)) context.report({ node, messageId: "indirect" });
      },
      ImportExpression(node) {
        if (node.source.type !== "Literal" || isWatchedModule(node.source.value)) context.report({ node, messageId: "indirect" });
      },
      "Program:exit"(program) {
        const globalScope = context.sourceCode.scopeManager.globalScope ?? context.sourceCode.getScope(program);
        const uses = usesOf(globalScope, streams ? ["console", "process"] : ["console"]);
        for (const use of uses.get("console") ?? []) {
          if (!isDirectConsoleCall(use) && !isSpiedOn(use)) context.report({ node: use, messageId: "indirect" });
        }
        for (const use of uses.get("process") ?? []) {
          if (!isDirectProcessUse(use)) context.report({ node: use, messageId: "indirect" });
        }
      },
    };
  },
};

const plugin = { rules: { "no-data": logCalls } };

export default plugin;
