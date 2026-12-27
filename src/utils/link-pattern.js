// A link pattern shows where the meeting code is, for example
//   https://meet.example.com/m/{code}   or   https://bridge.example.com/room?roomId={code}

const PLACEHOLDER = "{code}";
const STAND_IN = "MEETING-CODE";
const CODE = /^[\w-]{1,128}$/;

const withoutEndSlash = (path) => path.replace(/\/$/, "");

// Returns null when the pattern cannot be used.
export function parseLinkPattern(text) {
  if (text.split(PLACEHOLDER).length !== 2) return null;
  const sample = text.replace(PLACEHOLDER, STAND_IN);
  if (!URL.canParse(sample)) return null;
  const url = new URL(sample);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;

  const params = [...url.searchParams];
  if (params.length === 0 && url.pathname.endsWith(`/${STAND_IN}`)) {
    return { text, origin: url.origin, path: url.pathname.slice(0, -STAND_IN.length), param: null };
  }
  if (params.length === 1 && params[0][1] === STAND_IN) {
    return { text, origin: url.origin, path: withoutEndSlash(url.pathname), param: params[0][0] };
  }
  return null;
}

// Returns the meeting code of a link, or null when the link does not have the shape of the pattern.
export function findMeetingCode(url, { origin, path, param }) {
  if (url.origin !== origin) return null;
  let code;
  if (param === null) {
    if (!url.pathname.startsWith(path)) return null;
    code = withoutEndSlash(url.pathname.slice(path.length));
  } else {
    // Two codes in one link would leave open which room is meant.
    const values = url.searchParams.getAll(param);
    if (withoutEndSlash(url.pathname) !== path || values.length !== 1) return null;
    code = values[0];
  }
  return CODE.test(code) ? code : null;
}

export const fillLinkPattern = ({ text }, code) => text.replace(PLACEHOLDER, code);
