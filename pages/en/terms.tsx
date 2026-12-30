import withSeo from '@/components/seo/with-seo';
import { legalAlternates, legalPath } from '@/config/legal';
import { EN_LOCALE } from '@/config/locales';
import { TermsOfUse } from '@/features/legal';

export default withSeo(
  {
    titleKey: 'legal.terms.title',
    descriptionKey: 'legal.terms.description',
    path: legalPath('terms', EN_LOCALE),
    alternates: legalAlternates('terms'),
  },
  TermsOfUse
);
