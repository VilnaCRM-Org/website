import { Box } from '@mui/material';
import React from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { UiTypography } from '@/components';

import { SocialLink } from '../../../types/authentication/social';
import { SocialList } from '../social-list';

import styles from './styles';

function SignUpText({
  socialLinks,
  headingId,
}: {
  socialLinks: SocialLink[];
  headingId: string;
}): React.ReactElement {
  const { t } = useTranslation();
  return (
    <Box sx={styles.textWrapper}>
      <UiTypography
        variant="h2"
        component="h2"
        sx={styles.title}
        id={headingId}
        suppressHydrationWarning
      >
        <Trans i18nKey="sign_up.main_heading" />
        <UiTypography variant="h2" component="span" sx={styles.titleVilnaCRM}>
          &nbsp;
          {t('sign_up.vilna_text')}
        </UiTypography>
      </UiTypography>
      <UiTypography variant="bold22" sx={styles.signInText}>
        {t('sign_up.socials_main_heading')}
      </UiTypography>
      <SocialList socialLinks={socialLinks} />
    </Box>
  );
}

export default SignUpText;
