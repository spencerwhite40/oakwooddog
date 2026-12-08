// The background location task has to be defined when the bundle starts, before any screen loads:
// when iOS relaunches the app in the background mid-walk, it delivers readings straight to the task.
import './src/native/location'
import 'expo-router/entry'
