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
          const last = to > from && to - from < MAX_RANGE ? to : from;
          const numbers = Array.from({ length: last - from + 1 }, (_, n) =>
            String(from + n),
          );
          if (to !== last) numbers.push(String(to));
          return { label, numbers };
        }),
  );
}
