import type { LegalDocument } from '@/config/legal';

import type { LegalLanguage, LegalText, OperatorFacts } from '../types';

import operatorFacts from './operator-facts.json';
import privacyEn from './privacy.en.json';
import privacyUk from './privacy.uk.json';
import termsEn from './terms.en.json';
import termsUk from './terms.uk.json';

export const OPERATOR_FACTS: OperatorFacts = operatorFacts;

export const LEGAL_TEXTS: Readonly<
  Record<LegalDocument, Readonly<Record<LegalLanguage, LegalText>>>
> = {
  privacy: { uk: privacyUk, en: privacyEn },
  terms: { uk: termsUk, en: termsEn },
};
