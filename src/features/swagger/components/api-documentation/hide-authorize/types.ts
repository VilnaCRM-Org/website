import type { FunctionComponent } from 'react';

export type HiddenComponentWrapper = () => FunctionComponent;

export interface HideAuthorizePlugin {
  wrapComponents: {
    authorizeBtn: HiddenComponentWrapper;
    authorizeOperationBtn: HiddenComponentWrapper;
  };
}
