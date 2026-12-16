/** Display reads only. Never apply a browser validator to a control or edit request. */
export function cacheableGeoPath(path: string) {
  return /^\/(brands|platforms|workspaces)$/.test(path)
    || /^\/brands\/[0-9a-f-]+\/(data|topics|sources|meta|reports|replays|owned-domains|sentiment-mentions|question-citations)(?:\?|$)/i.test(path);
}

export function geoValidator(value?: string | null) {
  return value && /^W\/"geo-[0-9a-f]{64}"$/.test(value) ? value : undefined;
}
