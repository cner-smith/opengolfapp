import { Redirect } from 'expo-router'

// Shot patterns moved under Insights (#1535); old links land on its Patterns side.
export default function Patterns() {
  return <Redirect href="/(app)/insights?view=patterns" />
}
