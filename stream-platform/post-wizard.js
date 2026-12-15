// The progress composer. Each selected destination gets its own copy of the same content.
let postWizard = null;
const POST_AUDIO_TYPES = { m4a: "mp4", mp4: "mp4", webm: "webm", mp3: "mpeg", wav: "wav" };
const POST_AUDIO_ACCEPT = Object.keys(POST_AUDIO_TYPES).map((ext) => "." + ext).join(",");

function closePostWizard() {
  const wizard = postWizard;
  if (!wizard) return;
  postWizard = null;
  wizard.dialog.close();
  wizard.dialog.remove();
}

function openPostWizard() {
  if (postWizard || !view.skill) return;
  resetDraft();
  const skill = view.skill;
  const group = pageGroup();
  const groups = Audience.postable(skill.id);
  const choices = [
    { target: "public", label: "Public community feed" },
    ...groups.map((g) => ({ target: String(g.id), label: g.name, group: true })),
    { target: "unlisted", label: "Anyone signed in with the link" },
    { target: "private", label: "Only me" },
  ];
  if (group?.canPost && !choices.some((choice) => choice.target === String(group.id))) {
    choices.splice(1, 0, { target: String(group.id), label: group.name, group: true });
  }
  const mark = Watermark.get();
  const dialog = document.createElement("dialog");
  dialog.className = "modal";
  dialog.id = "postWizard";
  dialog.setAttribute("aria-labelledby", "postWizardTitle");
  const wizard = {
    dialog, skill, choices, step: 1, body: "", sub: view.sub || skill.subs[0], minutes: "",
    destinations: [{ target: group ? String(group.id) : "public", watermark: !group && skill.watermark && mark.on }],
    watermarkText: mark.text, audio: null, busy: false, pending: false, batchId: crypto.randomUUID(),
  };
  postWizard = wizard;
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (!wizard.busy) resetDraft();
  });
  dialog.addEventListener("input", (event) => {
    const field = event.target;
    if (["body", "sub", "minutes", "watermarkText"].includes(field.name)) wizard[field.name] = field.value;
    if (field.matches("[data-post-target]")) {
      field.closest("fieldset").querySelector("[data-post-mark]")?.toggleAttribute("disabled", !field.checked);
    }
    if (field.matches("[data-post-target], [data-post-mark]")) {
      wizard.destinations = readPostDestinations(dialog);
    }
  });
  dialog.addEventListener("change", (event) => {
    if (event.target.matches("[data-post-audio]")) loadPostAudio(wizard, event.target.files[0]);
  });
  dialog.addEventListener("click", (event) => {
    const action = event.target.closest("[data-post-wizard]")?.dataset.postWizard;
    if (wizard.busy) return;
    if (action === "cancel") resetDraft();
    if (action === "back" && !wizard.pending) {
      wizard.step--;
      renderPostWizard(wizard);
    }
    if (action === "remove-audio") {
      wizard.audio = null;
      renderPostWizard(wizard);
    }
  });
  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
    advancePostWizard(wizard, event.target);
  });
  document.body.append(dialog);
  renderPostWizard(wizard);
  dialog.showModal();
}

function postWizardContent(w) {
  const { skill } = w;
  const speaking = skill.id === "speaking";
  return `<label class="form-field">Post text
    <textarea class="field" name="body" rows="4" maxlength="4000" placeholder="What would you like to share?">${esc(w.body)}</textarea></label>
    <label class="form-field">Topic <select class="field" name="sub">${skill.subs.map((sub) =>
      `<option ${sub === w.sub ? "selected" : ""}>${esc(sub)}</option>`).join("")}</select></label>
    <label class="form-field">Minutes practiced (optional)
      <input class="field" name="minutes" type="number" min="1" max="1440" value="${esc(w.minutes)}" /></label>
    <div class="attachments" id="attachments">${attachmentsHTML()}</div>
    <div class="group-head__actions">
      <button type="button" class="btn btn--secondary" data-action="pick-media">Add photos</button>
      ${skill.strava ? `<button type="button" class="btn btn--secondary" data-action="strava-toggle" aria-expanded="${stravaOpen}">Strava</button>` : ""}
    </div>
    ${speaking ? `<label class="form-field">Audio file (MP3, WAV, M4A, MP4 or WebM, up to 3 MB)
      <input class="field" type="file" accept="${POST_AUDIO_ACCEPT}" data-post-audio /></label>
      ${w.audio ? `${audioHTML(w.audio.src)}<button type="button" class="link-btn" data-post-wizard="remove-audio">Remove audio</button>` : ""}` : ""}
    ${skill.strava ? `<div id="stravaSlot">${stravaPanelHTML()}</div>` : ""}`;
}

