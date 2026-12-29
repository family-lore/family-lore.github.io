/* Shared archive chronicle engine — loads person data from <page>.json */
(function () {
  let personData = {
    defaultSelectedFieldId: ``,
    map: null,
    routeSteps: [],
    cardFields: [],
    diaryDays: [],
    evacScenarios: {}
  };

  const appState = {
    selectedFieldId: ``,
    activeFilter: `all`
  };

  let mapInstance = null;
  let routeMarkers = [];
  let currentRouteStep = 0;
  let activeMediaEl = null;
  let userHasScrolledForMap = false;
  let translateRefreshTimer = 0;
  let isRefreshingTranslate = false;
  let activeTranslateLang = ``;
  const PAGE_LANG = `ru`;

  function resolveDataUrl() {
    const bodyAttr = document.body ? document.body.getAttribute(`data-person-json`) : ``;
    if (bodyAttr) {
      return bodyAttr;
    }
    const pathname = window.location.pathname || ``;
    const htmlMatch = pathname.match(/([^/]+)\.html?$/i);
    if (htmlMatch && htmlMatch[1] && htmlMatch[1].toLowerCase() !== `index`) {
      return `./` + htmlMatch[1] + `.json`;
    }
    const dirMatch = pathname.match(/\/([^/]+)\/(?:index\.html?)?$/i);
    if (dirMatch && dirMatch[1]) {
      return `./` + dirMatch[1] + `.json`;
    }
    return `./fedosey.json`;
  }

  async function loadPersonData() {
    const url = resolveDataUrl();
    const resp = await fetch(url, { cache: `no-cache` });
    if (!resp.ok) {
      throw new Error(`Failed to load ` + url + `: HTTP ` + resp.status);
    }
    const json = await resp.json();
    personData = {
      defaultSelectedFieldId: json.defaultSelectedFieldId || (json.cardFields && json.cardFields[0] ? json.cardFields[0].id : ``),
      map: json.map || null,
      routeSteps: Array.isArray(json.routeSteps) ? json.routeSteps : [],
      cardFields: Array.isArray(json.cardFields) ? json.cardFields : [],
      diaryDays: Array.isArray(json.diaryDays) ? json.diaryDays : [],
      evacScenarios: json.evacScenarios || {}
    };
    appState.selectedFieldId = personData.defaultSelectedFieldId;
  }

  function getCssToken(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function resolveColorToken(token, fallback) {
    if (token === `primary`) return getCssToken(`--primary`, `#990f3d`);
    if (token === `secondary`) return getCssToken(`--secondary`, `#0d7680`);
    if (token === `tertiary`) return getCssToken(`--tertiary`, `#0f5499`);
    if (token === `ink`) return getCssToken(`--on-surface`, `#1a1817`);
    return token || fallback;
  }

  /* ── SECTION I: LEAFLET MAP + SCROLLYTELLING ────────────────────────── */
  function initLeafletMap() {
    const container = document.getElementById(`route-leaflet-map`);
    if (!container || typeof L === `undefined` || !personData.map) return;

    const mapCfg = personData.map;
    const cPrimary = getCssToken(`--primary`, `#990f3d`);
    const cSecondary = getCssToken(`--secondary`, `#0d7680`);
    const cInk = getCssToken(`--on-surface`, `#1a1817`);

    mapInstance = L.map(`route-leaflet-map`, {
      center: Array.isArray(mapCfg.center) ? mapCfg.center : [53.2, 31.0],
      zoom: typeof mapCfg.initialZoom === `number` ? mapCfg.initialZoom : 5,
      scrollWheelZoom: false
    });

    if (mapInstance.attributionControl) {
      mapInstance.attributionControl.setPrefix(false);
    }

    const topoLayer = L.tileLayer(`https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png`, {
      maxZoom: 17,
      attribution: `© OpenStreetMap, SRTM | © OpenTopoMap`
    }).addTo(mapInstance);

    const osmLayer = L.tileLayer(`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`, {
      maxZoom: 19,
      attribution: `© OpenStreetMap`
    });

    L.control.layers({
      "Топографическая (леса и рельеф)": topoLayer,
      "Обычная (города и дороги)": osmLayer
    }, null, {
      position: `topleft`,
      collapsed: true
    }).addTo(mapInstance);

    const boundsCoords = [];

    if (Array.isArray(mapCfg.railNodes) && mapCfg.railNodes.length > 0) {
      L.polyline(mapCfg.railNodes, {
        color: cPrimary,
        weight: 3,
        dashArray: `7 5`
      }).addTo(mapInstance);
      mapCfg.railNodes.forEach(function (pt) { boundsCoords.push(pt); });
    }

    if (mapCfg.frontLineHint && Array.isArray(mapCfg.frontLineHint.coords) && mapCfg.frontLineHint.coords.length > 0) {
      const hintLine = L.polyline(mapCfg.frontLineHint.coords, {
        color: cSecondary,
        weight: 2,
        dashArray: `3 5`,
        opacity: 0.85
      }).addTo(mapInstance);
      if (mapCfg.frontLineHint.tooltip) {
        hintLine.bindTooltip(mapCfg.frontLineHint.tooltip);
      }
      mapCfg.frontLineHint.coords.forEach(function (pt) { boundsCoords.push(pt); });
    }

    const defaultOldMapsUrl = mapCfg.defaultOldMapsUrl || `https://photos.app.goo.gl/ykGZPT4YpL4dvBrc9`;
    const defaultFotosUrl = mapCfg.defaultFotosUrl || `https://photos.app.goo.gl/1hHjz3aX5rcr6HFM7`;
    const stops = Array.isArray(mapCfg.stops) ? mapCfg.stops : [];

    routeMarkers = stops.map(function (st, idx) {
      const step = personData.routeSteps[idx];
      const coords = (step && Array.isArray(step.coords)) ? step.coords : st.coords;
      const lat = coords[0];
      const lng = coords[1];
      boundsCoords.push(coords);

      const gmapsUrl = `https://www.google.com/maps/@` + lat + `,` + lng + `,3190m`;
      const yandexUrl = `https://yandex.ru/maps/?l=sat%2Cskl%2Cstv%2Csta&ll=` + lng + `%2C` + lat + `&z=18`;
      const oldMapsUrl = (step && step.oldMapsUrl) || st.oldMapsUrl || defaultOldMapsUrl;
      const fotosUrl = (step && step.fotosUrl) || st.fotosUrl || defaultFotosUrl;

      const footerHtml =
        `<div class="media-hook-footer">` +
          `<a href="` + gmapsUrl + `" target="_blank" rel="noopener">` +
            `<span>Google maps</span>` +
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path><circle cx="12" cy="10" r="3"></circle></svg>` +
          `</a>` +
          `<a href="` + yandexUrl + `" target="_blank" rel="noopener">` +
            `<span>Panoramic</span>` +
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 10h4"/><path d="M19 7V4a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3"/><path d="M20 21a2 2 0 0 0 2-2v-3.851c0-1.39-2-2.962-2-4.829V8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v11a2 2 0 0 0 2 2z"/><path d="M 22 16 L 2 16"/><path d="M4 21a2 2 0 0 1-2-2v-3.851c0-1.39 2-2.962 2-4.829V8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2z"/><path d="M9 7V4a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v3"/></svg>` +
          `</a>` +
          `<a href="` + oldMapsUrl + `" target="_blank" rel="noopener">` +
            `<span>Old maps</span>` +
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0Z"></path><path d="M15 5.764v15"></path><path d="M9 3.236v15"></path></svg>` +
          `</a>` +
          `<a href="` + fotosUrl + `" target="_blank" rel="noopener">` +
            `<span>Fotos</span>` +
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"></rect><circle cx="9" cy="9" r="2"></circle><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"></path></svg>` +
          `</a>` +
        `</div>`;

      const fillColor = resolveColorToken(st.colorToken || st.color, cPrimary);
      const marker = L.circleMarker(coords, {
        radius: idx === 0 ? 9 : 7,
        color: cInk,
        fillColor: fillColor,
        fillOpacity: 1,
        weight: 2
      }).addTo(mapInstance);
      marker.bindPopup(`<strong>` + st.title + `</strong><br>` + st.desc + footerHtml, { maxWidth: 320 });
      return marker;
    });

    if (boundsCoords.length >= 2) {
      mapInstance.fitBounds(boundsCoords, { padding: [36, 36] });
    }
  }

  function buildScrollySteps() {
    const container = document.getElementById(`scrolly-steps`);
    if (!container) return;
    let html = ``;
    personData.routeSteps.forEach(function (step, idx) {
      html += `<article class="step" data-step="` + idx + `">`;
      html += `<div class="step-meta">` + step.meta + `</div>`;
      html += `<h3>` + step.title + `</h3>`;
      (step.paragraphs || []).forEach(function (p) {
        html += `<p>` + p + `</p>`;
      });
      html += `</article>`;
    });
    container.innerHTML = html;
  }

  function renderRouteGraphic(idx, opts) {
    if (idx < 0 || idx >= personData.routeSteps.length) return;
    currentRouteStep = idx;
    const step = personData.routeSteps[idx];
    const skipMapMove = Boolean(opts && opts.skipMapMove);

    const titleEl = document.getElementById(`map-active-title`);
    const badgeEl = document.getElementById(`map-stage-badge`);
    const noteEl = document.getElementById(`map-active-note`);
    if (titleEl) titleEl.textContent = step.title;
    if (badgeEl) badgeEl.textContent = step.badge;
    if (noteEl) noteEl.textContent = step.note;

    document.querySelectorAll(`.map-quick-btn`).forEach(function (btn, bIdx) {
      btn.classList.toggle(`is-current`, bIdx === idx);
    });

    document.querySelectorAll(`#scrolly-steps .step`).forEach(function (el, sIdx) {
      el.classList.toggle(`is-active`, sIdx === idx);
    });

    if (mapInstance && !skipMapMove) {
      const reduced = window.matchMedia && window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;
      if (reduced) {
        mapInstance.setView(step.coords, step.zoom, { animate: false });
      } else {
        mapInstance.flyTo(step.coords, step.zoom, { duration: 0.9 });
      }
      routeMarkers.forEach(function (mk, mIdx) {
        mk.setRadius(mIdx === idx ? 10 : 6);
      });
    }
  }

  function focusRouteStep(idx) {
    userHasScrolledForMap = true;
    renderRouteGraphic(idx);
  }

  function initScrollytelling() {
    buildScrollySteps();
    renderRouteGraphic(0, { skipMapMove: true });

    window.addEventListener(`scroll`, function () {
      if (window.scrollY > 40) {
        userHasScrolledForMap = true;
      }
    }, { passive: true });

    const stepNodes = document.querySelectorAll(`#scrolly-steps .step`);
    if (window.scrollama && stepNodes.length > 0) {
      const scroller = window.scrollama();
      scroller
        .setup({ step: `#scrolly-steps .step`, offset: 0.55 })
        .onStepEnter(function (resp) {
          if (!userHasScrolledForMap && resp.index === 0) return;
          renderRouteGraphic(resp.index);
        });
      let resizeRaf = 0;
      window.addEventListener(`resize`, function () {
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(function () {
          resizeRaf = 0;
          scroller.resize();
          if (mapInstance) mapInstance.invalidateSize({ animate: false });
        });
      });
    } else if (`IntersectionObserver` in window && stepNodes.length > 0) {
      const io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.getAttribute(`data-step`));
            if (!userHasScrolledForMap && idx === 0) return;
            renderRouteGraphic(idx);
          }
        });
      }, { rootMargin: `-40% 0px -40% 0px`, threshold: 0 });
      stepNodes.forEach(function (node) { io.observe(node); });
    }
  }

  /* ── SECTION II: HOSPITAL CARD INSPECTOR ────────────────────────────── */
  function renderCardTable() {
    const tbody = document.getElementById(`card-fields-body`);
    if (!tbody) return;
    const rows = personData.cardFields.filter(function (f) {
      return appState.activeFilter === `all` || f.cat === appState.activeFilter;
    });
    let html = ``;
    rows.forEach(function (f) {
      const selectedClass = f.id === appState.selectedFieldId ? ` is-selected` : ``;
      html += `<tr class="card-row-btn` + selectedClass + `">`;
      html += `<td class="num"><strong>` + f.num + `</strong></td>`;
      html += `<td><button type="button" class="row-select-btn" onclick="selectCardField('` + f.id + `')">`;
      html += `<span><strong>` + f.label + `:</strong> <span class="old-orthography">` + f.raw + `</span></span>`;
      html += `</button></td>`;
      html += `<td>` + f.modern + `</td>`;
      html += `</tr>`;
    });
    tbody.innerHTML = html;
  }

  function updateInspectorPanel() {
    if (personData.cardFields.length === 0) return;
    const field = personData.cardFields.find(function (f) { return f.id === appState.selectedFieldId; }) || personData.cardFields[0];
    const kicker = document.getElementById(`inspector-kicker`);
    const title = document.getElementById(`inspector-title`);
    const body = document.getElementById(`inspector-body`);
    const quote = document.getElementById(`inspector-quote`);
    const source = document.getElementById(`inspector-source`);
    if (kicker) kicker.textContent = `Графа ` + field.num + ` · ` + field.label;
    if (title) title.textContent = field.commentTitle;
    if (body) body.textContent = field.comment;
    if (quote) quote.textContent = field.quote;
    if (source) source.textContent = field.source;
  }

  function selectCardField(fieldId) {
    appState.selectedFieldId = fieldId;
    renderCardTable();
    updateInspectorPanel();
  }

  function filterCardFields(cat) {
    appState.activeFilter = cat;
    [`all`, `personal`, `military`, `medical`].forEach(function (c) {
      const btn = document.getElementById(`filter-` + c);
      if (!btn) return;
      btn.classList.toggle(`btn-active`, c === cat);
    });

    const visible = personData.cardFields.filter(function (f) {
      return cat === `all` || f.cat === cat;
    });
    if (visible.length > 0 && !visible.some(function (f) { return f.id === appState.selectedFieldId; })) {
      appState.selectedFieldId = visible[0].id;
    }
    renderCardTable();
    updateInspectorPanel();
  }

  /* ── SECTION III: WAR DIARY LOGBOOK ─────────────────────────────────── */
  function selectDiaryDay(idx) {
    if (idx < 0 || idx >= personData.diaryDays.length) return;
    const d = personData.diaryDays[idx];

    document.querySelectorAll(`.date-btn`).forEach(function (btn, bIdx) {
      btn.classList.toggle(`is-active`, bIdx === idx);
    });

    const refTag = document.getElementById(`diary-ref-tag`);
    const dayTitle = document.getElementById(`diary-day-title`);
    const verbatim = document.getElementById(`diary-verbatim`);
    const analysis = document.getElementById(`diary-analysis`);
    const significance = document.getElementById(`diary-significance`);
    const badge = document.getElementById(`schematic-badge`);
    const pulse = document.getElementById(`sch-pulse`);
    const callout = document.getElementById(`sch-callout-text`);

    if (refTag) refTag.textContent = d.ref;
    if (dayTitle) dayTitle.textContent = d.title;
    if (verbatim) verbatim.textContent = d.verbatim;
    if (analysis) analysis.textContent = d.analysis;
    if (significance) significance.textContent = d.significance;
    if (badge) badge.textContent = d.badge;
    if (pulse) {
      pulse.setAttribute(`cx`, String(d.pulseX));
      pulse.setAttribute(`cy`, String(d.pulseY));
    }
    if (callout) callout.textContent = d.callout;
  }

  /* ── SECTION IV: EVACUATION TIMELINE EXPLORER ───────────────────────── */
  function selectEvacScenario(mode) {
    const scenario = personData.evacScenarios && personData.evacScenarios[mode];
    if (!scenario) return;

    const fastBtn = document.getElementById(`scen-fast`);
    const stagedBtn = document.getElementById(`scen-staged`);
    const kicker = document.getElementById(`evac-kicker`);
    const summary = document.getElementById(`evac-summary`);
    const badge = document.getElementById(`evac-badge`);
    const barBg = document.getElementById(`evac-bar-bg`);
    const arrow = document.getElementById(`evac-arrow`);
    const svgLabel = document.getElementById(`evac-svg-label`);

    if (fastBtn) fastBtn.classList.toggle(`btn-active`, mode === `fast`);
    if (stagedBtn) stagedBtn.classList.toggle(`btn-active`, mode === `staged`);
    if (kicker) kicker.textContent = scenario.kicker || ``;
    if (summary) summary.textContent = scenario.summary || ``;
    if (badge) badge.textContent = scenario.badge || ``;
    if (barBg) {
      barBg.setAttribute(`x`, String(scenario.barX));
      barBg.setAttribute(`width`, String(scenario.barWidth));
    }
    if (arrow) {
      arrow.setAttribute(`x1`, String(scenario.arrowX1));
      arrow.setAttribute(`x2`, String(scenario.arrowX2));
    }
    if (svgLabel) {
      svgLabel.setAttribute(`x`, String(scenario.labelX));
      svgLabel.textContent = scenario.labelText || ``;
    }
  }

  /* ── LIGHTBOX (IMAGES), FULLSCREEN MEDIA PLAYER & TEXT MODAL ────────── */
  function openFullscreenMedia(evt, src, kind, title) {
    if (evt) evt.preventDefault();
    const overlay = document.getElementById(`media-lightbox`);
    const frame = document.getElementById(`media-lightbox-frame`);
    const content = document.getElementById(`media-lightbox-content`);
    const caption = document.getElementById(`media-lightbox-caption`);
    if (!overlay || !frame || !content || !caption) return;

    closeMediaLightbox();

    frame.className = `media-lightbox-frame ` + (kind === `video` ? `is-video` : `is-audio`);
    caption.textContent = title || ``;

    const media = document.createElement(kind === `video` ? `video` : `audio`);
    media.src = src;
    media.controls = true;
    media.autoplay = true;
    if (kind === `video`) {
      media.playsInline = true;
      media.className = `media-lightbox-video`;
    } else {
      media.className = `media-lightbox-audio`;
    }
    media.addEventListener(`error`, function () {
      content.innerHTML = ``;
      const msg = document.createElement(`p`);
      msg.className = `media-lightbox-error`;
      msg.textContent = `Медиафайл не найден: ` + src;
      content.appendChild(msg);
    });

    content.appendChild(media);
    activeMediaEl = media;
    overlay.hidden = false;
    scheduleTranslateRefresh({ requireLightboxOpen: true });

    const targetForFs = kind === `video` ? media : overlay;
    if (targetForFs.requestFullscreen) {
      targetForFs.requestFullscreen().catch(function () {});
    } else if (targetForFs.webkitRequestFullscreen) {
      try { targetForFs.webkitRequestFullscreen(); } catch (e) {}
    }

    const playPromise = media.play();
    if (playPromise && typeof playPromise.catch === `function`) {
      playPromise.catch(function () {});
    }
  }

  function openImageLightbox(evt, src, title) {
    if (evt) evt.preventDefault();
    const overlay = document.getElementById(`media-lightbox`);
    const frame = document.getElementById(`media-lightbox-frame`);
    const content = document.getElementById(`media-lightbox-content`);
    const caption = document.getElementById(`media-lightbox-caption`);
    if (!overlay || !frame || !content || !caption) return;

    closeMediaLightbox();

    frame.className = `media-lightbox-frame`;
    caption.textContent = title || ``;

    const img = document.createElement(`img`);
    img.src = src;
    img.alt = title || `Изображение`;
    img.className = `media-lightbox-img`;
    img.addEventListener(`error`, function () {
      content.innerHTML = ``;
      const msg = document.createElement(`p`);
      msg.className = `media-lightbox-error`;
      msg.textContent = `Изображение не найдено: ` + src;
      content.appendChild(msg);
    });

    content.appendChild(img);
    overlay.hidden = false;
    scheduleTranslateRefresh({ requireLightboxOpen: true });
  }

  function openTextModal(title, fullText) {
    const overlay = document.getElementById(`media-lightbox`);
    const frame = document.getElementById(`media-lightbox-frame`);
    const content = document.getElementById(`media-lightbox-content`);
    const caption = document.getElementById(`media-lightbox-caption`);
    if (!overlay || !frame || !content || !caption) return;

    closeMediaLightbox();

    frame.className = `media-lightbox-frame is-text`;
    caption.textContent = ``;

    const heading = document.createElement(`h3`);
    heading.className = `media-lightbox-text-title`;
    heading.textContent = title || `Описание материала`;

    const body = document.createElement(`p`);
    body.className = `media-lightbox-text-body`;
    body.textContent = fullText || ``;

    content.appendChild(heading);
    content.appendChild(body);
    frame.scrollTop = 0;
    overlay.hidden = false;
    scheduleTranslateRefresh({ requireLightboxOpen: true });
  }

  /* ── MARKDOWN DOCUMENT LIGHTBOX ─────────────────────────────────────── */
  function isSafeHref(raw) {
    if (!raw || typeof raw !== `string`) return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (/^(javascript|vbscript|data):/i.test(trimmed)) return false;
    if (trimmed.startsWith(`#`) || trimmed.startsWith(`/`) || trimmed.startsWith(`./`) || trimmed.startsWith(`../`)) {
      return true;
    }
    try {
      const parsed = new URL(trimmed, window.location.href);
      return parsed.protocol === `http:` || parsed.protocol === `https:`;
    } catch (e) {
      return false;
    }
  }

  function isExternalHttpHref(raw) {
    if (!raw || typeof raw !== `string`) return false;
    if (!/^(https?:)?\/\//i.test(raw.trim())) return false;
    try {
      const parsed = new URL(raw, window.location.href);
      return parsed.protocol === `http:` || parsed.protocol === `https:`;
    } catch (e) {
      return false;
    }
  }

  function splitYamlFrontmatter(text) {
    const normalized = String(text || ``).replace(/\r\n/g, `\n`);
    const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!match) {
      return { meta: {}, body: normalized };
    }
    const meta = {};
    match[1].split(`\n`).forEach(function (line) {
      const colonIdx = line.indexOf(`:`);
      if (colonIdx <= 0) return;
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      let val = line.slice(colonIdx + 1).trim();
      if ((val.startsWith(`"`) && val.endsWith(`"`)) || (val.startsWith(`'`) && val.endsWith(`'`))) {
        val = val.slice(1, -1);
      }
      if (key && val) {
        meta[key] = val;
      }
    });
    return { meta: meta, body: match[2] };
  }

  function buildFrontmatterCard(meta) {
    const labels = {
      author: `Автор`,
      created: `Дата`,
      source: `Источник`,
      tags: `Теги`
    };
    const keys = [`author`, `created`, `source`, `tags`].filter(function (k) {
      return Boolean(meta[k]);
    });
    if (keys.length === 0) return null;

    const dl = document.createElement(`dl`);
    dl.className = `md-frontmatter`;

    keys.forEach(function (k) {
      const row = document.createElement(`div`);
      row.className = `md-frontmatter-row`;

      const dt = document.createElement(`dt`);
      dt.textContent = labels[k] || k;

      const dd = document.createElement(`dd`);
      const val = meta[k];
      if (k === `source` && isExternalHttpHref(val)) {
        const link = document.createElement(`a`);
        link.href = val;
        link.target = `_blank`;
        link.rel = `noopener noreferrer`;
        link.textContent = val;
        dd.appendChild(link);
      } else if (k === `tags` && val.startsWith(`[`) && val.endsWith(`]`)) {
        dd.textContent = val.slice(1, -1).split(`,`).map(function (t) { return t.trim(); }).filter(Boolean).join(` · `);
      } else {
        dd.textContent = val;
      }

      row.appendChild(dt);
      row.appendChild(dd);
      dl.appendChild(row);
    });

    return dl;
  }

  let activeMdRequestId = 0;

  async function openMarkdownLightbox(evt, src, title) {
    if (evt) evt.preventDefault();
    const overlay = document.getElementById(`media-lightbox`);
    const frame = document.getElementById(`media-lightbox-frame`);
    const content = document.getElementById(`media-lightbox-content`);
    const caption = document.getElementById(`media-lightbox-caption`);
    if (!overlay || !frame || !content || !caption) return;

    if (!isSafeHref(src)) return;

    closeMediaLightbox();
    const reqId = ++activeMdRequestId;

    frame.className = `media-lightbox-frame is-markdown`;
    frame.scrollTop = 0;
    caption.textContent = ``;

    const header = document.createElement(`div`);
    header.className = `md-header`;

    const heading = document.createElement(`h3`);
    heading.className = `media-lightbox-text-title md-doc-title`;
    heading.textContent = title || `Документ Markdown`;

    const toolbar = document.createElement(`div`);
    toolbar.className = `md-toolbar`;

    const badge = document.createElement(`span`);
    badge.className = `media-format-badge md`;
    badge.textContent = `Markdown`;

    const rawLink = document.createElement(`a`);
    rawLink.className = `md-raw-link no-ext-icon`;
    rawLink.href = src;
    rawLink.target = `_blank`;
    rawLink.rel = `noopener noreferrer`;
    rawLink.textContent = `Открыть оригинал (.md)`;

    toolbar.appendChild(badge);
    toolbar.appendChild(rawLink);
    header.appendChild(heading);
    header.appendChild(toolbar);

    const status = document.createElement(`p`);
    status.className = `md-loading`;
    status.textContent = `Загрузка документа…`;

    content.appendChild(header);
    content.appendChild(status);
    overlay.hidden = false;

    try {
      const resp = await fetch(src, { cache: `no-cache` });
      if (reqId !== activeMdRequestId) return;
      if (!resp.ok) {
        throw new Error(`HTTP ` + resp.status);
      }
      const rawText = await resp.text();
      if (reqId !== activeMdRequestId) return;

      status.remove();

      const parsedDoc = splitYamlFrontmatter(rawText);
      const fmCard = buildFrontmatterCard(parsedDoc.meta);
      if (fmCard) {
        content.appendChild(fmCard);
      }

      if (window.marked && typeof window.marked.parse === `function` && window.DOMPurify && typeof window.DOMPurify.sanitize === `function`) {
        const rendered = window.marked.parse(parsedDoc.body, {
          gfm: true,
          breaks: false
        });
        const cleanHtml = window.DOMPurify.sanitize(rendered, {
          USE_PROFILES: { html: true },
          FORBID_TAGS: [`script`, `style`, `iframe`, `object`, `embed`, `form`],
          FORBID_ATTR: [`onerror`, `onload`, `onclick`, `onmouseover`, `style`]
        });

        const bodyEl = document.createElement(`article`);
        bodyEl.className = `md-body`;
        bodyEl.innerHTML = cleanHtml;

        bodyEl.querySelectorAll(`a[href]`).forEach(function (a) {
          const href = a.getAttribute(`href`) || ``;
          if (!isSafeHref(href)) {
            a.removeAttribute(`href`);
            return;
          }
          if (isExternalHttpHref(href)) {
            a.target = `_blank`;
            a.rel = `noopener noreferrer`;
          }
          const hasImg = Boolean(a.querySelector(`img`));
          const textOnly = (a.textContent || ``).trim();
          if (hasImg && !textOnly) {
            a.classList.add(`no-ext-icon`, `md-img-link`);
          }
        });

        bodyEl.querySelectorAll(`img`).forEach(function (img) {
          const imgSrc = img.getAttribute(`src`) || ``;
          if (!isSafeHref(imgSrc)) {
            img.remove();
            return;
          }
          img.loading = `lazy`;
          img.decoding = `async`;
          img.setAttribute(`referrerpolicy`, `no-referrer`);
          img.addEventListener(`error`, function () {
            if (img.dataset.fallbackApplied === `1`) return;
            img.dataset.fallbackApplied = `1`;
            img.classList.add(`is-broken`);
            const note = document.createElement(`span`);
            note.className = `md-img-fallback`;
            note.textContent = img.alt ? `Изображение недоступно: ` + img.alt : `Изображение недоступно`;
            img.insertAdjacentElement(`afterend`, note);
          });
        });

        bodyEl.setAttribute(`translate`, `yes`);
        content.appendChild(bodyEl);
        markExternalLinks(bodyEl);
      } else {
        const plain = document.createElement(`div`);
        plain.className = `md-plain-fallback`;
        plain.setAttribute(`translate`, `yes`);
        plain.textContent = parsedDoc.body;
        content.appendChild(plain);
      }

      frame.scrollTop = 0;
      scheduleTranslateRefresh({ requireLightboxOpen: true });
    } catch (err) {
      if (reqId !== activeMdRequestId) return;
      status.remove();
      const msg = document.createElement(`p`);
      msg.className = `media-lightbox-error`;
      msg.textContent = `Не удалось загрузить документ: ` + src;
      content.appendChild(msg);
    }
  }

  function closeMediaLightbox() {
    activeMdRequestId++;
    if (translateRefreshTimer) {
      clearTimeout(translateRefreshTimer);
      translateRefreshTimer = 0;
    }
    const overlay = document.getElementById(`media-lightbox`);
    const content = document.getElementById(`media-lightbox-content`);
    const caption = document.getElementById(`media-lightbox-caption`);

    if (activeMediaEl) {
      try {
        activeMediaEl.pause();
        activeMediaEl.removeAttribute(`src`);
        activeMediaEl.load();
      } catch (e) {}
      activeMediaEl = null;
    }

    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }

    if (content) content.innerHTML = ``;
    if (caption) caption.textContent = ``;
    if (overlay) overlay.hidden = true;
  }

  /* ── AUTO-TRUNCATE DESCRIPTIONS > 200 CHARS ─────────────────────────── */
  function initTruncatedDescriptions() {
    const MAX_LEN = 200;
    document.querySelectorAll(`.media-item-desc`).forEach(function (el) {
      if (el.dataset.truncInitialized === `1`) return;
      const fullText = (el.textContent || ``).replace(/\s+/g, ` `).trim();
      if (fullText.length <= MAX_LEN) return;

      el.dataset.truncInitialized = `1`;
      let cut = fullText.slice(0, MAX_LEN);
      const lastSpace = cut.lastIndexOf(` `);
      if (lastSpace > MAX_LEN - 30) {
        cut = cut.slice(0, lastSpace);
      }
      el.textContent = cut + `…`;

      const row = el.closest(`.media-desc-inner`);
      const titleEl = row ? row.querySelector(`.media-item-title-link`) : null;
      const modalTitle = titleEl ? titleEl.textContent.trim() : `Полное описание`;

      const btn = document.createElement(`button`);
      btn.type = `button`;
      btn.className = `media-read-more-btn`;
      btn.textContent = `Читать полностью`;
      btn.addEventListener(`click`, function () {
        openTextModal(modalTitle, fullText);
      });
      el.insertAdjacentElement(`afterend`, btn);
    });
  }

  /* ── EXTERNAL LINK ICON MARKER (EXCLUDING drive.google.com) ─────────── */
  function markExternalLinks(root) {
    const scope = root && typeof root.querySelectorAll === `function` ? root : document;
    scope.querySelectorAll(`a[href]`).forEach(function (a) {
      if (a.classList.contains(`md-img-link`)) {
        return;
      }
      if (a.closest(`#google_translate_element`) || a.closest(`.leaflet-container`)) {
        a.classList.add(`no-ext-icon`);
        return;
      }
      const rawHref = a.getAttribute(`href`) || ``;
      if (!/^(https?:)?\/\//i.test(rawHref)) {
        return;
      }
      try {
        const url = new URL(a.href, window.location.href);
        const host = url.hostname.toLowerCase();
        const isSameHost = host === window.location.hostname.toLowerCase();
        const isDrive = host === `drive.google.com` || host.endsWith(`.drive.google.com`);
        if (isSameHost || isDrive) {
          a.classList.add(`no-ext-icon`);
          a.classList.remove(`is-external-link`);
        } else {
          a.classList.add(`is-external-link`);
          a.classList.remove(`no-ext-icon`);
        }
      } catch (e) {
        /* Ignore malformed URLs */
      }
    });
  }

  /* ── DETAILS COLLAPSE BUTTON (> 1.5x viewport height) & BACK TO TOP ─── */
  function collapseDetails(btn) {
    const d = btn ? btn.closest(`details`) : null;
    if (!d) return;
    const summary = d.querySelector(`summary`);
    d.open = false;
    d.scrollIntoView({ behavior: `smooth`, block: `start` });
    if (summary && typeof summary.focus === `function`) {
      try { summary.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function updateDetailsCollapseBtn(details) {
    const btn = details.querySelector(`.collapse-btn`);
    if (!btn) return;
    if (!details.open) {
      btn.hidden = true;
      return;
    }
    btn.hidden = true;
    const isTall = details.offsetHeight > window.innerHeight * 1.5;
    btn.hidden = !isTall;
  }

  function initDetailsCollapseButtons() {
    const allDetails = document.querySelectorAll(`details`);
    allDetails.forEach(function (details) {
      details.addEventListener(`toggle`, function () {
        requestAnimationFrame(function () {
          updateDetailsCollapseBtn(details);
        });
      });
      if (details.open) {
        updateDetailsCollapseBtn(details);
      }
    });

    let resizeRaf = 0;
    window.addEventListener(`resize`, function () {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(function () {
        allDetails.forEach(function (details) {
          if (details.open) updateDetailsCollapseBtn(details);
        });
      });
    });
  }

  function initBackToTop() {
    const btn = document.getElementById(`back-to-top`);
    if (!btn) return;
    let scrollRaf = 0;
    function syncVisibility() {
      btn.classList.toggle(`is-visible`, window.scrollY > 280);
    }
    window.addEventListener(`scroll`, function () {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(function () {
        scrollRaf = 0;
        syncVisibility();
      });
    }, { passive: true });
    syncVisibility();
  }

  /* ── GOOGLE TRANSLATE INIT & DYNAMIC REFRESH ────────────────────────── */
  function getTranslateCombo() {
    return document.querySelector(`#google_translate_element select.goog-te-combo, select.goog-te-combo`);
  }

  function getActiveTranslateLang() {
    if (activeTranslateLang && activeTranslateLang !== PAGE_LANG) {
      return activeTranslateLang;
    }
    const combo = getTranslateCombo();
    if (combo && combo.value && combo.value !== PAGE_LANG) {
      return combo.value;
    }
    const cookieMatch = (document.cookie || ``).match(/(?:^|;\s*)googtrans=([^;]+)/);
    if (cookieMatch && cookieMatch[1]) {
      const parts = decodeURIComponent(cookieMatch[1]).split(`/`);
      const lang = parts[parts.length - 1];
      if (lang && lang !== PAGE_LANG) {
        return lang;
      }
    }
    return ``;
  }

  function markLightboxTranslatable() {
    [`media-lightbox`, `media-lightbox-content`, `media-lightbox-caption`].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) {
        el.setAttribute(`translate`, `yes`);
        el.classList.remove(`notranslate`);
      }
    });
  }

  function clickGoogleRestoreButton() {
    const iframes = document.querySelectorAll(
      `iframe.goog-te-banner-frame, iframe.VIpgJd-ZVi9od-ORHb-OEVmcd, iframe.skiptranslate`
    );
    for (let i = 0; i < iframes.length; i++) {
      try {
        const doc = iframes[i].contentDocument || (iframes[i].contentWindow && iframes[i].contentWindow.document);
        if (!doc) continue;
        const restoreEl = doc.querySelector(`button[id$=".restore"], a[id$=".restore"], [id*="restore"]`);
        if (restoreEl && typeof restoreEl.click === `function`) {
          restoreEl.click();
          return true;
        }
      } catch (e) {
        /* Cross-origin iframe; fall back to combo */
      }
    }
    return false;
  }

  function setComboLanguage(combo, lang) {
    const options = combo.options;
    let targetIdx = -1;
    for (let i = 0; i < options.length; i++) {
      if (options[i].value === lang) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) return false;
    combo.selectedIndex = targetIdx;
    combo.value = lang;
    const evt = document.createEvent ? document.createEvent(`HTMLEvents`) : null;
    if (evt) {
      evt.initEvent(`change`, true, true);
      combo.dispatchEvent(evt);
    } else {
      combo.dispatchEvent(new Event(`change`, { bubbles: true }));
    }
    return true;
  }

  function isPageCurrentlyTranslated() {
    const html = document.documentElement;
    return html.classList.contains(`translated-ltr`) || html.classList.contains(`translated-rtl`);
  }

  function initTranslateLangTracker() {
    document.addEventListener(`change`, function (evt) {
      if (isRefreshingTranslate) return;
      const target = evt && evt.target;
      if (!target || target.tagName !== `SELECT` || !target.classList.contains(`goog-te-combo`)) {
        return;
      }
      const val = target.value || ``;
      activeTranslateLang = val && val !== PAGE_LANG ? val : ``;
    }, true);
  }

  function scheduleTranslateRefresh(opts) {
    if (translateRefreshTimer) {
      clearTimeout(translateRefreshTimer);
      translateRefreshTimer = 0;
    }
    const requireOpen = Boolean(opts && opts.requireLightboxOpen);
    const reqSnapshot = activeMdRequestId;

    translateRefreshTimer = setTimeout(function () {
      translateRefreshTimer = 0;
      if (requireOpen) {
        const overlay = document.getElementById(`media-lightbox`);
        if (!overlay || overlay.hidden || reqSnapshot !== activeMdRequestId) return;
      }
      markLightboxTranslatable();

      const targetLang = getActiveTranslateLang();
      if (!targetLang || isRefreshingTranslate) return;

      const combo = getTranslateCombo();
      if (!combo) return;

      const hasTarget = Array.prototype.some.call(combo.options, function (opt) {
        return opt.value === targetLang;
      });
      if (!hasTarget) return;

      isRefreshingTranslate = true;

      const restoredByBanner = clickGoogleRestoreButton();
      if (!restoredByBanner) {
        const hasSource = Array.prototype.some.call(combo.options, function (opt) {
          return opt.value === PAGE_LANG;
        });
        if (hasSource) {
          setComboLanguage(combo, PAGE_LANG);
        } else {
          setComboLanguage(combo, ``);
        }
      }

      let waited = 0;
      const maxWait = 450;
      const stepMs = 50;

      function applyTargetWhenReady() {
        if (requireOpen) {
          const overlay = document.getElementById(`media-lightbox`);
          if (!overlay || overlay.hidden || reqSnapshot !== activeMdRequestId) {
            isRefreshingTranslate = false;
            return;
          }
        }
        if (isPageCurrentlyTranslated() && waited < maxWait) {
          waited += stepMs;
          setTimeout(applyTargetWhenReady, stepMs);
          return;
        }
        try {
          setComboLanguage(combo, targetLang);
        } catch (e) {
          /* Ignore widget errors */
        } finally {
          setTimeout(function () {
            isRefreshingTranslate = false;
          }, 250);
        }
      }

      setTimeout(applyTargetWhenReady, 120);
    }, 120);
  }

  function googleTranslateElementInit() {
    if (!window.google || !window.google.translate) return;
    new window.google.translate.TranslateElement({
      pageLanguage: PAGE_LANG,
      includedLanguages: `de,en,uk,fr,ru`
    }, `google_translate_element`);
  }

  /* ── EXPOSE INLINE HANDLERS GLOBALLY ────────────────────────────────── */
  window.focusRouteStep = focusRouteStep;
  window.selectCardField = selectCardField;
  window.filterCardFields = filterCardFields;
  window.selectDiaryDay = selectDiaryDay;
  window.selectEvacScenario = selectEvacScenario;
  window.openFullscreenMedia = openFullscreenMedia;
  window.openImageLightbox = openImageLightbox;
  window.openMarkdownLightbox = openMarkdownLightbox;
  window.openTextModal = openTextModal;
  window.closeMediaLightbox = closeMediaLightbox;
  window.collapseDetails = collapseDetails;
  window.googleTranslateElementInit = googleTranslateElementInit;
  window.retriggerGoogleTranslate = scheduleTranslateRefresh;

  document.addEventListener(`keydown`, function (evt) {
    if (evt.key === `Escape`) {
      const overlay = document.getElementById(`media-lightbox`);
      if (overlay && !overlay.hidden) {
        closeMediaLightbox();
      }
    }
  });

  /* ── BOOTSTRAP ──────────────────────────────────────────────────────── */
  async function bootstrap() {
    initTruncatedDescriptions();
    initDetailsCollapseButtons();
    initBackToTop();
    initTranslateLangTracker();
    markExternalLinks();

    document.querySelectorAll(`[data-nav-back]`).forEach(function (btn) {
      btn.addEventListener(`click`, function (evt) {
        let sameOrigin = false;
        try {
          sameOrigin = !!document.referrer && new URL(document.referrer).origin === window.location.origin;
        } catch (_e) {}
        if (sameOrigin && window.history.length > 1) {
          evt.preventDefault();
          window.history.back();
        }
      });
    });

    try {
      await loadPersonData();
      initLeafletMap();
      initScrollytelling();
      renderCardTable();
      updateInspectorPanel();
      selectDiaryDay(0);
      selectEvacScenario(`fast`);
      scheduleTranslateRefresh();
    } catch (err) {
      const noteEl = document.getElementById(`map-active-note`);
      if (noteEl) {
        noteEl.textContent = `Не удалось загрузить данные страницы (` + resolveDataUrl() + `).`;
      }
    }

    if (window.notebookAppApi && typeof window.notebookAppApi.notifyAppReady === `function`) {
      window.notebookAppApi.notifyAppReady();
    }
  }

  document.addEventListener(`DOMContentLoaded`, bootstrap);
})();
