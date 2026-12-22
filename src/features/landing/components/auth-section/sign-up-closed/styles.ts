import breakpointsTheme from '@/components/ui-breakpoints';
import { SIGN_UP_ATTRIBUTE, SIGN_UP_ATTRIBUTE_ON } from '@/config/runtime/constants';

const SIGN_UP_OPEN = `html[${SIGN_UP_ATTRIBUTE}="${SIGN_UP_ATTRIBUTE_ON}"] &`;

export default {
  notice: {
    width: '100%',
    pt: '8.5rem',
    pb: '6rem',
    [SIGN_UP_OPEN]: {
      display: 'none',
    },
    [`@media (max-width: 1130px)`]: {
      pt: '3.5rem',
      pb: '3.5rem',
      textAlign: 'center',
    },
    [`@media (max-width: ${breakpointsTheme.breakpoints.values.sm}px)`]: {
      pt: '1.625rem',
      pb: '2rem',
    },
    [`@media (max-width: ${breakpointsTheme.breakpoints.values.xs}px)`]: {
      textAlign: 'left',
    },
  },

  preview: {
    display: 'none',
    [SIGN_UP_OPEN]: {
      display: 'contents',
      visibility: 'hidden',
    },
  },

  title: {
    paddingTop: '4rem',
    marginTop: '-4rem',
    paddingBottom: '1.5rem',
    [`@media (max-width: ${breakpointsTheme.breakpoints.values.sm}px)`]: {
      fontSize: '1.75rem',
      paddingBottom: '1.25rem',
    },
  },

  text: {
    [`@media (max-width: ${breakpointsTheme.breakpoints.values.sm}px)`]: {
      fontSize: '1.125rem',
    },
  },
};
