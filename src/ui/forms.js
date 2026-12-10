// Create/edit dialogs and the appointment drawer.
import { html, setHTML } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, update, subscribe } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, shortDay, dayKey, fromDayKey, hhmm, parseHHMM, atTime, startOfDay, addDays, sameDay, rel, age, phoneDigits, localInput, MIN } from '../core/format.js';
import { patient, clinician, fullName, hoursFor, nextFree, nextWorkingDay, audience, audienceOptions, OPEN_STATUSES } from '../core/select.js';
import {
  conflicts,
  restoreConflict,
  sendBlock,
  saveAppointment,
  ensureConversation,
  sendTemplateTo,
  templateVars,
  fillTemplate,
  templateById,
  templateByName,
  savePatient,
  submitTemplate,
  sendBroadcast,
  setApptStatus,
  sendReminderFor,
  uid,
} from '../core/ops.js';
import { TYPES, TYPE_MINS, REASONS, TAGS, CONSENT, LANGUAGES, TEMPLATE_CATEGORY, PARAM_LABELS, STATUS, SOURCES, REMINDER_STATE } from '../data/defs.js';
import { avatar, pill, statusPill, consentPill, templateBody, bubble } from '../core/ui.js';
import { openModal, openDrawer, confirmDialog } from './overlay.js';
import { toast } from './toast.js';

const optionLabel = (p) => `${fullName(p)} · ${p.phone}`;
const resolvePatient = (value) => {
  const v = String(value).trim().toLowerCase();
  if (!v) return null;
  const list = db().patients;
  return list.find((p) => optionLabel(p).toLowerCase() === v) || (list.filter((p) => fullName(p).toLowerCase() === v).length === 1 ? list.find((p) => fullName(p).toLowerCase() === v) : null);
};
const errorSetter = (m) => (msg) => {
  setHTML(m.el.querySelector('[data-slot="error"]'), msg);
  return false;
};
const sel = (cond) => (cond ? 'selected' : '');
const chk = (cond) => (cond ? 'checked' : '');

function defaultStart(clinicianId) {
  const t = now();
  const today = nextFree(clinicianId, t);
  if (today) return today;
  let d = startOfDay(t);
  for (let i = 0; i < 14; i++) {
    d = addDays(d, 1);
    const h = hoursFor(d, clinicianId);
    if (h) return nextFree(clinicianId, h.open) ?? h.open;
  }
  return t;
}

