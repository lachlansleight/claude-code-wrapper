/** A request refused with a status and a short code (`{ "error": code }`). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}
