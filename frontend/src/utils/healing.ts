/** How the replacement was found. Names come from the healing code; older runs have none. */
const STRATEGY: Record<string, string> = {
  closest_match: 'Closest text on the page',
  fast_path: 'Closest attribute on the page',
  llm_match: 'Chosen by the language model',
};
export const describeStrategy = (strategy?: string) => (strategy ? STRATEGY[strategy] || 'Found by the healing agent' : undefined);

/** Only a measured match has a number. */
export const describeConfidence = (confidence?: number) => (confidence === undefined ? 'Not measured' : `${Math.round(confidence * 100)}% match`);
