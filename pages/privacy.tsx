import withSeo from '@/components/seo/with-seo';
import { legalAlternates, legalPath } from '@/config/legal';
import { DEFAULT_LOCALE } from '@/config/locales';
import { PrivacyPolicy } from '@/features/legal';

export default withSeo(
  {
    titleKey: 'legal.privacy.title',
    descriptionKey: 'legal.privacy.description',
    path: legalPath('privacy', DEFAULT_LOCALE),
    alternates: legalAlternates('privacy'),
  },
  PrivacyPolicy
);
