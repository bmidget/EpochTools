/*
 * Stage Studio — Gemini "bring your own key" client (Items → Prompts → Send to Gemini).
 *
 * Same rules as Puppet Maker's AI assist (docs/puppets/ai-assist.md):
 *  - the API key is typed in by the user and stored only in this browser (localStorage); it is sent only to
 *    Google (x-goog-api-key header), never to the studio server or into data/;
 *  - when EpochTools runs next to an EpochToolsHub checkout with a `gemini-ai-key` file, that key is offered;
 *  - every call is an explicit user action with a confirmation (it spends the user's credits); results are drafts
 *    that go through the normal import / review steps.
 * Exposes window.StageAI.
 */
(function () {
  'use strict';
  var BASE = 'https://generativelanguage.googleapis.com/v1beta';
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

  function modelUrl(model) {
    var m = String(model || '').replace(/^models\//, '');
    if (!/^[a-z0-9.\-_]+$/i.test(m)) throw new Error('Invalid model name "' + model + '"');
    return BASE + '/models/' + m + ':generateContent';
  }

  /** Checks the key by listing models (free) and remembers the image / text models it can use. */
  function verify() {
    var k = key();
    if (!k) return Promise.reject(new Error('No key saved.'));
    return fetch(BASE + '/models?pageSize=200', { method: 'GET', headers: { 'x-goog-api-key': k } })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; }); })
      .then(function (r) {
        if (!r.res.ok) {
          verified = false;
          changed();
          throw new Error((r.data && r.data.error && r.data.error.message) || 'Google rejected the key (' + r.res.status + ').');
        }
        verified = true;
        var models = (r.data.models || []).filter(function (m) { return m.name && (m.supportedGenerationMethods || ['generateContent']).indexOf('generateContent') >= 0; })
          .map(function (m) { return m.name.replace(/^models\//, ''); });
        var img = models.filter(function (n) { return /image/i.test(n); }).sort().reverse();
        var txt = models.filter(function (n) { return /gemini/i.test(n) && !/image|embedding|tts|aqa|robotics|computer-use|deep-research|audio|live/i.test(n); }).sort().reverse();
        if (img.length) set(IMAGE_MODELS, JSON.stringify(img));
        if (txt.length) set(TEXT_MODELS, JSON.stringify(txt));
        if (img.length && img.indexOf(get(IMAGE_MODEL)) < 0) set(IMAGE_MODEL, img[0]);
        if (txt.length && txt.indexOf(get(TEXT_MODEL)) < 0) set(TEXT_MODEL, txt[0]);
        changed();
        return { imageModels: img, textModels: txt };
      });
  }

  /** Offers the EpochToolsHub key file when this browser has no key yet. */
  function probeHubKey(force) {
    var forgotten = false;
    try { forgotten = !!window.sessionStorage.getItem(FORGOTTEN); } catch (e) { /* ignore */ }
    if (!force && (key() || forgotten)) return Promise.resolve(false);
    return fetch('/api/hub-gemini-key', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) {
        if (d && d.available && d.key) { setKey(d.key); return true; }
        return false;
      })
      .catch(function () { return false; });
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

  function call(model, body) {
    var k = key();
    if (!k) return Promise.reject(new Error('No Gemini API key — add yours under AI settings.'));
    return fetch(modelUrl(model), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; }); })
      .then(function (r) {
        if (!r.res.ok) throw new Error((r.data && r.data.error && r.data.error.message) || 'Gemini error ' + r.res.status);
        return parse(r.data);
      });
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
