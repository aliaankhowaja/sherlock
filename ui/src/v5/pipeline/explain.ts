/** Turn a raw API error into a sentence and a fix. */
export function explain(error: string, what: string): { what: string; fix: string } {
  if (/Failed to fetch|NetworkError|request failed: 5(02|03|04)|ECONN|proxy/i.test(error)) return { what: `${what}: Sherlock's server isn't answering.`, fix: 'Start it with `sherlock serve`, then try again.' }
  if (/502|langgraph|langsmith|upstream|connection refused|timed out/i.test(error)) return { what: `${what}: your LangGraph app isn't answering.`, fix: 'Start your app (for the demo: `make demo`), then try again.' }
  if (/404|no diagnosis|not found/i.test(error)) return { what: `${what}: that item doesn't exist (any more).`, fix: 'Go back to the pipeline and pick it again.' }
  return { what: `${what}.`, fix: `The server said: ${error}. Reload the page; if it keeps happening, restart \`sherlock serve\`.` }
}