function postWizardDestinations(w) {
  const mayMark = w.skill.watermark && draft.media.length > 0;
  return `${w.choices.map(({ target, label, group }) => {
    const picked = w.destinations.find((d) => d.target === target);
    return `<fieldset class="panel">
      <label class="run-check"><input type="checkbox" value="${esc(target)}" data-post-target ${picked ? "checked" : ""} />
        ${esc(label)}${group ? ' <span class="muted">(group members)</span>' : ""}</label>
      ${mayMark ? `<label class="run-check"><input type="checkbox" data-post-mark ${picked?.watermark ? "checked" : ""} ${picked ? "" : "disabled"} />
        Add diagonal watermark</label>` : ""}
    </fieldset>`;
  }).join("")}
  ${mayMark ? `<label class="form-field">Watermark text
    <input class="field" name="watermarkText" maxlength="60" value="${esc(w.watermarkText)}" /></label>` : ""}`;
}

function postWizardReview(w) {
  return `<p><strong>${esc(w.skill.name)}</strong> · ${esc(w.sub)}${w.minutes ? ` · ${esc(w.minutes)} min practiced` : ""}</p>
    ${w.body.trim() ? `<p class="post__body">${esc(w.body.trim())}</p>` : ""}
    ${w.audio ? audioHTML(w.audio.src) : ""}
    ${draft.strava ? `${stravaCard(draft.strava)}<p class="muted">Only you can see the attached Strava activity.</p>` : ""}
    ${w.destinations.map((d) => {
      const label = w.choices.find((choice) => choice.target === d.target).label;
      const photos = w.media[d.watermark ? "marked" : "clean"] || [];
      return `<section class="panel"><h3 class="panel__title">${esc(label)}</h3>
        ${photos.length ? `<p class="muted">${d.watermark ? "Diagonal watermark" : "No watermark"}</p>
          ${mediaHTML(photos.map((src) => ({ type: "image", src })))}` : ""}</section>`;
    }).join("")}`;
}

function renderPostWizard(w) {
  const titles = ["Content", "How to post", "Review"];
  w.dialog.innerHTML = `<form class="modal__body">
    <p class="muted">Step ${w.step} of 3 · ${esc(w.skill.name)}</p>
    <h2 class="modal__title" id="postWizardTitle" tabindex="-1">${titles[w.step - 1]}</h2>
    ${[postWizardContent, postWizardDestinations, postWizardReview][w.step - 1](w)}
    <p class="muted" data-post-error role="status"></p>
    <div class="modal__actions">
      <button class="btn btn--secondary" type="button" data-post-wizard="cancel">Cancel</button>
      ${w.step > 1 && !w.sent ? `<button class="btn btn--secondary" type="button" data-post-wizard="back">Back</button>` : ""}
      <button class="btn btn--primary" type="submit">${w.step === 1 ? "Next" : w.step === 2 ? "Review post" : "Publish"}</button>
    </div>
  </form>`;
  w.dialog.querySelector("#postWizardTitle").focus();
}

const postWizardMessage = (w, message) => {
  w.dialog.querySelector("[data-post-error]").textContent = message;
};

