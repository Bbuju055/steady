/**
 * Steady's widget extension: the lock-screen and Dynamic Island rest timer (a Live Activity)
 * and the home-screen and lock-screen "today" widgets. Shares the app's App Group to read
 * what lib/widget.ts writes.
 */
/* global module */
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'RestTimer',
  deploymentTarget: '16.2',
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit'],
  bundleIdentifier: '.resttimer',
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
})
