/** An error whose message is safe and helpful to show the user. */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, msg: string, details?: unknown) => new AppError(400, code, msg, details);
export const notFound = (msg = "We couldn't find that.") => new AppError(404, "not_found", msg);
export const conflict = (code: string, msg: string, details?: unknown) => new AppError(409, code, msg, details);
export const unauthorized = (msg = "Please sign in.") => new AppError(401, "unauthorized", msg);
export const forbidden = (msg = "You don't have access to this.") => new AppError(403, "forbidden", msg);
