// URL <-> run mapping. The app has two views: the composer ("/") and a specific run
// ("/run/:id"). wouter matches the route; this builds the path for navigation.

/** The path that represents a given open run (or the composer when none). */
export function pathForRun(id: string | undefined): string {
  return id ? `/run/${encodeURIComponent(id)}` : "/";
}