// ---- Appointment --------------------------------------------------------------------
export function newAppointment(prefill = {}) {
  const s = db();
  const edit = prefill.editId ? s.appointments.find((a) => a.id === prefill.editId) : null;
  const editId = edit?.id || null;
  let pat = patient(edit?.patientId || prefill.patientId) || null;
  const type0 = edit?.type || prefill.type || 'Consultation';
  const clin0 = edit?.clinicianId || prefill.clinicianId || pat?.clinicianId || 'c1';
  const start0 = edit?.start || prefill.start || defaultStart(clin0);
  const dur0 = edit?.dur || TYPE_MINS[type0];

  const hint = (p) =>
    p
      ? html`<span class="row wrap tight">${consentPill(p)}<span>${age(p.dob, now())} · usually sees ${clinician(p.clinicianId)?.short}</span>${
          p.allergies.length ? pill(`Allergy: ${p.allergies.join(', ')}`, 'red', { ico: 'alert' }) : ''
        }</span>`
      : '';

  const body = html`<form class="form" id="appt-form" data-submit="appt-save" novalidate>
    <div class="field">
      <label class="field__label" for="appt-patient">Patient</label>
      <input class="input" id="appt-patient" name="patient" list="appt-patients" placeholder="Type a name or phone number" autocomplete="off" value="${pat ? optionLabel(pat) : ''}" data-input="appt-patient" ${edit ? 'readonly' : ''} />
      <datalist id="appt-patients">${edit ? '' : s.patients.map((p) => html`<option value="${optionLabel(p)}"></option>`)}</datalist>
      <div class="field__hint" data-slot="patient-hint">${hint(pat)}</div>
    </div>
    <div class="form-grid">
      <div class="field">
        <label class="field__label" for="appt-clin">Clinician</label>
        <select class="select" id="appt-clin" name="clinicianId" data-change="appt-recalc">${s.clinicians.map((c) => html`<option value="${c.id}" ${sel(c.id === clin0)}>${c.name} · ${c.role}</option>`)}</select>
      </div>
      <div class="field">
        <label class="field__label" for="appt-type">Visit type</label>
        <select class="select" id="appt-type" name="type" data-change="appt-type">${TYPES.map((k) => html`<option ${sel(k === type0)}>${k}</option>`)}</select>
      </div>
      <div class="field">
        <label class="field__label" for="appt-date">Date</label>
        <input class="input" type="date" id="appt-date" name="date" value="${dayKey(start0)}" min="${dayKey(now())}" data-change="appt-recalc" />
      </div>
      <div class="field">
        <label class="field__label" for="appt-dur">Length</label>
        <select class="select" id="appt-dur" name="dur" data-change="appt-recalc">${[10, 15, 20, 30, 45, 60].map((m) => html`<option value="${m}" ${sel(m === dur0)}>${m} minutes</option>`)}</select>
      </div>
      <div class="field full">
        <div class="row"><span class="field__label">Time</span><span class="grow"></span><span class="field__hint" data-slot="slots-hint"></span></div>
        <div class="slots" data-slot="slots"></div>
        <input type="hidden" name="time" value="${hhmm(start0)}" />
      </div>
      <div class="field full">
        <label class="field__label" for="appt-reason">Reason <span class="faint">(optional)</span></label>
        <input class="input" id="appt-reason" name="reason" value="${edit?.reason || ''}" placeholder="e.g. Persistent cough" />
      </div>
    </div>
    <label class="check-row" data-slot="notify"><input type="checkbox" class="checkbox" name="notify" checked /> <span>Send a WhatsApp confirmation to the patient</span></label>
    <p class="field__error" data-slot="error"></p>
  </form>`;

  const m = openModal({
    title: edit ? 'Reschedule appointment' : 'New appointment',
    sub: edit ? `${fullName(pat)} · now ${shortDay(edit.start)} at ${time(edit.start)}` : 'Pick a patient, a clinician and a free time.',
    size: 'lg',
    body,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="appt-form" class="btn btn--primary">${icon('check', 16)} ${edit ? 'Save new time' : 'Book appointment'}</button>`,
    handlers: {
      input: {
        'appt-patient': (el) => {
          pat = resolvePatient(el.value);
          setHTML(m.el.querySelector('[data-slot="patient-hint"]'), hint(pat));
          if (pat) {
            form.elements.clinicianId.value = pat.clinicianId;
            renderSlots();
          }
          syncNotify();
        },
      },
      change: {
        'appt-recalc': () => renderSlots(),
        'appt-type': () => {
          form.elements.dur.value = String(TYPE_MINS[form.elements.type.value]);
          renderSlots();
        },
      },
      click: {
        'appt-jump': (el) => {
          form.elements.date.value = el.dataset.d;
          renderSlots();
        },
        'appt-slot': (el) => {
          form.elements.time.value = el.dataset.t;
          form.querySelectorAll('.slot').forEach((b) => b.classList.toggle('is-active', b === el));
          err('');
        },
      },
      submit: { 'appt-save': () => save() },
    },
  });
  const form = m.el.querySelector('#appt-form');
  const err = errorSetter(m);

  function syncNotify() {
    const ok = pat?.consent === 'opted_in';
    const row = m.el.querySelector('[data-slot="notify"]');
    row.classList.toggle('is-disabled', !ok);
    row.querySelector('input').disabled = !ok;
    row.querySelector('input').checked = ok;
    row.querySelector('span').textContent = ok || !pat ? 'Send a WhatsApp confirmation to the patient' : `${pat.first} hasn't opted in to WhatsApp, so no confirmation will be sent`;
  }

  function slotsFor(day, clinicianId, dur) {
    const h = hoursFor(day, clinicianId);
    if (!h) return null;
    const step = (db().clinic.slotMins || 15) * MIN;
    const t = now();
    const out = [];
    for (let st = h.open; st + dur * MIN <= h.close; st += step) {
      if (h.lunch && st < h.lunch[1] && st + dur * MIN > h.lunch[0]) continue;
      out.push({ st, free: st > t && !conflicts({ clinicianId, start: st, dur, ignoreId: editId }).length });
    }
    return out;
  }

  function renderSlots() {
    const F = form.elements;
    const box = m.el.querySelector('[data-slot="slots"]');
    const hintEl = m.el.querySelector('[data-slot="slots-hint"]');
    if (!F.date.value) {
      F.time.value = ''; // don't keep a time that belongs to a date that is no longer chosen
      setHTML(hintEl, '');
      setHTML(box, html`<p class="muted small">Pick a date first.</p>`);
      return;
    }
    const day = fromDayKey(F.date.value);
    const clinicianId = F.clinicianId.value;
    const dur = Number(F.dur.value);
    const slots = slotsFor(day, clinicianId, dur);
    const free = (slots || []).filter((x) => x.free);
    // Keep the chosen time if it is still free, otherwise take the free time closest to it.
    if (!free.some((x) => hhmm(x.st) === F.time.value)) {
      const want = F.time.value ? atTime(day, parseHHMM(F.time.value).h, parseHHMM(F.time.value).m) : 0;
      const best = free.reduce((b, x) => (!b || Math.abs(x.st - want) < Math.abs(b.st - want) ? x : b), null);
      F.time.value = best ? hhmm(best.st) : '';
    }
    setHTML(hintEl, slots ? (free.length ? `${free.length} free times` : 'Fully booked') : '');
    let nextDay = null;
    if (!free.length) {
      for (let d = addDays(day, 1), i = 0; i < 21 && !nextDay; i++, d = addDays(d, 1)) if (slotsFor(d, clinicianId, dur)?.some((x) => x.free)) nextDay = d;
    }
    const jump = nextDay
      ? html`<button type="button" class="btn btn--sm btn--soft" data-action="appt-jump" data-d="${dayKey(nextDay)}">${icon('calendar', 14)} Next free day: ${shortDay(nextDay)}</button>`
      : '';
    if (!slots) {
      setHTML(box, html`<div class="row wrap" style="grid-column:1/-1"><p class="muted small grow">${clinician(clinicianId).short} doesn't work on ${shortDay(day)}.</p>${jump}</div>`);
      return;
    }
    setHTML(box, [
      ...slots.map(
        (x) =>
          html`<button type="button" class="slot ${F.time.value === hhmm(x.st) ? 'is-active' : ''}" data-action="appt-slot" data-t="${hhmm(x.st)}" ${x.free ? '' : 'disabled'}>${time(x.st)}</button>`,
      ),
      free.length ? '' : html`<div class="row wrap" style="grid-column:1/-1;margin-top:4px"><p class="muted small grow">No free time on ${shortDay(day)} for this length.</p>${jump}</div>`,
    ]);
  }

  function save() {
    const F = form.elements;
    const p = edit ? pat : resolvePatient(F.patient.value);
    if (!p) return err('Choose a patient from the list.');
    if (!F.date.value) return err('Pick a date.');
    if (!F.time.value) return err('Pick a free time.');
    const { h, m: mm } = parseHHMM(F.time.value);
    const start = atTime(fromDayKey(F.date.value), h, mm);
    // The time must be one of the bookable slots: in the future and inside opening hours.
    if (!slotsFor(fromDayKey(F.date.value), F.clinicianId.value, Number(F.dur.value))?.some((x) => x.st === start && x.free)) {
      renderSlots();
      return err('That time isn’t available. Pick one of the free times.');
    }
    const data = {
      patientId: p.id,
      clinicianId: F.clinicianId.value,
      type: F.type.value,
      dur: Number(F.dur.value),
      start,
      reason: F.reason.value.trim() || REASONS[F.type.value][0],
    };
    if (conflicts({ ...data, ignoreId: editId }).length) {
      renderSlots();
      return err('That time was just taken. Pick another one.');
    }
    const res = saveAppointment(data, editId);
    let extra = '';
    if (F.notify.checked && p.consent === 'opted_in') {
      const tpl = templateByName('appointment_booked');
      if (tpl) {
        if (sendBlock()) extra = ' · no confirmation sent, WhatsApp is disconnected';
        else {
          sendTemplateTo([p.id], tpl, templateVars(tpl, p, data));
          extra = ' · confirmation sent on WhatsApp';
        }
      }
    }
    m.close();
    toast(`${edit ? 'Moved' : 'Booked'} ${p.first} for ${shortDay(start)} at ${time(start)}${extra}`, { undo: res.undo });
  }

  renderSlots();
  syncNotify();
}

// ---- Patient ------------------------------------------------------------------------
export function newPatient(editId = null) {
  const p = editId ? patient(editId) : null;
  const s = db();
  const field = (name, label, input, full = false) =>
    html`<div class="field${full ? ' full' : ''}"><label class="field__label" for="pt-${name}">${label}</label>${input}</div>`;
  const body = html`<form class="form" id="patient-form" data-submit="patient-save" novalidate>
    <div class="form-grid">
      ${field('first', 'First name', html`<input class="input" id="pt-first" name="first" value="${p?.first || ''}" autocomplete="off" required />`)}
      ${field('last', 'Last name', html`<input class="input" id="pt-last" name="last" value="${p?.last || ''}" autocomplete="off" required />`)}
      ${field('phone', 'WhatsApp number', html`<input class="input" id="pt-phone" name="phone" type="tel" value="${p?.phone || ''}" placeholder="+1 (503) 555-0100" required />`)}
      ${field('email', 'Email', html`<input class="input" id="pt-email" name="email" type="email" value="${p?.email || ''}" placeholder="name@example.com" />`)}
      ${field('dob', 'Date of birth', html`<input class="input" id="pt-dob" name="dob" type="date" value="${p ? dayKey(p.dob) : ''}" max="${dayKey(now())}" required />`)}
      ${field(
        'sex',
        'Sex',
        html`<select class="select" id="pt-sex" name="sex">${[
          ['F', 'Female'],
          ['M', 'Male'],
          ['X', 'Other / prefer not to say'],
        ].map(([v, l]) => html`<option value="${v}" ${sel(p?.sex === v)}>${l}</option>`)}</select>`,
      )}
      ${field('language', 'Preferred language', html`<select class="select" id="pt-language" name="language">${LANGUAGES.map((l) => html`<option ${sel((p?.language || 'English') === l)}>${l}</option>`)}</select>`)}
      ${field('city', 'City', html`<input class="input" id="pt-city" name="city" value="${p?.city || ''}" />`)}
      ${field('clinicianId', 'Usual clinician', html`<select class="select" id="pt-clinicianId" name="clinicianId">${s.clinicians.map((c) => html`<option value="${c.id}" ${sel((p?.clinicianId || 'c1') === c.id)}>${c.name}</option>`)}</select>`)}
      ${field('consent', 'WhatsApp consent', html`<select class="select" id="pt-consent" name="consent">${Object.entries(CONSENT).map(([k, d]) => html`<option value="${k}" ${sel((p?.consent || 'pending') === k)}>${d.label}</option>`)}</select>`)}
      ${field('allergies', 'Allergies', html`<input class="input" id="pt-allergies" name="allergies" value="${p?.allergies.join(', ') || ''}" placeholder="Separate with commas" />`, true)}
      <div class="field full"><span class="field__label">Tags</span><div class="chips">${Object.entries(TAGS).map(
        ([k, d]) => html`<label class="chip"><input type="checkbox" class="checkbox" name="tags" value="${k}" ${chk(p?.tags.includes(k))} /> ${d.label}</label>`,
      )}</div></div>
    </div>
    <p class="field__error" data-slot="error"></p>
  </form>`;
  const m = openModal({
    title: p ? `Edit ${fullName(p)}` : 'New patient',
    sub: p ? '' : 'Only message patients on WhatsApp after they opt in.',
    size: 'lg',
    body,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="patient-form" class="btn btn--primary">${icon('check', 16)} ${p ? 'Save changes' : 'Add patient'}</button>`,
    handlers: {
      submit: {
        'patient-save': () => {
          const F = form.elements;
          const first = F.first.value.trim();
          const last = F.last.value.trim();
          const phone = F.phone.value.trim();
          if (!first || !last) return err('First and last name are required.');
          if (phoneDigits(phone).length < 8) return err('Enter the WhatsApp number with country code, e.g. +1 503 555 0100.');
          const dup = db().patients.find((x) => x.id !== editId && phoneDigits(x.phone) === phoneDigits(phone));
          if (dup) return err(`That number already belongs to ${fullName(dup)}.`);
          if (!F.dob.value) return err('Date of birth is required.');
          const data = {
            first,
            last,
            phone,
            email: F.email.value.trim(),
            dob: fromDayKey(F.dob.value),
            sex: F.sex.value,
            language: F.language.value,
            city: F.city.value.trim(),
            clinicianId: F.clinicianId.value,
            consent: F.consent.value,
            tags: [...form.querySelectorAll('input[name="tags"]:checked')].map((i) => i.value),
            allergies: F.allergies.value.split(',').map((x) => x.trim()).filter(Boolean),
          };
          const id = savePatient(data, editId);
          m.close();
          toast(editId ? 'Patient details saved' : `${first} ${last} added`);
          if (!editId) location.hash = `#/patients/${id}`;
        },
      },
    },
  });
  const form = m.el.querySelector('#patient-form');
  const err = errorSetter(m);
}

