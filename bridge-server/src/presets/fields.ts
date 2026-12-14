// The fields of one row of a face: what a preset sets, and the firmware
// draws. The list and its order are the firmware's `Face::FieldIndex`
// (robot/*/src/face/FacePrimitives.h), and the ranges are its
// `Face::kFieldRanges`: a preset with a value outside its field's range is
// refused by the robot, so it is refused here first.
//
// Adding a field means changing both, and more besides:
// docs/firmware/ADDING_A_FACE_PARAMETER.md.

export interface Field {
  name: string
  /** The least and greatest value the field may hold, in stored units. */
  min: number
  max: number
}

export const FIELDS: readonly Field[] = [
  { name: 'eye_dy', min: -240, max: 240 },
  { name: 'eye_rx', min: 0, max: 240 },
  { name: 'eye_open_amt', min: 0, max: 240 },
  { name: 'eye_arc_amt', min: -240, max: 240 },
  { name: 'eye_thick', min: 0, max: 240 },
  { name: 'eye_wave_amp', min: 0, max: 240 },
  { name: 'eye_wave_freq', min: 0, max: 1000 },
  { name: 'eye_wave_speed', min: -10000, max: 10000 },
  { name: 'pupil_dx', min: -240, max: 240 },
  { name: 'pupil_dy', min: -240, max: 240 },
  { name: 'pupil_r', min: 0, max: 240 },
  { name: 'mouth_dy', min: -240, max: 240 },
  { name: 'mouth_rx', min: 0, max: 240 },
  { name: 'mouth_open_amt', min: 0, max: 240 },
  { name: 'mouth_arc_amt', min: -240, max: 240 },
  { name: 'mouth_thick', min: 0, max: 240 },
  { name: 'mouth_wave_amp', min: 0, max: 240 },
  { name: 'mouth_wave_freq', min: 0, max: 1000 },
  { name: 'mouth_wave_speed', min: -10000, max: 10000 },
  { name: 'face_rot', min: -180, max: 180 },
  { name: 'face_y', min: -240, max: 240 },
  { name: 'ring_r', min: 0, max: 255 },
  { name: 'ring_g', min: 0, max: 255 },
  { name: 'ring_b', min: 0, max: 255 },
  { name: 'arm_min_deg', min: -90, max: 90 },
  { name: 'arm_max_deg', min: -90, max: 90 },
  { name: 'arm_period_ms', min: 0, max: 32767 },
  { name: 'arm_interval_ms', min: 0, max: 32767 },
  { name: 'led_brightness', min: 0, max: 1000 },
  { name: 'led_spot_brightness', min: -1000, max: 1000 },
  { name: 'led_spot_size', min: 0, max: 1000 },
  { name: 'led_spot_pos', min: -4000, max: 4000 },
]

export const FIELD_COUNT = FIELDS.length
