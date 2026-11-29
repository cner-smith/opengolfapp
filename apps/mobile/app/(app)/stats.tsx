import { Redirect } from 'expo-router'

// Stats moved under Insights (#1535); old links land on its Scoring side.
export default function Stats() {
  return <Redirect href="/(app)/insights?view=scoring" />
}
