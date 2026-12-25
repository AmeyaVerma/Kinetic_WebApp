/**
 * Siddharth 19 Dec 2026 (change 9): "change the on water tab to on board". Label only, both companies.
 * The database still says "On the water" in its stage and status words (0800); screens show "On board".
 */
export const onBoard = (s: string): string => s.replace(/On the water/g, 'On board').replace(/on the water/g, 'on board')
