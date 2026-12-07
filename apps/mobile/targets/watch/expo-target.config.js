/**
 * Steady's Apple Watch app: today's session, logging a set from the wrist, and rest. It talks
 * to the phone with WatchConnectivity (modules/watch-link); the phone stays the source of truth.
 */
/* global module */
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = () => ({
  type: 'watch',
  name: 'SteadyWatch',
  bundleIdentifier: '.watchkitapp',
  deploymentTarget: '10.0',
  icon: '../../assets/icon.png',
  frameworks: ['SwiftUI', 'WatchConnectivity'],
  colors: {
    ember: '#FF5B24',
    chalk: '#F2EFE8',
  },
})
