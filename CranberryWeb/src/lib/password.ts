import type { TKey } from '../i18n'

/** The password rules the API enforces (ASP.NET Identity defaults), for showing progress while typing. */
export const PASSWORD_RULES: [RegExp, TKey][] = [
  [/.{6,}/, 'register.rule.length'],
  [/[A-Z]/, 'register.rule.upper'],
  [/[a-z]/, 'register.rule.lower'],
  [/\d/, 'register.rule.number'],
  [/[^A-Za-z0-9]/, 'register.rule.symbol'],
]

export function checkPassword(password: string): { label: TKey; ok: boolean }[] {
  return PASSWORD_RULES.map(([re, label]) => ({ label, ok: re.test(password) }))
}