// ---- Patient picker / new message ----------------------------------------------------
export function pickPatient({ title = 'Choose a patient', sub = '', onPick }) {
  const m = openModal({
    title,
    sub,
    size: 'sm',
    body: html`<label class="search-field" style="max-width:none">${icon('search', 16)}<input class="input" type="search" placeholder="Search name or phone" data-input="pick-search" autocomplete="off" autofocus /></label><div class="picklist" data-slot="list"></div>`,
    handlers: {
      input: { 'pick-search': (el) => paint(el.value) },
      click: {
        'pick-one': (el) => {
          const p = patient(el.dataset.id);
          m.close();
          onPick(p);
        },
      },
    },
  });
  const list = m.el.querySelector('[data-slot="list"]');
  function paint(q = '') {
    const ql = q.trim().toLowerCase();
    const digits = ql.replace(/\D/g, '');
    const res = db()
      .patients.filter((p) => !ql || fullName(p).toLowerCase().includes(ql) || (digits.length >= 3 && phoneDigits(p.phone).includes(digits)))
      .sort((a, b) => fullName(a).localeCompare(fullName(b)))
      .slice(0, 30);
    setHTML(
      list,
      res.length
        ? res.map(
            (p) => html`<button type="button" class="pick" data-action="pick-one" data-id="${p.id}">
              ${avatar(fullName(p), 'sm', p.id)}<span class="grow"><span class="pick__name">${fullName(p)}</span><span class="pick__sub">${p.phone} · ${age(p.dob, now())}</span></span>${consentPill(p)}
            </button>`,
          )
        : html`<p class="muted small" style="padding:12px">No patients found.</p>`,
    );
  }
  paint();
}

