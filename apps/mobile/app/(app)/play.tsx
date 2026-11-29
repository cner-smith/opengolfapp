import { Redirect } from 'expo-router'

// The Play tab's button starts or resumes a round itself (PlayTabButton in
// _layout); the route exists only to hold its place in the bar.
export default function Play() {
  return <Redirect href="/(app)" />
}
