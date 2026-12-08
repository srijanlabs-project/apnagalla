/** This build's version (app/version.json, put in at build time). */
declare const __APP_VERSION__: { release: string; name: string; code: number; commit: string; builtAt: string; flavor?: 'prod' | 'uat' } | undefined;

const v = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : { release: 'dev', name: '', code: 0, commit: '', builtAt: '' };

export const APP_VERSION = v;
/** The version name; the UAT APK counts its builds apart from production, so it carries "-uat". */
const name = v.name && v.flavor === 'uat' ? `${v.name}-uat` : v.name;
/** Short form sent to the server and shown on Devices: "R11-0.122.6090.1". */
export const APP_VERSION_TAG = [v.release, name].filter(Boolean).join('-');
/** Shown under More: "R11 · 0.122.6090.1 · 9fd8a81". */
export const APP_VERSION_LABEL = [v.release, name, v.commit].filter(Boolean).join(' · ');
