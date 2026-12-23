// The version of what a page and the server say to each other. A page sends it with create and join,
// and the server turns away any other, so a page left open from before a deploy can't make or join a
// room that half works (the films between levels are the server's since version 2: a page without
// them shows a frozen game, or plays its own films on its own clock). Bump it whenever the messages
// change in a way an older page would get wrong.
export const PROTOCOL = 2;
export const STALE = 'A new version is out. Reload.';

// Is this create or join from a page that speaks the same?
export const sameProtocol = (msg) => msg?.v === PROTOCOL;
