import colorTheme from '@/components/ui-color-theme';

export default {
  wrapper: {
    maxWidth: '48rem',
    mx: 'auto',
    px: 3,
    pt: { xs: 5, md: 8 },
    pb: 8,
    overflowWrap: 'anywhere',
  },

  heading: {
    fontSize: { xs: '1.75rem', md: '2.875rem' },
    lineHeight: 1.2,
  },

  version: {
    mt: 2,
    mb: 3,
    color: colorTheme.palette.darkPrimary.main,
  },

  paragraph: {
    mt: 1.5,
  },

  sectionHeading: {
    mt: 5,
  },

  list: {
    mt: 1.5,
    mb: 0,
    pl: 3,
  },

  item: {
    mt: 1,
  },

  links: {
    mt: 6,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 1.5,
    '& a': {
      color: colorTheme.palette.darkPrimary.main,
      fontSize: '1rem',
    },
  },
};