export function newMessage() {
  pickPatient({
    title: 'New WhatsApp message',
    sub: 'Pick who you want to write to.',
    onPick: (p) => {
      location.hash = `#/inbox/${ensureConversation(p.id)}`;
    },
  });
}

// ---- Send a template ----------------------------------------------------------------
export function sendTemplateModal(pids, preset = null) {
  const recipients = pids.map(patient).filter(Boolean);
  const ok = recipients.filter((p) => p.consent === 'opted_in');
  if (!ok.length) {
    toast(recipients.length === 1 ? `${recipients[0].first} hasn't opted in to WhatsApp messages` : 'None of these patients opted in to WhatsApp', { tone: 'warn' });
    return;
  }
  const blocked = sendBlock();
  if (blocked) {
    toast(blocked, { tone: 'warn' });
    return;
  }
  const skipped = recipients.length - ok.length;
  const tpls = db().templates.filter((t) => t.status === 'approved' && t.category !== 'authentication');
  if (!tpls.length) {
    toast('No approved templates yet. Submit one for review first.', { tone: 'warn' });
    return;
  }
  let tpl = tpls.find((t) => t.name === preset) || tpls[0];
  const single = ok.length === 1 ? ok[0] : null;
  let vars = single ? templateVars(tpl, single) : [];
  // With several recipients only the free-text ('custom') details are typed once and shared;
  // names, dates and so on are filled in per patient.
  let shared = [];
  const isCustom = (i) => tpl.params?.[i] === 'custom';
  const missing = () => (tpl.params || []).some((_, i) => (single ? !String(vars[i] ?? '').trim() : isCustom(i) && !String(shared[i] ?? '').trim()));

  const m = openModal({
    title: 'Send a WhatsApp template',
    sub: 'Approved templates can be sent any time, even outside the 24-hour window.',
    size: 'lg',
    body: html`<form class="form" id="tplsend-form" data-submit="tplsend-go">
      <div class="tpl-preview-wrap">
        <div class="col" style="gap:14px">
          <div class="field"><label class="field__label" for="tplsend-tpl">Template</label>
            <select class="select" id="tplsend-tpl" data-change="tplsend-tpl">${tpls.map((t) => html`<option value="${t.id}" ${sel(t.id === tpl.id)}>${t.name} · ${TEMPLATE_CATEGORY[t.category].label}</option>`)}</select></div>
          <div data-slot="vars"></div>
          <div class="banner banner--${skipped ? 'amber' : 'green'}">${icon(skipped ? 'alert' : 'users', 16)} ${
            single ? `To ${fullName(single)} · ${single.phone}` : `${ok.length} recipients`
          }${skipped ? ` · ${skipped} skipped (no WhatsApp consent)` : ''}</div>
          <p class="field__error" data-slot="error"></p>
        </div>
        <div class="col"><span class="field__label">Preview</span><div class="wa-preview" data-slot="preview"></div></div>
      </div>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="tplsend-form" class="btn btn--wa">${icon('send', 15)} Send${ok.length > 1 ? ` to ${ok.length}` : ''}</button>`,
    handlers: {
      change: {
        'tplsend-tpl': (el) => {
          tpl = tpls.find((t) => t.id === el.value);
          vars = single ? templateVars(tpl, single) : [];
          shared = [];
          err('');
          paintVars();
          paintPreview();
        },
      },
      input: {
        'tplsend-var': (el) => {
          (single ? vars : shared)[Number(el.dataset.i)] = el.value;
          err('');
          paintPreview();
        },
      },
      submit: {
        'tplsend-go': () => {
          if (missing()) return err('Fill in every detail before sending, so no {{ }} placeholders reach patients.');
          const n = sendTemplateTo(
            ok.map((p) => p.id),
            tpl,
            single ? vars : null,
            single ? null : shared,
          );
          if (!n) return err(sendBlock() || 'Nothing was sent.');
          m.close();
          toast(`${tpl.name} sent to ${n === 1 ? single.first : `${n} patients`}`);
        },
      },
    },
  });
  const err = errorSetter(m);
  function paintVars() {
    const box = m.el.querySelector('[data-slot="vars"]');
    const fields = (tpl.params || []).map((k, i) => [k, i]).filter(([, i]) => single || isCustom(i));
    if (!fields.length) return setHTML(box, single ? '' : html`<p class="muted small">Details like names and dates are filled in for each patient.</p>`);
    const val = (i) => (single ? vars : shared)[i] || '';
    setHTML(
      box,
      html`${single ? '' : html`<p class="muted small" style="margin-bottom:8px">Names and dates are filled in for each patient. Add the details that are the same for everyone.</p>`}<div class="form-grid">${fields.map(
        ([k, i]) =>
          html`<div class="field"><label class="field__label" for="tplsend-v${i}">{{${i + 1}}} · ${PARAM_LABELS[k] || k}</label><input class="input" id="tplsend-v${i}" value="${val(i)}" data-input="tplsend-var" data-i="${i}" /></div>`,
      )}</div>`,
    );
  }
  function paintPreview() {
    const v = single ? vars : templateVars(tpl, ok[0]).map((x, i) => (isCustom(i) && shared[i]) || x);
    setHTML(m.el.querySelector('[data-slot="preview"]'), bubble(fillTemplate(tpl, v), tpl.buttons));
  }
  paintVars();
  paintPreview();
}

