/* Cutprint concept A: small behaviours for the static mockups. */
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Timecode at 24 fps: HH:MM:SS:FF. Information, so it keeps running even with reduced motion. */
  const tcs = [...document.querySelectorAll("[data-timecode]")];
  const parse = (tc) => {
    const [h, m, s, f] = tc.split(":").map(Number);
    return ((h * 60 + m) * 60 + s) * 24 + f;
  };
  const fmt = (fr) => {
    const f = fr % 24;
    let s = Math.floor(fr / 24);
    const h = Math.floor(s / 3600);
    s -= h * 3600;
    const m = Math.floor(s / 60);
    s -= m * 60;
    return [h, m, s, f].map((n) => String(n).padStart(2, "0")).join(":");
  };
  const bases = tcs.map((el) => parse(el.dataset.timecode));
  const t0 = performance.now();
  const tick = (now) => {
    const add = Math.floor(((now - t0) / 1000) * 24);
    tcs.forEach((el, i) => { el.textContent = fmt(bases[i] + add); });
    requestAnimationFrame(tick);
  };
  if (tcs.length) requestAnimationFrame(tick);

  /* Developing takes creep forward; they never pass 96% until the server says done. */
  document.querySelectorAll(".print.is-developing[data-live]").forEach((el) => {
    let p = parseFloat(el.style.getPropertyValue("--p")) || 50;
    const pct = el.querySelector("[data-pct]");
    setInterval(() => {
      p = Math.min(96, p + 0.2);
      el.style.setProperty("--p", p.toFixed(1));
      if (pct) pct.textContent = Math.round(p) + "%";
    }, 500);
  });

  /* Print scrubber on the landing page: the user drags the printing light. */
  document.querySelectorAll("[data-scrub]").forEach((input) => {
    const target = document.querySelector(input.dataset.scrub);
    const out = document.querySelector(input.dataset.out);
    const update = () => {
      const v = Number(input.value);
      target.style.setProperty("--p", v);
      target.classList.toggle("is-developing", v < 100);
      target.classList.toggle("is-printed", v >= 100);
      if (out) out.textContent = v >= 100 ? "Printed" : "Developing " + v + "%";
    };
    input.addEventListener("input", update);
    update();
  });

  /* Circle a take: the grease-pencil mark draws itself. */
  const circleSVG =
    '<svg viewBox="0 0 60 34" preserveAspectRatio="none" aria-hidden="true"><path d="M8 20C6 10 20 4 33 4c13 0 23 5 22 13-1 9-14 13-27 13C14 30 4 26 5 18 6 12 14 8 20 7"/></svg>';
  document.querySelectorAll("[data-circle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mark = document.getElementById(btn.dataset.circle);
      if (!mark) return;
      const on = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", String(on));
      const existing = mark.querySelector("svg");
      if (on && !existing) {
        mark.insertAdjacentHTML("beforeend", circleSVG);
        mark.classList.add("circled", "is-new");
      } else if (!on && existing) {
        existing.remove();
        mark.classList.remove("is-new");
      }
    });
  });

  /* Segmented controls: single choice. */
  document.querySelectorAll(".seg[data-single]").forEach((seg) => {
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    });
  });

  /* Camera move tiles: radio behaviour. */
  document.querySelectorAll("[data-moves]").forEach((list) => {
    list.addEventListener("click", (e) => {
      const b = e.target.closest("button.move");
      if (!b) return;
      list.querySelectorAll("button.move").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      const name = document.querySelector(list.dataset.moves);
      if (name) name.textContent = b.querySelector(".move-name").textContent;
    });
  });

  if (reduce) document.documentElement.classList.add("reduce");
})();
