/* Puzzle Builder — analysis worker. Runs the (possibly slow) solver work off the main thread with the same
 * engine the page uses (/ui/engine.js assigns window.PuzzleEngine, so alias window).
 * Replies twice per request: { id, validation, mins } as soon as the checks are done, then { id, discovery }. */
self.window = self;
importScripts('/ui/engine.js');

self.onmessage = function (ev) {
  var msg = ev.data || {};
  var E = self.PuzzleEngine;
  var validation;
  try {
    validation = E.validatePuzzle(msg.puzzle, msg.ctx);
    var mins = null;
    if (validation.analysis) {
      var variant = E.puzzleVariant(msg.puzzle, msg.kept);
      mins = E.minimalLoadouts(msg.puzzle, { abilities: msg.ctx.abilities, variant: variant }).loadouts;
    }
    self.postMessage({ id: msg.id, validation: validation, mins: mins });
  } catch (err) {
    self.postMessage({ id: msg.id, error: String((err && err.message) || err) });
    return;
  }
  try {
    var discovery = validation.playable === false ? { routes: [], error: 'not playable' } : E.discoverRoutes(msg.puzzle, msg.ctx);
    self.postMessage({ id: msg.id, discovery: discovery });
  } catch (err2) {
    self.postMessage({ id: msg.id, discovery: { routes: [], error: String((err2 && err2.message) || err2) } });
  }
};
