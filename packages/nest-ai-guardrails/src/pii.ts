import { Injectable } from '@nestjs/common';

export type PiiType =
  | 'email'
  | 'phone'
  | 'credit_card'
  | 'ssn'
  | 'iban'
  | 'ip_address'
  | 'api_key';

export interface PiiRule {
  /** Category identifier (e.g. `'email'`, `'api_key'`, or a custom name like `'employee_id'`) */
  type: string;
  /** Regular expression to locate candidate matches */
  pattern: RegExp;
  /** Optional validator to eliminate false positives (e.g. Luhn check) */
  validate?: (match: string) => boolean;
  /** Placeholder prefix (defaults to `type.toUpperCase()`) */
  label?: string;
}

export interface PiiFinding {
  type: string;
  value: string;
  placeholder: string;
  start: number;
  end: number;
}

export interface PiiRedactOptions {
  /** Built-in PII types to enable. Defaults to all built-in types. */
  types?: PiiType[];
  /** Built-in PII types to exclude. */
  excludeTypes?: PiiType[];
  /** Additional custom regex rules. */
  customRules?: PiiRule[];
  /**
   * `'placeholder'` replaces matches with reversible tokens like `[EMAIL_1]`.
   * `'mask'` replaces matches with fixed mask characters (e.g. `***`).
   */
  maskStrategy?: 'placeholder' | 'mask';
  /** Mask string when `maskStrategy === 'mask'`. Defaults to `'[REDACTED]'`. */
  maskReplacement?: string;
  /** When using `redactObject`, only redact keys whose name is in this list (if provided). */
  fields?: string[];
  /** When using `redactObject`, skip keys whose name is in this list. */
  ignoreFields?: string[];
}

export interface PiiRedactResult {
  redactedText: string;
  findings: PiiFinding[];
  /** Restore reversible placeholders in an output string back to their original values. */
  restore: (output: string) => string;
}

export interface PiiRedactObjectResult<T> {
  redacted: T;
  findings: PiiFinding[];
  /** Restore reversible placeholders in a string or nested object back to their original values. */
  restore: <U>(output: U) => U;
}

/**
 * Standard Luhn algorithm validation for credit/debit card numbers (13–19 digits).
 */
export function isValidLuhn(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;

  let sum = 0;
  let shouldDouble = false;

  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  return sum % 10 === 0;
}

/**
 * Validates IBAN format and ISO 7064 Mod-97-10 checksum.
 */
export function isValidIban(value: string): boolean {
  const cleaned = value.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(cleaned)) return false;

  const rearranged = cleaned.slice(4) + cleaned.slice(0, 4);
  let remainder = 0;

  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55; // A=10 .. Z=35
      remainder = (remainder * 100 + val) % 97;
    } else {
      return false;
    }
  }

  return remainder === 1;
}

/**
 * Validates an IPv4 address (each octet 0..255).
 */
export function isValidIpv4(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

const BUILTIN_RULES: Record<PiiType, PiiRule[]> = {
  api_key: [
    {
      type: 'api_key',
      label: 'API_KEY',
      // OpenAI, Anthropic, AWS Access Keys, GitHub tokens, JWTs, Bearer tokens
      pattern:
        /\b(?:sk-(?:proj-|svcacct-|admin-|ant-)?[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._~+/=-]{16,})\b/g,
    },
  ],
  email: [
    {
      type: 'email',
      label: 'EMAIL',
      pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    },
  ],
  credit_card: [
    {
      type: 'credit_card',
      label: 'CREDIT_CARD',
      pattern: /\b(?:\d[ -]*?){13,19}\b/g,
      validate: isValidLuhn,
    },
  ],
  iban: [
    {
      type: 'iban',
      label: 'IBAN',
      pattern: /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?\b/g,
      validate: isValidIban,
    },
  ],
  ssn: [
    {
      type: 'ssn',
      label: 'SSN',
      // US SSN: excludes invalid area numbers 000, 666, 900-999
      pattern: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
    },
  ],
  ip_address: [
    {
      type: 'ip_address',
      label: 'IP_ADDRESS',
      pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
      validate: isValidIpv4,
    },
  ],
  phone: [
    {
      type: 'phone',
      label: 'PHONE',
      // International (+1 555-123-4567, +34 612 345 678) or US/local formatted phone numbers
      pattern:
        /(?<!\w)(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d[\s.-]?){7,12}\d|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b)(?!\w)/g,
      validate: (match) => {
        const digits = match.replace(/\D/g, '');
        return digits.length >= 9 && digits.length <= 15 && !isValidLuhn(match);
      },
    },
  ],
};

