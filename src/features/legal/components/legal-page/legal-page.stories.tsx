import { Meta, StoryObj } from '@storybook/nextjs';

import LegalPage from './legal-page';

const meta: Meta<typeof LegalPage> = {
  title: 'Components/LegalPage/LegalPage',
  component: LegalPage,
  tags: ['autodocs'],
  parameters: {
    layout: '',
  },
};

export default meta;

type Story = StoryObj<typeof LegalPage>;

export const Privacy: Story = { args: { document: 'privacy' } };

export const Terms: Story = { args: { document: 'terms' } };