// ---- Template -----------------------------------------------------------------------
export function newTemplate(copyId = null) {
  const src = copyId ? templateById(copyId) : null;
  const m = openModal({
    title: src ? `Duplicate ${src.name}` : 'New message template',
    sub: 'Templates are reviewed by Meta before they can be sent.',
    size: 'lg',
    body: html`<form class="form" id="tpl-form" data-submit="tpl-save" novalidate>
      <div class="tpl-preview-wrap">
        <div class="col" style="gap:14px">
          <div class="field"><label class="field__label" for="tpl-name">Name</label>
            <input class="input mono" id="tpl-name" name="name" placeholder="e.g. vaccine_reminder" value="${src ? `${src.name}_copy` : ''}" autocomplete="off" />
            <p class="field__hint">Lowercase letters, numbers and underscores.</p></div>
          <div class="form-grid">
            <div class="field"><label class="field__label" for="tpl-cat">Category</label><select class="select" id="tpl-cat" name="category">${Object.entries(TEMPLATE_CATEGORY).map(
              ([k, d]) => html`<option value="${k}" ${sel((src?.category || 'utility') === k)}>${d.label}</option>`,
            )}</select></div>
            <div class="field"><label class="field__label" for="tpl-lang">Language</label><select class="select" id="tpl-lang" name="language">${LANGUAGES.map(
              (l) => html`<option ${sel((src?.language || 'English') === l)}>${l}</option>`,
            )}</select></div>
          </div>
          <div class="field"><label class="field__label" for="tpl-body">Message</label>
            <textarea class="textarea" id="tpl-body" name="body" rows="5" maxlength="1024" data-input="tpl-live">${src?.body || 'Hi {{1}}, '}</textarea>
            <p class="field__hint">Use {{1}}, {{2}}… for details filled in per patient. {{1}} is the first name.</p></div>
          <div class="field"><span class="field__label">Quick-reply buttons <span class="faint">(optional)</span></span>
            <div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">${[0, 1, 2].map(
              (i) => html`<input class="input" name="btn${i}" maxlength="25" placeholder="Button ${i + 1}" value="${src?.buttons?.[i] || ''}" data-input="tpl-live" aria-label="Button ${i + 1}" />`,
            )}</div></div>
          <p class="field__error" data-slot="error"></p>
        </div>
        <div class="col"><span class="field__label">Preview</span><div class="wa-preview" data-slot="preview"></div></div>
      </div>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="tpl-form" class="btn btn--primary">${icon('send', 15)} Submit for review</button>`,
    handlers: { input: { 'tpl-live': () => paint() }, submit: { 'tpl-save': () => save() } },
  });
  const form = m.el.querySelector('#tpl-form');
  const err = errorSetter(m);
  const buttons = () => [0, 1, 2].map((i) => form.elements[`btn${i}`].value.trim()).filter(Boolean);
  function paint() {
    const btns = buttons();
    setHTML(
      m.el.querySelector('[data-slot="preview"]'),
      html`<div class="wa-bubble">${templateBody(form.elements.body.value || ' ')}</div>${
        btns.length ? html`<div class="wa-bubble__btns">${btns.map((b) => html`<span>${icon('reply', 13)} ${b}</span>`)}</div>` : ''
      }`,
    );
  }
  function save() {
    const F = form.elements;
    const name = F.name.value.trim();
    const text = F.body.value.trim();
    if (!/^[a-z0-9_]{3,60}$/.test(name)) return err('Use 3–60 lowercase letters, numbers or underscores for the name.');
    if (db().templates.some((t) => t.name === name)) return err('A template with this name already exists.');
    if (!text) return err('Write the message.');
    const nums = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((x) => Number(x[1]));
    const count = nums.length ? Math.max(...nums) : 0;
    for (let i = 1; i <= count; i++) if (!nums.includes(i)) return err(`Number variables in order: {{${i}}} is missing.`);
    submitTemplate({
      name,
      category: F.category.value,
      language: F.language.value,
      body: text,
      buttons: buttons(),
      params: Array.from({ length: count }, (_, i) => (i === 0 ? 'first_name' : 'custom')),
    });
    m.close();
    toast(`${name} submitted for review`);
  }
  paint();
}

