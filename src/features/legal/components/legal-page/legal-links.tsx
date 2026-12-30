import { Box } from '@mui/material';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { UiLink } from '@/components';
import { env } from '@/config/env';
import { LegalDocument, legalPath } from '@/config/legal';
import { landingPathOf } from '@/config/locales';

import { LegalLanguage } from '../../types';

import styles from './styles';

interface LegalLinksProps {
  readonly document: LegalDocument;
  readonly language: LegalLanguage;
}

const OTHER_DOCUMENT: Readonly<Record<LegalDocument, LegalDocument>> = {
  privacy: 'terms',
  terms: 'privacy',
};

const OTHER_LANGUAGE: Readonly<Record<LegalLanguage, LegalLanguage>> = { uk: 'en', en: 'uk' };

function LegalLinks({ document, language }: LegalLinksProps): React.ReactElement {
  const { t } = useTranslation();
  const other: LegalDocument = OTHER_DOCUMENT[document];
  const otherLanguage: LegalLanguage = OTHER_LANGUAGE[language];
  const email: string = env.NEXT_PUBLIC_VILNACRM_GMAIL;

  return (
    <Box component="nav" aria-label={t('legal.links')} sx={styles.links}>
      <UiLink href={`mailto:${email}`}>{email}</UiLink>
      <UiLink href={legalPath(other, language)}>{t(`legal.${other}.link`)}</UiLink>
      <UiLink href={legalPath(document, otherLanguage)}>
        <Box component="span" lang={otherLanguage}>
          {t('legal.other_language')}
        </Box>
      </UiLink>
      <UiLink href={landingPathOf(legalPath(document, language))}>{t('legal.home_link')}</UiLink>
    </Box>
  );
}

export default LegalLinks;
