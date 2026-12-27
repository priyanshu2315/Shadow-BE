import { AppError } from "../utils/app-error.js";

// validate({ body, params, query }): checked values are placed in req.validated.
export function validate(schemas) {
  return (req, _res, next) => {
    req.validated ??= {};
    for (const [part, schema] of Object.entries(schemas)) {
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        const messages = result.error.issues.map((issue) => {
          const field = issue.path.join(".");
          return field ? `${field}: ${issue.message}` : issue.message;
        });
        throw new AppError(400, messages.join("; "), "VALIDATION_ERROR");
      }
      req.validated[part] = result.data;
    }
    next();
  };
}
