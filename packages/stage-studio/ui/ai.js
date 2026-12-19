/*
 * Stage Studio — Gemini "bring your own key" client (Items → Prompts → Send to Gemini).
 *
 * Same rules as Puppet Maker's AI assist (docs/puppets/ai-assist.md):
 *  - Google Gemini API calls have been removed; prompt builders remain for copy/paste use.
 *  - every call is an explicit user action with a confirmation (it spends the user's credits); results are drafts
 *    that go through the normal import / review steps.
 * Exposes window.StageAI.
 */
(function () {
  'use strict';
  var BASE = '';
  var KEY = 'stageStudio.gemini.key';
  var IMAGE_MODEL = 'stageStudio.gemini.imageModel';
  var TEXT_MODEL = 'stageStudio.gemini.textModel';
  var IMAGE_MODELS = 'stageStudio.gemini.imageModels';
  var TEXT_MODELS = 'stageStudio.gemini.textModels';
  var FORGOTTEN = 'stageStudio.gemini.forgotten';
  var DEFAULT_IMAGE_MODELS = ['gemini-3-pro-image', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'];
  var DEFAULT_TEXT_MODELS = ['gemini-3.1-pro-preview', 'gemini-3.8-flash', 'gemini-2.5-pro', 'gemini-2.5-flash'];
  var verified = null; // null = not checked this session
  var listeners = [];

  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function get(k) { var s = store(); return s ? s.getItem(k) || '' : ''; }
  function set(k, v) { var s = store(); if (!s) return; if (v) s.setItem(k, v); else s.removeItem(k); }
  function changed() { listeners.forEach(function (fn) { try { fn(status()); } catch (e) { /* ignore */ } }); }

  function list(k, dflt) {
    try { var l = JSON.parse(get(k) || '[]'); return l.length ? l : dflt.slice(); } catch (e) { return dflt.slice(); }
  }

  function key() { return get(KEY).trim(); }
  function imageModel() { return get(IMAGE_MODEL) || list(IMAGE_MODELS, DEFAULT_IMAGE_MODELS)[0]; }
  function textModel() { return get(TEXT_MODEL) || list(TEXT_MODELS, DEFAULT_TEXT_MODELS)[0]; }

  /** { hasKey, state: none | saved | verified | invalid, masked, imageModel, textModel, imageModels, textModels } */
  function status() {
    var k = key();
    var masked = !k ? '' : k.length > 8 ? k.slice(0, 4) + '…' + k.slice(-4) : '••••';
    return {
      hasKey: !!k,
      state: !k ? 'none' : verified === null ? 'saved' : verified ? 'verified' : 'invalid',
      masked: masked,
      looksValid: /^AIza[0-9A-Za-z\-_]{30,}$/.test(k),
      imageModel: imageModel(),
      textModel: textModel(),
      imageModels: list(IMAGE_MODELS, DEFAULT_IMAGE_MODELS),
      textModels: list(TEXT_MODELS, DEFAULT_TEXT_MODELS),
    };
  }

  function setKey(k) {
    set(KEY, String(k || '').trim());
    set(FORGOTTEN, '');
    verified = null;
    changed();
  }

  function forget() {
    set(KEY, '');
    try { window.sessionStorage.setItem(FORGOTTEN, '1'); } catch (e) { /* ignore */ }
    verified = null;
    changed();
  }

  function setModels(img, txt) {
    if (img) set(IMAGE_MODEL, img);
    if (txt) set(TEXT_MODEL, txt);
    changed();
  }

  function modelUrl(_model) {
    throw new Error('Google Gemini API calls have been removed.');
  }

  /** Disabled: Google Gemini API calls have been removed. */
  function verify() {
    verified = false;
    changed();
    return Promise.reject(new Error('Google Gemini API calls have been removed.'));
  }

  /** Disabled: external API key probing has been removed. */
  function probeHubKey(_force) {
    return Promise.resolve(false);
  }

  function parse(json) {
    var j = json || {};
    if (j.error) throw new Error(j.error.message || 'Gemini error');
    var images = [], texts = [], blocked = null;
    (j.candidates || []).forEach(function (c) {
      ((c.content && c.content.parts) || []).forEach(function (p) {
        var inline = p.inlineData || p.inline_data;
        if (inline && inline.data) images.push({ mimeType: inline.mimeType || inline.mime_type || 'image/png', data: inline.data });
        if (typeof p.text === 'string') texts.push(p.text);
      });
      if (!images.length && c.finishReason && c.finishReason !== 'STOP') blocked = c.finishReason;
    });
    if (j.promptFeedback && j.promptFeedback.blockReason) blocked = j.promptFeedback.blockReason;
    var u = j.usageMetadata || null;
    return { images: images, text: texts.join('\n').trim(), blocked: blocked, usage: u ? { promptTokens: u.promptTokenCount, outputTokens: u.candidatesTokenCount, totalTokens: u.totalTokenCount } : null };
  }

  function call(_model, _body) {
    return Promise.reject(new Error('Google Gemini API calls have been removed.'));
  }

  function parts(prompt, images) {
    var out = [{ text: prompt }];
    (images || []).forEach(function (img) { out.push({ inline_data: { mime_type: img.mimeType, data: img.data } }); });
    return out;
  }

  /** Prompt (+ reference images) → { images: [{ mimeType, data }], text, blocked, usage }. */
  function generateImage(prompt, images) {
    return call(imageModel(), { contents: [{ role: 'user', parts: parts(prompt, images) }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } });
  }

  /** Prompt → { data (parsed JSON or null), text, blocked, usage }. */
  function generateJson(prompt) {
    return call(textModel(), { contents: [{ role: 'user', parts: parts(prompt) }], generationConfig: { responseMimeType: 'application/json' } }).then(function (out) {
      var raw = out.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      var data = null;
      try { data = JSON.parse(raw); } catch (e) {
        var a = raw.indexOf('{'), b = raw.lastIndexOf('}');
        if (a >= 0 && b > a) { try { data = JSON.parse(raw.slice(a, b + 1)); } catch (e2) { data = null; } }
      }
      return { data: data, text: raw, blocked: out.blocked, usage: out.usage };
    });
  }

  /** Prompt → { text, blocked, usage }. */
  function generateText(prompt) {
    return call(textModel(), { contents: [{ role: 'user', parts: parts(prompt) }] });
  }

  /** Canvas / data URL → inline image for a request. */
  function inlineFromDataUrl(dataUrl) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(String(dataUrl || ''));
    return m ? { mimeType: m[1], data: m[2] } : null;
  }

  window.StageAI = {
    status: status, setKey: setKey, forget: forget, verify: verify, setModels: setModels, probeHubKey: probeHubKey,
    generateImage: generateImage, generateJson: generateJson, generateText: generateText, inlineFromDataUrl: inlineFromDataUrl,
    onChange: function (fn) { listeners.push(fn); },
    defaults: { imageModels: DEFAULT_IMAGE_MODELS, textModels: DEFAULT_TEXT_MODELS },
  };
  probeHubKey(false);
})();
