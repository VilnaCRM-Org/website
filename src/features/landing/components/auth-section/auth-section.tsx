import { Box, Container, Stack } from '@mui/material';
import React from 'react';

import { useSignUpEnabled } from '@/hooks/use-sign-up-enabled';

import AuthLayout from './auth-form/auth-layout';
import { socialLinks } from './constants';
import { SignUpClosed } from './sign-up-closed';
import { SignUpText } from './sign-up-text';
import styles from './styles';

function AuthSection(): React.ReactElement {
  const signUpEnabled: boolean = useSignUpEnabled();

  return (
    <Box sx={styles.wrapper} component="section">
      <Container>
        <Stack sx={styles.content}>
          {signUpEnabled ? (
            <>
              <SignUpText socialLinks={socialLinks} headingId="signUp" />
              <AuthLayout />
            </>
          ) : (
            <SignUpClosed />
          )}
        </Stack>
      </Container>
    </Box>
  );
}

export default AuthSection;
