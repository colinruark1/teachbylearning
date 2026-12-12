// Donate page (donate.html): fills each [data-donate="<id>"] form with its amount picker and
// sends the donor to Stripe Checkout through POST /api/donate. Stripe returns them to
// donate.html?thanks=<id>. Loads before landing.js, which then fits the text to the ruled lines.
(() => {
  const PRESETS = [5, 10, 25];
  const forms = [...document.querySelectorAll("[data-donate]")];
  const titleOf = (form) => document.getElementById(form.dataset.donate).querySelector("h2, h3").textContent.trim();

  for (const form of forms) {
    const id = form.dataset.donate;
    form.className = "give";
    form.noValidate = true; // the messages below are clearer than the browser's
    form.innerHTML = `
      <div class="give__presets" role="group" aria-label="Suggested amounts">
        ${PRESETS.map((n) => `<button type="button" class="give__preset" data-amount="${n}">$${n}</button>`).join("")}
      </div>
      <div class="give__row">
        <label class="give__amount">
          <span aria-hidden="true">$</span>
          <input name="amount" type="number" inputmode="decimal" min="1" max="5000" step="0.01" value="10" aria-describedby="err-${id}" />
        </label>
        <button class="btn btn--primary give__submit" type="submit">Donate</button>
      </div>
      <p class="give__err" id="err-${id}" role="alert"></p>`;

    const title = titleOf(form);
    const input = form.amount, submit = form.querySelector("[type=submit]"), err = form.querySelector(".give__err");
    input.setAttribute("aria-label", `Amount in US dollars for ${title}`);
    submit.setAttribute("aria-label", `Donate: ${title}`);

    const sync = () => {
      err.textContent = "";
      for (const b of form.querySelectorAll("[data-amount]")) {
        b.setAttribute("aria-pressed", String(Number(b.dataset.amount) === Number(input.value)));
      }
    };
    sync();
    input.addEventListener("input", sync);
    form.addEventListener("click", (e) => {
      const b = e.target.closest("[data-amount]");
      if (b) { input.value = b.dataset.amount; sync(); }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      const amount = Number(input.value);
      if (!(amount >= 1 && amount <= 5000)) {
        err.textContent = "Enter an amount from $1 to $5,000.";
        return input.focus();
      }
      submit.disabled = true;
      try {
        const res = await fetch("/api/donate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ to: id, amount }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.url) throw new Error(data?.message || "We couldn't open the payment page. Please try again.");
        location.href = data.url; // the button stays disabled while Stripe loads
      } catch (ex) {
        err.textContent = ex instanceof TypeError ? "We couldn't connect. Check your internet and try again." : ex.message;
        submit.disabled = false;
      }
    });
  }

  // Coming back with the browser's Back button can restore the page with the button still off.
  addEventListener("pageshow", () => forms.forEach((f) => { f.querySelector("[type=submit]").disabled = false; }));

  // Back from a finished donation.
  const given = forms.find((f) => f.dataset.donate === new URLSearchParams(location.search).get("thanks"));
  if (given) {
    document.getElementById("thanksFor").textContent = given.dataset.donate === "staff" ? "the staff" : titleOf(given);
    document.getElementById("thanks").hidden = false;
    history.replaceState(null, "", location.pathname); // so a reload doesn't thank them again
  }
})();
