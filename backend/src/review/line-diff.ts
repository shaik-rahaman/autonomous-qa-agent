export interface DiffLine {
  type: 'same' | 'removed' | 'added';
  text: string;
  /** Line number in the saved script, or in the healed copy for an added line */
  line: number;
}

const CONTEXT = 3;

/** Changed lines with some lines around them, one list per changed place. */
export function diffLines(before: string, after: string): DiffLine[][] {
  const [a, b] = [before.split('\n'), after.split('\n')];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const all: DiffLine[] = [];
  const add = (type: DiffLine['type'], text: string, index: number) => all.push({ type, text, line: index + 1 });
  if (a.length === b.length) {
    // Healing changes text within lines, so lines can be compared one by one
    a.forEach((text, i) => {
      if (text === b[i]) return add('same', text, i);
      add('removed', text, i);
      add('added', b[i], i);
    });
  } else {
    a.slice(0, start).forEach((text, i) => add('same', text, i));
    a.slice(start, a.length - end).forEach((text, i) => add('removed', text, start + i));
    b.slice(start, b.length - end).forEach((text, i) => add('added', text, start + i));
    a.slice(a.length - end).forEach((text, i) => add('same', text, a.length - end + i));
  }

  const isNearChange = all.map((_, i) => all.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(({ type }) => type !== 'same'));
  const places: DiffLine[][] = [];
  all.forEach((line, i) => {
    if (!isNearChange[i]) return;
    if (!isNearChange[i - 1]) places.push([]);
    places[places.length - 1].push(line);
  });
  return places;
}
