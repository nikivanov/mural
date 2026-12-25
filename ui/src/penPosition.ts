// The UI shows the pen's position as 0 (fully lifted) to 70 (as far towards the wall as it
// goes); the servo angle runs the other way.
export const PEN_POSITION_MAX = 70

export function clampPenPosition(position: number) {
  return Math.max(0, Math.min(PEN_POSITION_MAX, position))
}

export function toServoAngle(position: number) {
  return PEN_POSITION_MAX - clampPenPosition(position)
}

export function toPenPosition(servoAngle: number) {
  return clampPenPosition(PEN_POSITION_MAX - servoAngle)
}
