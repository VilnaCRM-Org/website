// Runs after the runtime-config data block and before the page's own scripts. When the filled-in
// runtime config says sign-up is open, it marks <html> so the stylesheet can hide the "opens
// later" notice and show a same-sized preview of the form until the page hydrates, and it hands
// the #signUp anchor to the preview's heading. Without JavaScript, or with a missing or
// malformed value, nothing is marked and the notice shows.
(function markSignUp() {
  // The same shape check as readRuntimeConfig (src/config/runtime/source.ts): if the page would
  // fall back to the closed notice, this must not hide it.
  function isOpen(config) {
    return (
      config !== null &&
      typeof config === 'object' &&
      config.signUpEnabled === true &&
      typeof config.graphqlApiUrl === 'string' &&
      typeof config.sentryDsn === 'string' &&
      (config.sentryTracesSampleRate === '' || typeof config.sentryTracesSampleRate === 'number') &&
      typeof config.analyticsId === 'string' &&
      Array.isArray(config.tracePropagationTargets) &&
      config.tracePropagationTargets.every(entry => typeof entry === 'string')
    );
  }

  try {
    const block = document.getElementById('runtime-config');
    const config = block && JSON.parse(block.textContent);
    if (!isOpen(config)) {
      return;
    }
    document.documentElement.setAttribute('data-sign-up', 'on');
    const notice = document.getElementById('signUp');
    const preview = document.getElementById('signUp-pending');
    if (notice && preview) {
      notice.id = 'signUp-closed';
      preview.id = 'signUp';
    }
  } catch {
    // A block that is not valid JSON leaves sign-up closed.
  }
})();
