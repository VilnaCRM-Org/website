import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { load } from 'js-yaml';

import { LEGAL_VERSIONS, LegalDocument, legalAlternates, legalPath } from '../../../config/legal';
import { LEGAL_TEXTS, OPERATOR_FACTS } from '../../../features/legal/constants';
import { fillFacts } from '../../../features/legal/helpers/fill-facts';
import { LegalText, OperatorFacts } from '../../../features/legal/types';

const DOCUMENTS: LegalDocument[] = ['privacy', 'terms'];

/**
 * The text that belongs to each version, as the reader sees it. A red test here means that the text
 * or a fact has changed: give the document a new version in `src/config/legal.ts`, then write the
 * new hash. For the privacy policy, user-service has to accept the version first.
 */
const PUBLISHED: Record<LegalDocument, { version: string; hash: string }> = {
  privacy: { version: '2026-12-30', hash: '7c2b9eadc8908c3b' },
  terms: { version: '2026-12-30', hash: '076bd52e712ee846' },
};

function hashOf(document: LegalDocument): string {
  const texts = (['uk', 'en'] as const).map(language =>
    fillFacts(LEGAL_TEXTS[document][language], OPERATOR_FACTS, language)
  );
  return createHash('sha256').update(JSON.stringify(texts)).digest('hex').slice(0, 16);
}

const FACTS: OperatorFacts = {
  legalName: { uk: 'Назва', en: 'Name' },
  country: null,
  postalAddress: { uk: '', en: '' },
  lowestAge: null,
  law: null,
};

const TEXT: LegalText = {
  heading: 'Text',
  intro: [
    'By {legalName}.',
    'In {country}.',
    'By {legalName} in {country}.',
    'At {postalAddress}.',
  ],
  sections: [
    { heading: 'Kept', paragraphs: ['Plain.'], items: ['{legalName}', '{law}', '{unknown}'] },
    { heading: 'Gone', paragraphs: ['{law}'], items: [] },
  ],
};

describe('the legal texts', () => {
  it.each(DOCUMENTS)('%s has a new version when its text changes', document => {
    expect({ version: LEGAL_VERSIONS[document], hash: hashOf(document) }).toEqual(
      PUBLISHED[document]
    );
  });

  it.each(DOCUMENTS)('%s has the same parts in both languages', document => {
    const shapeOf = (text: LegalText): unknown[] => [
      text.intro.length,
      ...text.sections.map(({ paragraphs, items }) => [paragraphs.length, items.length]),
    ];
    expect(shapeOf(LEGAL_TEXTS[document].uk)).toEqual(shapeOf(LEGAL_TEXTS[document].en));
  });

  it.each(DOCUMENTS)('%s shows no line twice and no unfilled fact', document => {
    (['uk', 'en'] as const).forEach(language => {
      const text = fillFacts(LEGAL_TEXTS[document][language], OPERATOR_FACTS, language);
      const lines = [
        ...text.intro,
        ...text.sections.flatMap(section => [...section.paragraphs, ...section.items]),
      ];
      expect(new Set(lines).size).toBe(lines.length);
      expect(JSON.stringify(text)).not.toMatch(/\{\w+\}/);
    });
  });
});

/** The policy says that the site does not use Google Analytics, so no environment may turn it on. */
describe('Google Analytics', () => {
  it.each([
    ['uk', 'Ми не користуємося Google Analytics.'],
    ['en', 'We do not use Google Analytics.'],
  ] as const)('is ruled out by the %s policy', (language, sentence) => {
    expect(JSON.stringify(LEGAL_TEXTS.privacy[language])).toContain(sentence);
  });

  it.each(['test', 'prod'])('has no id in the %s values', environment => {
    const file = resolve(process.cwd(), `deploy/chart/values-${environment}.yaml`);
    const values = load(readFileSync(file, 'utf8')) as { runtimeConfig: { analyticsId: string } };

    expect(values.runtimeConfig.analyticsId).toBe('');
  });
});

describe('fillFacts', () => {
  it('fills the facts, and leaves out what has none', () => {
    expect(fillFacts(TEXT, FACTS, 'en')).toEqual({
      heading: 'Text',
      intro: ['By Name.'],
      sections: [{ heading: 'Kept', paragraphs: ['Plain.'], items: ['Name'] }],
    });
  });

  it('uses the language of the text', () => {
    expect(fillFacts(TEXT, FACTS, 'uk').intro).toEqual(['By Назва.']);
  });
});

describe('the addresses', () => {
  it('stay in the language of the page', () => {
    expect(legalPath('privacy', 'uk')).toBe('/privacy');
    expect(legalPath('terms', 'en')).toBe('/en/terms');
  });

  it('name each other as alternates', () => {
    expect(legalAlternates('terms')).toEqual([
      { hreflang: 'uk', path: '/terms' },
      { hreflang: 'en', path: '/en/terms' },
      { hreflang: 'x-default', path: '/terms' },
    ]);
  });
});
