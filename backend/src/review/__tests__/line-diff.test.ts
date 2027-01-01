import { diffLines } from '../line-diff';

const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
const change = (...numbers: number[]) => lines.map((text, i) => (numbers.includes(i + 1) ? `${text}!` : text)).join('\n');

it('shows each changed line with three lines around it', () => {
  const [place, ...rest] = diffLines(lines.join('\n'), change(10));
  expect(rest).toEqual([]);
  expect(place.map(({ type, line }) => `${type} ${line}`)).toEqual(['same 7', 'same 8', 'same 9', 'removed 10', 'added 10', 'same 11', 'same 12', 'same 13']);
});

it('keeps distant changes apart and shows nothing for equal texts', () => {
  expect(diffLines(lines.join('\n'), change(2, 18))).toHaveLength(2);
  expect(diffLines('a\nb', 'a\nb')).toEqual([]);
});

it('copes with added lines', () => {
  const [place] = diffLines('a\nc', 'a\nb\nc');
  expect(place).toEqual([{ type: 'same', text: 'a', line: 1 }, { type: 'added', text: 'b', line: 2 }, { type: 'same', text: 'c', line: 2 }]);
});
