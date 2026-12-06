// Which build of Friendsmas this is. Vite stamps it at build time, the same
// for the Worker and the pages, so the server can spot a TV running old code.
declare const __BUILD_ID__: string | undefined;
export const BUILD_ID: string = typeof __BUILD_ID__ !== "undefined" ? __BUILD_ID__ : "dev";
