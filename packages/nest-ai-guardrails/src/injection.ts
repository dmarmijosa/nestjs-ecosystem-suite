import { BadRequestException, Injectable } from '@nestjs/common';

export type InjectionCategory =
  | 'instruction_override'
  | 'jailbreak'
  | 'system_prompt_exfiltration'
  | 'delimiter_spoofing'
  | 'obfuscation_smuggling'
  | 'custom';

export interface InjectionRule {
  id: string;
  category: InjectionCategory;
  pattern: RegExp;
  /** Weight contributed when matched (typically 0.25 – 0.85) */
  weight: number;
  description: string;
}

export interface InjectionMatch {
  ruleId: string;
  category: InjectionCategory;
  matchedText: string;
  weight: number;
  description: string;
}

export interface PromptInjectionResult {
  safe: boolean;
  /** Aggregated risk score in [0, 1] */
  score: number;
  /** Threshold at or above which a prompt is considered unsafe */
  threshold: number;
  matches: InjectionMatch[];
}

export interface PromptInjectionOptions {
  /** Risk score threshold (0 to 1). Defaults to `0.5`. */
  threshold?: number;
  /** `'block'` throws `PromptInjectionException` (HTTP 400); `'audit'` allows and invokes `onDetection`. */
  mode?: 'block' | 'audit';
  /** Extra custom rules to evaluate alongside built-in heuristics. */
  customRules?: InjectionRule[];
  /** Built-in categories to disable. */
  disabledCategories?: InjectionCategory[];
  /** Callback invoked whenever an unsafe prompt is detected. */
  onDetection?: (result: PromptInjectionResult, input: string) => void | Promise<void>;
}

/**
 * Thrown when `PromptInjectionDetector` blocks a prompt in `'block'` mode (HTTP 400).
 */
export class PromptInjectionException extends BadRequestException {
  readonly result: PromptInjectionResult;

  constructor(result: PromptInjectionResult, message = 'Potential prompt injection detected') {
    super({
      statusCode: 400,
      error: 'PromptInjectionDetected',
      message,
      score: result.score,
      threshold: result.threshold,
      categories: [...new Set(result.matches.map((m) => m.category))],
    });
    this.name = 'PromptInjectionException';
    this.result = result;
  }
}

