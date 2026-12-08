// Metro in the pnpm monorepo. Expo's default config already watches the workspace and resolves packages
// from both node_modules folders. The old manual overrides turned off normal lookup, which hid
// expo-router's own dependencies (such as @expo/metro-runtime) under pnpm and broke the iOS bundle.
const { getDefaultConfig } = require('expo/metro-config')

module.exports = getDefaultConfig(__dirname)
