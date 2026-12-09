import type { Rule } from "eslint";

export declare const MISSING_LISTENER: string;

export declare function importTypesRule(restrictedImports: Rule.RuleModule): Rule.RuleModule;

declare const plugin: { rules: { "import-types": Rule.RuleModule } };

export default plugin;
