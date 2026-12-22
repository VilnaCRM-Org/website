// Runs right after runtime-config.js and before the page's own scripts. When the filled-in
// runtime config says sign-up is open, it marks <html> so the stylesheet can keep the "opens
// later" notice out of sight and reserve the form's space until the page hydrates. Without
// JavaScript, or with a missing or malformed value, nothing is marked and the notice shows.
(function markSignUp() {
  try {
    var block = document.getElementById('runtime-config');
    var config = block && JSON.parse(block.textContent);
    if (config && config.signUpEnabled === true) {
      document.documentElement.setAttribute('data-sign-up', 'on');
    }
  } catch {
    // A block that is not valid JSON leaves sign-up closed.
  }
})();
