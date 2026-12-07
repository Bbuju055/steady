import { Redirect } from 'expo-router'

/**
 * Google or Microsoft sends the person back to steady://calendar after sign-in. The sign-in
 * sheet usually catches that address itself; if the app is opened with it instead, go to You.
 */
export default function CalendarReturn() {
  return <Redirect href="/(tabs)/you" />
}
