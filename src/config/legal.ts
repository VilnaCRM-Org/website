import { DEFAULT_LOCALE, EN_LOCALE, EN_ROUTE_PREFIX, LocaleAlternate } from './locales';

export type LegalDocument = 'privacy' | 'terms';

export const LEGAL_VERSIONS: Readonly<Record<LegalDocument, string>> = {
  privacy: '2026-12-30',
  terms: '2026-12-30',
};

export function legalPath(document: LegalDocument, language: string): string {
  const prefix: string = language === EN_LOCALE ? EN_ROUTE_PREFIX : '';
  return `${prefix}/${document}`;
}

export function legalAlternates(document: LegalDocument): readonly LocaleAlternate[] {
  const main: string = legalPath(document, DEFAULT_LOCALE);
  return [
    { hreflang: DEFAULT_LOCALE, path: main },
    { hreflang: EN_LOCALE, path: legalPath(document, EN_LOCALE) },
    { hreflang: 'x-default', path: main },
  ];
}
