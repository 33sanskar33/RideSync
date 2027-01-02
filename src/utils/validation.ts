/** Shared validation and sanitization utilities for forms */

export const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const BIDI_AND_ZERO_WIDTH_REGEX = /[\u200B-\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/g;

function stripUnsafeChars(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code === 9 || // tab (normalized below)
      code === 10 || // LF
      code === 13 || // CR
      (code >= 32 && code !== 127)
    ) {
      result += value[i];
    }
  }
  return result.replace(BIDI_AND_ZERO_WIDTH_REGEX, '');
}

export function sanitizeText(
  value: string,
  options: { maxLength?: number; preserveNewlines?: boolean } = {},
): string {
  const { maxLength, preserveNewlines = false } = options;
  let cleaned = stripUnsafeChars(value);
  cleaned = preserveNewlines
    ? cleaned.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ')
    : cleaned.replace(/\s+/g, ' ');
  cleaned = cleaned.trim();
  if (typeof maxLength === 'number' && maxLength > 0 && cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength).trim();
  }
  return cleaned;
}

export function validateEmail(value: string): string | undefined {
  if (!value.trim()) return 'Email is required.';
  if (!emailRegex.test(value.trim())) return 'Enter a valid email address.';
  return undefined;
}

export function validateRequired(
  value: string,
  fieldName: string,
): string | undefined {
  if (!value.trim()) return `${fieldName} is required.`;
  return undefined;
}

export function validatePassword(value: string): string | undefined {
  if (!value) return 'Password is required.';
  if (value.length < 8)
    return 'Password must be at least 8 characters long.';
  return undefined;
}

export function validatePasswordConfirm(
  value: string,
  original: string,
): string | undefined {
  if (!value) return 'Please confirm your password.';
  if (value !== original) return 'Passwords do not match.';
  return undefined;
}

/** Check which password requirements are met — used for the live checklist */
export function getPasswordRequirements(password: string) {
  return [
    {
      label: 'At least 8 characters',
      met: password.length >= 8,
    },
    {
      label: 'Contains a letter',
      met: /[a-zA-Z]/.test(password),
    },
    {
      label: 'Contains a number',
      met: /\d/.test(password),
    },
  ];
}

export function isPasswordValid(password: string): boolean {
  return getPasswordRequirements(password).every((req) => req.met);
}
