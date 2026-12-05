import manifest from '../build/runtime-manifest.json' with { type: 'json' };
export type Resource = { file: string; bytes: number; sha256: string; mime: string };
export function resourceURL(base: string, resource: Resource) { const origin = import.meta.env?.VITE_CDN_ORIGIN; return origin ? `${origin.replace(/\/$/, '')}/bga/redalert/${resource.sha256}${resource.file.slice(resource.file.lastIndexOf('.'))}` : `${base.replace(/\/$/, '')}/${resource.file}`; }
export function residentResources(base: string) { return Object.values(manifest.files).map(resource => ({ url: resourceURL(base, resource), bytes: resource.bytes })); }
export function coverURL(base: string) { return resourceURL(base, manifest.files.cover); }
