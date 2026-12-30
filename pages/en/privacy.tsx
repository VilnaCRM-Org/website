import withSeo from '@/components/seo/with-seo';
import { legalAlternates, legalPath } from '@/config/legal';
import { EN_LOCALE } from '@/config/locales';
import { PrivacyPolicy } from '@/features/legal';

export default withSeo(
  {
    titleKey: 'legal.privacy.title',
    descriptionKey: 'legal.privacy.description',
    path: legalPath('privacy', EN_LOCALE),
    alternates: legalAlternates('privacy'),
  },
  PrivacyPolicy
);
