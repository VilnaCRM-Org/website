#!/usr/bin/env node
// Fails while a fact about the operator of the service is missing, or while a line of the legal
// texts names a fact that does not exist. The pages leave such a line out, so without this check a
// policy that does not say who runs the service could be released (src/features/legal/README.md).
import { readFileSync } from 'node:fs';
import path from 'node:path';

const FACTS = ['legalName', 'country', 'postalAddress', 'lowestAge', 'law'];
/** The operator may have no postal address; `{ "uk": "", "en": "" }` says so on purpose. */
const MAY_BE_NONE = 'postalAddress';
const LANGUAGES = ['uk', 'en'];
const TEXTS = ['privacy', 'terms'];

export function factProblems(facts) {
  const unknown = Object.keys(facts).filter(name => !FACTS.includes(name));
  const problems = unknown.map(name => `${name}: is not a known fact`);
  for (const name of FACTS) {
    for (const language of LANGUAGES) {
      const value = facts[name]?.[language];
      if (typeof value !== 'string') {
        problems.push(`${name}.${language}: is missing`);
      } else if (value.trim() === '' && name !== MAY_BE_NONE) {
        problems.push(`${name}.${language}: is empty`);
      }
    }
  }
  return problems;
}

export function tokenProblems(name, text) {
  const tokens = [...JSON.stringify(text).matchAll(/\{(\w+)\}/g)].map(match => match[1]);
  return tokens
    .filter(token => !FACTS.includes(token))
    .map(token => `${name}: the text names an unknown fact {${token}}`);
}

export function unusedFactProblems(facts, texts) {
  const text = JSON.stringify(texts);
  return FACTS.filter(name => facts[name]?.uk && !text.includes(`{${name}}`)).map(
    name => `${name}: has a value, but no text shows it`
  );
}

function readJson(directory, file) {
  return JSON.parse(readFileSync(path.join(directory, file), 'utf8'));
}

export function legalProblems(directory) {
  const texts = TEXTS.flatMap(text => LANGUAGES.map(language => `${text}.${language}.json`));
  const facts = readJson(directory, 'operator-facts.json');
  const contents = texts.map(file => readJson(directory, file));
  return [
    ...factProblems(facts),
    ...unusedFactProblems(facts, contents),
    ...texts.flatMap((file, index) => tokenProblems(file, contents[index])),
  ];
}

function main() {
  const problems = legalProblems(process.argv[2] ?? 'src/features/legal/constants');
  if (problems.length === 0) {
    console.log('legal-facts: every fact about the operator is there');
    return;
  }
  problems.forEach(problem => console.error(`legal-facts: ${problem}`));
  console.error('legal-facts: ask the owner for the missing facts. Do not guess them.');
  process.exitCode = 1;
}

if (import.meta.main) {
  main();
}