// ---- Broadcast ----------------------------------------------------------------------
export function newBroadcast(prefill = {}) {
  const s = db();
  const edit = prefill.editId ? s.broadcasts.find((b) => b.id === prefill.editId) : null;
  const tpls = s.templates.filter((t) => t.status !== 'rejected' && t.category !== 'authentication');
  const tplId = edit?.templateId || prefill.templateId || tpls.find((t) => t.status === 'approved')?.id;
  const aud0 = edit?.audience || prefill.audience || 'all';
  const when0 = edit?.scheduledAt || atTime(nextWorkingDay(now()), 9, 0);
  const later0 = edit ? edit.status === 'scheduled' : !!prefill.schedule;

  const m = openModal({
    title: edit ? `Edit ${edit.name}` : 'New broadcast',
    sub: 'Send an approved template to everyone in an audience who opted in.',
    size: 'lg',
    body: html`<form class="form" id="bc-form" data-submit="bc-save" novalidate>
      <div class="tpl-preview-wrap">
        <div class="col" style="gap:14px">
          <div class="field"><label class="field__label" for="bc-name">Name</label><input class="input" id="bc-name" name="name" value="${edit?.name || ''}" placeholder="e.g. Winter flu reminders" autocomplete="off" /></div>
          <div class="field"><label class="field__label" for="bc-tpl">Template</label><select class="select" id="bc-tpl" name="templateId" data-change="bc-live">${tpls.map(
            (t) => html`<option value="${t.id}" ${sel(t.id === tplId)}>${t.name}${t.status === 'pending' ? ' (in review)' : ''}</option>`,
          )}</select></div>
          <div class="field"><label class="field__label" for="bc-aud">Audience</label><select class="select" id="bc-aud" name="audience" data-change="bc-live">${audienceOptions().map(
            ([k, l]) => html`<option value="${k}" ${sel(k === aud0)}>${l}</option>`,
          )}</select></div>
          <div class="banner banner--sky" data-slot="aud"></div>
          <div class="field"><span class="field__label">When</span>
            <label class="check-row"><input type="radio" name="when" value="now" ${chk(!later0)} data-change="bc-live" /> Send now</label>
            <label class="check-row"><input type="radio" name="when" value="later" ${chk(later0)} data-change="bc-live" /> Schedule for</label>
            <input class="input" type="datetime-local" name="at" value="${localInput(when0)}" data-change="bc-live" aria-label="Scheduled time" /></div>
          <p class="field__error" data-slot="error"></p>
        </div>
        <div class="col"><span class="field__label">Preview</span><div class="wa-preview" data-slot="preview"></div></div>
      </div>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><span class="grow"></span><button type="button" class="btn" data-action="bc-draft">Save draft</button><button type="submit" form="bc-form" class="btn btn--wa" data-slot="go"></button>`,
    handlers: {
      change: { 'bc-live': () => paint() },
      click: {
        'bc-draft': () => {
          const d = collect(true);
          if (!d) return;
          upsert({ ...d, status: 'draft', scheduledAt: null });
          m.close();
          toast('Draft saved');
        },
      },
      submit: {
        'bc-save': () => {
          const d = collect(false);
          if (!d) return;
          if (d.later) {
            upsert({ ...d, status: 'scheduled' });
            m.close();
            toast(`“${d.name}” scheduled for ${shortDay(d.scheduledAt)} at ${time(d.scheduledAt)}`);
          } else {
            const why = sendBlock();
            if (why) return err(why);
            const id = upsert({ ...d, status: 'draft', scheduledAt: null });
            m.close();
            if (sendBroadcast(id)) toast(`Sending “${d.name}”…`);
            else toast(`“${d.name}” couldn't be sent right now.`, { tone: 'warn' });
          }
        },
      },
    },
  });
  const form = m.el.querySelector('#bc-form');
  const err = errorSetter(m);

  function collect(draft) {
    const F = form.elements;
    // It may have been sent (e.g. its schedule came due) while this dialog was open.
    const cur = edit && db().broadcasts.find((b) => b.id === edit.id);
    if (edit && (!cur || (cur.status !== 'draft' && cur.status !== 'scheduled'))) return err('This broadcast has already gone out, so it can’t be changed.') || null;
    const name = F.name.value.trim();
    if (!name) return err('Give the broadcast a name.') || null;
    const tpl = templateById(F.templateId.value);
    const later = F.when.value === 'later';
    const scheduledAt = later ? new Date(F.at.value).getTime() : null;
    if (!draft) {
      if (tpl.status !== 'approved') return err(`${tpl.name} is still in review. Save a draft for now.`) || null;
      if (!audience(F.audience.value).ids.length) return err('Nobody in this audience has opted in to WhatsApp.') || null;
      if (later && !(scheduledAt > now())) return err('Pick a time in the future.') || null;
    }
    return { name, templateId: tpl.id, audience: F.audience.value, later, scheduledAt };
  }
  function upsert(d) {
    const data = { name: d.name, templateId: d.templateId, audience: d.audience, status: d.status, scheduledAt: d.scheduledAt };
    if (edit) {
      update((st) => Object.assign(st.broadcasts.find((b) => b.id === edit.id), data));
      return edit.id;
    }
    const id = uid('b');
    update((st) => st.broadcasts.unshift({ id, createdAt: now(), ...data }));
    return id;
  }
  function paint() {
    const F = form.elements;
    const tpl = templateById(F.templateId.value);
    const aud = audience(F.audience.value);
    const later = F.when.value === 'later';
    F.at.disabled = !later;
    setHTML(m.el.querySelector('[data-slot="aud"]'), html`${icon('users', 16)} ${aud.ids.length} will receive it${aud.excluded ? ` · ${aud.excluded} without consent are skipped` : ''}`);
    setHTML(m.el.querySelector('[data-slot="go"]'), html`${icon('send', 15)} ${later ? 'Schedule' : 'Send now'}`);
    const sample = patient(aud.ids[0]);
    setHTML(m.el.querySelector('[data-slot="preview"]'), tpl ? bubble(fillTemplate(tpl, templateVars(tpl, sample)), tpl.buttons) : '');
  }
  paint();
}

