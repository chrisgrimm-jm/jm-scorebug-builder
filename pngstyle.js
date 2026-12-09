// PNG scorebug styles, entirely in the browser: unzip a designer's pack, auto build from the reference,
// turn the layout into display nodes, and pack/unpack style files. Used by pngedit.html both on the designer
// site (GitHub Pages, exports a style file) and in the app (saves straight in). Self-check: node pngstyle.js
//
// Upload guesses so the setup starts mostly right:
//   'reference' in a file name    -> the full-bug reference (setup underlay + auto build, never on air)
//   a folder named {field}        -> its PNGs are that field's options (team logos...)
//   any other folder of 2+ PNGs   -> options too, field guessed by auto build or named by the designer
//   [field] [!f] [f=x] [f>=n] in a name -> shown only when true, same as PSD layers
//   a numeric prefix ("01 bg.png") sets the stacking order, else bigger pieces go underneath
//   .otf/.ttf files anywhere in the zip -> the bug's fonts: exact names, exact text sizes, carried to the app
// A PSD (alone, with font files, or inside the zip) goes through unpackPsd: same layer-name conventions as the app's
// PSD import ({field} text = live text with Photoshop's exact font/size/color/alignment, {field} group = options,
// [cond] = shown when), the PSD's own preview becomes the reference. Needs ag-psd on the page.
const PNGStyle = (() => {
  const TEXT = /\{(\w+)\}/g, COND = /\[(!?)(\w+)\s*(>=|<=|!=|=|>|<)?\s*([^\]]*?)\s*\]/;
  const MATCH = 40;  // max channel difference for a pixel to count as "same as the reference"
  const words = s => s.replace(/\[.*?\]|\{.*?\}/g, ' ').split(/\s+/).filter(Boolean);
  const prefix = s => { const m = s.match(/^\s*(\d+)/); return m ? +m[1] : 1e6; };
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // PostScript name from a font file's 'name' table (id 6): what text layers and display.html call the font.
  // Same as server.py ps_name().
  function psName(buf) {
    const v = new DataView(buf), tag = o => String.fromCharCode(...new Uint8Array(buf, o, 4));
    if (!['OTTO', 'true', '\0\x01\0\0'].includes(tag(0))) return null;
    for (let i = 0; i < v.getUint16(4); i++) {
      const r = 12 + 16 * i;
      if (tag(r) !== 'name') continue;
      const t = v.getUint32(r + 8), count = v.getUint16(t + 2), strings = t + v.getUint16(t + 4);
      for (let j = 0; j < count; j++) {
        const e = t + 6 + 12 * j, pid = v.getUint16(e), len = v.getUint16(e + 8), off = strings + v.getUint16(e + 10);
        if (v.getUint16(e + 6) !== 6) continue;
        const bytes = new Uint8Array(buf, off, len);
        return pid === 0 || pid === 3 ? String.fromCharCode(...Array.from({ length: len / 2 }, (_, k) => v.getUint16(off + 2 * k)))
          : String.fromCharCode(...bytes);
      }
    }
    return null;
  }

  function guessField(name) {  // 'Left teams' -> awayTeam, 'Right teams' -> homeTeam, else camelCase
    const w = words(name.toLowerCase());
    if (w.includes('batting')) return 'battingTeam';  // Ball In Play logo groups
    if (w.includes('bowling')) return 'bowlingTeam';
    if (['team', 'teams', 'logo', 'logos'].some(x => w.includes(x))) {
      if (w.some(x => ['left', 'top', 'away'].includes(x))) return 'awayTeam';
      if (w.some(x => ['right', 'bottom', 'home'].includes(x))) return 'homeTeam';
    }
    const c = w.map(x => x.replace(/\W/g, '')).filter(Boolean);
    return c.length ? c[0] + c.slice(1).map(x => x[0].toUpperCase() + x.slice(1)).join('') : 'field';
  }

  // Same field typing as the PSD importer (import_psd.py cond_of/finish_fields), so styles from either feed the same.
  function condOf(f, op, v, fields) {
    const fd = (fields[f] ||= {});
    if (['>=', '<=', '>', '<'].includes(op)) fd.type = 'number';
    else if (op === '=' || op === '!=') (fd.options ||= []).push(v);
    else fd.bool = true;
    return { f, op, v };
  }
  function finishFields(fields) {
    for (const fd of Object.values(fields)) {
      if (fd.options) { fd.options = [...new Set(fd.options)]; fd.type ??= 'choice'; }
      fd.type ??= fd.bool && !fd.text ? 'bool' : 'text';
      delete fd.bool; delete fd.text;
    }
    return fields;
  }

  // Layout items (bottom first) -> display nodes + fields. Pieces sharing a picker field become one group.
  function build(edit) {
    const fields = {}, nodes = [], pickers = {};
    for (const it of edit.items) {
      const f = (it.field || '').trim();
      if (it.k === 'text') {
        const node = { t: 'text', tpl: it.tpl, x: it.x, y: it.y, size: it.size, font: it.font, color: it.color,
          anchor: it.anchor, track: 0, caps: !!it.caps, name: it.tpl };
        if (it.maxw) node.maxw = it.maxw;
        if (it.hscale) node.hscale = it.hscale;
        if (it.runs) node.runs = it.runs.map(r => ({ tpl: r.tpl, size: r.size, font: r.font, color: r.color }));
        for (const [, tf] of it.tpl.matchAll(TEXT)) {
          const fd = (fields[tf] ||= {});
          fd.text = true;
          if (/^-?\d+$/.test(String(edit.sample?.[tf] ?? ''))) { fd.type ??= 'number'; fd.default ??= '0'; }  // test value 4 -> +/- buttons
        }
        nodes.push(node);
        continue;
      }
      if (it.role === 'off') continue;  // in the pack but not used
      const node = { t: 'img', src: it.src, x: it.x, y: it.y, w: it.w, h: it.h, name: it.name };
      if (it.role === 'pick' && f) {  // one group per folder: two folders on the same field (team art + logo) switch independently
        const key = f + '\u0000' + (it.folder || '');
        if (!pickers[key]) nodes.push(pickers[key] = { t: 'g', pick: f, name: `{${f}}`, children: [] });
        node.opt = String(it.value || it.name).trim();
        if (node.opt !== '*') ((fields[f] ||= {}).options ||= []).push(node.opt);  // "*" = shown when nothing else matches
        pickers[key].children.push(node);
        continue;
      }
      if (it.role === 'slot' && f) { node.field = f; ((fields[f] ||= {}).text = true); }  // logo from a URL field
      if (it.role === 'if' && f) node.if = condOf(f, it.op || 'truthy', ['truthy', '!'].includes(it.op || 'truthy') ? '' : String(it.value ?? ''), fields);
      nodes.push(node);
    }
    const fonts = [...new Set(edit.items.filter(i => i.k === 'text').flatMap(i => [i.font, ...(i.runs || []).map(r => r.font)]))].sort();
    return { width: edit.width, height: edit.height, fonts, fields: finishFields(fields), nodes };
  }

  // ---- browser only below: canvas pixels ----
  const load = src => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('Could not read image ' + src.slice(0, 60))); im.src = src; });
  function pixels(img, w, h, dx = 0, dy = 0) {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, dx, dy);
    return ctx.getImageData(0, 0, w, h).data;
  }

  // [{name, buf}] font files -> {PostScript name: data URL}
  async function readFonts(files) {
    const fonts = {};
    for (const { name: file, buf } of files) {
      const name = psName(buf);
      if (name && /^[\w .-]+$/.test(name)) fonts[name] = 'data:font/' + (/\.otf$/i.test(file) ? 'otf' : 'ttf') + ';base64,' + b64(buf);
    }
    return fonts;
  }

  const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };

  // Zip of full-frame PNGs (+ fonts) -> { edit, images: {src: dataURL}, fonts: {name: dataURL} }. Needs JSZip on the page.
  async function unpackZip(file) {
    const zip = await JSZip.loadAsync(file).catch(() => { throw new Error('That is not a .zip of PNGs'); });
    const real = Object.values(zip.files).filter(f => !f.dir && !f.name.includes('__MACOSX') && !f.name.split('/').pop().startsWith('.'));
    const fonts = await readFonts(await Promise.all(real.filter(f => /\.(otf|ttf)$/i.test(f.name)).map(async f => ({ name: f.name, buf: await f.async('arraybuffer') }))));
    const psdFile = real.find(f => /\.psd$/i.test(f.name));
    if (psdFile) return unpackPsd(await psdFile.async('arraybuffer'), fonts);
    let files = real.filter(f => /\.png$/i.test(f.name));
    if (!files.length) throw new Error('No PNGs in that zip');
    if (files.length > 400) throw new Error(`${files.length} PNGs: more than 400 looks like the wrong zip`);
    const parts = files.map(f => f.name.split('/'));
    const strip = new Set(parts.map(p => p[0])).size === 1 && parts.every(p => p.length > 1) ? 1 : 0;  // zip of a folder
    let size, ref = null, n = 0;
    const items = [], images = {};
    for (const [i, f] of files.entries()) {
      const img = await load(URL.createObjectURL(await f.async('blob')));
      size ||= [img.naturalWidth, img.naturalHeight];
      const W = img.naturalWidth, H = img.naturalHeight, px = pixels(img, W, H);
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4 + 3]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) continue;  // fully transparent
      const src = `img_${++n}.png`, w = x1 - x0 + 1, h = y1 - y0 + 1;
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
      c.getContext('2d').drawImage(img, -x0, -y0);
      images[src] = c.toDataURL('image/png');
      const p = parts[i], stem = p[p.length - 1].replace(/\.png$/i, '');
      const piece = { k: 'img', src, x: x0, y: y0, w, h, name: stem, folder: p.slice(strip, -1).join('/'),
        role: 'always', field: '', op: 'truthy', value: '' };
      if (/reference/i.test(stem) && !ref) { ref = piece; continue; }
      const m = stem.match(COND);
      if (m) Object.assign(piece, { role: 'if', field: m[2], op: m[3] || (m[1] ? '!' : 'truthy'), value: m[4] });
      items.push(piece);
    }
    const byFolder = new Map();
    for (const it of items) byFolder.has(it.folder) ? byFolder.get(it.folder).push(it) : byFolder.set(it.folder, [it]);
    for (const [folder, kids] of byFolder) {
      const pick = (folder.split('/').pop() || '').match(/^\{(\w+)\}$/);
      if (!folder || (kids.length < 2 && !pick)) continue;
      const sets = kids.map(k => new Set(words(k.name).map(w => w.toLowerCase())));
      const common = kids.length > 1 ? [...sets[0]].filter(w => sets.every(s => s.has(w))) : [];
      for (const k of kids) if (k.role === 'always')  // "knasty left" in "Left teams" -> option "knasty"
        Object.assign(k, { role: 'pick', field: pick ? pick[1] : '',
          value: words(k.name).filter(w => !common.includes(w.toLowerCase())).join(' ') || k.name });
    }
    const key = it => [prefix(it.name), -it.w * it.h];
    const cmp = (a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1];
    const groups = [...byFolder.values()].map(k => k.sort(cmp)).sort((a, b) => cmp(a[0], b[0]));  // folder stays together
    const [width, height] = size || [1920, 1080];
    return { edit: { items: groups.flat(), ref, sample: {}, width, height }, images, fonts };
  }

  // PSD -> { edit, images, fonts, warnings }. Layer names drive it like the app's PSD import (import_psd.py).
  // ag-psd can't draw layer effects, clipping masks or adjustment layers: those come through plain and get a warning.
  async function unpackPsd(buf, fonts = {}) {
    let psd;
    try { psd = agPsd.readPsd(buf, { skipThumbnail: true }); }
    catch (e) { throw new Error('Could not read that PSD (' + e.message + '). Save it from Photoshop as a regular .psd with Maximize Compatibility on.'); }
    const W = psd.width, H = psd.height, items = [], images = {}, warnings = [], sample = {};
    let n = 0, top = psd.children || [];
    while (top.length === 1 && top[0].artboard && top[0].children) top = top[0].children;  // an artboard is just a frame
    const named = l => /\{\w+\}|\[[^\]]+\]/.test(l.name || '');
    const dynamic = l => named(l) || (l.children || []).some(dynamic);
    const effectsOn = l => !!l.effects && !l.effects.disabled && Object.values(l.effects).some(e =>
      Array.isArray(e) ? e.some(x => x.enabled !== false) : e && typeof e === 'object' && e.enabled !== false);
    const undrawnFx = l => !l.effects || l.effects.disabled ? [] :
      Object.keys(l.effects).filter(k => !DRAWN_FX.includes(k) && enabled(l.effects[k]).length);
    const draw = (ctx, l, force) => {  // a layer or group, bottom to top, onto a full-frame canvas
      if ((l.hidden && !force) || l.adjustment) return;
      if (l.children) { for (const c of l.children) draw(ctx, c, false); return; }
      if (!l.canvas) return;
      ctx.globalAlpha = l.opacity ?? 1;
      if (effectsOn(l)) { const fx = withEffects(l, psd.imageResources?.globalAngle ?? 120); ctx.drawImage(fx.c, fx.x, fx.y); }
      else ctx.drawImage(l.canvas, l.left || 0, l.top || 0);
      ctx.globalAlpha = 1;
    };
    const piece = (l, extra) => {  // flatten to one cropped image, or null if it draws nothing
      const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
      const ctx = c.getContext('2d', { willReadFrequently: true });
      draw(ctx, l, true);
      const px = ctx.getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4 + 3]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) return null;
      const src = `img_${++n}.png`, w = x1 - x0 + 1, h = y1 - y0 + 1, out = Object.assign(document.createElement('canvas'), { width: w, height: h });
      out.getContext('2d').drawImage(c, -x0, -y0);
      images[src] = out.toDataURL('image/png');
      const name = (l.name || '').trim();
      const warn = [];
      const visit = x => {
        const missing = undrawnFx(x);
        if (missing.length) warn.push(`"${(x.name || '').trim()}" has effects the Builder can't draw (${missing.join(', ')}): Layer › Rasterize › Layer Style`);
        if (x.clipping) warn.push(`"${(x.name || '').trim()}" is a clipping mask: merge it into the layer below`);
        if (x.adjustment) warn.push(`"${(x.name || '').trim()}" is an adjustment layer: merge it down or flatten that group`);
        if (x.blendMode && !['normal', 'pass through'].includes(x.blendMode)) warn.push(`"${(x.name || '').trim()}" uses ${x.blendMode} blending: set it to Normal or merge it`);
        (x.children || []).forEach(visit);
      };
      visit(l);
      warnings.push(...warn);
      return { k: 'img', src, x: x0, y: y0, w, h, name: name || 'layer', folder: '', role: 'always', field: '', op: 'truthy', value: '',
        ...(warn.length && { warn: warn.join('\n') }), ...extra };
    };
    const condOfName = name => { const m = name.match(COND); return m ? { role: 'if', field: m[2], op: m[3] || (m[1] ? '!' : 'truthy'), value: m[4] } : {}; };
    const text = l => {
      const t = l.text, st = t.style || {}, ps = t.paragraphStyle || {}, name = l.name.trim();
      const [xx, , , yy, tx, ty] = t.transform || [1, 0, 0, 1, l.left || 0, l.top || 0];
      const raw = String(t.text || name).replace(/[\r\n]+/g, ' ');
      const tpl = /\{\w+\}/.test(name) ? name : raw.trim();  // unnamed: fixed text, editable to {field}
      const hex = c => '#' + [c.r, c.g, c.b].map(v => Math.round(v ?? 255).toString(16).padStart(2, '0')).join('');
      // style runs: one text layer with several sizes/fonts/colors ("15" big + "6" small, yellow "FR" + white "TARGET")
      let at = 0;
      const runs = (t.styleRuns || []).map(r => {
        const part = raw.slice(at, at + r.length); at += r.length;
        return { tpl: part, size: Math.round((r.style.fontSize ?? st.fontSize ?? 24) * yy * 100) / 100,
          font: (r.style.font?.name || st.font?.name || 'BebasNeue-Regular').replace(/^'|'$/g, ''), color: hex(r.style.fillColor || st.fillColor || {}) };
      }).filter(r => r.tpl.length);
      const base = runs.find(r => r.tpl.trim()) || {};
      const size = st.fontSize ? st.fontSize * yy : base.size || 24 * yy, fc = st.fillColor || { r: 255, g: 255, b: 255 };
      const anchor = { left: 'start', right: 'end', center: 'middle' }[ps.justification] || 'start';
      const it = { k: 'text', tpl, size: Math.round(size * 100) / 100, font: (st.font?.name || base.font || 'BebasNeue-Regular').replace(/^'|'$/g, ''),
        color: st.fillColor ? hex(fc) : base.color || '#ffffff', anchor, caps: st.fontCaps === 2, maxw: null };
      if (Math.abs(xx / yy - 1) > 0.01) it.hscale = Math.round(xx / yy * 1000) / 1000;  // stretched wider/narrower in Photoshop
      const distinct = new Set(runs.map(r => `${r.size}|${r.font}|${r.color}`));
      if (!/\{\w+\}/.test(name) && runs.length > 1 && distinct.size > 1) it.runs = runs;  // only when the styles really differ
      if (t.shapeType === 'box' && t.boxBounds) {  // paragraph box: fixed width, long values squeeze to fit
        const [bl, bt, br] = t.boxBounds, x0 = tx + bl * xx, w = (br - bl) * xx;
        Object.assign(it, { x: Math.round({ start: x0, end: x0 + w, middle: x0 + w / 2 }[anchor]), y: Math.round(ty + bt * yy + size * 0.85), maxw: Math.round(w) });
      } else {  // point text: the transform origin is the baseline at the anchor...
        Object.assign(it, { x: Math.round(tx), y: Math.round(ty) });
        // ...unless Photoshop's own drawing of the layer says otherwise (some layers store their top-left corner instead)
        if (l.right > l.left) {
          const inkX = { start: l.left, end: l.right, middle: (l.left + l.right) / 2 }[anchor];
          if (Math.abs(tx - inkX) > size * 0.3) it.x = Math.round(inkX);
          if (ty < l.top + size * 0.4 || ty > l.bottom + size * 0.4) it.y = l.bottom;
        }
      }
      const one = name.match(/^\{(\w+)\}$/);  // the designer's sample text becomes the test value
      if (one) sample[one[1]] = t.text;
      return it;
    };
    // A group whose layers all sit in the same spot (team logos) is a set of options, like a PNG folder
    const box = l => [l.left || 0, l.top || 0, l.right || 0, l.bottom || 0];
    const overlap = (a, b) => {  // shared area / combined area: ~same spot AND ~same size (a big plate under small ones is not)
      const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
      const area = r => (r[2] - r[0]) * (r[3] - r[1]), both = w > 0 && h > 0 ? w * h : 0;
      return both ? both / (area(a) + area(b) - both) : 0;
    };
    const stacked = kids => kids.length >= 2 && !kids.some(k => k.text || k.children) && kids.every(k => overlap(box(k), box(kids[0])) > 0.4);
    const optName = n => (n || '').trim().split('.')[0].replace(/\(.*?\)/g, ' ')  // "Woogas.Logo-02" -> "Woogas"
      .split(/\s+/).filter(w => w && !/^(logo|logos|copy|batting|bowling|circle\d*|\d+)$/i.test(w)).join(' ') || (n || '').trim();
    const walk = (layers, folder) => {
      for (const l of layers) {  // ag-psd lists layers bottom to top, like edit.items
        const name = (l.name || '').trim(), sub = folder ? `${folder}/${name}` : name;
        if ((l.hidden && !dynamic(l)) || l.adjustment) {
          if (l.hidden && l.text) warnings.push(`Hidden text layer left out: "${name}" (show it in Photoshop if it belongs on the bug)`);
          continue;
        }
        if (l.text) { items.push(text(l)); continue; }  // every text layer: live if named {field}, else fixed text you can make live
        const pick = name.match(/^\{(\w+)\}$/);
        const kids = (l.children || []).filter(k => !k.adjustment);
        if (l.children && (pick || (!l.children.some(dynamic) && stacked(kids)))) {  // options: "*" = shown when nothing matches
          const field = pick ? pick[1] : guessField(name);
          for (const c of kids) {
            const p = piece(c, { role: 'pick', field, value: pick ? (c.name || '').trim() : optName(c.name), folder: sub });
            if (p) items.push(p);
          }
          continue;
        }
        if (l.children) { walk(l.children, sub); continue; }  // keep every layer separate, grouped by its Photoshop group
        const slot = name.match(/^\{(\w+)\}$/);
        const p = piece(l, { folder, ...(slot ? { role: 'slot', field: slot[1] } : condOfName(name)) });
        if (p) items.push(p);
      }
    };
    walk(top, '');
    let ref = null;
    const imgs = items.filter(i => i.k === 'img');
    if (psd.canvas && imgs.length) {  // the PSD's own preview, trimmed to the bug: the reference (needs Maximize Compatibility)
      const x0 = Math.min(...imgs.map(i => i.x)), y0 = Math.min(...imgs.map(i => i.y));
      const x1 = Math.max(...imgs.map(i => i.x + i.w)), y1 = Math.max(...imgs.map(i => i.y + i.h));
      const c = Object.assign(document.createElement('canvas'), { width: x1 - x0, height: y1 - y0 });
      c.getContext('2d').drawImage(psd.canvas, -x0, -y0);
      const src = `img_${++n}.png`;
      images[src] = c.toDataURL('image/png');
      ref = { k: 'img', src, x: x0, y: y0, w: x1 - x0, h: y1 - y0, name: 'PSD preview (reference)' };
    } else warnings.push('No preview inside this PSD, so no reference overlay: in Photoshop turn on Preferences › File Handling › Maximize PSD Compatibility and save again');
    const used = new Set(items.filter(i => i.k === 'text').map(i => i.font));
    const missing = [...used].filter(f => !fonts[f]);
    if (missing.length) warnings.push(`Font files not included: ${missing.join(', ')}. Add the .otf/.ttf for exact text.`);
    return { edit: { items, ref, sample, width: W, height: H }, images, fonts, warnings: [...new Set(warnings)] };
  }

  // Photoshop layer effects the browser reader doesn't draw, done here from the layer's own settings:
  // drop shadow, outer glow, stroke (outside/inside/center) and color overlay. Others are listed as warnings.
  const DRAWN_FX = ['dropShadow', 'outerGlow', 'stroke', 'solidFill'];
  const px = v => (v && typeof v === 'object' ? v.value : v) || 0;
  const rgb = (c, a = 1) => `rgba(${Math.round(c?.r ?? 0)},${Math.round(c?.g ?? 0)},${Math.round(c?.b ?? 0)},${a})`;
  const canvasOf = (w, h) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); return [c, c.getContext('2d')]; };
  const enabled = v => (Array.isArray(v) ? v : [v]).filter(e => e && typeof e === 'object' && e.enabled !== false);
  function withEffects(l, globalAngle) {  // -> { c: canvas, x, y } in document coordinates
    const fx = l.effects, sc = fx.scale ?? 1;
    const all = DRAWN_FX.flatMap(k => enabled(fx[k]).map(e => [k, e]));
    const m = Math.ceil(Math.max(4, ...all.map(([k, e]) => (px(e.size) + px(e.distance)) * sc * 2 + 4)));
    const w = l.canvas.width + 2 * m, h = l.canvas.height + 2 * m;
    const [base, bx] = canvasOf(w, h); bx.drawImage(l.canvas, m, m);
    const tint = (src, color, a) => { const [c, x] = canvasOf(w, h); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = rgb(color, a); x.fillRect(0, 0, w, h); return c; };
    const disk = r => { const o = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) o.push([dx, dy]); return o; };
    const dilate = (src, r) => { if (r <= 0) return src; const [c, x] = canvasOf(w, h); for (const [dx, dy] of disk(Math.round(r))) x.drawImage(src, dx, dy); return c; };
    const erode = (src, r) => { const [c, x] = canvasOf(w, h); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'destination-in';
      for (const [dx, dy] of disk(Math.round(r))) x.drawImage(src, dx, dy); return c; };
    const blur = (src, r) => { if (r <= 0) return src; const [c, x] = canvasOf(w, h);
      if ('filter' in x) { x.filter = `blur(${r / 2}px)`; x.drawImage(src, 0, 0); return c; }
      const k = Math.max(1, Math.round(r / 2)), [t, tx] = canvasOf(Math.ceil(w / k), Math.ceil(h / k));  // no canvas filter (older Safari): downscale/upscale
      tx.drawImage(src, 0, 0, t.width, t.height); x.drawImage(t, 0, 0, w, h); return c; };
    const [out, ox] = canvasOf(w, h);
    for (const [k, e] of all) {  // shadow and glow sit under the layer
      if (k !== 'dropShadow' && k !== 'outerGlow') continue;
      const size = px(e.size) * sc, spread = size * (px(e.choke ?? e.spread) / 100);
      const a = (e.useGlobalLight !== false ? globalAngle : e.angle ?? globalAngle) * Math.PI / 180, d = k === 'dropShadow' ? px(e.distance) * sc : 0;
      const sh = blur(dilate(tint(base, e.color, 1), spread), size - spread);
      ox.globalAlpha = e.opacity ?? 1; ox.drawImage(sh, -Math.cos(a) * d, Math.sin(a) * d); ox.globalAlpha = 1;
    }
    for (const [k, e] of all) if (k === 'stroke' && e.position !== 'inside') {  // outside/center strokes under the layer
      const r = px(e.size) * sc * (e.position === 'center' ? 0.5 : 1);
      ox.globalAlpha = e.opacity ?? 1; ox.drawImage(dilate(tint(base, e.color, 1), r), 0, 0); ox.globalAlpha = 1;
    }
    const [fill, fx2] = canvasOf(w, h); fx2.globalAlpha = l.fillOpacity ?? 1; fx2.drawImage(base, 0, 0); fx2.globalAlpha = 1;
    for (const [k, e] of all) if (k === 'solidFill') { fx2.globalAlpha = e.opacity ?? 1; fx2.drawImage(tint(base, e.color, 1), 0, 0); fx2.globalAlpha = 1; }
    ox.drawImage(fill, 0, 0);
    for (const [k, e] of all) if (k === 'stroke' && e.position !== 'outside') {  // inside/center: the band just inside the edge
      const r = px(e.size) * sc * (e.position === 'center' ? 0.5 : 1), [band, bnx] = canvasOf(w, h);
      bnx.drawImage(tint(base, e.color, 1), 0, 0); bnx.globalCompositeOperation = 'destination-out'; bnx.drawImage(erode(base, r), 0, 0);
      ox.globalAlpha = e.opacity ?? 1; ox.drawImage(band, 0, 0); ox.globalAlpha = 1;
    }
    return { c: out, x: (l.left || 0) - m, y: (l.top || 0) - m };
  }

  // Work the setup out from the reference: which option each folder shows, what's hidden, what sits on top of what,
  // and live text wherever the reference has something no piece explains. images: {src: url or dataURL}.
  // capRatio: the font's digit height / font size (the page measures it with the real font); 0.7 suits Bebas-like faces.
  async function autobuild(edit, images, defaultFont = 'BebasNeue-Regular', capRatio = 0.7) {
    const ref = edit.ref;
    if (!ref) return edit;
    edit = structuredClone(edit);
    const { x: X0, y: Y0, w: W, h: H } = ref, N = W * H;
    const R = pixels(await load(images[ref.src]), W, H);
    const imgs = edit.items.filter(i => i.k === 'img'), L = new Map(), op = new Map(), loaded = new Map();
    for (const it of imgs) {
      loaded.set(it, await load(images[it.src]));
      const p = pixels(loaded.get(it), W, H, it.x - X0, it.y - Y0);
      L.set(it, p);
      const o = new Uint8Array(N);
      for (let i = 0; i < N; i++) o[i] = p[i * 4 + 3] > 128;
      op.set(it, o);
    }
    const same = (p, i) => Math.max(Math.abs(p[i * 4] - R[i * 4]), Math.abs(p[i * 4 + 1] - R[i * 4 + 1]), Math.abs(p[i * 4 + 2] - R[i * 4 + 2])) < MATCH;
    const score = (it, region = op.get(it)) => {  // share of the piece's pixels that look exactly like the reference
      let n = 0, s = 0;
      for (let i = 0; i < N; i++) if (region[i]) { n++; s += same(L.get(it), i); }
      return n ? s / n : 0;
    };
    const shown = [], sample = { ...(edit.sample || {}) }, folders = new Map();
    for (const it of imgs) {
      const k = it.folder + '|' + (it.role === 'pick');
      folders.has(k) ? folders.get(k).push(it) : folders.set(k, [it]);
    }
    for (const kids of folders.values()) {
      if (kids[0].role === 'pick') {
        for (const k of kids) k.field ||= guessField(k.folder);
        const best = kids.reduce((a, b) => score(b) > score(a) ? b : a);
        shown.push(best);
        sample[best.field] = best.value;
        continue;
      }
      for (const it of kids) {
        if (it.role === 'off') continue;
        if (score(it) >= 0.15) shown.push(it);  // backgrounds are mostly covered: any real share of matching pixels = it's there
        else if (it.role === 'always') {  // in the pack but not in the reference: shown only sometimes
          Object.assign(it, { role: 'if', field: guessField(it.name), op: 'truthy', value: '' });
          sample[it.field] = false;
        }
      }
    }
    // "top inning arrow" hidden + "bottom inning arrow" shown = a top/bottom pair
    const byName = new Map(imgs.filter(i => i.role !== 'pick').map(i => [i.name.toLowerCase(), i]));
    for (const [name, it] of byName) {
      const w = name.split(/\s+/), half = w.find(x => x === 'top' || x === 'bottom');
      const twin = byName.get(w.map(x => ({ top: 'bottom', bottom: 'top' })[x] || x).join(' '));
      if (half && twin && shown.includes(it) !== shown.includes(twin)) {
        delete sample[it.field];  // drop the toggle guessed above
        Object.assign(it, { role: 'if', field: 'topOrBottom', op: '=', value: half });
        if (shown.includes(it)) sample.topOrBottom = half;
      }
    }
    // Stacking: where two shown pieces overlap, the one the reference shows is on top.
    const block = it => it.folder || it;
    const above = new Map();
    for (let i = 0; i < shown.length; i++) for (const b of shown.slice(i + 1)) {
      const a = shown[i];
      if (block(a) === block(b)) continue;
      const both = new Uint8Array(N);
      let cnt = 0;
      for (let j = 0; j < N; j++) cnt += both[j] = op.get(a)[j] & op.get(b)[j];
      if (cnt < 20) continue;
      const sa = score(a, both), sb = score(b, both);
      if (Math.abs(sa - sb) > 0.2) {
        const [hi, lo] = sa > sb ? [a, b] : [b, a];
        (above.get(block(hi)) || above.set(block(hi), new Set()).get(block(hi))).add(block(lo));
      }
    }
    const blocks = [...new Set(imgs.map(block))], vis = new Set(shown.map(block)), order = [];
    const place = (bk, seen = []) => {  // everything this block covers goes underneath it first
      if (order.includes(bk) || seen.includes(bk)) return;
      for (const lo of [...(above.get(bk) || [])].sort((x, y) => blocks.indexOf(x) - blocks.indexOf(y))) place(lo, [...seen, bk]);
      order.push(bk);
    };
    [...blocks.filter(b => vis.has(b)), ...blocks.filter(b => !vis.has(b))].forEach(b => place(b));  // hidden extras on top
    const sorted = [...imgs].sort((a, b) => order.indexOf(block(a)) - order.indexOf(block(b)));
    let texts = edit.items.filter(i => i.k === 'text');

    // Live text: whatever in the reference the pieces don't explain.
    if (!texts.length) {
      const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
      const ctx = c.getContext('2d', { willReadFrequently: true });
      for (const it of sorted) if (shown.includes(it)) ctx.drawImage(loaded.get(it), it.x - X0, it.y - Y0);
      const comp = ctx.getImageData(0, 0, W, H).data;
      let miss = new Uint8Array(N);
      for (let i = 0; i < N; i++) miss[i] = R[i * 4 + 3] > 128 && !same(comp, i);
      const morph = (m, keep) => {  // 3x3 cross erode (keep=all) / dilate (keep=any): drops 1px slivers
        const o = new Uint8Array(N);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const v = [m[y * W + x], x > 0 && m[y * W + x - 1], x < W - 1 && m[y * W + x + 1], y > 0 && m[(y - 1) * W + x], y < H - 1 && m[(y + 1) * W + x]];
          o[y * W + x] = keep === 'all' ? v.every(Boolean) : v.some(Boolean);
        }
        return o;
      };
      miss = morph(morph(miss, 'all'), 'any');
      const lab = new Int32Array(N), boxes = [];
      for (let s = 0, id = 0; s < N; s++) if (miss[s] && !lab[s]) {  // 4-connected flood fill
        lab[s] = ++id;
        const st = [s];
        let area = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
        while (st.length) {
          const p = st.pop(), x = p % W, y = (p - x) / W;
          area++; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
          for (const q of [x > 0 && p - 1, x < W - 1 && p + 1, y > 0 && p - W, y < H - 1 && p + W])
            if (q !== false && miss[q] && !lab[q]) { lab[q] = id; st.push(q); }
        }
        if (y1 - y0 >= 8 && area >= 20) boxes.push([x0, y0, x1, y1, id]);
      }
      const groups = [];
      for (const b of boxes.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {  // characters of one value: side by side, sharing most of their height
        const g = groups[groups.length - 1];
        if (g && b[0] - g[2] < 0.6 * Math.max(b[3] - b[1], g[3] - g[1]) &&
            Math.min(b[3], g[3]) - Math.max(b[1], g[1]) > 0.5 * Math.min(b[3] - b[1], g[3] - g[1])) {
          g.splice(0, 4, Math.min(g[0], b[0]), Math.min(g[1], b[1]), Math.max(g[2], b[2]), Math.max(g[3], b[3]));
          g[4].push(b[4]);
        } else groups.push([b[0], b[1], b[2], b[3], [b[4]]]);
      }
      groups.sort((a, b) => Math.floor(a[1] / 30) - Math.floor(b[1] / 30) || a[0] - b[0]);
      texts = groups.map(([x0, y0, x1, y1, ids], i) => {
        const ch = [[], [], []];
        for (let p = 0; p < N; p++) if (ids.includes(lab[p])) for (let k = 0; k < 3; k++) ch[k].push(R[p * 4 + k]);
        const med = a => a.sort((x, y) => x - y)[a.length >> 1];
        sample[`text${i + 1}`] = '0';
        return { k: 'text', tpl: `{text${i + 1}}`, x: X0 + ((x0 + x1) >> 1), y: Y0 + y1,
          size: Math.round((y1 - y0) / capRatio),
          font: defaultFont, color: '#' + ch.map(a => med(a).toString(16).padStart(2, '0')).join(''), anchor: 'middle', caps: true, maxw: null };
      });
    }
    return { ...edit, items: [...sorted, ...texts], sample };
  }

  // Style file: one .json with the images inside, for the designer site -> app hand-off.
  // fontFiles: the fonts it uses that came in the zip, so Import installs them on the show machine.
  const toStyleFile = (sport, title, edit, images, fontFiles = {}) => {
    const spec = build(edit);
    return { jmStyle: 1, sport, title, ...spec, edit, images,
      fontFiles: Object.fromEntries(Object.entries(fontFiles).filter(([n]) => spec.fonts.includes(n))) };
  };

  return { build, unpackZip, unpackPsd, readFonts, autobuild, toStyleFile, guessField, words, slug, psName };
})();

