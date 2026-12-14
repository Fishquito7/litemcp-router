import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import type { ToolDefinition } from "../types.js";
import type { SchemaDistiller } from "./schemaDistiller.js";

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  compactHint?: string;
}

/**
 * Local millisecond JSON Schema argument pre-validator using Ajv.
 * Intercepts malformed calls BEFORE waking dormant downstream MCP subprocesses.
 */
export class ArgValidator {
  private readonly ajv: Ajv;
  private readonly validatorCache = new Map<string, ValidateFunction>();
  private readonly distiller: SchemaDistiller;

  constructor(distiller: SchemaDistiller) {
    this.distiller = distiller;
    this.ajv = new Ajv({
      allErrors: true,
      coerceTypes: false,
      useDefaults: false,
      strict: false,
      validateFormats: false
    });
  }

  private getCacheKey(tool: ToolDefinition): string {
    if (!tool.isCustom) return tool.toolId;
    return `${tool.ownerUserId ?? "u"}:${tool.customServerId ?? tool.serverId}:${tool.toolId}:${JSON.stringify(tool.inputSchema)}`;
  }

  private getCompiledValidator(tool: ToolDefinition): ValidateFunction {
    const key = this.getCacheKey(tool);
    let fn = this.validatorCache.get(key);
    if (!fn) {
      fn = this.ajv.compile(tool.inputSchema);
      if (this.validatorCache.size > 2000) {
        this.validatorCache.clear();
      }
      this.validatorCache.set(key, fn);
    }
    return fn;
  }

  private formatError(err: ErrorObject): string {
    const path = err.instancePath ? err.instancePath.replace(/^\//, "").replace(/\//g, ".") : "(root)";
    if (err.keyword === "required") {
      const missing = (err.params as { missingProperty?: string }).missingProperty ?? "unknown";
      return `Missing required parameter '${missing}'`;
    }
    if (err.keyword === "type") {
      const expected = (err.params as { type?: string }).type ?? "valid type";
      return `Field '${path}' must be of type ${expected}`;
    }
    if (err.keyword === "enum") {
      const allowed = (err.params as { allowedValues?: unknown[] }).allowedValues ?? [];
      return `Field '${path}' must be one of [${allowed.map((v) => JSON.stringify(v)).join(", ")}]`;
    }
    if (err.keyword === "additionalProperties") {
      const extra = (err.params as { additionalProperty?: string }).additionalProperty ?? "unknown";
      return `Unexpected parameter '${extra}' is not allowed`;
    }
    if (err.keyword === "minimum" || err.keyword === "maximum" || err.keyword === "minLength") {
      return `Field '${path}' ${err.message ?? "violates range constraint"}`;
    }
    return `Field '${path}': ${err.message ?? "invalid value"}`;
  }

  validate(tool: ToolDefinition, args: Record<string, unknown>): ValidationResult {
    const fn = this.getCompiledValidator(tool);
    const valid = Boolean(fn(args));
    if (valid) {
      return { valid: true, errors: [] };
    }

    const errors = (fn.errors ?? []).slice(0, 5).map((e) => this.formatError(e));
    const sig = this.distiller.distillSignature(tool);
    const compactHint = [
      `[ArgValidationFailed] Blocked before waking downstream server '${tool.serverId}'.`,
      `Errors: ${errors.join("; ")}`,
      `Expected signature: ${sig}`,
      `Fix arguments and retry call_tool({ tool_id: "${tool.toolId}", args: { ... } }).`
    ].join("\n");

    return {
      valid: false,
      errors,
      compactHint
    };
  }
}
