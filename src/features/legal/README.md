# Legal feature

The privacy policy (`/privacy`, `/en/privacy`) and the terms of use (`/terms`, `/en/terms`).

## Public API

```ts
import { PrivacyPolicy, TermsOfUse } from '@/features/legal';
```

Both show the text in the language of the route, its version, the contact and the links to the other
document and the other language. The addresses and the versions are in `src/config/legal.ts`, because
the footer and the sign-up form need them too.

## Structure

- `constants/*.json` — the texts and the facts about the operator. They are not in `i18n/`, because
  that copy is loaded on every page.
- `helpers/fill-facts.ts` — puts the facts into the texts.
- `components/legal-page/` — the page and its story.
- `i18n/` — titles, descriptions and labels.

## To change a text

1. Change both languages.
2. Give the document a new version in `src/config/legal.ts`: the date of the change.
3. Change the hash in `src/test/unit/legal/legal-texts.test.ts`. The test prints the new one.
4. For the privacy policy, add the version to `PRIVACY_POLICY_VERSIONS` of user-service and release
   that first. The sign-up form sends the version, and user-service refuses one that it does not know.

Write only what is true. The privacy policy names periods, providers and stored data of
user-service, the CRM and the infrastructure, so a change there can need a change here.

## Facts about the operator

`constants/operator-facts.json` is the one place for the operator, the country, the lowest age and
the law. A text names a fact as `{legalName}`, and a line whose fact is empty is left out.
`make lint-legal-facts` fails while a fact is missing, so such a page cannot be released. An operator
without a postal address has an empty text there; `null` means that nobody has answered yet.
