import { Box } from '@mui/material';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { UiTypography } from '@/components';

import formStyles from '../auth-form/styles';
import { socialLinks } from '../constants';
import { SignUpText } from '../sign-up-text';

import styles from './styles';

function SignUpClosed(): React.ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <Box sx={styles.notice}>
        <UiTypography
          variant="h2"
          component="h2"
          sx={styles.title}
          id="signUp"
          suppressHydrationWarning
        >
          {t('sign_up.closed.heading')}
        </UiTypography>
        <UiTypography variant="bold22" component="p" sx={styles.text}>
          {t('sign_up.closed.text')}
        </UiTypography>
      </Box>
      <Box sx={styles.preview}>
        <SignUpText socialLinks={socialLinks} headingId="signUp-pending" />
        <Box sx={formStyles.formWrapper}>
          <Box sx={formStyles.formContent} />
        </Box>
      </Box>
    </>
  );
}

export default SignUpClosed;
