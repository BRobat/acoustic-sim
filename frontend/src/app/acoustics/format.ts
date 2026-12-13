/**
 * Fills `{name}` placeholders. Numbers are formatted for the language (decimal comma in Polish), with at most
 * `maxDigits` decimals; callers round to the precision they want to show. Unknown placeholders are left visible so a
 * missing parameter is noticed rather than hidden.
 */
export function formatMessage(
  template: string,
  params: Readonly<Record<string, number | string>> = {},
  lang = 'en',
  maxDigits = 3,
): string {
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: maxDigits, useGrouping: false });
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = params[name];
    if (v === undefined) return whole;
    return typeof v === 'number' ? nf.format(v) : v;
  });
}

/** The `{name}` placeholders of a template, sorted (used to check that translations keep them). */
export function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}
