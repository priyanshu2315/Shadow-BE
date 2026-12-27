// One JSON line per event. Never pass request bodies, links, tokens or credentials here.

function write(level, message, fields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const logger = {
  info: (message, fields) => write("info", message, fields),
  warn: (message, fields) => write("warn", message, fields),
  error: (message, error, fields) =>
    write("error", message, { ...fields, errorName: error?.name, errorCode: error?.code, errorMessage: error?.message, stack: error?.stack }),
};
