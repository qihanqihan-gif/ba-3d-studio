// Limit a furniture exit correction to landing and settled standing. All times
// come from measurements on the original actor. The target may be freely swapped.
export function protectDepartureStep(weights, walk, time, ramp) {
  if (!walk || time < walk.fadeOutStart) return weights;
  const smooth = x => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  let gain = 0;
  if (time < walk.walkStart) {
    gain = 1 - smooth((time - walk.fadeOutStart) / (walk.walkStart - walk.fadeOutStart));
  } else if (walk.settleStart != null) {
    gain = smooth((time - walk.settleStart) / ramp);
  }
  return {left: weights.left * gain, right: weights.right * gain};
}
