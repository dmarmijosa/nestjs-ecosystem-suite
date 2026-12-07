import { describe, expect, it } from 'vitest';
import { isValidIban, isValidIpv4, isValidLuhn, PiiRedactor } from '../src/pii.js';

describe('PiiRedactor', () => {
  const redactor = new PiiRedactor();

  it('redacts emails and supports reversible restore with deduplication', () => {
    const input = 'Contact alice@example.com or bob.smith+dev@company.io. Reply to alice@example.com.';
    const res = redactor.redact(input);

    expect(res.redactedText).toBe(
      'Contact [EMAIL_1] or [EMAIL_2]. Reply to [EMAIL_1].',
    );
    expect(res.findings).toHaveLength(3);
    expect(res.findings[0]?.type).toBe('email');

    const llmReply = 'I sent the invoice to [EMAIL_1] and CCed [EMAIL_2].';
    expect(res.restore(llmReply)).toBe(
      'I sent the invoice to alice@example.com and CCed bob.smith+dev@company.io.',
    );
  });

  it('validates credit cards with Luhn to prevent false positives', () => {
    // Valid Visa test card (4111-1111-1111-1111 passes Luhn)
    expect(isValidLuhn('4111-1111-1111-1111')).toBe(true);
    // Invalid Luhn (last digit changed)
    expect(isValidLuhn('4111-1111-1111-1112')).toBe(false);

    const text =
      'Charge card 4111-1111-1111-1111 for order 4111111111111112 and tracking 123456789012345.';
    const res = redactor.redact(text, { types: ['credit_card'] });

    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]?.value).toBe('4111-1111-1111-1111');
    expect(res.redactedText).toBe(
      'Charge card [CREDIT_CARD_1] for order 4111111111111112 and tracking 123456789012345.',
    );
  });

  it('redacts API keys, AWS keys, GitHub tokens, JWTs, and Bearer tokens', () => {
    const openaiKey = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz1234567890';
    const awsKey = 'AKIAIOSFODNN7EXAMPLE';
    const ghToken = 'ghp_1234567890abcdef1234567890abcdef1234';
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const bearer = 'Bearer my_super_secret_access_token_987654321';

    const input = `OpenAI: ${openaiKey}, AWS: ${awsKey}, GH: ${ghToken}, JWT: ${jwt}, Auth: ${bearer}`;
    const res = redactor.redact(input);

    expect(res.redactedText).not.toContain(openaiKey);
    expect(res.redactedText).not.toContain(awsKey);
    expect(res.redactedText).not.toContain(ghToken);
    expect(res.redactedText).not.toContain(jwt);
    expect(res.redactedText).not.toContain('my_super_secret_access_token_987654321');
    expect(res.findings).toHaveLength(5);
    expect(res.findings.every((f) => f.type === 'api_key')).toBe(true);
    expect(res.restore(res.redactedText)).toBe(input);
  });

  it('redacts SSNs, valid IBANs, IPv4 addresses, and phone numbers', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE00 3704 0044 0532 0130 00')).toBe(false);
    expect(isValidIpv4('192.168.1.42')).toBe(true);
    expect(isValidIpv4('999.168.1.42')).toBe(false);

    const input =
      'SSN: 123-45-6789, IBAN: DE89 3704 0044 0532 0130 00, IP: 10.0.4.25, Phone: +1 415-555-2671, InvalidIP: 300.1.2.3';
    const res = redactor.redact(input);

    expect(res.redactedText).toContain('[SSN_1]');
    expect(res.redactedText).toContain('[IBAN_1]');
    expect(res.redactedText).toContain('[IP_ADDRESS_1]');
    expect(res.redactedText).toContain('[PHONE_1]');
    expect(res.redactedText).toContain('InvalidIP: 300.1.2.3');
    expect(res.restore(res.redactedText)).toBe(input);
  });

  it('supports custom regex rules and maskStrategy="mask"', () => {
    const input = 'Employee EMP-94821 contacted support@acme.com.';
    const res = redactor.redact(input, {
      maskStrategy: 'mask',
      maskReplacement: '***',
      customRules: [
        {
          type: 'employee_id',
          pattern: /\bEMP-\d{5}\b/g,
        },
      ],
    });

    expect(res.redactedText).toBe('Employee *** contacted ***.');
    expect(res.findings.map((f) => f.type)).toEqual(['employee_id', 'email']);
  });

  it('recursively redacts nested objects, arrays, and MCP tool arguments without mutating input', () => {
    const original = {
      tenantId: 'tenant-1',
      prompt: 'Email john@doe.com about card 4111-1111-1111-1111',
      messages: [
        { role: 'user', content: 'Reach me at john@doe.com or +34 612 345 678' },
      ],
      metadata: {
        ip: '192.168.0.10',
        keepMe: 'admin@internal.local',
      },
    };

    const { redacted, findings, restore } = redactor.redactObject(original, {
      ignoreFields: ['keepMe'],
    });

    // Original must remain untouched
    expect(original.prompt).toContain('john@doe.com');
    // Redacted object has placeholders
    expect(redacted.prompt).toBe('Email [EMAIL_1] about card [CREDIT_CARD_1]');
    expect(redacted.messages[0]?.content).toBe('Reach me at [EMAIL_1] or [PHONE_1]');
    expect(redacted.metadata.ip).toBe('[IP_ADDRESS_1]');
    expect(redacted.metadata.keepMe).toBe('admin@internal.local');
    expect(findings.length).toBeGreaterThanOrEqual(4);

    // Restore works on nested response objects
    const restored = restore({ reply: 'Sent confirmation to [EMAIL_1]' });
    expect(restored.reply).toBe('Sent confirmation to john@doe.com');
  });
});
