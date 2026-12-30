/** Edits that turn one word into the other. Two swapped letters count as one. */
export function editDistance(a: string, b: string): number {
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min((last[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (last[j - 1] ?? 0) + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, (beforeLast[j - 2] ?? 0) + 1);
      current.push(best);
    }
    [beforeLast, last] = [last, current];
  }
  return last[b.length] ?? 0;
}

/** The words somebody most likely meant, best first. Empty when nothing comes close. */
export function closest(word: string, candidates: Iterable<string>, count = 3): string[] {
  const typed = word.toLowerCase();
  if (typed === "") return [];
  const allowed = Math.max(1, Math.floor(typed.length / 3));
  return [...new Set(candidates)]
    .map((candidate) => ({ candidate, score: candidate.startsWith(typed) && typed.length > 1 ? 0.5 : editDistance(typed, candidate) }))
    .filter(({ score }) => score <= allowed)
    .sort((a, b) => a.score - b.score || a.candidate.localeCompare(b.candidate))
    .slice(0, count)
    .map(({ candidate }) => candidate);
}

export const didYouMean = (word: string, candidates: Iterable<string>): string[] => {
  const similar = closest(word, candidates);
  return similar.length > 0 ? [`Did you mean: ${similar.join(", ")}`] : [];
};