// ---- Team ---------------------------------------------------------------------------
export function inviteMember() {
  const m = openModal({
    title: 'Invite a teammate',
    size: 'sm',
    body: html`<form class="form" id="invite-form" data-submit="invite-save" novalidate>
      <div class="field"><label class="field__label" for="inv-name">Name</label><input class="input" id="inv-name" name="name" autocomplete="off" /></div>
      <div class="field"><label class="field__label" for="inv-email">Email</label><input class="input" id="inv-email" name="email" type="email" placeholder="name@clinic.com" /></div>
      <div class="form-grid">
        <div class="field"><label class="field__label" for="inv-role">Role</label><input class="input" id="inv-role" name="role" value="Front desk" /></div>
        <div class="field"><label class="field__label" for="inv-access">Access</label><select class="select" id="inv-access" name="access"><option>Member</option><option>Admin</option></select></div>
      </div>
      <p class="field__error" data-slot="error"></p>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="invite-form" class="btn btn--primary">${icon('send', 15)} Send invite</button>`,
    handlers: {
      submit: {
        'invite-save': () => {
          const F = form.elements;
          const name = F.name.value.trim();
          const email = F.email.value.trim();
          if (!name) return err('Add their name.');
          if (!/^\S+@\S+\.\S+$/.test(email)) return err('Enter a valid email address.');
          if (db().team.some((u) => u.email.toLowerCase() === email.toLowerCase())) return err('That person is already on the team.');
          update((s) => s.team.push({ id: uid('u'), name, email, role: F.role.value.trim() || 'Member', access: F.access.value, status: 'invited' }));
          m.close();
          toast(`Invite sent to ${email}`);
        },
      },
    },
  });
  const form = m.el.querySelector('#invite-form');
  const err = errorSetter(m);
}

// ---- WhatsApp connection ------------------------------------------------------------
export function connectWhatsApp() {
  const wa = db().whatsapp;
  const m = openModal({
    title: 'Connect a WhatsApp number',
    sub: 'Use the details from your WhatsApp Business account in Meta Business Suite.',
    body: html`<form class="form" id="wa-form" data-submit="wa-save" novalidate>
      <div class="form-grid">
        <div class="field full"><label class="field__label" for="wa-name">Display name</label><input class="input" id="wa-name" name="displayName" value="${wa.displayName}" /></div>
        <div class="field full"><label class="field__label" for="wa-number">Phone number</label><input class="input" id="wa-number" name="number" type="tel" value="${wa.number}" /></div>
        <div class="field"><label class="field__label" for="wa-waba">Business account ID</label><input class="input mono" id="wa-waba" name="wabaId" value="${wa.wabaId}" /></div>
        <div class="field"><label class="field__label" for="wa-phone">Phone number ID</label><input class="input mono" id="wa-phone" name="phoneId" value="${wa.phoneId}" /></div>
      </div>
      <p class="field__error" data-slot="error"></p>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="wa-form" class="btn btn--wa">${icon('link', 15)} Connect</button>`,
    handlers: {
      submit: {
        'wa-save': () => {
          const F = form.elements;
          if (!F.displayName.value.trim() || phoneDigits(F.number.value).length < 8) return err('Add a display name and a full phone number.');
          if (!/^\d{6,}$/.test(F.wabaId.value.trim()) || !/^\d{6,}$/.test(F.phoneId.value.trim())) return err('IDs are long numbers, copy them from Meta Business Suite.');
          update((s) =>
            Object.assign(s.whatsapp, {
              connected: true,
              displayName: F.displayName.value.trim(),
              number: F.number.value.trim(),
              wabaId: F.wabaId.value.trim(),
              phoneId: F.phoneId.value.trim(),
            }),
          );
          m.close();
          toast('WhatsApp number connected');
        },
      },
    },
  });
  const form = m.el.querySelector('#wa-form');
  const err = errorSetter(m);
}

