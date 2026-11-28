import NetInfo from '@react-native-community/netinfo'

/** Calls back with true when the phone goes online and false when it drops off. */
export function onConnectivity(fn: (online: boolean) => void) {
  let last: boolean | null = null
  return NetInfo.addEventListener((s) => {
    const online = Boolean(s.isConnected && s.isInternetReachable !== false)
    if (online !== last) {
      last = online
      fn(online)
    }
  })
}
