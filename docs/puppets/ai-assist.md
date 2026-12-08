# AI assist — Gemini with your own key

Code: `packages/puppet-maker/src/engine/gemini.ts` (requests, parsing, prompts — pure, tested),
`ui/ai.js` (panel & browser calls), `src/faceSheet.ts` + `POST /api/face-sets/from-sheet`
(face sheets). Tests: `tests/puppet-maker/ai-gemini.test.ts`, `studio-api.test.ts`.

## Principles

1. **Bring your own key.** Each user pastes their own Gemini API key and spends their own credits.
   The studio ships with no key and works fully without one; the AI tools stay disabled and the
   header badge says so (`✨ AI: no key` / `key set` / `Gemini ✓`).
2. **The key stays in the browser.** It is stored in `localStorage` (`puppetMaker.gemini.key`) and
   sent only to Google, in the `x-goog-api-key` header (never in a URL, never to the studio server,
   never into `data/`). *Verify* lists the models (free) to confirm it works and to discover the
   image models the key can use.
3. **Every call is an explicit action with a confirmation** naming the model and that it spends the
   user's credits.
4. **Results are drafts.** An image goes through the normal import (new session → *Views & layers*
   → …) or a face-set preview before anything is saved. Nothing is written to master data.

## Tools

| Tool | Input | Output → where it goes |
| --- | --- | --- |
| **Split into layers** | a finished character (current image or an upload) | a *layered sheet* (base body front/back + hair, shirt, jacket/cloak, pants, shoes, gloves, front & back), with the body under the clothes **filled in** → imported as a new session stamped `layered` |
| **Add a back view** | a single front image | a front + back sheet → new session (the puppet gets a real back instead of a mirrored front) |
| **New garment** | a layered sheet + a description and slot | a new layered sheet with the garment front / back on the same body → new session; saving adds the garment to the wardrobe for every layered puppet |
| **Face set** | a style description + eyes / brows / nose / mouth | a 3 × 3 sheet (`idle, blink, happy, angry, sad, surprised, hurt, dizzy, talk`) → sliced into a face set preview → saved to the playground face library |

The prompts (`layersPrompt`, `backViewPrompt`, `garmentPrompt`, `faceSetPrompt`) describe **exactly
the sheet layout the importer recognises** (see the layered sheet in
[layers-and-outfits.md](layers-and-outfits.md#importing-a-layered-sheet)), so AI results flow through
the same automatic tagging, fitting and cutting as hand-drawn sheets. Users can edit the prompt
before sending.

## Face sheets

`sliceFaceSheet` removes the background (same pipeline as character sheets), takes every drawing
(small pieces too), splits the content box into a 3 × 3 grid by centroid — so an eye and its brow
stay one cell — and pads all cells to one canvas so features keep their position between
expressions. `faceSetFromCells` scales them to 128 px wide and writes the set definition (eyes get
`mirror: true`; `size` defaults: eyes 0.2, nose 0.09, mouth 0.26; `aspect` from the idle cell).
Empty cells are reported and fall back to `idle` at runtime.

## Request shape (for reference)

```
POST https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent
x-goog-api-key: <user key>
{ "contents": [{ "role": "user", "parts": [ { "text": "<prompt>" }, { "inline_data": { "mime_type": "image/png", "data": "<base64>" } } ] }],
  "generationConfig": { "responseModalities": ["TEXT", "IMAGE"] } }
```

Images come back as `candidates[].content.parts[].inlineData` (`parseImageResponse` also accepts the
snake_case form); a missing image reports the finish / block reason and any text the model returned.
Default model `gemini-2.5-flash-image` (changeable; the verified key's list is offered).

## Adding another provider

Keep the same split: a pure module (request builder, response parser, prompts) with tests, and the
browser panel choosing the provider. The prompts and the sheet layout contract are provider-neutral.

## Limits

* Generative models may shift proportions or drift from the style; the importer's fit step and the
  tag editor are there to correct it, and re-generating is always an option.
* Calls run from the browser; Google's API must allow the page's origin (it does for API-key calls
  today). No live call is made by the automated tests.