const ALL_PII_TYPES: readonly PiiType[] = [
  'api_key',
  'email',
  'iban',
  'credit_card',
  'ssn',
  'ip_address',
  'phone',
];

interface RawMatch {
  type: string;
  label: string;
  value: string;
  start: number;
  end: number;
  priority: number;
}

@Injectable()
export class PiiRedactor {
  constructor(private readonly defaultOptions: PiiRedactOptions = {}) {}

  private resolveRules(options?: PiiRedactOptions): PiiRule[] {
    const merged: PiiRedactOptions = {
      ...this.defaultOptions,
      ...options,
      customRules: [
        ...(this.defaultOptions.customRules ?? []),
        ...(options?.customRules ?? []),
      ],
    };

    const enabledTypes = merged.types ?? [...ALL_PII_TYPES];
    const excluded = new Set(merged.excludeTypes ?? []);
    const rules: PiiRule[] = [];

    for (const type of enabledTypes) {
      if (excluded.has(type)) continue;
      const builtIn = BUILTIN_RULES[type];
      if (builtIn) {
        rules.push(...builtIn);
      }
    }

    if (merged.customRules) {
      rules.push(...merged.customRules);
    }

    return rules;
  }

  private findMatches(text: string, rules: PiiRule[]): RawMatch[] {
    const candidates: RawMatch[] = [];

    for (let priority = 0; priority < rules.length; priority++) {
      const rule = rules[priority]!;
      const flags = rule.pattern.flags.includes('g')
        ? rule.pattern.flags
        : `${rule.pattern.flags}g`;
      const regex = new RegExp(rule.pattern.source, flags);

      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        const value = match[0];
        if (!value) {
          regex.lastIndex++;
          continue;
        }
        if (rule.validate && !rule.validate(value)) {
          continue;
        }
        candidates.push({
          type: rule.type,
          label: (rule.label ?? rule.type).toUpperCase(),
          value,
          start: match.index,
          end: match.index + value.length,
          priority,
        });
      }
    }

