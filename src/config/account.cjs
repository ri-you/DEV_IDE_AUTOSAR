/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

// Fill these public endpoints when your account service is ready.
// Google/Apple/GitHub client secrets belong on that server, never in this app.
module.exports = {
  clientId: 'local-code-studio-desktop',
  authorizeUrl: '',
  tokenUrl: '',
  sessionUrl: '',
  activationUrl: '',
  logoutUrl: '',
  providers: ['email', 'google', 'apple', 'github'],
  loginTimeoutMs: 180000,
  allowLoopbackHttp: false
};