async function loadPostAudio(w, file) {
  if (!file || w.pending) return;
  if (file.size > 3_000_000) return postWizardMessage(w, "Choose an audio file under 3 MB.");
  if (draft.media.length >= MAX_MEDIA) return postWizardMessage(w, `Attach up to ${MAX_MEDIA} files in total.`);
  const type = POST_AUDIO_TYPES[file.name.split(".").at(-1).toLowerCase()];
  if (!type) return postWizardMessage(w, "Choose an MP3, WAV, M4A, MP4 or WebM audio file.");
  w.pending = true;
  w.dialog.querySelector("[type=submit]").disabled = true;
  try {
    const src = await blobToDataUrl(new Blob([file], { type: `audio/${type}` }));
    if (postWizard !== w) return;
    w.audio = { src };
    renderPostWizard(w);
  } catch (error) {
    if (postWizard === w) postWizardMessage(w, error.message);
  } finally {
    w.pending = false;
    if (postWizard === w) w.dialog.querySelector("[type=submit]").disabled = false;
  }
}

function readPostDestinations(root) {
  return [...root.querySelectorAll("[data-post-target]:checked")].map((input) => ({
    target: input.value,
    watermark: input.closest("fieldset").querySelector("[data-post-mark]")?.checked === true,
  }));
}

async function preparePostReview(w, form) {
  const destinations = readPostDestinations(form);
  if (!destinations.length || destinations.length > 10) throw new Error("Choose 1 to 10 destinations.");
  w.destinations = destinations;
  const photos = draft.media.filter((m) => m.type === "image").map((m) => m.clean);
  const mark = { on: true, text: w.watermarkText.trim() || Watermark.get().text };
  const media = {};
  if (destinations.some((d) => !d.watermark)) media.clean = photos;
  if (destinations.some((d) => d.watermark)) media.marked = await Promise.all(photos.map((photo) => Watermark.stamp(photo, mark)));
  w.media = media;
  w.originals = photos;
  w.payload = {
    skill: w.skill.id, batchId: w.batchId, destinations, media,
    sub: w.sub, body: w.body, minutes: w.minutes, audio: w.audio?.src, strava: draft.strava,
  };
  if (new Blob([JSON.stringify(w.payload)]).size > 4_300_000) {
    throw new Error("These files are too large together. Go back and remove a file or choose a smaller one.");
  }
}

async function advancePostWizard(w, form) {
  if (w.busy || w.pending) return;
  if (w.step === 1) {
    if (!w.body.trim() && !draft.media.length && !w.audio && !draft.strava) return postWizardMessage(w, "Write something or add a file or activity.");
    w.step = 2;
    renderPostWizard(w);
    return;
  }
  w.busy = true;
  const button = form.querySelector("[type=submit]");
  form.querySelectorAll("button, input").forEach((el) => { el.inert = true; });
  try {
    if (w.step === 2) {
      button.textContent = "Preparing…";
      await preparePostReview(w, form);
      w.step = 3;
      renderPostWizard(w);
    } else {
      button.textContent = "Publishing…";
      await publishPostWizard(w);
    }
  } catch (error) {
    postWizardMessage(w, error.message);
    button.textContent = w.step === 2 ? "Review post" : "Publish";
  } finally {
    w.busy = false;
    form.querySelectorAll("button, input").forEach((el) => { el.inert = false; });
  }
}

async function publishPostWizard(w) {
  w.sent = true;
  w.dialog.querySelector('[data-post-wizard="back"]')?.remove();
  const { posts } = await communityApi("posts/batch", { method: "POST", body: w.payload });
  const group = pageGroup();
  let missed = 0;
  for (const raw of posts) {
    const post = upsert(raw);
    if (!shared.includes(post)) shared.unshift(post);
    if (group && post.groups.some((g) => g.id === group.id) && !groupPage.posts?.includes(post)) groupPage.posts?.unshift(post);
    const target = raw.groups.length ? String(raw.groups[0].id) : raw.visibility;
    if (w.destinations.some((d) => d.target === target && d.watermark)) missed += await saveOriginals(raw.id, w.originals);
  }
  resetDraft();
  toast(missed ? "Published. Some clean originals couldn't be saved." : posts.length === 1 ? "Post published." : `${posts.length} copies published.`);
  if (!group) location.hash = skillHref(w.skill.id, { tab: "progress", sort: "new" }).split("#")[1];
  render();
}
