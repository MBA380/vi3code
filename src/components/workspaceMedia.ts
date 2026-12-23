export function mediaKind(src: string) {
  if (/\.(mp4|webm|mov|m4v)(?:[?#]|$)|^data:video\//i.test(src)) return "video";
  if (/\.(mp3|wav|ogg|m4a|flac)(?:[?#]|$)|^data:audio\//i.test(src)) return "audio";
  if (/\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#]|$)/i.test(src)) return "image";
  return null;
}

export function localMediaPath(href: string) {
  if (/^\/\//.test(href) || (/^[a-z][\w+.-]*:/i.test(href) && !/^file:\/\//i.test(href)))
    return null;
  const path = href.split(/[?#]/, 1)[0];
  return mediaKind(path) ? path : null;
}
