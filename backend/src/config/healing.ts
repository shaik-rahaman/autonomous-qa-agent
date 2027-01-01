/** Healing is on unless it is explicitly switched off. */
export function isHealingEnabled(): boolean {
  return process.env.HEALING_ENABLED !== 'false';
}
