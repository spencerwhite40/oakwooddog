import 'vitest'

declare module 'vitest' {
  export interface ProvidedContext {
    dbName: string
  }
}
