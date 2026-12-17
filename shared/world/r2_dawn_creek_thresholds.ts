/** Physical pads already used by the original same-owner Dawn/Creek passage.
 * All tuples are local tile coordinates; world foot = (x + .5, y + .5, 0).
 * These regions do not share a coordinate plane. This is not a new door or a permission check. */
export const DAWN_CREEK_THRESHOLDS = Object.freeze({
  town:Object.freeze({
    area:'dawn-town', version:'dawn-town-first-shift@1', crossing:Object.freeze([2,12] as const),
    landmark:Object.freeze([4,12] as const), board:Object.freeze([3,11] as const), backToTown:Object.freeze([7,12] as const),
  }),
  creek:Object.freeze({
    area:'creek-bay', version:'creek-bay-graybox@2', crossing:Object.freeze([0,34] as const),
    landmark:Object.freeze([6,34] as const), backToCreek:Object.freeze([9,34] as const), road:'R00',
  }),
});
