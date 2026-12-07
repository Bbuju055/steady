// Expo's default Metro config through Sentry's wrapper, which stamps each bundle and its source map
// with a matching debug ID so Sentry can show real file names and lines for crashes.
// It also resolves the shared pure code in supabase/functions/read-week (the voice check and the
// weekly letter rules), which the app and the Edge Function both run.
const { getSentryExpoConfig } = require('@sentry/react-native/metro')
const path = require('path')

const config = getSentryExpoConfig(__dirname)
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../../supabase/functions/read-week')]

module.exports = config