// ---- Appointment drawer --------------------------------------------------------------
export function apptDrawer(id) {
  const find = () => db().appointments.find((a) => a.id === id);
  let off = null;
  const m = openDrawer({
    title: 'Appointment',
    handlers: {
      click: {
        'dr-status': (el) => {
          if (el.dataset.s === 'booked') {
            // Restore: the slot may have been given to someone else since it was freed.
            const a = find();
            const clash = restoreConflict(id);
            if (a && clash) {
              toast(`${clinician(a.clinicianId)?.short} already has ${fullName(patient(clash.patientId))} at ${time(a.start)}. Book a new time instead.`, { tone: 'warn' });
              return;
            }
          }
          const undo = setApptStatus(id, el.dataset.s);
          toast(`Marked as ${STATUS[el.dataset.s].label.toLowerCase()}`, { undo });
        },
        'dr-resched': () => {
          m.close();
          newAppointment({ editId: id });
        },
        'dr-cancel': async () => {
          const a = find();
          const yes = await confirmDialog({
            title: 'Cancel this appointment?',
            text: `${fullName(patient(a.patientId))} · ${shortDay(a.start)} at ${time(a.start)}. You can undo it straight after.`,
            confirm: 'Cancel appointment',
            danger: true,
          });
          if (!yes) return;
          const undo = setApptStatus(id, 'cancelled');
          toast('Appointment cancelled', { undo });
        },
        'dr-message': () => {
          const a = find();
          m.close();
          location.hash = `#/inbox/${ensureConversation(a.patientId)}`;
        },
        'dr-remind': () => {
          const a = find();
          const why = a ? sendReminderFor(id) : 'That appointment no longer exists.';
          if (why) toast(why, { tone: 'warn' });
          else toast(`Reminder sent to ${patient(a.patientId)?.first || 'the patient'} on WhatsApp`);
        },
      },
    },
    onClose: () => off?.(),
  });

  const button = (s, ico, label, primary = false) =>
    html`<button type="button" class="btn btn--sm ${primary ? 'btn--primary' : ''}" data-action="dr-status" data-s="${s}">${icon(ico, 15)} ${label}</button>`;

  function paint() {
    const a = find();
    if (!a) {
      m.close();
      return;
    }
    const p = patient(a.patientId);
    const c = clinician(a.clinicianId);
    const t = now();
    const rs = a.reminder ? REMINDER_STATE[a.reminder.state] : null;
    const end = a.start + a.dur * MIN;
    const canRemind = (a.status === 'booked' || a.status === 'confirmed') && a.start > t && p.consent === 'opted_in';
    m.setBody(html`
      <div class="row" style="gap:12px;margin-bottom:16px">
        ${avatar(fullName(p), 'lg', p.id)}
        <div class="grow"><a class="thread__name" href="#/patients/${p.id}" data-close>${fullName(p)}</a><div class="muted small">${p.phone} · ${age(p.dob, t)}</div></div>
        ${statusPill(a)}
      </div>
      ${p.allergies.length ? html`<div class="banner banner--red" style="margin-bottom:14px">${icon('alert', 16)} Allergies: ${p.allergies.join(', ')}</div>` : ''}
      <div class="ad-tiles">
        <div class="ad-tile"><span class="ad-tile__k">${icon('calendar', 14)} ${sameDay(a.start, t) ? 'Today' : shortDay(a.start)}</span><b class="ad-tile__v">${time(a.start)} – ${time(end)}</b><span class="ad-tile__s">${a.dur} minutes</span></div>
        <div class="ad-tile"><span class="ad-tile__k">${icon('user', 14)} With</span><b class="ad-tile__v">${c.short}</b><span class="ad-tile__s">${c.room}</span></div>
      </div>
      <dl class="dl">
        <dt>${icon('stethoscope', 15)} Visit</dt><dd>${a.type}${a.reason ? ` · ${a.reason}` : ''}</dd>
        <dt>${icon('link', 15)} Booked via</dt><dd>${SOURCES[a.source]?.label || '—'}</dd>
        <dt>${icon('wa', 15)} WhatsApp</dt><dd>${consentPill(p)}</dd>
        <dt>${icon('send', 15)} Reminder</dt><dd>${
          rs ? html`${pill(rs.label, rs.tone)} <span class="muted small">${rel(a.reminder.sentAt, t)}</span>` : html`<span class="muted">${p.consent === 'opted_in' ? 'Not sent yet' : 'Not on WhatsApp'}</span>`
        }</dd>
        ${a.arrivedAt ? html`<dt>${icon('login', 15)} Arrived</dt><dd>${time(a.arrivedAt)}</dd>` : ''}
        ${a.finishedAt ? html`<dt>${icon('check', 15)} Finished</dt><dd>${time(a.finishedAt)}</dd>` : ''}
      </dl>
      ${canRemind ? html`<button type="button" class="btn btn--sm btn--wa-soft ad-remind" data-action="dr-remind">${icon('send', 15)} ${a.reminder ? 'Remind again' : 'Send reminder'}</button>` : ''}
      <a class="side-link ad-link" href="#/patients/${p.id}" data-close>${icon('user', 15)} Open patient record ${icon('chevR', 15)}</a>`);
    const acts = [];
    const isToday = sameDay(a.start, t);
    if (a.status === 'booked') acts.push(button('confirmed', 'check', 'Mark confirmed'));
    if ((a.status === 'booked' || a.status === 'confirmed') && isToday) acts.push(button('arrived', 'login', 'Check in', true));
    if (a.status === 'arrived') acts.push(button('in_consult', 'door', 'Call in', true));
    if (a.status === 'in_consult') acts.push(button('done', 'check', 'Finish visit', true));
    if ((a.status === 'booked' || a.status === 'confirmed') && a.start < t) acts.push(button('no_show', 'flag', 'No-show'));
    if (a.status === 'cancelled' || a.status === 'no_show') acts.push(button('booked', 'refresh', 'Restore'));
    if (OPEN_STATUSES.has(a.status) && a.status !== 'in_consult') {
      acts.push(html`<button type="button" class="btn btn--sm" data-action="dr-resched">${icon('calendar', 15)} Reschedule</button>`);
      acts.push(html`<button type="button" class="btn btn--sm btn--danger" data-action="dr-cancel">${icon('x', 15)} Cancel</button>`);
    }
    acts.push(html`<button type="button" class="btn btn--sm btn--ghost" data-action="dr-message">${icon('wa', 15)} Message</button>`);
    m.setFoot(acts);
  }
  off = subscribe(paint);
  paint();
}