    // Sort by start ascending; on tie, prefer longer match, then higher priority (lower index).
    candidates.sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      const lenDiff = b.end - b.start - (a.end - a.start);
      if (lenDiff !== 0) return lenDiff;
      return a.priority - b.priority;
    });

    // Greedily select non-overlapping matches.
    const selected: RawMatch[] = [];
    let lastEnd = -1;
    for (const candidate of candidates) {
      if (candidate.start >= lastEnd) {
        selected.push(candidate);
        lastEnd = candidate.end;
      }
    }

    return selected;
  }

  private redactWithVault(
    text: string,
    rules: PiiRule[],
    maskStrategy: 'placeholder' | 'mask',
    maskReplacement: string,
    valueToPlaceholder: Map<string, string>,
    placeholderToValue: Map<string, string>,
    counters: Map<string, number>,
  ): { redactedText: string; findings: PiiFinding[] } {
    const matches = this.findMatches(text, rules);
    if (matches.length === 0) {
      return { redactedText: text, findings: [] };
    }

    let cursor = 0;
    let out = '';
    const findings: PiiFinding[] = [];

    for (const m of matches) {
      out += text.slice(cursor, m.start);

      let placeholder: string;
      if (maskStrategy === 'mask') {
        placeholder = maskReplacement;
      } else {
        const vaultKey = `${m.label}:${m.value}`;
        const existing = valueToPlaceholder.get(vaultKey);
        if (existing) {
          placeholder = existing;
        } else {
          const nextNum = (counters.get(m.label) ?? 0) + 1;
          counters.set(m.label, nextNum);
          placeholder = `[${m.label}_${nextNum}]`;
          valueToPlaceholder.set(vaultKey, placeholder);
          placeholderToValue.set(placeholder, m.value);
        }
      }

      out += placeholder;
      findings.push({
        type: m.type,
        value: m.value,
        placeholder,
        start: m.start,
        end: m.end,
      });

      cursor = m.end;
    }

    out += text.slice(cursor);
    return { redactedText: out, findings };
  }

  private buildRestoreString(placeholderToValue: Map<string, string>): (output: string) => string {
    return (output: string): string => {
      if (!output || placeholderToValue.size === 0) return output;
      let result = output;
      for (const [placeholder, original] of placeholderToValue.entries()) {
        result = result.split(placeholder).join(original);
      }
      return result;
    };
  }

  /**
   * Redact PII entities from a plain text string.
   * Returns the redacted text, detailed findings, and a `restore(output)` helper
   * that reverses placeholders back to original values when needed.
   */
  redact(text: string, options?: PiiRedactOptions): PiiRedactResult {
    const rules = this.resolveRules(options);
    const maskStrategy = options?.maskStrategy ?? this.defaultOptions.maskStrategy ?? 'placeholder';
    const maskReplacement =
      options?.maskReplacement ?? this.defaultOptions.maskReplacement ?? '[REDACTED]';

    const valueToPlaceholder = new Map<string, string>();
    const placeholderToValue = new Map<string, string>();
    const counters = new Map<string, number>();

    const { redactedText, findings } = this.redactWithVault(
      text,
      rules,
      maskStrategy,
      maskReplacement,
      valueToPlaceholder,
      placeholderToValue,
      counters,
    );

    return {
      redactedText,
      findings,
      restore: this.buildRestoreString(placeholderToValue),
    };
  }

  /**
   * Recursively redact PII from all string values inside a nested object, DTO,
   * array, or MCP tool arguments payload without mutating the original object.
   */
  redactObject<T>(obj: T, options?: PiiRedactOptions): PiiRedactObjectResult<T> {
    const rules = this.resolveRules(options);
    const maskStrategy = options?.maskStrategy ?? this.defaultOptions.maskStrategy ?? 'placeholder';
    const maskReplacement =
      options?.maskReplacement ?? this.defaultOptions.maskReplacement ?? '[REDACTED]';
    const allowedFields = options?.fields ?? this.defaultOptions.fields;
    const ignoredFields = new Set(options?.ignoreFields ?? this.defaultOptions.ignoreFields ?? []);

    const valueToPlaceholder = new Map<string, string>();
    const placeholderToValue = new Map<string, string>();
    const counters = new Map<string, number>();
    const allFindings: PiiFinding[] = [];
    const seen = new WeakMap<object, unknown>();

    const walk = (value: unknown, keyName?: string): unknown => {
      if (typeof value === 'string') {
        if (keyName !== undefined) {
          if (ignoredFields.has(keyName)) return value;
          if (allowedFields && allowedFields.length > 0 && !allowedFields.includes(keyName)) {
            return value;
          }
        }
        const { redactedText, findings } = this.redactWithVault(
          value,
          rules,
          maskStrategy,
          maskReplacement,
          valueToPlaceholder,
          placeholderToValue,
          counters,
        );
        allFindings.push(...findings);
        return redactedText;
      }

      if (value === null || typeof value !== 'object') {
        return value;
      }

      if (value instanceof Date || value instanceof RegExp) {
        return value;
      }

      if (seen.has(value)) {
        return seen.get(value);
      }

      if (Array.isArray(value)) {
        const clonedArr: unknown[] = [];
        seen.set(value, clonedArr);
        for (const item of value) {
          clonedArr.push(walk(item, keyName));
        }
        return clonedArr;
      }

      const clonedObj: Record<string, unknown> = {};
      seen.set(value, clonedObj);
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (ignoredFields.has(k)) {
          clonedObj[k] = v;
        } else {
          clonedObj[k] = walk(v, k);
        }
      }
      return clonedObj;
    };

    const redacted = walk(obj) as T;
    const restoreStr = this.buildRestoreString(placeholderToValue);

    const restoreAny = <U>(output: U): U => {
      const restoreSeen = new WeakMap<object, unknown>();
      const walkRestore = (val: unknown): unknown => {
        if (typeof val === 'string') return restoreStr(val);
        if (val === null || typeof val !== 'object') return val;
        if (val instanceof Date || val instanceof RegExp) return val;
        if (restoreSeen.has(val)) return restoreSeen.get(val);
        if (Array.isArray(val)) {
          const arr: unknown[] = [];
          restoreSeen.set(val, arr);
          for (const item of val) arr.push(walkRestore(item));
          return arr;
        }
        const outObj: Record<string, unknown> = {};
        restoreSeen.set(val, outObj);
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          outObj[k] = walkRestore(v);
        }
        return outObj;
      };
      return walkRestore(output) as U;
    };

    return {
      redacted,
      findings: allFindings,
      restore: restoreAny,
    };
  }
}
