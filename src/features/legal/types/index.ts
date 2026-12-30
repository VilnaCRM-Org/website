export type LegalLanguage = 'uk' | 'en';

export type Localized = Readonly<Record<LegalLanguage, string>>;

export interface LegalSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly items: readonly string[];
}

export interface LegalText {
  readonly heading: string;
  readonly intro: readonly string[];
  readonly sections: readonly LegalSection[];
}

export interface OperatorFacts {
  readonly legalName: Localized | null;
  readonly country: Localized | null;
  readonly postalAddress: Localized | null;
  readonly lowestAge: Localized | null;
  readonly law: Localized | null;
}
