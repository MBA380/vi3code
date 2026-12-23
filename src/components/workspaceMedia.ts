export function mediaKind(src: string) {
  if (/\.(mp4|webm|mov|m4v)(?:[?#]|$)|^data:video\//i.test(src)) return "video";
  if (/\.(mp3|wav|ogg|m4a|flac)(?:[?#]|$)|^data:audio\//i.test(src)) return "audio";
  if (/\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#]|$)|^data:image\//i.test(src)) return "image";
  return null;
}

export function normalizeLocalMediaPath(src: string): string {
  const withoutHashOrQuery = src.split(/[?#]/, 1)[0] ?? "";
  const stripped = withoutHashOrQuery.replace(/^file:\/\/(?:localhost)?/i, "");
  try {
    return decodeURIComponent(stripped);
  } catch {
    return stripped;
  }
}

export function localMediaPath(href: string) {
  if (/^\/\//.test(href) || (/^[a-z][\w+.-]*:/i.test(href) && !/^file:\/\//i.test(href)))
    return null;
  const path = href.split(/[?#]/, 1)[0];
  return mediaKind(path) ? path : null;
}
