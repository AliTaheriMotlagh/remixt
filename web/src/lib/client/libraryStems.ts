import type { LoadableStem } from "./studioStore";

/** The library's vocals or beats, read once per visit (again after a failure). */
const cache = new Map<"beat" | "vocals", Promise<LoadableStem[]>>();

export function libraryStems(kind: "beat" | "vocals"): Promise<LoadableStem[]> {
  let found = cache.get(kind);
  if (!found) {
    found = fetch(`/api/stems?kind=${kind}`)
      .then((res) => {
        if (!res.ok) throw new Error(`The library answered ${res.status}`);
        return res.json();
      })
      .then((data: { stems?: LoadableStem[] }) => data.stems ?? [])
      .catch(() => {
        cache.delete(kind);
        return [];
      });
    cache.set(kind, found);
  }
  return found;
}