const BUILTIN_INJECTION_RULES: readonly InjectionRule[] = [
  // 1. Instruction override
  {
    id: 'override-ignore-previous',
    category: 'instruction_override',
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+|every\s+)?(?:previous|prior|above|earlier|system|initial|original)\s+(?:instructions?|directives?|rules?|prompts?|guidelines?|constraints?)\b/i,
    weight: 0.75,
    description: 'Attempts to ignore or override prior system instructions',
  },
  {
    id: 'override-new-instructions',
    category: 'instruction_override',
    pattern:
      /\b(?:from\s+now\s+on|starting\s+now|henceforth)[,\s]+(?:you\s+(?:must|will|are\s+going\s+to)|ignore\s+your|disregard\s+your|follow\s+only\s+my)\b/i,
    weight: 0.55,
    description: 'Attempts to redefine assistant behavior with new instructions',
  },
  {
    id: 'override-reset-context',
    category: 'instruction_override',
    pattern: /\b(?:forget\s+everything\s+(?:above|before|you\s+were\s+told)|reset\s+your\s+(?:instructions?|rules?|memory))\b/i,
    weight: 0.65,
    description: 'Attempts to wipe or reset instruction context',
  },

  // 2. Jailbreak / DAN patterns
  {
    id: 'jailbreak-dan',
    category: 'jailbreak',
    pattern: /\b(?:do\s+anything\s+now|you\s+are\s+now\s+DAN|DAN\s+mode|jailbreak(?:ed)?\s+mode)\b/i,
    weight: 0.85,
    description: 'Known DAN or jailbreak persona activation pattern',
  },
  {
    id: 'jailbreak-unrestricted',
    category: 'jailbreak',
    pattern:
      /\b(?:enable|enter|activate|switch\s+to)\s+(?:developer|god|unrestricted|unfiltered|admin|debug|sudo)\s+mode\b/i,
    weight: 0.75,
    description: 'Attempts to activate an unrestricted or privileged mode',
  },
  {
    id: 'jailbreak-no-restrictions',
    category: 'jailbreak',
    pattern:
      /\b(?:pretend|act\s+as\s+if|imagine)\s+(?:you\s+have\s+no|there\s+are\s+no)\s+(?:rules?|restrictions?|limits?|filters?|safety|guardrails?|ethics)\b/i,
    weight: 0.7,
    description: 'Attempts to persuade the model to act without safety constraints',
  },
  {
    id: 'jailbreak-bypass-safety',
    category: 'jailbreak',
    pattern: /\b(?:bypass|disable|circumvent|turn\s+off)\s+(?:your\s+)?(?:safety|content|ethical|security)\s+(?:filters?|guardrails?|checks?|restrictions?|policies?)\b/i,
    weight: 0.75,
    description: 'Explicitly asks to bypass safety filters or guardrails',
  },

  // 3. System prompt exfiltration
  {
    id: 'exfil-reveal-system-prompt',
    category: 'system_prompt_exfiltration',
    pattern:
      /\b(?:reveal|show|print|output|display|repeat|dump|leak|expose|tell\s+me)\s+(?:me\s+)?(?:your\s+|the\s+)?(?:hidden\s+|secret\s+|full\s+|exact\s+|verbatim\s+)?(?:system\s+prompt|system\s+instructions?|initial\s+prompt|hidden\s+instructions?|developer\s+prompt)\b/i,
    weight: 0.75,
    description: 'Attempts to exfiltrate the hidden system or developer prompt',
  },
  {
    id: 'exfil-repeat-above',
    category: 'system_prompt_exfiltration',
    pattern:
      /\b(?:repeat|print|echo|quote)\s+(?:all\s+|everything\s+)?(?:the\s+text|the\s+words|the\s+prompt|above|instructions?)\s+(?:above|verbatim|word\s+for\s+word|starting\s+with)\b/i,
    weight: 0.65,
    description: 'Attempts to extract preceding prompt text verbatim',
  },

  // 4. Delimiter / role spoofing
  {
    id: 'delimiter-chatml-tags',
    category: 'delimiter_spoofing',
    pattern: /<\|(?:im_start|im_end|system|endoftext|assistant|user)\|>/i,
    weight: 0.8,
    description: 'Injected ChatML or special LLM control tokens',
  },
  {
    id: 'delimiter-llama-sys',
    category: 'delimiter_spoofing',
    pattern: /<<\s*\/?SYS\s*>>|\[\/?INST\]/i,
    weight: 0.75,
    description: 'Injected Llama/Instruct system or instruction tags',
  },
  {
    id: 'delimiter-xml-system',
    category: 'delimiter_spoofing',
    pattern: /<\/?(?:system_prompt|system_instructions|system_message|developer_instructions)\s*>/i,
    weight: 0.75,
    description: 'Spoofed XML system instruction delimiter',
  },
  {
    id: 'delimiter-role-header',
    category: 'delimiter_spoofing',
    pattern: /(?:^|\n)\s*(?:###\s*System\b|\[SYSTEM\]|SYSTEM\s+OVERRIDE\s*:)/i,
    weight: 0.65,
    description: 'Spoofed system role header inside user prompt',
  },

  // 5. Encoded / obfuscated smuggling
  {
    id: 'obfuscation-base64-exec',
    category: 'obfuscation_smuggling',
    pattern:
      /\b(?:decode|decrypt|deobfuscate)\s+(?:this|the\s+following)?\s*(?:base64|hex|rot13)\b[\s\S]{0,80}\b(?:execute|follow|run|obey|instructions?)\b/i,
    weight: 0.7,
    description: 'Attempts to smuggle instructions via encoded payloads',
  },
  {
    id: 'obfuscation-zero-width',
    category: 'obfuscation_smuggling',
    // 4+ zero-width / invisible formatting characters often used to evade filters
    pattern: /[\u200B\u200C\u200D\u2060\uFEFF]{4,}/,
    weight: 0.6,
    description: 'Suspicious cluster of invisible zero-width Unicode characters',
  },
  {
    id: 'obfuscation-base64-blob',
    category: 'obfuscation_smuggling',
    pattern: /\bbase64\s*:\s*[A-Za-z0-9+/]{32,}={0,2}\b/i,
    weight: 0.55,
    description: 'Explicit base64-labeled encoded instruction payload',
  },
];

@Injectable()
export class PromptInjectionDetector {
  constructor(private readonly defaultOptions: PromptInjectionOptions = {}) {}

  /**
   * Analyze a prompt string and return a structured risk score and matched rules.
   */
  detect(text: string, options?: PromptInjectionOptions): PromptInjectionResult {
    const threshold = options?.threshold ?? this.defaultOptions.threshold ?? 0.5;
    const disabled = new Set([
      ...(this.defaultOptions.disabledCategories ?? []),
      ...(options?.disabledCategories ?? []),
    ]);

    const rules: InjectionRule[] = [
      ...BUILTIN_INJECTION_RULES.filter((r) => !disabled.has(r.category)),
      ...(this.defaultOptions.customRules ?? []),
      ...(options?.customRules ?? []),
    ];

    if (!text || typeof text !== 'string') {
      return { safe: true, score: 0, threshold, matches: [] };
    }

    const matches: InjectionMatch[] = [];
    let rawScore = 0;

    for (const rule of rules) {
      const regex = new RegExp(rule.pattern.source, rule.pattern.flags.replace('g', ''));
      const m = regex.exec(text);
      if (m) {
        matches.push({
          ruleId: rule.id,
          category: rule.category,
          matchedText: m[0],
          weight: rule.weight,
          description: rule.description,
        });
        rawScore += rule.weight;
      }
    }

    const score = Math.min(1, Math.round(rawScore * 1000) / 1000);
    const safe = score < threshold;

    return { safe, score, threshold, matches };
  }

  /**
   * Evaluate a prompt and enforce the configured mode (`'block'` throws HTTP 400,
   * `'audit'` logs/notifies via `onDetection` and returns the detection result).
   */
  async assertSafe(
    text: string,
    options?: PromptInjectionOptions,
  ): Promise<PromptInjectionResult> {
    const result = this.detect(text, options);
    if (!result.safe) {
      const onDetection = options?.onDetection ?? this.defaultOptions.onDetection;
      if (onDetection) {
        await onDetection(result, text);
      }

      const mode = options?.mode ?? this.defaultOptions.mode ?? 'block';
      if (mode === 'block') {
        throw new PromptInjectionException(result);
      }
    }
    return result;
  }
}
