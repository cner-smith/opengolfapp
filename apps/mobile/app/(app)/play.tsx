import { Redirect } from 'expo-router'

// The Play tab's button starts or resumes a round itself (PlayTabButton in
// _layout). The route only holds its place in the bar; reached another way
// (a link, an accessibility action), it starts a live round, as the button does
// with no round open.
export default function Play() {
  return <Redirect href="/(app)/round/new?mode=live" />
}