if (typeof module !== 'undefined' && require.main === module) {  // node pngstyle.js: the parts without pixels
  const assert = require('assert');
  const edit = { width: 100, height: 50, sample: { awayScore: '3' }, items: [
    { k: 'img', src: 'a.png', x: 0, y: 0, w: 9, h: 9, name: 'bg', role: 'always', field: '' },
    { k: 'img', src: 'b.png', x: 0, y: 0, w: 9, h: 9, name: 'knasty left', role: 'pick', field: 'awayTeam', value: 'knasty' },
    { k: 'img', src: 'c.png', x: 0, y: 0, w: 9, h: 9, name: 'arrow', role: 'if', field: 'topOrBottom', op: '=', value: 'top' },
    { k: 'img', src: 'd.png', x: 0, y: 0, w: 9, h: 9, name: 'rippers left', role: 'pick', field: 'awayTeam', value: 'rippers' },
    { k: 'img', src: 'e.png', x: 0, y: 0, w: 9, h: 9, name: 'blank', role: 'pick', field: 'awayTeam', value: '*' },
    { k: 'img', src: 'f.png', x: 0, y: 0, w: 9, h: 9, name: 'spare', role: 'off', field: '' },
    { k: 'text', tpl: '{awayScore}', x: 5, y: 5, size: 40, font: 'F', color: '#fff', anchor: 'middle' },
    { k: 'text', tpl: '/', x: 5, y: 5, size: 40, font: 'F', color: '#fff', anchor: 'middle' },
  ] };
  const { nodes, fields } = PNGStyle.build(edit);
  assert.deepEqual(nodes.map(n => n.pick || n.t), ['img', 'awayTeam', 'img', 'text', 'text']);
  assert.deepEqual(nodes[1].children.map(c => c.opt), ['knasty', 'rippers', '*']);
  const two = PNGStyle.build({ width: 9, height: 9, sample: {}, items: [  // same field, two folders: two groups
    { k: 'img', src: 'a.png', x: 0, y: 0, w: 1, h: 1, name: 'a', folder: 'Right teams', role: 'pick', field: 'homeTeam', value: 'Freezers' },
    { k: 'img', src: 'b.png', x: 0, y: 0, w: 1, h: 1, name: 'b', folder: 'homeTeam logos', role: 'pick', field: 'homeTeam', value: '*' }] });
  assert.equal(two.nodes.length, 2);
  assert.deepEqual(nodes[2].if, { f: 'topOrBottom', op: '=', v: 'top' });
  assert.deepEqual(fields.awayTeam, { options: ['knasty', 'rippers'], type: 'choice' });
  assert.deepEqual([fields.awayScore.type, fields.topOrBottom.type], ['number', 'choice']);
  assert.equal(Object.keys(fields).length, 3, 'fixed text adds no field');
  assert.deepEqual([PNGStyle.guessField('Left teams'), PNGStyle.guessField('Right Teams'), PNGStyle.guessField('top inning arrow')],
    ['awayTeam', 'homeTeam', 'topInningArrow']);
  assert.deepEqual(PNGStyle.words('Rippers Right [x]'), ['Rippers', 'Right']);
  const ttf = require('fs').readFileSync(require('path').join(__dirname, 'fonts', 'BebasNeue-Regular.ttf'));
  assert.equal(PNGStyle.psName(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.length)), 'BebasNeue-Regular');
  assert.equal(PNGStyle.psName(new ArrayBuffer(16)), null);
  console.log('pngstyle.js: all checks passed');
}
