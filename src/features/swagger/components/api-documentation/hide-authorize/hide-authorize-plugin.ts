import type { HideAuthorizePlugin } from './types';

function renderNothing(): null {
  return null;
}

function hideComponent(): typeof renderNothing {
  return renderNothing;
}

export const hideAuthorizePlugin: HideAuthorizePlugin = {
  wrapComponents: {
    authorizeBtn: hideComponent,
    authorizeOperationBtn: hideComponent,
  },
};
