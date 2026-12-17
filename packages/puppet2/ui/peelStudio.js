import {
  DEFAULT_IMAGE_MODELS,
  DEFAULT_TEXT_MODELS,
  buildImageRequest,
  buildVisionJsonRequest,
  parseImageResponse,
  parseJsonResponse,
} from '/pm-engine/gemini.ts';
import {
  PEEL_ORDER,
  applyDetectedLayers,
  buildDetectLayersPrompt,
  buildIsolateGarmentPrompt,
  buildMasterTurnaroundPrompt,
  buildPeelBodyPrompt,
  createDefaultPeelPipeline,
  mapBuildToBodyType,
  pickContrastingChroma,
  resetDownstreamPasses,
  slugifyGearId,
  totalHeightInches,
} from '/src/peel.ts';

function blobToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

async function fetchImageBase64(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);
  const blob = await res.blob();
  return blobToBase64(blob);
}

/**
 * Renders the Layered Peel Studio inside Step 1 when `S.step1Tab === 'peel'`.
 * Handles Pass 0 (upload or generate master turnaround), Vision layer detection,
 * hands-free outer-to-inner peel execution with anchor-lock drift pause,
 * individual re-roll + downstream re-run, and draft gear staging / Library promotion.
 */
export function renderPeelStudio(ctx) {
  const { left, right, tb, S, el, api, getKey, toast, render, openGearSession, loadAssets, reloadSessionImages } = ctx;

  tb.append(el('span', {
    class: 'small muted',
    text: 'Layered Peel Studio — Start from a dressed turnaround (upload or generate), auto-detect layers, and peel outer → inner with Anchor Locking.',
  }));

  if (!S.character) {
    left.append(el('div', { class: 'card' }, [
      el('h3', { text: 'Select or Create a Character First' }),
      el('p', { class: 'small muted', text: 'Layered Peel Studio saves every pass and draft garment inside your character folder so refreshing never loses a generation.' }),
      el('button', {
        class: 'primary',
        text: 'Go to Characters',
        onclick: () => { S.step = 'characters'; render(); },
      }),
    ]));
    return;
  }

  const cid = S.character.id;
  if (!S.character.peel) {
    S.character.peel = createDefaultPeelPipeline(cid, {
      description: S.desc || '',
      heightFeet: S.character.height?.feet ?? S.heightFeet ?? 5,
      heightInches: S.character.height?.inches ?? S.heightInches ?? 8,
    });
  }
  const peel = S.character.peel;
  if (!S.peelUi) S.peelUi = { running: false, stopRequested: false, imgBust: Date.now(), openPrompts: {} };

  const persistPeel = async () => {
    const live = S.character.peel;
    S.character.bodyType = mapBuildToBodyType(live.build);
    S.character.height = { feet: live.heightFeet, inches: live.heightInches };
    const res = await api(`/api/characters/${cid}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        peel: live,
        bodyType: S.character.bodyType,
        height: S.character.height,
      }),
    });
    S.character = res.character;
  };

  /** Finds the image URL feeding into `passId` (previous enabled completed pass, or master.png). */
  const inputImageUrlForPass = (passId) => {
    const live = S.character.peel;
    const idx = PEEL_ORDER.indexOf(passId);
    for (let i = idx - 1; i >= 0; i--) {
      const prev = live.passes.find((p) => p.id === PEEL_ORDER[i]);
      if (prev && prev.enabled && prev.hasStrippedImage) {
        return `/api/characters/${cid}/peel/image/${prev.id}_body.png?v=${S.peelUi.imgBust}`;
      }
    }
    return `/api/characters/${cid}/peel/image/master.png?v=${S.peelUi.imgBust}`;
  };

  /** Runs a single pass (Isolate gear if applicable + Peel body with Anchor Lock). Returns 'ok' | 'paused_drift' | 'error'. */
  const executeSinglePass = async (pass, opts = { forceAccept: false }) => {
    const key = getKey();
    if (!key) {
      toast('Add a Gemini API key first.', 'bad');
      return 'error';
    }
    const model = S.imageModel || DEFAULT_IMAGE_MODELS[0];
    pass.status = 'running';
    pass.error = undefined;
    render();

    try {
      const currentUrl = inputImageUrlForPass(pass.id);
      const currentB64 = await fetchImageBase64(currentUrl);

      // 1) Isolate garment/hair from the CURRENT stripped state BEFORE peeling it off
      if (pass.gearSlot) {
        const isoPrompt = buildIsolateGarmentPrompt(pass);
        const isoReq = buildImageRequest(key, model, isoPrompt, [{ mimeType: 'image/png', data: currentB64 }], 'low');
        const isoRes = await fetch(isoReq.url, isoReq.init);
        const isoParsed = parseImageResponse(await isoRes.json());
        if (!isoParsed.images.length) {
          throw new Error(isoParsed.blocked || `Isolate call returned no image for ${pass.label}`);
        }
        const stageRes = await api(`/api/characters/${cid}/peel/pass/${pass.id}/gear`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataBase64: isoParsed.images[0].data,
            chromaHex: pass.chromaHex,
            gearId: pass.gearId,
            gearName: pass.gearName,
            slot: pass.gearSlot,
          }),
        });
        S.character = stageRes.character;
        S.peelUi.imgBust = Date.now();
        render();
      }

      // 2) Peel body pass — pass ONLY currentB64 so Gemini never copies back already-removed layers
      //    from master.png (server-side measureAndAnchorAlign mathematically locks framing to master.png).
      const livePeel = S.character.peel;
      const peelPrompt = buildPeelBodyPrompt(pass, { bodyType: mapBuildToBodyType(livePeel.build), description: livePeel.description });
      const peelReq = buildImageRequest(key, model, peelPrompt, [{ mimeType: 'image/png', data: currentB64 }], 'low');
      const peelRes = await fetch(peelReq.url, peelReq.init);
      const peelParsed = parseImageResponse(await peelRes.json());
      if (!peelParsed.images.length) {
        throw new Error(peelParsed.blocked || `Peel call returned no image for ${pass.label}`);
      }

      const bodyRes = await api(`/api/characters/${cid}/peel/pass/${pass.id}/body`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataBase64: peelParsed.images[0].data,
          forceAccept: Boolean(opts.forceAccept),
        }),
      });
      S.character = bodyRes.character;
      S.peelUi.imgBust = Date.now();
      await loadAssets();
      render();

      if (bodyRes.exceededThreshold) {
        toast(`Paused on ${pass.label}: drift ${(bodyRes.driftPct * 100).toFixed(1)}% exceeded 12%. Re-roll or Accept Drift.`, 'bad');
        return 'paused_drift';
      }
      return 'ok';
    } catch (e) {
      const livePass = S.character.peel.passes.find((x) => x.id === pass.id);
      if (livePass) {
        livePass.status = 'error';
        livePass.error = e.message || String(e);
        await persistPeel();
      }
      toast(`${pass.label} failed: ${e.message || e}`, 'bad');
      render();
      return 'error';
    }
  };

  /** Runs all enabled pending passes hands-free, pausing only on API failure or drift > 12%. */
  const runAllRemaining = async (startFromId = null) => {
    if (S.peelUi.running) return;
    if (!S.character.peel.hasMaster) {
      toast('Upload or generate a Master Turnaround (Pass 0) first.', 'bad');
      return;
    }
    S.peelUi.running = true;
    S.peelUi.stopRequested = false;
    render();
    try {
      const startIdx = startFromId ? PEEL_ORDER.indexOf(startFromId) : 0;
      for (let i = Math.max(0, startIdx); i < PEEL_ORDER.length; i++) {
        if (S.peelUi.stopRequested) {
          toast('Peel queue stopped.', 'ok');
          break;
        }
        const pid = PEEL_ORDER[i];
        const pass = S.character.peel.passes.find((x) => x.id === pid);
        if (!pass || !pass.enabled) continue;
        if (pass.status === 'done' && !startFromId) continue;
        const outcome = await executeSinglePass(pass);
        if (outcome !== 'ok') break;
      }
      if (!S.peelUi.stopRequested) {
        const allDone = S.character.peel.passes.every((p) => !p.enabled || p.status === 'done');
        if (allDone) toast('All peel passes complete! Load Hero + Draft Gear into Rig to animate.', 'ok');
      }
    } finally {
      S.peelUi.running = false;
      S.peelUi.stopRequested = false;
      render();
    }
  };

  // --- LEFT COLUMN: Pass 0 Setup & Controls ---
  const descIn = el('textarea', {
    rows: '3',
    placeholder: 'e.g. Blonde elf ranger wearing a pink hooded cloak, dark open coat, blue crop top, leather bracers, brown pants, and cuffed boots',
  });
  descIn.value = peel.description || '';
  descIn.oninput = () => { peel.description = descIn.value; };
  descIn.onblur = () => persistPeel();

  const ftIn = el('input', { type: 'number', min: '2', max: '10', value: peel.heightFeet ?? 5 });
  const inIn = el('input', { type: 'number', min: '0', max: '11', step: '0.5', value: peel.heightInches ?? 8 });
  ftIn.onchange = () => { peel.heightFeet = Number(ftIn.value) || 5; persistPeel(); render(); };
  inIn.onchange = () => { peel.heightInches = Number(inIn.value) || 0; persistPeel(); render(); };

  const buildSel = el('select', {});
  for (const [k, l] of [
    ['petite', 'Petite (→ slim)'],
    ['slim', 'Slim (→ slim)'],
    ['standard', 'Standard (→ standard)'],
    ['athletic', 'Athletic (→ standard)'],
    ['curvy', 'Curvy (→ curvy)'],
    ['stout', 'Stout (→ stout)'],
  ]) buildSel.append(el('option', { value: k, text: l }));
  buildSel.value = peel.build || 'standard';
  buildSel.onchange = () => {
    peel.build = buildSel.value;
    peel.bodyType = mapBuildToBodyType(peel.build);
    persistPeel();
    render();
  };

  const modelSel = el('select', {});
  for (const m of DEFAULT_IMAGE_MODELS) {
    const label = m === 'gemini-nano-banana-3'
      ? 'Nano Banana 3 (Latest)'
      : m === 'gemini-nano-banana-2.1'
        ? 'Nano Banana 2.1'
        : m === 'gemini-3-pro-image'
          ? 'Nano Banana Pro'
          : m === 'gemini-3.1-flash-image'
            ? 'Nano Banana 2'
            : m;
    modelSel.append(el('option', { value: m, text: label }));
  }
  modelSel.value = S.imageModel || DEFAULT_IMAGE_MODELS[0];
  modelSel.onchange = () => { S.imageModel = modelSel.value; };

  const uploadMasterIn = el('input', { type: 'file', accept: 'image/*' });
  uploadMasterIn.onchange = async () => {
    const f = uploadMasterIn.files?.[0];
    if (!f) return;
    const b64 = await blobToBase64(f);
    const res = await api(`/api/characters/${cid}/peel/master`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataBase64: b64 }),
    });
    S.character = res.character;
    S.peelUi.imgBust = Date.now();
    render();
    toast('Uploaded Master Turnaround (Pass 0). Click Auto-Detect Layers next!', 'ok');
  };

  const genMasterBtn = el('button', {
    class: 'primary',
    text: S.genBusy ? 'Generating Pass 0…' : '✨ Generate Pass 0 (Nano Banana 3)',
    disabled: !getKey() || S.genBusy || S.peelUi.running,
    onclick: async () => {
      const model = S.imageModel || DEFAULT_IMAGE_MODELS[0];
      S.genBusy = true;
      render();
      try {
        const prompt = buildMasterTurnaroundPrompt({
          description: peel.description || S.character.name,
          heightFeet: peel.heightFeet,
          heightInches: peel.heightInches,
          build: peel.build,
          notes: S.notes,
        });
        const imgs = S.styleRef ? [{ mimeType: S.styleRef.mimeType, data: S.styleRef.data }] : [];
        const req = buildImageRequest(getKey(), model, prompt, imgs, 'low');
        const res = await fetch(req.url, req.init);
        const parsed = parseImageResponse(await res.json());
        if (!parsed.images.length) throw new Error(parsed.blocked || 'No image returned');
        const putRes = await api(`/api/characters/${cid}/peel/master`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataBase64: parsed.images[0].data }),
        });
        S.character = putRes.character;
        S.peelUi.imgBust = Date.now();
        toast('Generated Master Turnaround (Pass 0)!', 'ok');
      } catch (e) {
        toast(e.message || String(e), 'bad');
      } finally {
        S.genBusy = false;
        render();
      }
    },
  });

  const detectBtn = el('button', {
    class: 'ghost',
    text: S.peelUi.detecting ? 'Detecting layers…' : '🔍 Auto-Detect Layers (Vision)',
    disabled: !peel.hasMaster || !getKey() || S.peelUi.detecting || S.peelUi.running,
    onclick: async () => {
      S.peelUi.detecting = true;
      render();
      try {
        const masterB64 = await fetchImageBase64(`/api/characters/${cid}/peel/image/master.png?v=${S.peelUi.imgBust}`);
        const req = buildVisionJsonRequest(
          getKey(),
          DEFAULT_TEXT_MODELS[0],
          buildDetectLayersPrompt(),
          [{ mimeType: 'image/png', data: masterB64 }],
          'low'
        );
        const res = await fetch(req.url, req.init);
        const parsed = parseJsonResponse(await res.json());
        if (!parsed.data) throw new Error(parsed.blocked || 'Vision model did not return valid JSON');
        S.character.peel = applyDetectedLayers(S.character.peel, cid, parsed.data);
        await persistPeel();
        toast('Detected equipped layers & picked contrasting chroma keys!', 'ok');
      } catch (e) {
        toast(`Layer detection failed: ${e.message || e}`, 'bad');
      } finally {
        S.peelUi.detecting = false;
        render();
      }
    },
  });

  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Pass 0 — Master Turnaround & Stature' }),
    el('label', { text: 'Character & Outfit Description' }),
    descIn,
    el('div', { class: 'row' }, [
      el('div', {}, [el('label', { text: 'Height (ft)' }), ftIn]),
      el('div', {}, [el('label', { text: 'Inches' }), inIn]),
    ]),
    el('label', { text: `Build (Wardrobe bodyType: ${mapBuildToBodyType(peel.build)} · ${totalHeightInches(peel.heightFeet, peel.heightInches)}")` }),
    buildSel,
    el('label', { text: 'Image Model' }),
    modelSel,
    genMasterBtn,
    el('label', { text: 'Or Upload Reference Turnaround (Front + Back)' }),
    uploadMasterIn,
    detectBtn,
  ]));

  const draftList = Object.values(peel.draftGarments || {});
  const unsavedCount = draftList.filter((d) => !d.savedToLibrary).length;

  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Hands-Free Queue & Export' }),
    el('div', { class: 'row' }, [
      el('button', {
        class: 'primary',
        text: S.peelUi.running ? 'Running Passes…' : '▶ Run All Passes',
        disabled: !peel.hasMaster || !getKey() || S.peelUi.running,
        onclick: () => runAllRemaining(null),
      }),
      S.peelUi.running ? el('button', {
        class: 'ghost fit',
        text: '⏹ Stop',
        onclick: () => { S.peelUi.stopRequested = true; render(); },
      }) : null,
    ]),
    el('button', {
      class: 'primary',
      text: '🧍 Load Hero + Draft Gear into Rig',
      disabled: S.peelUi.running || !peel.passes.some((p) => (p.id === 'hero_parts' || p.id === 'pants') && p.hasStrippedImage),
      onclick: async () => {
        try {
          const res = await api(`/api/characters/${cid}/peel/apply-hero`, { method: 'POST' });
          S.character = res.character;
          S.session = res.session;
          S.islandImgs = {};
          await loadAssets();
          await reloadSessionImages();
          S.step = 'background';
          render();
          toast('Loaded Hero 4-Part sheet with draft gear pre-equipped!', 'ok');
        } catch (e) {
          toast(e.message || String(e), 'bad');
        }
      },
    }),
    el('button', {
      class: 'ghost',
      text: unsavedCount > 0 ? `💾 Save All Draft Gear to Library (${unsavedCount})` : `✅ All Draft Gear Saved (${draftList.length})`,
      disabled: !draftList.length || unsavedCount === 0 || S.peelUi.running,
      onclick: async () => {
        try {
          const res = await api(`/api/characters/${cid}/peel/draft-gear/save-all`, { method: 'POST' });
          S.character = res.character;
          await loadAssets();
          render();
          toast(`Saved ${res.saved.length} gear item(s) to Playground Gear Library!`, 'ok');
        } catch (e) {
          toast(e.message || String(e), 'bad');
        }
      },
    }),
  ]));

  // --- RIGHT COLUMN: Pass 0 Anchor + Interactive Peel Pass Strip ---
  const rightList = [];

  if (peel.hasMaster) {
    rightList.push(el('div', { class: 'peel-card done' }, [
      el('div', { class: 'row' }, [
        el('strong', { text: 'Pass 0 — Master Turnaround (Anchor Reference)' }),
        el('span', { class: 'pill ok fit', text: 'Anchor Locked' }),
      ]),
      el('div', { class: 'peel-thumb' }, [
        el('img', { src: `/api/characters/${cid}/peel/image/master.png?v=${S.peelUi.imgBust}`, alt: 'Master turnaround' }),
      ]),
    ]));
  } else {
    rightList.push(el('div', { class: 'card' }, [
      el('span', { class: 'small muted', text: 'Upload a dressed Front+Back turnaround (like your elf sheet) or click Generate Pass 0 on the left to start.' }),
    ]));
  }

  for (const pass of peel.passes) {
    const statusClass =
      pass.status === 'done' ? 'ok'
      : pass.status === 'running' ? 'run'
      : pass.status === 'paused_drift' ? 'warn'
      : pass.status === 'error' ? 'bad'
      : '';

    const enableCb = el('input', { type: 'checkbox', checked: pass.enabled, disabled: S.peelUi.running || pass.id === 'hero_parts' });
    enableCb.onchange = () => {
      pass.enabled = enableCb.checked;
      pass.status = pass.enabled ? (pass.hasStrippedImage ? 'done' : 'pending') : 'skipped';
      persistPeel();
      render();
    };

    const descField = el('input', { type: 'text', value: pass.description || '', placeholder: 'Describe this layer (e.g. pink hooded cloak)' });
    descField.onchange = () => {
      pass.description = descField.value;
      pass.chromaHex = pickContrastingChroma(pass.description).hex;
      persistPeel();
      render();
    };

    const nameField = pass.gearSlot ? el('input', { type: 'text', value: pass.gearName || '', placeholder: 'Gear name' }) : null;
    if (nameField) {
      nameField.onchange = () => {
        pass.gearName = nameField.value.trim() || pass.id;
        pass.gearId = slugifyGearId(cid, pass.gearName, pass.gearSlot);
        persistPeel();
        render();
      };
    }

    const driftBadge = typeof pass.driftPct === 'number'
      ? el('span', {
          class: `pill fit ${pass.status === 'paused_drift' ? 'warn' : 'ok'}`,
          text: `Drift ${(pass.driftPct * 100).toFixed(1)}%${pass.aligned ? ' · Aligned' : ''}`,
        })
      : null;

    const chromaBadge = pass.gearSlot
      ? el('span', { class: 'pill fit' }, [
          el('span', { class: 'swatch', style: `background:${pass.chromaHex};` }),
          el('span', { text: ` ${pass.chromaHex}` }),
        ])
      : null;

    const draftInfo = pass.gearId ? peel.draftGarments?.[pass.gearId] : null;

    const btns = [
      el('button', {
        class: 'primary small fit',
        text: pass.hasStrippedImage ? '↻ Re-roll' : '▶ Run',
        disabled: !peel.hasMaster || !pass.enabled || !getKey() || S.peelUi.running,
        onclick: () => executeSinglePass(pass),
      }),
      pass.hasStrippedImage && pass.id !== 'hero_parts' ? el('button', {
        class: 'ghost small fit',
        text: '↻ Re-run Downstream',
        disabled: S.peelUi.running || !getKey(),
        onclick: async () => {
          S.character.peel = resetDownstreamPasses(S.character.peel, pass.id);
          await persistPeel();
          render();
          await runAllRemaining(pass.id);
        },
      }) : null,
      pass.status === 'paused_drift' ? el('button', {
        class: 'ghost small fit',
        text: '✓ Accept Drift & Continue',
        disabled: S.peelUi.running,
        onclick: async () => {
          pass.status = 'done';
          pass.error = undefined;
          await persistPeel();
          render();
          const nextIdx = PEEL_ORDER.indexOf(pass.id) + 1;
          if (nextIdx < PEEL_ORDER.length) await runAllRemaining(PEEL_ORDER[nextIdx]);
        },
      }) : null,
      el('button', {
        class: 'ghost small fit',
        text: S.peelUi.openPrompts[pass.id] ? 'Hide Prompts' : '✎ Prompts',
        onclick: () => {
          S.peelUi.openPrompts[pass.id] = !S.peelUi.openPrompts[pass.id];
          render();
        },
      }),
    ];

    if (draftInfo) {
      btns.push(
        el('button', {
          class: 'ghost small fit',
          text: '✂ Tweak in Gear Mode',
          disabled: S.peelUi.running,
          onclick: async () => {
            try {
              const sess = await api(`/api/characters/${cid}/peel/draft-gear/${draftInfo.gearId}/open`, { method: 'POST' });
              await openGearSession(sess);
            } catch (e) {
              toast(e.message || String(e), 'bad');
            }
          },
        }),
        el('button', {
          class: draftInfo.savedToLibrary ? 'ghost small fit' : 'primary small fit',
          text: draftInfo.savedToLibrary ? '✅ In Library' : '💾 Save to Library',
          disabled: S.peelUi.running,
          onclick: async () => {
            try {
              const res = await api(`/api/characters/${cid}/peel/draft-gear/${draftInfo.gearId}/save`, { method: 'POST' });
              S.character = res.character;
              await loadAssets();
              render();
              toast(`Saved "${draftInfo.gearName}" to Playground Gear Library!`, 'ok');
            } catch (e) {
              toast(e.message || String(e), 'bad');
            }
          },
        })
      );
    }

    const promptEditor = S.peelUi.openPrompts[pass.id]
      ? el('div', { class: 'card' }, [
          el('label', { text: 'Peel Body Prompt (leave blank for smart default)' }),
          (() => {
            const ta = el('textarea', { class: 'mono', style: 'min-height:90px;' });
            ta.value = pass.customPeelPrompt || buildPeelBodyPrompt(pass, { bodyType: mapBuildToBodyType(peel.build) });
            ta.onchange = () => { pass.customPeelPrompt = ta.value; persistPeel(); };
            return ta;
          })(),
          pass.gearSlot ? el('label', { text: 'Isolate Gear Prompt' }) : null,
          pass.gearSlot ? (() => {
            const ta = el('textarea', { class: 'mono', style: 'min-height:90px;' });
            ta.value = pass.customIsolatePrompt || buildIsolateGarmentPrompt(pass);
            ta.onchange = () => { pass.customIsolatePrompt = ta.value; persistPeel(); };
            return ta;
          })() : null,
        ])
      : null;

    rightList.push(el('div', { class: `peel-card ${pass.status}` }, [
      el('div', { class: 'row' }, [
        el('label', { class: 'row fit', style: 'margin:0;color:var(--text);font-weight:700;cursor:pointer;' }, [
          enableCb,
          el('span', { text: pass.label }),
        ]),
        el('span', { class: `pill fit ${statusClass}`, text: pass.status.replace('_', ' ') }),
        driftBadge,
        chromaBadge,
      ]),
      pass.error ? el('div', { class: 'small', style: 'color:var(--bad);', text: pass.error }) : null,
      pass.id !== 'hero_parts' ? el('div', { class: 'row' }, [
        descField,
        nameField,
      ]) : null,
      (pass.hasStrippedImage || pass.hasGearImage) ? el('div', { class: 'peel-thumbs' }, [
        el('div', { class: 'peel-thumb' }, [
          el('span', { class: 'small muted', text: pass.id === 'hero_parts' ? 'Hero 4-Part Sheet' : 'Stripped Character' }),
          pass.hasStrippedImage
            ? el('img', { src: `/api/characters/${cid}/peel/image/${pass.id}_body.png?v=${S.peelUi.imgBust}`, alt: `${pass.label} stripped` })
            : el('span', { class: 'small muted', text: 'Not run yet' }),
        ]),
        el('div', { class: 'peel-thumb' }, [
          el('span', { class: 'small muted', text: pass.gearSlot ? `Draft Gear (${pass.gearId})` : 'Final Split' }),
          pass.hasGearImage
            ? el('img', { src: `/api/characters/${cid}/peel/image/${pass.id}_gear.png?v=${S.peelUi.imgBust}`, alt: `${pass.label} gear` })
            : el('span', { class: 'small muted', text: pass.gearSlot ? 'Not isolated yet' : 'Ready for Steps 2–5' }),
        ]),
      ]) : null,
      el('div', { class: 'row' }, btns),
      promptEditor,
    ]));
  }

  right.append(el('div', { class: 'peel-grid' }, rightList));
}
