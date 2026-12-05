/**
 * One rule for "the screen is held upright" shared by the character canvas and the project wall, so that the two can never
 * disagree (a big cropped character with a small two-row wall, or the other way round).
 */
export const PORTRAIT_BELOW = 0.9;
export const isPortraitView = (w: number, h: number): boolean => h > 0 && w / h < PORTRAIT_BELOW;
