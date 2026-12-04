// How often a Live listener's page asks for news: the server tells each tab
// (Feed.pollMs), slower as the room grows, so one server keeps up with a crowd.

/** A listener's poll interval for a crowd this size: every 1.5 s in a small room, up to every 4 s in a big one. */
export function pollMsFor(viewers: number) {
  if (viewers < 150) return 1500;
  if (viewers < 500) return 2500;
  return 4000;
}
