/**
 * Runs once when the server starts. In production, a missing required setting stops the start with every
 * missing name in the log (Render shows it on the deploy), rather than the site failing one page at a time.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { productionProblems } = await import('./lib/env')
  const problems = productionProblems()
  if (problems.length) {
    const msg = `[startup] Production is missing settings. Add them in Render, Environment (see docs/go-live-render.md):\n - ${problems.join('\n - ')}`
    console.error(msg)
    throw new Error(msg)
  }
}
