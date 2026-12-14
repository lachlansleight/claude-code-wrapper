import { PARAM_FIELDS, type FaceParams, type ParamField } from "./faceParams";

export { PARAM_FIELDS, type FaceParams, type ParamField };

export function paramFieldsList(): readonly ParamField[] {
    return PARAM_FIELDS;
}
