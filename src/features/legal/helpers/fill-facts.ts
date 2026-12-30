import { LegalLanguage, LegalText, OperatorFacts } from '../types';

const TOKEN: RegExp = /\{(\w+)\}/g;

function tokensOf(line: string): string[] {
  return [...line.matchAll(TOKEN)].map(match => match[1]!);
}

export function fillFacts(
  text: LegalText,
  facts: OperatorFacts,
  language: LegalLanguage
): LegalText {
  const valueOf = (name: string): string | undefined =>
    facts[name as keyof OperatorFacts]?.[language];
  const fill = (lines: readonly string[]): string[] =>
    lines
      .filter(line => tokensOf(line).every(valueOf))
      .map(line => line.replace(TOKEN, (_token, name: string) => valueOf(name)!));

  return {
    heading: text.heading,
    intro: fill(text.intro),
    sections: text.sections
      .map(section => ({
        heading: section.heading,
        paragraphs: fill(section.paragraphs),
        items: fill(section.items),
      }))
      .filter(({ paragraphs, items }) => paragraphs.length + items.length > 0),
  };
}
