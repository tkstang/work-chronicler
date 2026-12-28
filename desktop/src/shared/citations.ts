/** One reference as it is written, such as `12` or `7–9`, and what it covers */
export interface Citation {
  label: string;
  numbers: string[];
}

const GROUP = /\[(\d+(?:\s*[,;–-]\s*\d+)*)\]/;
/** Nobody means more than this with one range */
const MAX_RANGE = 1000;

/**
 * A draft's text, split into words and the references between them. Bold
 * marks go: they are not shown, and an agent may put them inside a reference.
 */
export function splitCitations(text: string): (string | Citation[])[] {
  const plain = text.replace(/\*\*/g, '');
  return plain.split(GROUP).map((part, i) =>
    i % 2 === 0
      ? part
      : part.split(/\s*[,;]\s*/).map((label) => {
          const [from = 0, to = from] = label.split(/\s*[–-]\s*/).map(Number);
          const size = Math.abs(to - from) + 1;
          // No record is called that, so it counts as one that isn't there
          if (size > MAX_RANGE) return { label, numbers: [label] };
          const numbers = Array.from({ length: size }, (_, n) =>
            String(Math.min(from, to) + n),
          );
          return { label, numbers };
        }),
  );
}
