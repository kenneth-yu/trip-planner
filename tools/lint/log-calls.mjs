const LOGGER_OBJECT = /^(logger|log)$|Logger$/;
const LOG_LEVEL = new Set(["trace", "debug", "info", "log", "warn", "error", "fatal"]);
const ID_NAME = /^(id|ids)$|[a-z0-9](Id|Ids)$/;
const COUNT_NAME = /^(count|length)$|[a-z0-9]Count$/;
const ERROR_FIELD_NAME = /^error(Name|Code)$/;
const ERROR_FIELD = new Set(["name", "code"]);
const ERROR_TEXT = new Set(["message", "stack"]);
const PASS_THROUGH = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "ChainExpression", "ParenthesizedExpression"]);

const ALLOWED =
  "fixed text, ids (a name that is id or ends in Id), counts (count, length or a name ending in Count), and an error's name or code (e.name or e.code of a caught error, or a field named errorName or errorCode)";

function loggerName(object) {
  if (object.type === "Identifier") return object.name;
  return object.type === "MemberExpression" && !object.computed && object.property.type === "Identifier" ? object.property.name : undefined;
}

function isStreamWrite(callee) {
  const stream = callee.object;
  return (
    callee.property.name === "write" &&
    stream.type === "MemberExpression" &&
    !stream.computed &&
    stream.object.type === "Identifier" &&
    stream.object.name === "process" &&
    stream.property.type === "Identifier" &&
    (stream.property.name === "stdout" || stream.property.name === "stderr")
  );
}

function isLogCall(node, streams) {
  const callee = node.callee;
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return false;
  if (streams && isStreamWrite(callee)) return true;
  const name = loggerName(callee.object);
  if (name === "console") return true;
  return name !== undefined && LOGGER_OBJECT.test(name) && LOG_LEVEL.has(callee.property.name);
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
      data: `A log call carries only ${ALLOWED}. This value could be stored or typed text: log an id or a count instead, or write the words out as fixed text. See docs/SECURITY.md, rule 4.`,
    },
    schema: [
      {
        type: "object",
        properties: {
          streams: { type: "boolean" },
          formatters: {
            type: "array",
            items: { type: "object", properties: { name: { type: "string" }, from: { type: "string" } }, required: ["name", "from"], additionalProperties: false },
          },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const streams = context.options[0]?.streams ?? false;
    const formatters = context.options[0]?.formatters ?? [];

    function isVettedFormatter(call) {
      const callee = call.callee;
      if (callee.type !== "Identifier") return false;
      const formatter = formatters.find((f) => f.name === callee.name);
      if (!formatter) return false;
      for (let scope = context.sourceCode.getScope(callee); scope; scope = scope.upper) {
        const variable = scope.set.get(callee.name);
        if (!variable) continue;
        return variable.defs.some((d) => {
          if (d.type !== "ImportBinding" || d.node.type !== "ImportSpecifier" || d.node.imported.type !== "Identifier" || d.node.imported.name !== formatter.name) return false;
          const source = d.parent.source.value;
          return source === formatter.from || source.endsWith(`/${formatter.from}`);
        });
      }
      return false;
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
        case "CallExpression":
          if (isVettedFormatter(node)) return;
          break;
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

    return {
      CallExpression(node) {
        if (!isLogCall(node, streams)) return;
        for (const argument of node.arguments) check(argument);
      },
    };
  },
};

const plugin = { rules: { "no-data": logCalls } };

export default plugin;
